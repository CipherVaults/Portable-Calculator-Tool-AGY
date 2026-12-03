//! Read the crate's bounded build-time reference archive once per process.
use std::sync::OnceLock;

const PACKED: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/science-reference.bin"));
static DATA: OnceLock<Option<String>> = OnceLock::new();

fn word(bytes: &[u8], at: usize) -> Option<usize> {
    let a = *bytes.get(at)?;
    let b = *bytes.get(at + 1)?;
    Some(usize::from(u16::from_le_bytes([a, b])))
}

fn unpack(bytes: &[u8]) -> Option<String> {
    let size = u32::from_le_bytes(bytes.get(..4)?.try_into().ok()?) as usize;
    let count = u32::from_le_bytes(bytes.get(4..8)?.try_into().ok()?) as usize;
    let nodes = word(bytes, 8)?;
    if size > 128 * 1024 || count > 128 * 1024 || !(1..256).contains(&nodes) {
        return None;
    }
    let stream = bytes.get(10 + 4 * nodes..)?;
    let mut tokens = Vec::with_capacity(count);
    let mut bit = 0;
    for _ in 0..count {
        let mut node = 255 + nodes;
        while node >= 256 {
            let edge = usize::from((*stream.get(bit / 8)? >> (7 - bit % 8)) & 1);
            bit += 1;
            let child = word(bytes, 10 + (node - 256) * 4 + edge * 2)?;
            if child >= node {
                return None;
            }
            node = child;
        }
        tokens.push(node as u8);
    }
    let mut result = Vec::with_capacity(size);
    let mut p = 0;
    while p < tokens.len() {
        let token = usize::from(*tokens.get(p)?);
        p += 1;
        if token < 128 {
            let len = token + 1;
            if result.len() + len > size {
                return None;
            }
            result.extend_from_slice(tokens.get(p..p + len)?);
            p += len;
        } else {
            let distance = word(&tokens, p)?;
            p += 2;
            let len = token - 128 + 3;
            if distance == 0 || distance > result.len() || result.len() + len > size {
                return None;
            }
            for _ in 0..len {
                result.push(*result.get(result.len() - distance)?);
            }
        }
    }
    if result.len() != size {
        return None;
    }
    String::from_utf8(result).ok()
}

pub(super) fn tables() -> Option<(&'static str, &'static str)> {
    DATA.get_or_init(|| unpack(PACKED))
        .as_deref()?
        .split_once('\x0c')
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn compiled_archive_reproduces_both_editions_byte_for_byte() {
        let (elements, constants) = tables().unwrap();
        assert_eq!(elements, include_str!("../data/elements-2021.tsv"));
        assert_eq!(constants, include_str!("../data/constants-2022.tsv"));
        assert!(PACKED.len() < 16000);
        assert!(unpack(&PACKED[..PACKED.len() - 1]).is_none());
    }
}
