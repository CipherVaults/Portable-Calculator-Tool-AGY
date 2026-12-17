# Contributing to Portable Calculator Tool

Thank you for helping. This guide covers how to build the project, which checks must pass, and how to send a pull request.

## License of contributions

The project is licensed under the [Apache License 2.0](LICENSE). Unless you state otherwise in writing, any contribution you submit is licensed under the same terms (Apache-2.0, Section 5). Only submit work you have the right to contribute. Do not copy code, text, screenshots, manuals or artwork from other calculator products or from sources whose license is incompatible with Apache-2.0.

Report security problems privately as described in [SECURITY.md](SECURITY.md), not in a public issue or pull request.

## Prerequisites

- Rust: the toolchain pinned in `rust-toolchain.toml` (installed automatically by `rustup`, including the `wasm32-unknown-unknown` target).
- Node.js 22 and npm.
- Python 3 for the reference checks. The math stress suite also needs `mpmath`, `numpy` and `scipy`. The optional `node scripts/financial-reference.mjs --symbolic` check uses SymPy (tested with `sympy==1.14.0`).
- Chromium or Chrome for the browser test suites.
- On Linux, the Tauri system libraries (WebKitGTK 4.1, GTK 3; see `.github/workflows/ci.yml`).
- On Windows, run `cargo` commands from PowerShell. In Git Bash, `/usr/bin/link` can shadow the MSVC linker.

## Build

```powershell
npm ci --ignore-scripts --prefix scripts
node scripts/build-wasm.mjs --check-twice   # deterministic WebAssembly engine
node scripts/build-manual.mjs --check       # offline manual matches its sources
node scripts/build-web.mjs                  # PWA (target/web) and single-file HTML
cargo build --release --locked -p portable-calculator-tool   # desktop app
```

Serve the web build locally with `node scripts/serve-web.mjs`. For the separate Pages showcase, run `node scripts/build-showcase.mjs` after the web build. It verifies the application hashes and original images, then stages the web app and `showcase/` in `target/pages/`. The offline app and its downloadable ZIP exclude the gallery.

## Checks to run before a pull request

Run the gates that cover your change. CI runs all of them on Ubuntu and Windows.

```powershell
cargo fmt --all -- --check
cargo clippy --workspace --all-targets --locked -- -D warnings
cargo clippy -p calc-num -p calc-core -p units-core -p graph-core -p date-core -p percent-core -p pcalc-api -p pcalc-wasm --target wasm32-unknown-unknown --locked -- -D warnings
cargo test --workspace --locked
cargo run -p date-core --example gen_golden --locked -- --check
node scripts/check-wasm.mjs
node scripts/check-web.mjs
node scripts/build-showcase.mjs
node scripts/check-showcase.mjs
node scripts/check-i18n.mjs
node scripts/check-unsafe.mjs
node scripts/check-unicode.mjs
node scripts/check-versions.mjs
python scripts/check-calc-oracle.py
node scripts/check-prog-units-oracle.mjs
node scripts/check-graph-oracle.mjs
node scripts/check-scientific-oracle.mjs
node scripts/safety-eval.mjs --ci
node scripts/security-v3-qa.mjs
node scripts/browser-boot.mjs
node scripts/manual-qa.mjs
```

Never report a check as passed if you skipped it or ran only part of it.

## Project rules

- **Engines stay pure.** Calculation crates use `#![forbid(unsafe_code)]`, no system clock, time zone, locale or I/O, and no `unwrap()`, `expect()`, `panic!` or similar calls outside tests. "Today" and "now" are explicit inputs.
- **One API.** Every surface calls `pcalc_api::call(op, request)`. New operations join the closed `Op` enum, keep a pre-parse size cap and use `#[serde(deny_unknown_fields)]`.
- **Native equals WebAssembly.** Any engine change must keep native and WebAssembly results byte-identical (`check-wasm.mjs`).
- **Fixtures are oracles.** Never edit `crates/date-core/tests/fixtures/vectors.json` or `crates/percent-core/tests/fixtures/golden.json` to make code pass.
- **Offline and least privilege.** Keep `"permissions": []` in `src-tauri/capabilities/default.json` and `connect-src 'none'` in the CSP. Add no network calls, telemetry or external resources.
- **Safe DOM and CSS.** No HTML string sinks, `eval`, inline `.style` writes or `@keyframes`. Use the CSS design tokens.
- **Twelve languages.** Every user-facing string goes into all 12 files in `web/i18n/`; `check-i18n.mjs` enforces parity.
- **Text hygiene.** UTF-8 with LF line endings, no byte-order marks, zero-width or bidi control characters (`check-unicode.mjs`).
- **Versions.** Do not change app or engine version numbers in a feature pull request; releases set them.
- **Privacy.** Never commit secrets, personal email addresses or local machine paths.
- **Trademarks.** Do not add other calculator makers' names, logos or product names to code, UI or documentation.

## Pull requests

1. Branch from `dev` and open the pull request against `dev`. `main` receives only reviewed release promotions from `dev`.
2. Keep each commit to one coherent step. Write a plain-language subject and a short body covering why, what changed, which checks you ran, and what remains.
3. Include tests for behavior changes and update the offline manual sources in `Documentation/manual-source/` when user-visible behavior changes.
4. Describe how you verified the change, including platforms and browsers.

A merged pull request is not a release. Releases are promoted from `dev` to `main` by the maintainer.
