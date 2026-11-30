# Continuation State — Portable Calculator Tool (Antigravity Edition)

**Last updated:** 2026-11-30
**Status:** M0–M4-B (`v1.0.0`, `v1.1.0`, `v1.2.0` on `main` = `6acc696`) and **M5 (`v1.3.0` — Programmer Mode `QWORD`/`DWORD`/`WORD`/`BYTE` + 12 NIST SP 811 Unit Converters + JS `BigInt`/NIST Oracle + 6-Tab Dark-Terminal UI + Real Windows `.exe` Visual QA)** implemented and verified locally on `dev`.

## Next Work (Release Promotion `v1.3.0`)

1. Independent `@verifier` sign-off on M5 (`dev`):
   - Rust fmt/clippy (native + `wasm32` incl. `units-core`), workspace tests, WASM double-build determinism (779,493 B <= 1.5 MB) & 270k parity (`check-wasm.mjs`).
   - Oracles: `node scripts/check-prog-units-oracle.mjs` (423 JS `BigInt` Programmer + 524 NIST SP 811 / round-trip checks) & `python scripts/check-calc-oracle.py` (729 checks).
   - `check-web.mjs`, `check-i18n.mjs` (380 keys, zero-fetch `i18n-en.js` sync), `check-unsafe.mjs` (incl. `units-core`), `check-unicode.mjs`, `check-versions.mjs` (`app=1.3.0`, 5 decoupled engine crates).
   - `browser-boot.mjs` (all 6 tabs + `connect-src 'none'` zero-raw-key gate), `safety-eval.mjs`, dual-OS Ubuntu + Windows CI GREEN.
   - Visual inspection of the 7 real Windows release `.exe` PNGs (incl. `desktop-exe-programmer.png`, `desktop-exe-units.png`) + 17 web/phone/Mini PNGs (incl. `desktop-programmer-1280x800.png`, `desktop-units-1280x800.png`, `phone-programmer-390x844.png`, `phone-units-390x844.png`).
2. Coordinator promotes `dev` → `main` via verified PR and tags `v1.3.0`.

## Do Not Repeat (Inherited & Local Guardrails)

- Never push directly to `main`; promote `dev` → `main` via verified PR.
- Never fetch i18n JSON at runtime — `src-tauri/tauri.conf.json` enforces `connect-src 'none'`; always keep `web/src/i18n-en.js` synced from `web/i18n/en.json` via `scripts/build-web.mjs`.
- Serialize all 64-bit QWORD integer state in `ProgState` as strings (never JSON numbers, which lose bits above `2^53 - 1` in JS).
- Never build shippable `engine.wasm` with bare `cargo build`; always use `scripts/build-wasm.mjs`.
- Always run `node scripts/build-web.mjs` before `cargo clippy --workspace` / `cargo test --workspace` / Tauri builds (`frontendDist: "../target/web"`).
- Always pin every GitHub Action in `.github/workflows/*.yml` to a verified 40-char commit SHA.
- Always run Cargo/Tauri commands in PowerShell on Windows (never Git Bash).
