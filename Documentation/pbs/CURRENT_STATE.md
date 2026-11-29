# Current State — Portable Calculator Tool (Antigravity Edition)

**Last updated:** 2026-11-29
**PBS Version:** AI PBS v1.1
**Repository:** `https://github.com/CipherVaults/Portable-Calculator-Tool-AGY` (public)

## Current Authority

- **Completed bounded scope:** **M0 (`v0.1.0-dev` Bootstrap)**, **M1 (Unified Rust Engine, Raw-ABI WASM & Atomic Store)**, **M2-A (Faithful Dark-Terminal UI, 6 Date + 8 Percentage Cards, Web Worker WASM Host, Dual PWA/Single-File Build, Visual QA & Tauri Wiring)**, and **M2-B (`v1.0.0` Release Preparation: `1.0.0` version bump, dual-OS Xvfb + Windows smoke CI, SHA-pinned `release.yml` & `pages.yml`, `README.md` & PBS docs)** on branch `dev` (M2-B handed off to `@verifier` prior to coordinator PR promotion `dev` → `main` and `v1.0.0` tag).
- **Out of scope:** Modifying sibling repositories, directly pushing to `main`, creating release tags, or deploying Pages without coordinator promotion.

## Branch & Repository Identity

| Branch | Verified SHA | Remote (`origin`) | Notes |
|---|---|---|---|
| `main` | `3882e61ed6e63a7d132c4edd6653703cb201b67e` | Matches `origin/main` | Workflow-free root (`README.md`, `LICENSE`, `.gitignore`, `.gitattributes`); awaiting PR promotion from `dev` |
| `dev` (M0) | `e0216e946df16850001c58a2b6d8fcf08d9f5824` | Pushed on `origin/dev` | AI PBS v1.1 docs, hygiene scripts, SHA-pinned CI workflow |
| `dev` (M1) | `52245aace8a182b5535efd15d1c4dcd82599629b` | Pushed on `origin/dev` | Unified Rust engine, raw-ABI WASM, atomic `pcalc-store`, minimal `src-tauri`, `build-wasm`/`check-wasm` — CI `46270534224` GREEN, `@verifier` PASS |
| `dev` (M2-A) | `f43e46c415ba1f864f6a7a2c34f7e040c90b75cc` (`941747b` docs) | Pushed on `origin/dev` | Faithful Dark-Terminal UI, 6 Date + 8 Percentage cards, Web Worker WASM host, dual bundles, 7 visual QA PNGs — CI `46292145492` & `46292573648` GREEN, `@verifier` + `@coordinator` 10/10 visual PASS |
| `dev` (M2-B) | `4d0c55a452fe3b0eb9311e9c2ceb19c71b542cd2` | Pushed on `origin/dev` | `v1.0.0` app version bump, Ubuntu Xvfb + Windows `--smoke-test` in `ci.yml`, 40-char SHA-pinned `release.yml` & `pages.yml`, `README.md` & PBS updates — **CI run `46293946269` GREEN** |

## Verified Component Status

| Component | Version | Status | Verified Evidence |
|---|---|---|---|
| `crates/date-core` | `1.0.0` | Verified locally + CI | `#![forbid(unsafe_code)]`, serde-only, 104 Rust tests + `gen_golden --check` (13,965 cases byte-exact) |
| `crates/percent-core` | `2.3.0` | Verified locally + CI | `#![forbid(unsafe_code)]`, 0 `.expect()`/`.unwrap()` in `src/`, 24 Rust tests (10,661 golden cases byte-exact) |
| `crates/pcalc-api` | `1.0.0` | Verified locally + CI | `#![forbid(unsafe_code)]`, 24 closed ops, pre-parse byte caps, `float_roundtrip`, incremental `history.validate_entry`, 9 Rust tests |
| `crates/pcalc-wasm` | `1.0.0` | Verified locally + CI | Raw ABI (`pc_abi`/`pc_in`/`pc_call`/`pc_out`), `--max-memory=67108864`, `401,397` B (<= 1.5 MB), deterministic double-build SHA-256 `d580c61ca7ac16202368e5ffcf25099ca561bd3ebb303f128b97564b472704c2`, 2 Rust tests |
| `crates/pcalc-store` | `1.0.0` | Verified locally + CI | `#![forbid(unsafe_code)]`, Windows + Linux atomic `DocStore`, `docs.lock`, symlink refusal, `schemaVersion`-first, FI-05/FI-13, `notes/`, 10 Rust tests |
| `src-tauri` | `1.0.0` | Verified locally + CI | `com.portablecalculator.tool`, `permissions: []`, `connect-src 'none'`, `frontendDist: "../target/web"`, `bundle.targets: "all"`, 2 Rust tests, real `--smoke-test` verified locally + Ubuntu Xvfb CI + Windows CI (`SMOKE_TEST_OK portable-calc-smoke-test app=1.0.0 date=365d pct=20.00%`) |
| `web/` & Dual Bundles | `1.0.0` | Verified locally + CI | Faithful Dark-Terminal UI (6 Date + 8 Percentage cards), Dedicated Web Worker WASM host + No-WASM rescue view, `target/web/` (22 assets, cache `pcalc-20b527c32dd6`), `target/web-single/portable-calculator-tool.html` (`785,695` B, SHA-256 CSP, `default-src 'none'`, `connect-src 'none'`) |
| Workflows (`ci`, `release`, `pages`) | `1.0.0` | Verified locally + CI | All `uses:` entries 40-char SHA-pinned; `persist-credentials: false`; least-privilege `permissions` per job |

## CI Evidence

- **M1:** `https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/46270534224` on `52245aa` — **SUCCESS**.
- **M2-A:** `https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/46292145492` (`f43e46c`) & `46292573648` (`941747b`) — **SUCCESS**.
- **M2-B (`v1.0.0`):** `https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/46293946269` on `4d0c55a452fe3b0eb9311e9c2ceb19c71b542cd2` — **SUCCESS** (`Rust, WASM Determinism, Web UI, Smoke & Hygiene (Ubuntu)` job `141443563783` in 2m6s with Xvfb `--smoke-test` + `Rust Tests, WASM Parity, Web UI, Smoke & Hygiene (Windows)` job `141443564034` in 4m7s with Windows `--smoke-test`).

## Acceptance Posture

- **Engineering verification:** M0, M1, and M2-A independently verified PASS (`@verifier` + `@coordinator`). M2-B (`v1.0.0` prep) passed all 16 local gates + 40-char SHA-pin audit + Ubuntu Xvfb & Windows smoke CI (`46293946269`); handed off to `@verifier` for final pre-release audit.
- **Owner acceptance:** Pending explicit decision from CipherVaults owners.
