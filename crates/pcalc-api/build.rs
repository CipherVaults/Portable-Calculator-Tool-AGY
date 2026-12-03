//! Pack the two edition-pinned TSV tables at compile time. No generator,
//! network, compression library or filesystem access is needed at runtime.
#![forbid(unsafe_code)]
use std::cmp::Reverse;
use std::collections::{BinaryHeap, HashMap};
use std::env;
use std::fs;
use std::io;
use std::path::PathBuf;

fn flush_literals(literals: &mut Vec<u8>, output: &mut Vec<u8>) {
    if !literals.is_empty() {
        output.push((literals.len() - 1) as u8);
        output.append(literals);
    }
}

// A literal token (0..127) carries 1..128 literal bytes. A match token
// (128..255) copies 3..130 bytes at a little-endian 16-bit backward distance.
fn encode_matches(input: &[u8]) -> Vec<u8> {
    let mut positions: HashMap<&[u8], Vec<usize>> = HashMap::new();
    let mut literals = Vec::new();
    let mut output = Vec::new();
    let mut cursor = 0;
    while cursor < input.len() {
        let mut best = 0;
        let mut distance = 0;
        let limit = 130.min(input.len() - cursor);
        if let Some(places) = input.get(cursor..cursor + 3).and_then(|k| positions.get(k)) {
            for &prev in places.iter().rev().take(250) {
                if cursor - prev > usize::from(u16::MAX) {
                    break;
                }
                let mut len = 3;
                while len < limit && input[prev + len] == input[cursor + len] {
                    len += 1;
                }
                if len > best {
                    best = len;
                    distance = (cursor - prev) as u16;
                }
                if best == limit {
                    break;
                }
            }
        }
        let take = if best >= 4 {
            flush_literals(&mut literals, &mut output);
            output.push(128 + (best - 3) as u8);
            output.extend(distance.to_le_bytes());
            best
        } else {
            literals.push(input[cursor]);
            if literals.len() == 128 {
                flush_literals(&mut literals, &mut output);
            }
            1
        };
        for pos in cursor..cursor + take {
            if let Some(k) = input.get(pos..pos + 3) {
                positions.entry(k).or_default().push(pos);
            }
        }
        cursor += take;
    }
    flush_literals(&mut literals, &mut output);
    output
}

fn paths(node: u16, tree: &[[u16; 2]], prefix: &mut Vec<bool>, codes: &mut [Vec<bool>]) {
    if node < 256 {
        codes[usize::from(node)] = prefix.clone();
        return;
    }
    for (side, child) in tree[usize::from(node - 256)].iter().enumerate() {
        prefix.push(side == 1);
        paths(*child, tree, prefix, codes);
        prefix.pop();
    }
}

fn pack(input: &[u8]) -> io::Result<Vec<u8>> {
    let tokens = encode_matches(input);
    let mut counts = [0u32; 256];
    for &token in &tokens {
        counts[usize::from(token)] += 1;
    }
    let mut queue: BinaryHeap<_> = counts
        .iter()
        .enumerate()
        .filter(|(_, c)| **c != 0)
        .map(|(id, count)| Reverse((*count, id as u16)))
        .collect();
    let mut tree = Vec::new();
    while queue.len() > 1 {
        let Reverse((a, left)) = queue
            .pop()
            .ok_or_else(|| io::Error::other("reference coding tree incomplete"))?;
        let Reverse((b, right)) = queue
            .pop()
            .ok_or_else(|| io::Error::other("reference coding tree incomplete"))?;
        queue.push(Reverse((a + b, 256 + tree.len() as u16)));
        tree.push([left, right]);
    }
    let root = queue
        .pop()
        .ok_or_else(|| io::Error::other("reference tables empty"))?
        .0
         .1;
    let mut codes = vec![Vec::new(); 256];
    paths(root, &tree, &mut Vec::new(), &mut codes);
    let mut output = Vec::new();
    output.extend((input.len() as u32).to_le_bytes());
    output.extend((tokens.len() as u32).to_le_bytes());
    output.extend((tree.len() as u16).to_le_bytes());
    for pair in tree {
        for child in pair {
            output.extend(child.to_le_bytes());
        }
    }
    let mut current = 0u8;
    let mut used = 0;
    for token in tokens {
        for &bit in &codes[usize::from(token)] {
            current = (current << 1) | u8::from(bit);
            used += 1;
            if used == 8 {
                output.push(current);
                used = 0;
                current = 0;
            }
        }
    }
    if used != 0 {
        output.push(current << (8 - used));
    }
    Ok(output)
}

fn main() -> io::Result<()> {
    let mut source = Vec::new();
    for file in ["data/elements-2021.tsv", "data/constants-2022.tsv"] {
        println!("cargo:rerun-if-changed={file}");
        if !source.is_empty() {
            source.push(12);
        }
        source.extend(fs::read(file)?);
    }
    let dir =
        env::var_os("OUT_DIR").ok_or_else(|| io::Error::other("Cargo output directory missing"))?;
    fs::write(
        PathBuf::from(dir).join("science-reference.bin"),
        pack(&source)?,
    )
}
