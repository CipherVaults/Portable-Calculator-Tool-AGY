//! Native Rust NDJSON bridge over `pcalc_api::call_bytes` for parity checking
//! against `engine.wasm` (`scripts/check-wasm.mjs`).
//!
//! Protocol: each stdin line is either:
//! - JSON `{"op":"...","req":"..."}` (where `req` is the raw request string), OR
//! - JSON `{"opHex":"...","reqHex":"..."}` (raw bytes for invalid UTF-8 / binary edge testing).
//!
//! Writes one compact `pcalc_api::call_bytes` JSON response line per input line.

use std::io::{self, BufRead, BufWriter, Write};

use serde::Deserialize;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct LineRequest {
    op: Option<String>,
    req: Option<String>,
    op_hex: Option<String>,
    req_hex: Option<String>,
}

fn decode_hex(s: &str) -> Result<Vec<u8>, ()> {
    let bytes = s.as_bytes();
    let (chunks, rem) = bytes.as_chunks::<2>();
    if !rem.is_empty() {
        return Err(());
    }
    let mut out = Vec::with_capacity(chunks.len());
    for chunk in chunks {
        let hi = (chunk[0] as char).to_digit(16).ok_or(())?;
        let lo = (chunk[1] as char).to_digit(16).ok_or(())?;
        out.push(((hi << 4) | lo) as u8);
    }
    Ok(out)
}

fn main() -> io::Result<()> {
    let stdin = io::stdin();
    let stdout = io::stdout();
    let mut reader = io::BufReader::new(stdin.lock());
    let mut writer = BufWriter::new(stdout.lock());
    let mut line = String::new();

    loop {
        line.clear();
        let n = reader.read_line(&mut line)?;
        if n == 0 {
            break;
        }
        let trimmed = line.trim_end_matches(['\r', '\n']);
        if trimmed.is_empty() {
            continue;
        }
        let parsed: LineRequest = match serde_json::from_str(trimmed) {
            Ok(v) => v,
            Err(_) => {
                writer.write_all(pcalc_api::ApiError::INVALID_REQUEST.to_json().as_bytes())?;
                writer.write_all(b"\n")?;
                writer.flush()?;
                continue;
            }
        };
        let op_bytes = if let Some(hex) = parsed.op_hex.as_deref() {
            decode_hex(hex).unwrap_or_default()
        } else {
            parsed.op.unwrap_or_default().into_bytes()
        };
        let req_bytes = if let Some(hex) = parsed.req_hex.as_deref() {
            decode_hex(hex).unwrap_or_default()
        } else {
            parsed.req.unwrap_or_default().into_bytes()
        };
        let out = pcalc_api::call_bytes(&op_bytes, &req_bytes);
        writer.write_all(out.as_bytes())?;
        writer.write_all(b"\n")?;
        writer.flush()?;
    }

    Ok(())
}
