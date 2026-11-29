# Continuation State — Portable Calculator Tool (Antigravity Edition)

**Last updated:** 2026-11-29
**Active Milestone:** M0 + M1 (`v0.1.0-dev`) on `dev`

## Exact Work Remaining in Current Bounded Scope

1. Complete M0 hygiene scripts (`check-unsafe.mjs`, `check-unicode.mjs`, `check-versions.mjs`) and `.github/workflows/ci.yml`.
2. Complete M1 workspace (`Cargo.toml`, `rust-toolchain.toml`), `crates/date-core`, `crates/percent-core`, `crates/pcalc-api`, `crates/pcalc-wasm`, `crates/pcalc-store`, `src-tauri`, placeholder `web/index.html`, `scripts/build-wasm.mjs`, and `scripts/check-wasm.mjs`.
3. Execute full local verification suite (fmt, clippy native + wasm32, workspace tests, `gen_golden --check`, double-build deterministic WASM ≤ 1.5 MB, full native-vs-WASM golden + 200k random + edge parity, unsafe/unicode/version hygiene).
4. Commit cleanly on `dev`, push to `origin/dev`, verify remote SHA match, confirm GitHub Actions CI green, update PBS records with final SHAs/evidence, and report `[done]` to `@verifier`.

## Exact Next Milestone After Verification

- **M2 (`v0.2.0-dev`):** Implement the shared phone-first `web/` shell, theme tokens, i18n/RTL tables, IndexedDB store parity, hashed service worker, and Date + Percentage tools satisfying the 10-point UI Fidelity Contract.

## Do Not Repeat (Inherited & Local Guardrails)

- Never add `.github/workflows/` to `main` before the authorized M10 release PR.
- Never build shippable `engine.wasm` with bare `cargo build`; always use `scripts/build-wasm.mjs` so local path remapping and leak scanning run.
- Never embed raw invisible/BOM/bidi control characters in source files; build them from `String.fromCodePoint(...)` and run `scripts/check-unicode.mjs` (FI-11).
- Never prune the just-written backup during clock setback (FI-05), and always re-validate inside `DocStore::clear()` so recovered valid files are never wiped (FI-13).
- Always run Cargo/Tauri commands in PowerShell on Windows (never Git Bash).
