# Current State — Portable Calculator Tool (Antigravity Edition)

**Last updated:** 2026-11-29
**PBS Version:** AI PBS v1.1
**Repository:** `https://github.com/CipherVaults/Portable-Calculator-Tool-AGY` (public)

## Current Authority

- **Completed bounded scope:** **M0 (`v0.1.0-dev` Bootstrap)**, **M1 (Unified Rust Engine, Raw-ABI WASM & Atomic Store)**, and **M2-A (Faithful Dark-Terminal UI, 6 Date Cards + 8 Percentage Cards, Web Worker WASM Host, Dual PWA/Single-File Build, Visual QA & Tauri Wiring)** on branch `dev` (M2-A handed off for independent `@verifier` audit + visual inspection).
- **Out of scope:** Modifying sibling repositories, merging `dev` into `main`, creating release tags, or enabling GitHub Pages.

## Branch & Repository Identity

| Branch | Verified SHA | Remote (`origin`) | Notes |
|---|---|---|---|
| `main` | `3882e61ed6e63a7d132c4edd6653703cb201b67e` | Matches `origin/main` | Workflow-free root (`README.md`, `LICENSE`, `.gitignore`, `.gitattributes`); zero `.github/workflows/` |
| `dev` (M0) | `e0216e946df16850001c58a2b6d8fcf08d9f5824` | Pushed on `origin/dev` | AI PBS v1.1 docs, hygiene scripts, SHA-pinned CI workflow |
| `dev` (M1) | `52245aace8a182b5535efd15d1c4dcd82599629b` | Pushed on `origin/dev` | Unified Rust engine, raw-ABI WASM, atomic `pcalc-store`, minimal `src-tauri`, `build-wasm`/`check-wasm` — CI run `46270534224` GREEN |
| `dev` (M2-A WIP) | `107bc39118bb54ef9d193bf9d8af16017a8c4655` | Pushed on `origin/dev` | Pre-quota checkpoint of faithful Dark-Terminal UI, logical/role-tokenized CSS, 6 Date + 8 Percentage cards, Web Worker WASM host, i18n, PWA manifest & SW template |
| `dev` (M2-A Impl) | `f43e46c415ba1f864f6a7a2c34f7e040c90b75cc` | Pushed on `origin/dev` | `scripts/{build-web,check-web,check-i18n,serve-web,browser-boot,visual-qa}.mjs`, inline `=` / tab-switch / mobile quick-nav polish, `tauri.conf.json` `frontendDist: "../target/web"`, updated Ubuntu+Windows CI — **CI run `46292145492` GREEN** |

## Verified Component Status

| Component | Version | Status | Verified Evidence |
|---|---|---|---|
| `crates/date-core` | `1.0.0` | Verified locally + CI | `#![forbid(unsafe_code)]`, serde-only, 104 Rust tests + `gen_golden --check` (13,965 cases byte-exact) |
| `crates/percent-core` | `2.3.0` | Verified locally + CI | `#![forbid(unsafe_code)]`, 0 `.expect()`/`.unwrap()` in `src/`, 24 Rust tests (10,661 golden cases byte-exact) |
| `crates/pcalc-api` | `0.1.0` | Verified locally + CI | `#![forbid(unsafe_code)]`, 24 closed ops, pre-parse byte caps, `float_roundtrip`, incremental `history.validate_entry`, 9 Rust tests |
| `crates/pcalc-wasm` | `0.1.0` | Verified locally + CI | Raw ABI (`pc_abi`/`pc_in`/`pc_call`/`pc_out`), `--max-memory=67108864`, `401,405` B (<= 1.5 MB), deterministic double-build SHA-256 `9436b5246b06cb1fc1b1cb33e943a390b9c0c195977d47c09ae351bdb6cca9e5`, 2 Rust tests |
| `crates/pcalc-store` | `0.1.0` | Verified locally + CI | `#![forbid(unsafe_code)]`, Windows + Linux atomic `DocStore`, `docs.lock`, symlink refusal, `schemaVersion`-first, FI-05/FI-13, `notes/`, 10 Rust tests |
| `src-tauri` | `0.1.0` | Verified locally + CI | `com.portablecalculator.tool`, `permissions: []`, `connect-src 'none'`, `frontendDist: "../target/web"`, 2 Rust tests, `--smoke-test` (`SMOKE_TEST_OK portable-calc-smoke-test app=0.1.0 date=365d pct=20.00%`) |
| `web/` & Dual Bundles | `0.1.0` | Verified locally + CI | Faithful Dark-Terminal UI (6 Date cards + 8 Percentage cards), Dedicated Web Worker WASM host + No-WASM rescue view, `target/web/` (22 assets, atomic SHA-256 `sw.js`), `target/web-single/portable-calculator-tool.html` (`785,707` B, exact SHA-256 CSP hashes, `default-src 'none'`, `connect-src 'none'`) |
| Web, Parity & Visual QA | — | Verified locally + CI | `check-wasm.mjs` (24,626 goldens × 3 TZs + 200k random + edges); `check-web.mjs` (11 JS + 5 CSS clean, 0 DOM sinks/`.style`/`@keyframes`/external URLs, role-token & logical CSS, 37 WCAG AA >= 4.5:1 token pairs, SHA-256 CSP verified); `check-i18n.mjs` (203 keys); `check-unsafe`/`check-unicode`/`check-versions` OK; `browser-boot.mjs` (served + `file://` + 0 overflow 360/390/440/1280px + no-WASM rescue); `visual-qa.mjs` (7 PNGs captured & visually inspected, Countdown mini calendar above fold `508..759px <= 800px`) |

## CI Evidence

- **M1 GitHub Actions Run:** `https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/46270534224` on `52245aace8a182b5535efd15d1c4dcd82599629b` — **completed / success**.
- **M2-A GitHub Actions Run:** `https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/46292145492` on `f43e46c415ba1f864f6a7a2c34f7e040c90b75cc` — **completed / success** (`Rust, WASM Determinism, Web UI & Hygiene (Ubuntu)` job `141437913746` + `Rust Tests, WASM Parity, Web UI & Hygiene (Windows)` job `141437913943`).

## Acceptance Posture

- **Engineering verification:** M0 + M1 + M2-A automated local suite (all 16 gates + 7 inspected visual QA PNGs) and dual-OS GitHub Actions CI passed; handed off to `@verifier` for independent verification and screenshot review.
- **Owner acceptance:** Pending explicit decision from CipherVaults owners.
