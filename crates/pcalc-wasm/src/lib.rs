//! Raw-ABI WebAssembly surface over `pcalc_api::call_bytes`.
//!
//! Zero `wasm-bindgen`: exposes only four minimal C-ABI functions:
//! - `pc_abi() -> u32`: ABI version (`1`)
//! - `pc_in(len: u32) -> u32`: reserves `len` input bytes and returns buffer pointer (or `0` if refused)
//! - `pc_call(op_len: u32, req_len: u32) -> u32`: invokes `pcalc_api::call_bytes` on the buffered input, stores UTF-8 JSON envelope, returns byte length
//! - `pc_out() -> u32`: returns pointer to the stored response envelope
#![deny(unsafe_code)]

use std::cell::RefCell;

/// ABI version reported by `pc_abi`.
pub const ABI_VERSION: u32 = 1;

/// Largest combined `op` + `req` byte length accepted by `pc_in`.
pub const MAX_INPUT_BYTES: usize = pcalc_api::MAX_OP_BYTES + pcalc_api::MAX_REQUEST_BYTES;

/// Buffer capacity retained between calls so large imports do not pin 8 MiB.
const RETAINED_BYTES: usize = pcalc_api::CAP_ENGINE;

thread_local! {
    static IN: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
    static OUT: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
}

fn input_reserve(len: usize) -> usize {
    IN.with(|cell| match cell.try_borrow_mut() {
        Ok(mut buf) => {
            buf.clear();
            if len > MAX_INPUT_BYTES {
                buf.shrink_to(RETAINED_BYTES);
                return 0;
            }
            buf.resize(len, 0);
            buf.as_mut_ptr() as usize
        }
        Err(_) => 0,
    })
}

fn input_call(op_len: usize, req_len: usize) -> usize {
    let envelope = IN
        .with(|cell| {
            let mut buf = cell.try_borrow_mut().ok()?;
            let result = match op_len.checked_add(req_len) {
                Some(total) if total == buf.len() => {
                    let (op, req) = buf.split_at(op_len);
                    Some(pcalc_api::call_bytes(op, req))
                }
                _ => None,
            };
            buf.clear();
            buf.shrink_to(RETAINED_BYTES);
            result
        })
        .unwrap_or_else(|| pcalc_api::ApiError::INVALID_REQUEST.to_json());

    OUT.with(|cell| match cell.try_borrow_mut() {
        Ok(mut out) => {
            out.clear();
            out.shrink_to(RETAINED_BYTES);
            out.extend_from_slice(envelope.as_bytes());
            out.len()
        }
        Err(_) => 0,
    })
}

fn output_address() -> usize {
    OUT.with(|cell| match cell.try_borrow_mut() {
        Ok(mut out) => out.as_mut_ptr() as usize,
        Err(_) => 0,
    })
}

#[allow(unsafe_code)]
#[unsafe(no_mangle)]
pub extern "C" fn pc_abi() -> u32 {
    ABI_VERSION
}

#[allow(unsafe_code)]
#[unsafe(no_mangle)]
pub extern "C" fn pc_in(len: u32) -> u32 {
    input_reserve(len as usize) as u32
}

#[allow(unsafe_code)]
#[unsafe(no_mangle)]
pub extern "C" fn pc_call(op_len: u32, req_len: u32) -> u32 {
    input_call(op_len as usize, req_len as usize) as u32
}

#[allow(unsafe_code)]
#[unsafe(no_mangle)]
pub extern "C" fn pc_out() -> u32 {
    output_address() as u32
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(op: &[u8], req: &[u8]) -> String {
        let total = op.len() + req.len();
        assert_ne!(input_reserve(total), 0);
        IN.with(|cell| {
            let mut buf = cell.borrow_mut();
            buf[..op.len()].copy_from_slice(op);
            buf[op.len()..].copy_from_slice(req);
        });
        let len = input_call(op.len(), req.len());
        assert_ne!(output_address(), 0);
        let out = OUT.with(|cell| cell.borrow().clone());
        assert_eq!(out.len(), len);
        String::from_utf8(out).unwrap()
    }

    #[test]
    fn raw_abi_matches_pcalc_api_and_rejects_oversize() {
        assert_eq!(pc_abi(), 1);
        for (op, req) in [
            ("meta.versions", "{}"),
            (
                "date.age",
                r#"{"birthDate":"2000-02-29","asOfDate":"2024-02-28"}"#,
            ),
            ("percent.change", r#"{"originalValue":150,"newValue":180}"#),
            ("unknown.op", "{}"),
        ] {
            assert_eq!(run(op.as_bytes(), req.as_bytes()), pcalc_api::call(op, req));
        }

        // Invalid UTF-8 bytes
        assert_eq!(
            run(b"percent.change", b"\xFF"),
            pcalc_api::ApiError::INVALID_REQUEST.to_json()
        );

        // Oversize input refusal
        assert_eq!(input_reserve(MAX_INPUT_BYTES + 1), 0);
        // Length mismatch refusal
        assert_ne!(input_reserve(4), 0);
        let err_len = pcalc_api::ApiError::INVALID_REQUEST.to_json().len();
        assert_eq!(input_call(2, 3), err_len);
        assert_eq!(input_call(usize::MAX, 1), err_len);
    }

    #[test]
    fn every_known_op_fits_within_abi_limits() {
        for op in pcalc_api::Op::ALL {
            assert!(op.name().len() <= pcalc_api::MAX_OP_BYTES);
            assert!(op.request_cap() <= pcalc_api::MAX_REQUEST_BYTES);
            assert!(MAX_INPUT_BYTES - op.name().len() >= op.request_cap());
        }
    }
}
