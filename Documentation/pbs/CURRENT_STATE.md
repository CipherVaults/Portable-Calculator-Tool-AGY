# Current State — Portable Calculator Tool (Antigravity Edition)

**Last updated:** 2026-11-29
**PBS Version:** AI PBS v1.1
**Repository:** `https://github.com/CipherVaults/Portable-Calculator-Tool-AGY` (public)

## Current Authority

- **Completed bounded scope (pending independent `@verifier` audit):** **M0 (`v0.1.0-dev` Bootstrap)** and **M1 (Unified Rust Engine, Raw-ABI WASM & Atomic Store)** on branch `dev`.
- **Out of scope:** Modifying sibling repositories, merging `dev` into `main`, creating release tags, or enabling GitHub Pages.

## Branch & Repository Identity

| Branch | Verified SHA | Remote (`origin`) | Notes |
|---|---|---|---|
| `main` | `3882e61ed6e63a7d132c4edd6653703cb201b67e` | Matches `origin/main` | Workflow-free root (`README.md`, `LICENSE`, `.gitignore`, `.gitattributes`); zero `.github/workflows/` |
| `dev` (M0) | `e0216e946df16850001c58a2b6d8fcf08d9f5824` | Pushed on `origin/dev` | AI PBS v1.1 docs, hygiene scripts, SHA-pinned CI workflow |
| `dev` (M1) | `52245aace8a182b5535efd15d1c4dcd82599629b` | Matches `origin/dev` | Unified Rust engine, raw-ABI WASM, atomic `pcalc-store`, minimal `src-tauri`, `build-wasm`/`check-wasm` — **CI run `46270534224` GREEN (Ubuntu + Windows)** |

## Verified Component Status

| Component | Version | Status | Verified Evidence |
|---|---|---|---|
| `crates/date-core` | `1.0.0` | Verified locally + CI | `#![forbid(unsafe_code)]`, serde-only, 104 Rust tests + `gen_golden --check` (13,965 cases byte-exact) |
| `crates/percent-core` | `2.3.0` | Verified locally + CI | `#![forbid(unsafe_code)]`, 0 `.expect()`/`.unwrap()` in `src/`, 24 Rust tests (10,661 golden cases byte-exact) |
| `crates/pcalc-api` | `0.1.0` | Verified locally + CI | `#![forbid(unsafe_code)]`, 24 closed ops, pre-parse byte caps, `float_roundtrip`, incremental `history.validate_entry`, 9 Rust tests |
| `crates/pcalc-wasm` | `0.1.0` | Verified locally + CI | Raw ABI (`pc_abi`/`pc_in`/`pc_call`/`pc_out`), `--max-memory=67108864`, `401,405` B (≤ 1.5 MB), deterministic double-build SHA-256 `9436b5246b06cb1fc1b1cb33e943a390b9c0c195977d47c09ae351bdb6cca9e5`, 2 Rust tests |
| `crates/pcalc-store` | `0.1.0` | Verified locally + CI | `#![forbid(unsafe_code)]`, Windows + Linux atomic `DocStore`, `docs.lock`, symlink refusal, `schemaVersion`-first, FI-05/FI-13, `notes/`, 10 Rust tests |
| `src-tauri` | `0.1.0` | Verified locally + CI | `com.portablecalculator.tool`, `permissions: []`, `connect-src 'none'`, 2 Rust tests, `--smoke-test` (`SMOKE_TEST_OK portable-calc-smoke-test app=0.1.0`) |
| Parity & Hygiene | — | Verified locally + CI | `check-wasm.mjs`: 24,626 goldens × 3 TZs (`UTC`, `America/New_York`, `Africa/Cairo`, digest `873d8ad214200117...`) + 200,000 seeded random (`seed=20261129`) + 9 cap/cap+1 + 6 UTF-8/edge + 8 `float_roundtrip`; `check-unsafe`, `check-unicode`, `check-versions` OK |

## CI Evidence

- **GitHub Actions Run:** `https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/46270534224` on `52245aace8a182b5535efd15d1c4dcd82599629b` — **completed / success** (`Rust, WASM Determinism, Parity & Hygiene (Ubuntu)` + `Rust Tests, WASM Parity & Hygiene (Windows)`).

## Acceptance Posture

- **Engineering verification:** M0 + M1 automated local suite and dual-OS GitHub Actions CI passed; handed off to `@verifier` for independent verification.
- **Owner acceptance:** Pending explicit decision from CipherVaults owners.
