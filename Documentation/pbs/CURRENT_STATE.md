# Current State — Portable Calculator Tool (Antigravity Edition)

**Last updated:** 2026-11-30
**PBS Version:** AI PBS v1.1
**Repository:** `https://github.com/CipherVaults/Portable-Calculator-Tool-AGY` (public)

## Current Authority

- **Completed bounded scope:** **M0 (`v0.1.0-dev`)**, **M1 (Unified Rust Engine, Raw-ABI WASM & Atomic Store)**, **M2-A/M2-B (`v1.0.0`, `main` = `f885877`)**, **M3 (`v1.1.0`, `main` = `29152b5`)**, **M4-A/M4-B (`v1.2.0`, `main` = `6acc696`, tagged `v1.2.0`)**, **M5 (`v1.3.0`, `main` = `f31605e`, tagged `v1.3.0`)**, and **M6 (`v1.4.0` — Interactive Graphing Calculator: pure-Rust `libm`-only `graph-core` bytecode engine, Canvas 2D zoom/pan/trace, Table of Values, offline SVG/PNG export, analytic discontinuity/pole/root/intersection/perf oracle, 7-Tab Dark-Terminal UI & Real Windows `.exe` Visual QA)** on branch `dev`.
- **Out of scope:** Modifying sibling repositories, directly pushing to `main`, creating release tags, or deploying Pages without coordinator promotion.

## Branch & Repository Identity

