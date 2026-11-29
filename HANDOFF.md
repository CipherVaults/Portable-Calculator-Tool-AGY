# Handoff Record — Portable Calculator Tool (Antigravity Edition)

**Repository:** `CipherVaults/Portable-Calculator-Tool-AGY` (public)
**Active branch:** `dev` (`main` is workflow-free PR base)
**PBS Method:** AI PBS v1.1
**Last updated:** 2026-11-29

## 1. Current Purpose & Authority

Build **Portable Calculator Tool (Antigravity Edition)** — an offline dark-terminal Date, Percentage, Standard & Scientific Calculator for Windows, Linux, and mobile/web PWA backed by pure Rust engines (`date-core` `1.0.0`, `percent-core` `2.3.0`, `calc-num` `1.0.0`, `calc-core` `1.0.0`), unified API (`pcalc-api` `1.1.0`, 29 closed ops), raw-ABI WASM module (`pcalc-wasm` `1.1.0`), hardened atomic document store (`pcalc-store` `1.1.0`), Tauri v2 desktop shell (`src-tauri` `1.1.0`), and faithful dark-terminal web/PWA UI (`web/`).

Current completed scope: **M0**, **M1**, **M2-A**, **M2-B (`v1.0.0`)**, **M3 (`v1.1.0`)**, and **M4-A (`v1.2.0` Pure-Rust Calculator Engine Slice)** on `dev`.

## 2. Live State Summary

- **`main` branch:** Released `v1.1.0` (`29152b5`, matches `origin/main`). Untouched during M4-A.
- **`dev` branch:** Carries M4-A (`calc-num` 34-digit decimal + 63-digit transcendentals, `calc-core` Standard & Scientific + 20-slot memory, 29 `pcalc-api` ops, `engine.wasm` 660 KB <= 1.5 MB byte-identical rebuild, 60-digit Python decimal oracle, 250k random native=WASM parity) while keeping app version at `1.1.0` for M4-B UI & Mini Pop-out.
- **Release & Pages Workflows:** `.github/workflows/ci.yml`, `.github/workflows/release.yml`, and `.github/workflows/pages.yml` are all 40-char SHA-pinned with `persist-credentials: false` and least-privilege `permissions`.
- See [Current State](Documentation/pbs/CURRENT_STATE.md) and [Execution & Coding Ledger](Documentation/pbs/EXECUTION_AND_CODING_LEDGER.md) for exact verified commit SHAs, test counts, WASM sizes, and CI run links.

## 3. Exact Next Steps

1. Independent `@verifier` check of M4-A on `dev`.
2. M4-B UI builder builds the Standard & Scientific calculator UI + 20-slot memory drawer + desktop mini pop-out, bumps app version to `1.2.0`, and verifies visual QA + dual-OS CI.

## 4. Continuity & Guardrails

- Do not modify sibling repositories (`Date-Calculator-Tool`, `Percentage-Calculator-Tool`) from this workspace.
- Never push directly to `main`; use PR promotion from `dev`.
- Never write local paths, personal emails, or credentials into tracked files.
- Always run `node scripts/build-wasm.mjs` and `node scripts/build-web.mjs` before desktop/Tauri builds (`src-tauri/tauri.conf.json` points `frontendDist` to `../target/web`).
