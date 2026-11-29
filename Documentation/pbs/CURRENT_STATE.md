# Current State — Portable Calculator Tool (Antigravity Edition)

**Last updated:** 2026-11-29
**PBS Version:** AI PBS v1.1
**Repository:** `https://github.com/CipherVaults/Portable-Calculator-Tool-AGY` (public)

## Current Authority

- **Completed bounded scope:** **M0 (`v0.1.0-dev` Bootstrap)**, **M1 (Unified Rust Engine, Raw-ABI WASM & Atomic Store)**, **M2-A (Faithful Dark-Terminal UI, 6 Date + 8 Percentage Cards, Web Worker WASM Host, Dual PWA/Single-File Build, Visual QA & Tauri Wiring)**, **M2-B (`v1.0.0` Release — merged to `main` at `f885877`, tagged `v1.0.0`)**, **M3 (`v1.1.0` Release — merged to `main` at `29152b5`, tagged `v1.1.0`)**, and **M4-A (`v1.2.0` Pure-Rust Engine Slice: `calc-num` 34-digit Decimal + `calc-core` Standard & Scientific + `pcalc-api`/`pcalc-wasm` Parity + 60-digit Oracle)** on branch `dev` (app version intentionally held at `1.1.0` until M4-B UI & Mini Pop-out).
- **Out of scope:** Modifying sibling repositories, directly pushing to `main`, creating release tags, or deploying Pages without coordinator promotion.

## Branch & Repository Identity

