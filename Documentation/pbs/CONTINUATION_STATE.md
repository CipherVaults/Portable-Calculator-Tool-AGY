# Continuation State — Portable Calculator Tool (Antigravity Edition)

**Last updated:** 2026-11-29
**Status:** M0, M1, M2-A, M2-B (`v1.0.0`), and M3 (`v1.1.0`, `main` = `29152b5`) released and verified PASS; **M4-A (`v1.2.0` Pure-Rust Engine Slice: `calc-num` + `calc-core` + `pcalc-api` + `pcalc-wasm` + 60-digit Oracle)** implemented on `dev` (app version kept at `1.1.0` for M4-B UI & Mini Pop-out).

## Next Work (M4-B — `v1.2.0` Standard & Scientific UI + Mini Pop-Out)

1. Independent `@verifier` sign-off on M4-A (`dev`):
   - `#![forbid(unsafe_code)]` + 0 panicking calls on `crates/calc-num` and `crates/calc-core`.
   - 60-digit independent Python `decimal` oracle (`scripts/check-calc-oracle.py`) and 250,000-request native=WASM parity (`scripts/check-wasm.mjs`).
   - Deterministic WASM double-build (`<= 1.5 MB`) and dual-OS Ubuntu + Windows CI GREEN.
2. M4-B UI builder builds the Standard & Scientific calculator UI + 20-slot memory drawer + desktop mini pop-out wired to `calc.standard.*`, `calc.scientific.*`, and `calc.memory`, bumps app version `1.1.0` → `1.2.0`, and runs visual QA.

## Do Not Repeat (Inherited & Local Guardrails)

- Never push directly to `main`; promote `dev` → `main` via verified PR.
- Never build shippable `engine.wasm` with bare `cargo build`; always use `scripts/build-wasm.mjs`.
- Always run `node scripts/build-web.mjs` before `cargo clippy --workspace` / `cargo test --workspace` / Tauri builds (`frontendDist: "../target/web"`).
- Always pin every GitHub Action in `.github/workflows/*.yml` to a verified 40-char commit SHA.
- Always run Cargo/Tauri commands in PowerShell on Windows (never Git Bash).
