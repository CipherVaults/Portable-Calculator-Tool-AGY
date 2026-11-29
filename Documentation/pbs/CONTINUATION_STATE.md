# Continuation State — Portable Calculator Tool (Antigravity Edition)

**Last updated:** 2026-11-29
**Status:** M0 + M1 implementation complete and CI-green on `dev` (`52245aace8a182b5535efd15d1c4dcd82599629b`, CI run `46270534224`); awaiting independent `@verifier` sign-off.

## Remaining Work Before M2 Begins

1. Independent `@verifier` check of:
   - `main` (`3882e61ed6e63a7d132c4edd6653703cb201b67e`) matches `origin/main` with zero `.github/workflows/`.
   - `dev` matches `origin/dev` and GitHub Actions CI is green.
   - Local re-execution of `cargo fmt --all -- --check`, `cargo clippy` (native + `wasm32-unknown-unknown`), `cargo test --workspace --locked`, `check-wasm.mjs`, `check-unsafe.mjs`, `check-unicode.mjs`, `check-versions.mjs`, and WASM size ≤ 1.5 MB (`401,405` B).
   - Zero dirty git state.

## Exact Next Milestone After Verification

- **M2 (`v0.2.0-dev`):** Build the shared phone-first `web/` shell, tokenized themes (Terminal / Daylight / Retro), i18n/RTL catalog & formatter infrastructure, IndexedDB web store parity, hashed service worker + upgrade test, and Date + Percentage tools satisfying all 10 points of the UI Fidelity Contract.

## Do Not Repeat (Inherited & Local Guardrails)

- Never add `.github/workflows/` to `main` before the authorized M10 release PR.
- Never build shippable `engine.wasm` with bare `cargo build`; always use `scripts/build-wasm.mjs` so path remapping (`--remap-path-prefix`), `--max-memory=67108864`, and local-path leak scanning run.
- Never embed raw invisible/BOM/bidi control characters in source files; build them from `String.fromCodePoint(...)` and run `scripts/check-unicode.mjs` (FI-11).
- Never prune the just-written backup during clock setback (FI-05), and always re-validate inside `DocStore::clear()` so recovered valid files are never wiped (FI-13).
- Always run Cargo/Tauri commands in PowerShell on Windows (never Git Bash).
