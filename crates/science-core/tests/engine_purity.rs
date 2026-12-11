// Copyright 2026 Ahmed Emara
// SPDX-License-Identifier: Apache-2.0

//! Engine-purity guard for science-core, mirroring scripts/check-unsafe.mjs (which does
//! not list this crate yet): no panicking calls in non-test code, no binary floating
//! point, no clock, no I/O, no network.

#![forbid(unsafe_code)]

use std::path::Path;

fn sources() -> Vec<(String, String)> {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
    let mut out = Vec::new();
    for entry in std::fs::read_dir(&dir).expect("src dir") {
        let p = entry.expect("entry").path();
        if p.extension().is_some_and(|e| e == "rs") {
            let raw = std::fs::read_to_string(&p).expect("read");
            // Same rule as check-unsafe.mjs: drop the #[cfg(test)] tail, then comments.
            let non_test = raw
                .find("#[cfg(test)]")
                .map_or(raw.as_str(), |i| &raw[..i])
                .to_string();
            let code: String = non_test
                .lines()
                .map(|l| l.find("//").map_or(l, |i| &l[..i]))
                .collect::<Vec<_>>()
                .join("\n");
            out.push((p.display().to_string(), code));
        }
    }
    assert!(out.len() >= 9, "expected the science-core modules");
    out
}

#[test]
fn no_panicking_calls_or_floats_or_io() {
    let banned = [
        ".unwrap(",
        ".expect(",
        "panic!(",
        "unreachable!(",
        "todo!(",
        "unimplemented!(",
        "f64",
        "f32",
        "std::time",
        "std::fs",
        "std::net",
        "std::env",
        "std::process",
        "unsafe",
    ];
    for (path, code) in sources() {
        let code = code.replace("#![forbid(unsafe_code)]", "");
        for b in banned {
            assert!(!code.contains(b), "{path}: contains `{b}` in non-test code");
        }
    }
}

#[test]
fn every_source_file_has_the_license_header() {
    for (path, _) in sources() {
        let raw = std::fs::read_to_string(&path).expect("read");
        assert!(
            raw.starts_with(
                "// Copyright 2026 Ahmed Emara\n// SPDX-License-Identifier: Apache-2.0\n"
            ),
            "{path}: missing header"
        );
        assert!(!raw.contains('\r'), "{path}: CRLF line ending");
    }
}
