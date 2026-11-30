# Continuation State — Portable Calculator Tool (Antigravity Edition)

**Last updated:** 2026-11-30
**Status:** M0–M5 (`v1.0.0` → `v1.3.0` on `main` = `f31605e`) and **M6 (`v1.4.0` — Interactive Graphing Calculator: pure-Rust `libm`-only `graph-core` bytecode engine, Canvas 2D zoom/pan/trace, Table of Values, offline SVG/PNG export, 7-Tab Dark-Terminal UI, analytic discontinuity/pole/root/intersection/perf oracle & Real Windows `.exe` Visual QA)** implemented and verified locally on `dev`.

## Next Work (Release Promotion `v1.4.0`)

1. Independent `@verifier` sign-off on M6 (`dev`):
   - Rust fmt/clippy (native + `wasm32` incl. `graph-core`), workspace tests, WASM double-build determinism (884,878 B <= 1.5 MB) & 275k parity (`check-wasm.mjs`).
   - Oracles: `node scripts/check-graph-oracle.mjs` (68 analytic discontinuity/pole/domain/root/intersection/trace/table checks + `libm`-only purity + 4-fn × 1200px WASM median `2.72 ms <= 16 ms` & native IPC median `1.67 ms <= 50 ms`), `node scripts/check-prog-units-oracle.mjs` (423 + 524 checks), `python scripts/check-calc-oracle.py` (729 checks).
   - `check-web.mjs` (93 WCAG AA token pairs, 0 DOM sinks/`.style`/`@keyframes`), `check-i18n.mjs` (419 keys, zero-fetch `i18n-en.js` sync), `check-unsafe.mjs` (incl. `graph-core`), `check-unicode.mjs`, `check-versions.mjs` (`app=1.4.0`, 6 decoupled engine crates).
   - `browser-boot.mjs` (all 7 tabs + `connect-src 'none'` zero-raw-key gate), `safety-eval.mjs`, dual-OS Ubuntu + Windows CI GREEN.
   - Visual inspection of the 8 real Windows release `.exe` PNGs (incl. `desktop-exe-graphing.png`) + 19 web/phone/Mini PNGs (incl. `desktop-graphing-1280x800.png`, `phone-graphing-390x844.png`, `desktop-shortcuts-modal-1280x800.png`).
2. Coordinator promotes `dev` → `main` via verified PR and tags `v1.4.0`.

## Do Not Repeat (Inherited & Local Guardrails)

- Never push directly to `main`; promote `dev` → `main` via verified PR.
- Never use stdlib `f64` transcendental methods in `crates/graph-core`; always use `libm::*` exclusively so native x86_64/arm64 and `wasm32-unknown-unknown` remain 100% bit-identical.
- Never fetch i18n JSON at runtime — `src-tauri/tauri.conf.json` enforces `connect-src 'none'`; always keep `web/src/i18n-en.js` synced from `web/i18n/en.json` via `scripts/build-web.mjs`.
- Serialize all 64-bit QWORD integer state in `ProgState` as strings (never JSON numbers, which lose bits above `2^53 - 1` in JS).
- Never build shippable `engine.wasm` with bare `cargo build`; always use `scripts/build-wasm.mjs`.
- Always run `node scripts/build-web.mjs` before `cargo clippy --workspace` / `cargo test --workspace` / Tauri builds (`frontendDist: "../target/web"`).
- Always pin every GitHub Action in `.github/workflows/*.yml` to a verified 40-char commit SHA.
- Always run Cargo/Tauri commands in PowerShell on Windows (never Git Bash).
