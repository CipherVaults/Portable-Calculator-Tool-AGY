# Current State — Portable Calculator Tool (Antigravity Edition)

**Last updated:** 2026-11-30
**PBS Version:** AI PBS v1.1
**Repository:** `https://github.com/CipherVaults/Portable-Calculator-Tool-AGY` (public)

## Current Authority

- **Completed bounded scope:** **M0 (`v0.1.0-dev`)**, **M1 (Unified Rust Engine, Raw-ABI WASM & Atomic Store)**, **M2-A/M2-B (`v1.0.0`, `main` = `f885877`)**, **M3 (`v1.1.0`, `main` = `29152b5`)**, **M4-A/M4-B (`v1.2.0`, `main` = `6acc696`, tagged `v1.2.0`)**, and **M5 (`v1.3.0` — Programmer Mode `QWORD`/`DWORD`/`WORD`/`BYTE` + 12 NIST SP 811 / SI Brochure / IEC 80000-13 Unit Converters + JS `BigInt` & NIST Oracle + 6-Tab Dark-Terminal UI + Real Windows `.exe` Visual QA)** on branch `dev`.
- **Out of scope:** Modifying sibling repositories, directly pushing to `main`, creating release tags, or deploying Pages without coordinator promotion.

## Branch & Repository Identity

| Branch | Verified SHA | Remote (`origin`) | Notes |
|---|---|---|---|
| `main` | `6acc696` | Matches `origin/main` | `v1.2.0` release (PR #3 merged from `dev`, tag `v1.2.0` pushed) |
| `dev` (M0–M4-B) | `6acc696` | Merged into `main` | Full `v1.0.0` → `v1.1.0` → `v1.2.0` release chain |
| `dev` (M5) | Active on `dev` | Pushed on `origin/dev` | `v1.3.0` — `calc-core::prog` (64/32/16/8-bit masked two's-complement, non-wrapping shifts, rotates & carry flag, 64-bit bit-toggle), `units-core` `1.0.0` (12 NIST SP 811 / SI / IEC categories), 34 closed `pcalc-api` ops, JS `BigInt` + NIST oracle (`check-prog-units-oracle.mjs`), 6-tab UI, 17 web/phone/Mini + 7 real Windows `.exe` visual QA captures |

## Verified Component Status

| Component | Version | Status | Verified Evidence |
|---|---|---|---|
| `crates/calc-num` | `1.0.0` | Verified locally + CI | `#![forbid(unsafe_code)]`, serde-only, 0 panics in `src/`, 0 `f32`/`f64`, 34-digit half-even decimal (`±9999`), 4 Rust tests + 729 Python 60-digit oracle checks |
| `crates/calc-core` | `1.0.0` | Verified locally + CI | `#![forbid(unsafe_code)]`, 0 panics in `src/`, Standard + Scientific + **Programmer (`prog` module: QWORD/DWORD/WORD/BYTE, HEX/DEC/OCT/BIN, safe `INT_MIN/-1`, non-wrapping shifts, `ROL`/`ROR`/`RoL_C`/`RoR_C` + 1-bit carry, 64-bit bit-toggle)**, 6 Rust tests + 423 JS `BigInt` oracle checks |
| `crates/units-core` | `1.0.0` | Verified locally + CI | `#![forbid(unsafe_code)]`, `calc-num` + `serde` only, 0 panics in `src/`, **12 NIST SP 811 / SI Brochure / IEC 80000-13 categories** (exact rational & affine temperature conversions, `A → SI base → B` trace, all-units strip), 3 Rust tests + 524 NIST SP 811 & `A→B→A` round-trip oracle checks |
| `crates/date-core` | `1.0.0` | Verified locally + CI | `#![forbid(unsafe_code)]`, serde-only, 104 Rust tests + `gen_golden --check` (13,965 cases byte-exact) |
| `crates/percent-core` | `2.3.0` | Verified locally + CI | `#![forbid(unsafe_code)]`, 0 `.expect()`/`.unwrap()` in `src/`, 24 Rust tests (10,661 golden cases byte-exact) |
| `crates/pcalc-api` | `1.3.0` | Verified locally + CI | `#![forbid(unsafe_code)]`, 34 closed ops (incl. `prog.press`, `prog.eval`, `prog.toggle_bit`, `units.catalog`, `units.convert`), pre-parse byte caps, `float_roundtrip`, `#[serde(deny_unknown_fields)]`, 12 Rust tests |
| `crates/pcalc-wasm` | `1.3.0` | Verified locally + CI | Raw ABI (`pc_abi`/`pc_in`/`pc_call`/`pc_out`), `--max-memory=67108864`, 779,493 B <= 1.5 MB, deterministic double-build SHA-256 verified, 24,684 goldens × 3 TZs + 270,000 random native=WASM parity |
| `crates/pcalc-store` | `1.3.0` | Verified locally + CI | `#![forbid(unsafe_code)]`, Windows + Linux atomic `DocStore`, `docs.lock`, symlink refusal, `schemaVersion`-first, FI-05/FI-13, `notes/`, 10 Rust tests |
| `src-tauri` | `1.3.0` | Verified locally + CI | `com.portablecalculator.tool`, `permissions: []`, `connect-src 'none'`, `--mini`, `--view=standard|scientific|programmer|units|date|percent`, `tauri-plugin-single-instance`, Windows `appkey.rs`, `--smoke-test` verified (`app=1.3.0 ... prog=-1 units=212F i18n=clean`) |
| `web/` & Dual Bundles | `1.3.0` | Verified locally + CI | Zero-fetch static `web/src/i18n-en.js` (380 keys), 6 mode tabs (`1`–`6` / `Alt+1`–`Alt+6`) + Mini Pop-Out, Programmer + 64-bit toggle keypad, 12-category Units workbench, 69 WCAG AA >= 4.5:1 token pairs, 0 DOM sinks / `.style` writes / `@keyframes`, 17 web/phone/Mini + 7 real Windows `.exe` visual QA PNGs |
| `scripts/safety-eval.mjs` | `1.3.0` | Verified locally + CI | 2,200-row 4x-CPU latency median=17.7ms / max=25.8ms (< 50ms target), two-store Undo, newer-schema read-only guard, corrupt backup/recovery, CSV formula defense, 6 MiB note guard, 4 mutant proofs |

## Acceptance Posture

- **Engineering verification:** M5 (`v1.3.0`) passed all local Rust, WASM, JS `BigInt` + NIST SP 811 oracle, 60-digit Python oracle, 270k native=WASM parity, web/i18n/CSP, browser-boot (incl. `connect-src 'none'` zero-raw-key gate across all 6 tabs), safety-eval, 17-shot web/phone/Mini visual QA, and 7-shot real Windows release `.exe` visual QA + `--smoke-test`; pushing `dev` for Ubuntu + Windows CI and handing off to `@verifier`.
- **Owner acceptance:** Pending `@verifier` sign-off and coordinator PR promotion to `main` + `v1.3.0` tag.