| Branch | Verified SHA | Remote (`origin`) | Notes |
|---|---|---|---|
| `main` | `29152b5` | Matches `origin/main` | `v1.1.0` release (PR #2 merged from `dev`, tag `v1.1.0` pushed) |
| `dev` (M0) | `e0216e946df16850001c58a2b6d8fcf08d9f5824` | Pushed on `origin/dev` | AI PBS v1.1 docs, hygiene scripts, SHA-pinned CI workflow |
| `dev` (M1) | `52245aace8a182b5535efd15d1c4dcd82599629b` | Pushed on `origin/dev` | Unified Rust engine, raw-ABI WASM, atomic `pcalc-store`, minimal `src-tauri`, `build-wasm`/`check-wasm` — CI `46270534224` GREEN, `@verifier` PASS |
| `dev` (M2-A) | `f43e46c415ba1f864f6a7a2c34f7e040c90b75cc` (`941747b` docs) | Pushed on `origin/dev` | Faithful Dark-Terminal UI, 6 Date + 8 Percentage cards, Web Worker WASM host, dual bundles, 7 visual QA PNGs — CI `46292145492` & `46292573648` GREEN, `@verifier` + `@coordinator` 10/10 visual PASS |
| `dev` (M2-B) | `4d0c55a452fe3b0eb9311e9c2ceb19c71b542cd2` | Merged into `main` (`f885877`) | `v1.0.0` release — CI `46293946269` GREEN, `@verifier` PASS, PR #1 merged |
| `dev` (M3) | `37812a0` | Merged into `main` (`29152b5`) | `v1.1.0` release — Incremental IDB History, Shared Notes, Upgraded Countdowns + 8 AA marks, Show Working, Field Errors, `±`, Shortcuts, `safety-eval.mjs`, PR #2 merged |
| `dev` (M4-A) | Active on `dev` | Pending push/CI | `calc-num` `1.0.0` (34-digit decimal + 63-digit transcendentals), `calc-core` `1.0.0` (Standard + Scientific + 20-slot memory), 29 `pcalc-api` ops, `check-calc-oracle.py` (729 checks), `check-wasm.mjs` (24,668 goldens × 3 TZs + 250k random) |

## Verified Component Status

| Component | Version | Status | Verified Evidence |
|---|---|---|---|
| `crates/calc-num` | `1.0.0` | Verified locally | `#![forbid(unsafe_code)]`, serde-only, 0 panics in `src/`, 0 `f32`/`f64`, 34-digit half-even decimal (`±9999`), 63-digit transcendentals + 108-digit radian reduction, exact Deg/Grad trig, 4 Rust tests + 729 Python 60-digit oracle checks |
| `crates/calc-core` | `1.0.0` | Verified locally | `#![forbid(unsafe_code)]`, 0 panics in `src/`, Standard (Windows `%`, immediate exec, repeat `=`, unary, 20-slot memory) + Scientific (precedence, implicit mul, `^`, depth cap 64, span errors, steps, keypad reducer), 3 Rust tests |
| `crates/date-core` | `1.0.0` | Verified locally + CI | `#![forbid(unsafe_code)]`, serde-only, 104 Rust tests + `gen_golden --check` (13,965 cases byte-exact) |
| `crates/percent-core` | `2.3.0` | Verified locally + CI | `#![forbid(unsafe_code)]`, 0 `.expect()`/`.unwrap()` in `src/`, 24 Rust tests (10,661 golden cases byte-exact) |
| `crates/pcalc-api` | `1.1.0` | Verified locally | `#![forbid(unsafe_code)]`, 29 closed ops (9 date + 8 percent + 5 calc + 6 store + 1 meta), pre-parse byte caps, `float_roundtrip`, span errors, 11 Rust tests |
| `crates/pcalc-wasm` | `1.1.0` | Verified locally | Raw ABI (`pc_abi`/`pc_in`/`pc_call`/`pc_out`), `--max-memory=67108864`, 660,445 B <= 1.5 MB, deterministic double-build SHA-256 verified, 2 Rust tests, 24,668 goldens × 3 TZs + 250,000 random native=WASM parity |
| `crates/pcalc-store` | `1.1.0` | Verified locally + CI | `#![forbid(unsafe_code)]`, Windows + Linux atomic `DocStore`, `docs.lock`, symlink refusal, `schemaVersion`-first, FI-05/FI-13, `notes/`, 10 Rust tests |
| `src-tauri` | `1.1.0` | Verified locally + CI | `com.portablecalculator.tool`, `permissions: []`, `connect-src 'none'`, `frontendDist: "../target/web"`, `bundle.targets: "all"`, 2 Rust tests, `--smoke-test` verified (`app=1.1.0`) |
| `web/` & Dual Bundles | `1.1.0` | Verified locally + CI | Faithful Dark-Terminal UI, incremental IDB v2 (`history_entries` + `notes` + `backups`), 2,200-row 4x-CPU latency < 50ms, 69 WCAG AA >= 4.5:1 token pairs, 0 DOM sinks, 0 `.style` writes, 0 `@keyframes`, 9 visual QA PNGs |
| `scripts/safety-eval.mjs` | `1.1.0` | Verified locally + CI | 2,200-row 4x-CPU latency benchmark, two-store Undo, newer-schema read-only guard, corrupt backup/recovery, CSV formula-injection defense, 6 MiB note guard, 4 mutant proofs |
| Workflows (`ci`, `release`, `pages`) | `1.1.0` | Verified locally + CI | All `uses:` entries 40-char SHA-pinned; `persist-credentials: false`; `safety-eval.mjs --ci` on Ubuntu + Windows |

## CI Evidence

- **M1:** `https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/46270534224` on `52245aa` — **SUCCESS**.
- **M2-A:** `https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/46292145492` (`f43e46c`) & `46292573648` (`941747b`) — **SUCCESS**.
- **M2-B (`v1.0.0`):** `https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/46293946269` on `4d0c55a452fe3b0eb9311e9c2ceb19c71b542cd2` — **SUCCESS** (`Rust, WASM Determinism, Web UI, Smoke & Hygiene (Ubuntu)` job `141443563783` in 2m6s with Xvfb `--smoke-test` + `Rust Tests, WASM Parity, Web UI, Smoke & Hygiene (Windows)` job `141443564034` in 4m7s with Windows `--smoke-test`).

## Acceptance Posture

- **Engineering verification:** M0, M1, and M2-A independently verified PASS (`@verifier` + `@coordinator`). M2-B (`v1.0.0` prep) passed all 16 local gates + 40-char SHA-pin audit + Ubuntu Xvfb & Windows smoke CI (`46293946269`); handed off to `@verifier` for final pre-release audit.
- **Owner acceptance:** Pending explicit decision from CipherVaults owners.
