// Copyright 2026 Ahmed Emara
// SPDX-License-Identifier: Apache-2.0

//! Source rules for the Monte Carlo crate: no panicking calls, no clock, files, network,
//! environment or processes, no unsafe code; license headers and LF line endings.

use std::path::Path;

fn sources() -> Vec<(String, String)> {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
    let mut out = Vec::new();
    for entry in std::fs::read_dir(dir).expect("src dir") {
        let p = entry.expect("entry").path();
        if p.extension().is_some_and(|e| e == "rs") {
            out.push((
                p.display().to_string(),
                std::fs::read_to_string(&p).expect("read"),
            ));
        }
    }
    assert!(out.len() >= 2);
    out
}

fn without_tests(src: &str) -> &str {
    src.split("#[cfg(test)]").next().unwrap_or(src)
}

#[test]
fn no_panics_io_clock_or_unsafe() {
    let banned = [
        ".unwrap()",
        ".expect(",
        "panic!",
        "unreachable!",
        "todo!",
        "unimplemented!",
        "std::time",
        "std::fs",
        "std::net",
        "std::env",
        "std::process",
        "std::thread",
        "Instant::",
        "SystemTime",
    ];
    for (path, src) in sources() {
        let code = without_tests(&src).replace("#![forbid(unsafe_code)]", "");
        for b in banned {
            assert!(!code.contains(b), "{path} uses {b}");
        }
        assert!(!code.contains("unsafe"), "{path} mentions unsafe");
    }
}

#[test]
fn headers_and_line_endings() {
    for (path, src) in sources() {
        assert!(
            src.starts_with(
                "// Copyright 2026 Ahmed Emara\n// SPDX-License-Identifier: Apache-2.0\n"
            ),
            "{path}"
        );
        assert!(!src.contains('\r'), "{path} has CR");
    }
}
