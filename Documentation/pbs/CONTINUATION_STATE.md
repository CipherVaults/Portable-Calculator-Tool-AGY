# Continuation State — Portable Calculator Tool (Antigravity Edition)

**Last updated:** 2026-11-30
**Status:** M0, M1, M2-A, M2-B (`v1.0.0`), M3 (`v1.1.0`, `main` = `29152b5`), M4-A (`cf584ed`), and **M4-B (`v1.2.0` — P0 Desktop Fixes, Custom Icon Set, Spacious Notebook UX, Standard & Scientific UI, Mini Pop-Out + Single-Instance + Windows AppKey 18, and Real Windows `.exe` Visual QA)** implemented and verified locally on `dev`.

## Next Work (Release Promotion `v1.2.0`)

1. Independent `@verifier` sign-off on M4-B (`dev`):
   - Rust fmt/clippy/tests (including `appkey::tests::appkey_temp_subkey_round_trip_and_restore`), WASM double-build determinism & 250k parity, 60-digit Python oracle.
   - `check-web.mjs`, `check-i18n.mjs` (zero-fetch `i18n-en.js` sync), `check-unsafe.mjs`, `check-unicode.mjs`, `check-versions.mjs` (`app=1.2.0`).
   - `browser-boot.mjs` (including Desktop `connect-src 'none'` zero-raw-key gate), `safety-eval.mjs`, dual-OS Ubuntu + Windows CI GREEN.
   - Visual inspection of the 5 real Windows release `.exe` PNGs (`target/visual-qa/desktop-exe-*.png`) + 13 web/phone/Mini PNGs.
2. Coordinator promotes `dev` → `main` via verified PR and tags `v1.2.0`.

## Do Not Repeat (Inherited & Local Guardrails)

- Never push directly to `main`; promote `dev` → `main` via verified PR.
- Never fetch i18n JSON at runtime — `src-tauri/tauri.conf.json` enforces `connect-src 'none'`; always keep `web/src/i18n-en.js` synced from `web/i18n/en.json` via `scripts/build-web.mjs`.
- Never build shippable `engine.wasm` with bare `cargo build`; always use `scripts/build-wasm.mjs`.
- Always run `node scripts/build-web.mjs` before `cargo clippy --workspace` / `cargo test --workspace` / Tauri builds (`frontendDist: "../target/web"`).
- Always pin every GitHub Action in `.github/workflows/*.yml` to a verified 40-char commit SHA.
- Always run Cargo/Tauri commands in PowerShell on Windows (never Git Bash).