| Branch | Verified SHA | Remote (`origin`) | Notes |
|---|---|---|---|
| `main` | `f31605e` | Matches `origin/main` | `v1.3.0` release (PR #4 merged from `dev`, tag `v1.3.0` pushed) |
| `dev` (M0–M5) | `f31605e` | Merged into `main` | Full `v1.0.0` → `v1.1.0` → `v1.2.0` → `v1.3.0` release chain |
| `dev` (M6) | Active on `dev` | Pushed on `origin/dev` | `v1.4.0` — `graph-core` `1.0.0` (`#![forbid(unsafe_code)]`, `libm`-only bit-identical native=WASM, up to 6 `y=f(x)` functions, pole/discontinuity/domain splitting, roots/y-intercepts/pair intersections, trace + `dy/dx`, Table of Values), 37 closed `pcalc-api` ops, `check-graph-oracle.mjs` (68 checks + 4-fn × 1200px WASM median `2.72 ms <= 16 ms`), 7-tab UI, 19 web/phone/Mini + 8 real Windows `.exe` visual QA captures |

## Verified Component Status

| Component | Version | Status | Verified Evidence |
|---|---|---|---|
| `crates/calc-num` | `1.0.0` | Verified locally + CI | `#![forbid(unsafe_code)]`, serde-only, 0 panics in `src/`, 0 `f32`/`f64`, 34-digit half-even decimal (`±9999`), 4 Rust tests + 729 Python 60-digit oracle checks |
| `crates/calc-core` | `1.0.0` | Verified locally + CI | `#![forbid(unsafe_code)]`, 0 panics in `src/`, Standard + Scientific + Programmer (`prog` module: QWORD/DWORD/WORD/BYTE, HEX/DEC/OCT/BIN, safe `INT_MIN/-1`, non-wrapping shifts, `ROL`/`ROR`/`RoL_C`/`RoR_C` + 1-bit carry, 64-bit bit-toggle), 6 Rust tests + 423 JS `BigInt` oracle checks |
| `crates/units-core` | `1.0.0` | Verified locally + CI | `#![forbid(unsafe_code)]`, `calc-num` + `serde` only, 0 panics in `src/`, 12 NIST SP 811 / SI Brochure / IEC 80000-13 categories, 3 Rust tests + 524 NIST SP 811 & `A→B→A` round-trip oracle checks |
| `crates/graph-core` | `1.0.0` | Verified locally + CI | `#![forbid(unsafe_code)]`, `libm` + `serde` only, 0 panics in `src/`, 0 stdlib float transcendentals, stack bytecode compiler (up to 6 `y=f(x)` curves, implicit mul, `Rad`/`Deg`/`Grad`, bounded bytes/tokens/depth/ops), pole/jump/domain splitting, roots/y-intercept/intersections, trace `dy/dx`, Table of Values (`<= 200` rows), 5 Rust tests + 68 analytic oracle checks (`4-fn × 1200px` WASM median `2.72 ms <= 16 ms`, native IPC median `1.67 ms <= 50 ms`) |
| `crates/date-core` | `1.0.0` | Verified locally + CI | `#![forbid(unsafe_code)]`, serde-only, 104 Rust tests + `gen_golden --check` (13,965 cases byte-exact) |
| `crates/percent-core` | `2.3.0` | Verified locally + CI | `#![forbid(unsafe_code)]`, 0 `.expect()`/`.unwrap()` in `src/`, 24 Rust tests (10,661 golden cases byte-exact) |
| `crates/pcalc-api` | `1.4.0` | Verified locally + CI | `#![forbid(unsafe_code)]`, 37 closed ops (incl. `graph.sample`, `graph.trace`, `graph.table`), pre-parse byte caps, `float_roundtrip`, `#[serde(deny_unknown_fields)]`, 13 Rust tests |
| `crates/pcalc-wasm` | `1.4.0` | Verified locally + CI | Raw ABI (`pc_abi`/`pc_in`/`pc_call`/`pc_out`), `--max-memory=67108864`, 884,878 B <= 1.5 MB, deterministic double-build SHA-256 verified, 24,691 goldens × 3 TZs + 275,000 random native=WASM parity (incl. 5,000 `graph.*`) |
| `crates/pcalc-store` | `1.4.0` | Verified locally + CI | `#![forbid(unsafe_code)]`, Windows + Linux atomic `DocStore`, `docs.lock`, symlink refusal, `schemaVersion`-first, FI-05/FI-13, `notes/`, 10 Rust tests |
| `src-tauri` | `1.4.0` | Verified locally + CI | `com.portablecalculator.tool`, `permissions: []`, `connect-src 'none'`, `--mini`, `--view=standard|scientific|programmer|units|graphing|date|percent`, `tauri-plugin-single-instance`, Windows `appkey.rs`, `--smoke-test` verified (`app=1.4.0 ... graph=2r i18n=clean`) |
| `web/` & Dual Bundles | `1.4.0` | Verified locally + CI | Zero-fetch static `web/src/i18n-en.js` (419 keys), 7 mode tabs (`1`–`7` / `Alt+1`–`Alt+7`, zero-overflow mobile grid) + Mini Pop-Out, Interactive Canvas 2D Graphing Calculator (6 WCAG AA curve tokens, affine zoom/pan + 120ms settle, trace cursor, offline SVG/PNG export, semantic Table of Values + formula-safe CSV), 93 WCAG AA >= 4.5:1 token pairs, 0 DOM sinks / `.style` writes / `@keyframes`, 19 web/phone/Mini + 8 real Windows `.exe` visual QA PNGs |
| `scripts/safety-eval.mjs` | `1.4.0` | Verified locally + CI | 2,200-row 4x-CPU latency median=25.8ms / max=43.9ms (< 50ms target), two-store Undo, newer-schema read-only guard, corrupt backup/recovery, CSV formula defense, 6 MiB note guard, 4 mutant proofs |

## Acceptance Posture

- **Engineering verification:** M6 (`v1.4.0`) passed all local Rust, WASM, graphing analytic/perf oracle, JS `BigInt` + NIST SP 811 oracle, 60-digit Python oracle, 275k native=WASM parity, web/i18n/CSP, browser-boot (incl. `connect-src 'none'` zero-raw-key gate across all 7 tabs), safety-eval, 19-shot web/phone/Mini visual QA, and 8-shot real Windows release `.exe` visual QA + `--smoke-test`; pushing `dev` for Ubuntu + Windows CI and handing off to `@verifier`.
- **Owner acceptance:** Pending `@verifier` sign-off and coordinator PR promotion to `main` + `v1.4.0` tag.
