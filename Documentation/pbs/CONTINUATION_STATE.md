# Continuation State — Portable Calculator Tool (Antigravity Edition)

**Last updated:** 2026-11-29
**Status:** M0 + M1 + **M2-A (Faithful Dark-Terminal UI, 6 Date + 8 Percentage Cards, Web Worker WASM Host, Dual PWA/Single-File Build, Audits, CDP Boot & Visual QA, Tauri Wiring, Ubuntu+Windows CI)** complete and CI-green on `dev` (`f43e46c415ba1f864f6a7a2c34f7e040c90b75cc`, CI run `46292145492`); awaiting independent `@verifier` sign-off and visual inspection of the 7 captured screenshots in `target/visual-qa/`.

## Remaining Work Before Next Milestone Begins

1. Independent `@verifier` check of:
   - `main` (`3882e61ed6e63a7d132c4edd6653703cb201b67e`) matches `origin/main` with zero `.github/workflows/`.
   - `dev` matches `origin/dev` and GitHub Actions CI is green on Ubuntu + Windows.
   - Local re-execution of ALL M0/M1 + M2 gates (`cargo fmt`, native + wasm32 `clippy`, `cargo test --workspace --locked`, `gen_golden --check`, `build-wasm.mjs --check-twice`, `check-wasm.mjs`, `build-web.mjs`, `check-web.mjs`, `check-i18n.mjs`, `check-unsafe.mjs`, `check-unicode.mjs`, `check-versions.mjs`, Tauri `--smoke-test`, `browser-boot.mjs`, `visual-qa.mjs`).
   - Visual inspection of all 7 PNG screenshots in `target/visual-qa/` against the legacy gold-standard baselines (confirming zero regressions across all 10 visual contract rules).

## Exact Next Milestone After Verification

- **M2-B / M3:** Additional tokenized themes (`Daylight`, `Retro`) + Arabic/RTL i18n catalog (`ar.json`) + Standard/Scientific calculator cores as directed by the Roadmap and Coordinator.

## Do Not Repeat (Inherited & Local Guardrails)

- Never add `.github/workflows/` to `main` before the authorized M10 release PR.
- Never build shippable `engine.wasm` with bare `cargo build`; always use `scripts/build-wasm.mjs`.
- Always run `node scripts/build-web.mjs` before `cargo clippy --workspace` / `cargo test --workspace` / Tauri builds because `src-tauri/tauri.conf.json` points `frontendDist` to `../target/web`.
- Never embed raw invisible/BOM/bidi control characters in source files (`scripts/check-unicode.mjs`).
- Never introduce raw hex/rgba colors outside `web/styles/tokens.css`, physical directional CSS properties, `@keyframes`, `.style.*` writes, DOM sinks, or external URLs (`scripts/check-web.mjs`).
- Always run Cargo/Tauri commands in PowerShell on Windows (never Git Bash).
