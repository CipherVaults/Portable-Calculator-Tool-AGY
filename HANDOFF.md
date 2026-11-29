# Handoff Record — Portable Calculator Tool (Antigravity Edition)

**Repository:** `CipherVaults/Portable-Calculator-Tool-AGY` (public)
**Active branch:** `dev` (`main` is workflow-free PR base)
**PBS Method:** AI PBS v1.1
**Last updated:** 2026-11-29

## 1. Current Purpose & Authority

Build **Portable Calculator Tool (Antigravity Edition)** — an offline all-in-one calculator for Windows, Linux, and phone/web backed by a single pure Rust engine (`date-core`, `percent-core`, and planned `calc-num`, `calc-core`, `units-core`, `graph-core`), unified API (`pcalc-api`), raw-ABI WASM module (`pcalc-wasm`), hardened atomic document store (`pcalc-store`), Tauri v2 desktop shell (`src-tauri`), and faithful dark-terminal web/PWA UI (`web/`).

Current completed scope: **M0 (`v0.1.0-dev` Bootstrap)**, **M1 (Unified Rust Engine, Raw-ABI WASM & Atomic Store)**, and **M2-A (Faithful Dark-Terminal UI, 6 Date + 8 Percentage Cards, Web Worker WASM Host, Dual PWA/Single-File Build, Audits, CDP Visual QA & Tauri Wiring)** on `dev`.

## 2. Live State Summary

- **`main` branch:** Workflow-free root (`3882e61ed6e63a7d132c4edd6653703cb201b67e`, matches `origin/main`). Zero `.github/workflows/` on `main`.
- **`dev` branch:** Carries M0 + M1 + M2-A (`f43e46c415ba1f864f6a7a2c34f7e040c90b75cc`, CI run `46292145492` GREEN on Ubuntu + Windows) plus updated AI PBS v1.1 records.
- **Visual QA artifacts (local `target/visual-qa/`, untracked build output):** 7 crisp PNG screenshots captured and inspected against legacy gold-standard baselines (`desktop-date-countdown-1280x800.png`, `desktop-date-diff-1280x800.png`, `desktop-percent-change-1280x800.png`, `desktop-percent-tip-1280x800.png`, `phone-date-countdown-390x844.png`, `phone-percent-change-390x844.png`, `phone-percent-change-360x780.png`).
- See [Current State](Documentation/pbs/CURRENT_STATE.md) and [Execution & Coding Ledger](Documentation/pbs/EXECUTION_AND_CODING_LEDGER.md) for exact verified commit SHAs, test counts, WASM sizes, and CI run links.

## 3. Exact Next Steps

1. Independent `@verifier` verification of M2-A (re-run M0/M1 + M2 gates and visually inspect all 7 PNG screenshots in `target/visual-qa/` against the legacy baselines).
2. Proceed to subsequent milestones (`Daylight`/`Retro` skins, Arabic/RTL i18n, and additional calculator engines) upon coordinator authorization.

## 4. Continuity & Guardrails

- Do not modify sibling repositories (`Date-Calculator-Tool`, `Percentage-Calculator-Tool`) from this workspace.
- Do not add `.github/workflows/` directly to `main` outside an approved release PR.
- Never write local paths, personal emails, or credentials into tracked files.
- Always run `node scripts/build-wasm.mjs` and `node scripts/build-web.mjs` before desktop/Tauri tests (`src-tauri/tauri.conf.json` points `frontendDist` to `../target/web`).
