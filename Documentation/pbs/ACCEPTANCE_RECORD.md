# Acceptance Record — Portable Calculator Tool (Antigravity Edition)

**Last updated:** 2026-12-03
**Repository:** `CipherVaults/Portable-Calculator-Tool-AGY`

> Under AI PBS v1.1, engineering verification (automated checks, CI green, verifier review) is tracked independently from owner acceptance. No milestone is marked owner-accepted without an explicit decision from the CipherVaults owners.

| Milestone | Scope | Engineering Verification Status | Owner Acceptance Status | Notes |
|---|---|---|---|---|
| **v2.3.0** | Statistics and Data Lab, 156 lists, regression, inference, charting and 12 offline manuals | Engineering verification recorded in [E-12](EXECUTION_AND_CODING_LEDGER.md#e-12--v230-statistics-and-data-lab) | Pending owner review | Development delivery on `dev`. |
| **v1.6.0 Pass 2** | Multi-Mini, rich Casio replay, controls, localization and About | Local Windows, WASM and browser verification recorded in [E-07](EXECUTION_AND_CODING_LEDGER.md#e-07--v160-pass-2) | Release promotion authorized by the owner and released as `v1.6.0`, 30 November 2026 | Independent audit by Claude CLI Opus 5.5 found zero open security findings and fixed one hygiene defect (FI-16). [E-08](EXECUTION_AND_CODING_LEDGER.md#e-08--v160-independent-audit). |
| **M0** | `v0.1.0-dev` Bootstrap (workflow-free `main`, `dev`, AI PBS v1.1 docs, hygiene scripts, SHA-pinned CI) | Verified PASS (`@verifier`, CI `46270534224`) | Pending | Workflow-free `main` verified (`3882e61ed6e63a7d132c4edd6653703cb201b67e`); M0 on `dev` (`e0216e9`) |
| **M1** | Unified Rust engine (`date-core`, `percent-core`, `pcalc-api`), raw-ABI `pcalc-wasm`, hardened `pcalc-store`, minimal `src-tauri`, `check-wasm.mjs` parity | Verified PASS (`@verifier`, CI `46270534224`) | Pending | `52245aace8a182b5535efd15d1c4dcd82599629b`; 151 Rust tests + 24,626×3 TZ goldens + 200k random + `401,405` B WASM |
| **M2-A** | Faithful Dark-Terminal UI (6 Date + 8 Percentage cards, Web Worker WASM host, dual PWA/single-file build, static/CSP/WCAG/i18n/CDP boot/visual QA, Tauri `frontendDist`) | Verified PASS (`@verifier` + `@coordinator` 10/10 visual audit, CI `46292145492` & `46292573648`) | Pending | `107bc39` → `f43e46c` → `941747b`; 7/7 PNGs verified against legacy baselines; 16/16 local gates green |
| **M2-B** | `v1.0.0` Release Preparation (`1.0.0` version bump, Ubuntu Xvfb + Windows smoke CI, SHA-pinned `release.yml` & `pages.yml`, `README.md`, PBS docs) | Pending `@verifier` audit + dual-OS CI | Pending | Prepared on `dev` prior to coordinator PR `dev` → `main` & `v1.0.0` tag |
