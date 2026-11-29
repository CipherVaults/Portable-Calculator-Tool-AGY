# Handoff Record — Portable Calculator Tool (Antigravity Edition)

**Repository:** `CipherVaults/Portable-Calculator-Tool-AGY` (public)
**Active branch:** `dev` (`main` is workflow-free PR base)
**PBS Method:** AI PBS v1.1
**Last updated:** 2026-11-29

## 1. Current Purpose & Authority

Build **Portable Calculator Tool (Antigravity Edition)** — an offline dark-terminal Date & Percentage Calculator for Windows, Linux, and mobile/web PWA backed by a single pure Rust engine (`date-core` `1.0.0`, `percent-core` `2.3.0`), unified API (`pcalc-api` `1.0.0`), raw-ABI WASM module (`pcalc-wasm` `1.0.0`), hardened atomic document store (`pcalc-store` `1.0.0`), Tauri v2 desktop shell (`src-tauri` `1.0.0`), and faithful dark-terminal web/PWA UI (`web/`).

Current completed scope: **M0**, **M1**, **M2-A** (all verified PASS), and **M2-B (`v1.0.0` Release Preparation)** on `dev`.

## 2. Live State Summary

- **`main` branch:** Workflow-free root (`3882e61ed6e63a7d132c4edd6653703cb201b67e`, matches `origin/main`). Untouched; ready for PR promotion from `dev`.
- **`dev` branch:** Carries verified M0 + M1 + M2-A + M2-B (`4d0c55a452fe3b0eb9311e9c2ceb19c71b542cd2`, CI run `46293946269` GREEN on Ubuntu with Xvfb `--smoke-test` + Windows with `--smoke-test`) plus final PBS continuity records.
- **Release & Pages Workflows:** `.github/workflows/ci.yml`, `.github/workflows/release.yml`, and `.github/workflows/pages.yml` are all 40-char SHA-pinned with `persist-credentials: false` and least-privilege `permissions`.
- See [Current State](Documentation/pbs/CURRENT_STATE.md) and [Execution & Coding Ledger](Documentation/pbs/EXECUTION_AND_CODING_LEDGER.md) for exact verified commit SHAs, test counts, WASM sizes, and CI run links.

## 3. Exact Next Steps

1. Independent `@verifier` check of M2-B (`40-char` SHA pins across `ci.yml`/`release.yml`/`pages.yml`, `v1.0.0` version bump, dual-OS smoke CI green, and local gates).
2. Coordinator promotes `dev` → `main` via PR, tags `v1.0.0`, and verifies live `release.yml` (Windows/Linux/Web PWA/Single-File + `SHA256SUMS.txt`) and `pages.yml` (`target/web/`).

## 4. Continuity & Guardrails

- Do not modify sibling repositories (`Date-Calculator-Tool`, `Percentage-Calculator-Tool`) from this workspace.
- Never push directly to `main`; use PR promotion from `dev`.
- Never write local paths, personal emails, or credentials into tracked files.
- Always run `node scripts/build-wasm.mjs` and `node scripts/build-web.mjs` before desktop/Tauri builds (`src-tauri/tauri.conf.json` points `frontendDist` to `../target/web`).
