# Current State — Portable Calculator Tool (Antigravity Edition)

**Last updated:** 2026-11-30
**PBS Version:** AI PBS v1.1
**Repository:** `https://github.com/CipherVaults/Portable-Calculator-Tool-AGY` (public)

## Current Authority

- **Completed bounded scope:** **M0 (`v0.1.0-dev` Bootstrap)**, **M1 (Unified Rust Engine, Raw-ABI WASM & Atomic Store)**, **M2-A (Faithful Dark-Terminal UI, 6 Date + 8 Percentage Cards, Web Worker WASM Host, Dual PWA/Single-File Build, Visual QA & Tauri Wiring)**, **M2-B (`v1.0.0` Release — merged to `main` at `f885877`, tagged `v1.0.0`)**, **M3 (`v1.1.0` Release — merged to `main` at `29152b5`, tagged `v1.1.0`)**, **M4-A (`cf584ed` — Pure-Rust 34-digit `calc-num` + `calc-core` + `pcalc-api` + `pcalc-wasm` + 60-digit Oracle)**, and **M4-B (`v1.2.0` — P0 Desktop `connect-src 'none'` zero-fetch i18n fix, approved bespoke squircle icon set, spacious notebook desktop layout, tool-scoped History default, visible App Footer, Standard & Scientific 34-digit UI, Mini Pop-Out + single-instance + Windows AppKey 18, and real Windows `.exe` visual QA)** on branch `dev`.
- **Out of scope:** Modifying sibling repositories, directly pushing to `main`, creating release tags, or deploying Pages without coordinator promotion.

## Branch & Repository Identity

| Branch | Verified SHA | Remote (`origin`) | Notes |
|---|---|---|---|
| `main` | `29152b5` | Matches `origin/main` | `v1.1.0` release (PR #2 merged from `dev`, tag `v1.1.0` pushed) |
| `dev` (M0) | `e0216e946df16850001c58a2b6d8fcf08d9f5824` | Pushed on `origin/dev` | AI PBS v1.1 docs, hygiene scripts, SHA-pinned CI workflow |
| `dev` (M1) | `52245aace8a182b5535efd15d1c4dcd82599629b` | Pushed on `origin/dev` | Unified Rust engine, raw-ABI WASM, atomic `pcalc-store`, minimal `src-tauri`, `build-wasm`/`check-wasm` |
| `dev` (M2-A) | `f43e46c415ba1f864f6a7a2c34f7e040c90b75cc` | Pushed on `origin/dev` | Faithful Dark-Terminal UI, 6 Date + 8 Percentage cards, dual bundles |
| `dev` (M2-B) | `4d0c55a452fe3b0eb9311e9c2ceb19c71b542cd2` | Merged into `main` (`f885877`) | `v1.0.0` release |
| `dev` (M3) | `37812a0` | Merged into `main` (`29152b5`) | `v1.1.0` release — Incremental IDB History, Shared Notes, Upgraded Countdowns + 8 AA marks, Shortcuts, `safety-eval.mjs` |
| `dev` (M4-A) | `cf584ed` | Pushed on `origin/dev` | `calc-num` `1.0.0`, `calc-core` `1.0.0`, 29 `pcalc-api` ops, 60-digit oracle, 250k WASM parity — verified PASS |
| `dev` (M4-B) | Active on `dev` | Pending push/CI | `v1.2.0` — P0 zero-fetch i18n, custom icon set (`assets/icon-master.png` + `src-tauri/icons/*` + PWA), notebook sidebar rail, Countdown From→Target UX, tool-scoped History default, visible App Footer, Standard & Scientific UI, Mini Pop-Out + `single-instance` + Windows `AppKey 18`, 13 Web/Phone/Mini + 5 real Windows `.exe` visual QA PNGs |

## Verified Component Status

| Component | Version | Status | Verified Evidence |
|---|---|---|---|
| `crates/calc-num` | `1.0.0` | Verified locally + CI | `#![forbid(unsafe_code)]`, serde-only, 0 panics in `src/`, 0 `f32`/`f64`, 34-digit half-even decimal (`±9999`), 4 Rust tests + 729 Python 60-digit oracle checks |
| `crates/calc-core` | `1.0.0` | Verified locally + CI | `#![forbid(unsafe_code)]`, 0 panics in `src/`, Standard (Windows `%`, immediate exec, repeat `=`, unary, 20-slot memory) + Scientific (precedence, implicit mul, `^`, depth cap 64, span errors, steps, keypad reducer), 3 Rust tests |
| `crates/date-core` | `1.0.0` | Verified locally + CI | `#![forbid(unsafe_code)]`, serde-only, 104 Rust tests + `gen_golden --check` (13,965 cases byte-exact) |
| `crates/percent-core` | `2.3.0` | Verified locally + CI | `#![forbid(unsafe_code)]`, 0 `.expect()`/`.unwrap()` in `src/`, 24 Rust tests (10,661 golden cases byte-exact) |
| `crates/pcalc-api` | `1.2.0` | Verified locally | `#![forbid(unsafe_code)]`, 29 closed ops, pre-parse byte caps, `float_roundtrip`, span errors, 11 Rust tests |
| `crates/pcalc-wasm` | `1.2.0` | Verified locally | Raw ABI (`pc_abi`/`pc_in`/`pc_call`/`pc_out`), `--max-memory=67108864`, 660,445 B <= 1.5 MB, deterministic double-build SHA-256 verified, 24,668 goldens × 3 TZs + 250,000 random native=WASM parity |
| `crates/pcalc-store` | `1.2.0` | Verified locally | `#![forbid(unsafe_code)]`, Windows + Linux atomic `DocStore`, `docs.lock`, symlink refusal, `schemaVersion`-first, FI-05/FI-13, `notes/`, 10 Rust tests |
| `src-tauri` | `1.2.0` | Verified locally | `com.portablecalculator.tool`, `permissions: []`, `connect-src 'none'`, `--mini`, `--view=<tool>`, `open_mini_window`, `set_always_on_top`, `tauri-plugin-single-instance`, Windows `appkey.rs` (temp-subkey unit test PASS), custom icon set, `--smoke-test` verified (`app=1.2.0 ... i18n=clean`) |
| `web/` & Dual Bundles | `1.2.0` | Verified locally | Zero-fetch static `web/src/i18n-en.js`, 4 mode tabs + Mini Pop-Out, spacious 1320px notebook rail, tool-scoped History default, visible App Footer, 69 WCAG AA >= 4.5:1 token pairs, 0 DOM sinks, 0 `.style` writes, 0 `@keyframes`, 13 web/phone/Mini + 5 real Windows `.exe` visual QA PNGs |
| `scripts/safety-eval.mjs` | `1.2.0` | Verified locally | 2,200-row 4x-CPU latency median=19.3ms / max=44.9ms (< 50ms target), two-store Undo, newer-schema read-only guard, corrupt backup/recovery, CSV formula defense, 6 MiB note guard, 4 mutant proofs |

## Acceptance Posture

- **Engineering verification:** M4-B (`v1.2.0`) passed all local Rust, WASM, oracle, web/i18n/CSP, browser-boot (incl. `connect-src 'none'` zero-raw-key gate), safety-eval, 13-shot web/phone/Mini visual QA, and 5-shot real Windows release `.exe` visual QA + `--smoke-test`; pushing `dev` for Ubuntu + Windows CI and handing off to `@verifier`.
- **Owner acceptance:** Pending `@verifier` sign-off and coordinator PR promotion to `main` + `v1.2.0` tag.
