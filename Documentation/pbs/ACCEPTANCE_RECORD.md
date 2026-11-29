# Acceptance Record — Portable Calculator Tool (Antigravity Edition)

**Last updated:** 2026-11-29
**Repository:** `CipherVaults/Portable-Calculator-Tool-AGY`

> Under AI PBS v1.1, engineering verification (automated checks, CI green, verifier review) is tracked independently from owner acceptance. No milestone is marked owner-accepted without an explicit decision from the CipherVaults owners.

| Milestone | Scope | Engineering Verification Status | Owner Acceptance Status | Notes |
|---|---|---|---|---|
| **M0** | `v0.1.0-dev` Bootstrap (workflow-free `main`, `dev`, AI PBS v1.1 docs, hygiene scripts, SHA-pinned CI) | Passed local + CI (`46270534224`); pending `@verifier` audit | Pending | Workflow-free `main` verified (`3882e61ed6e63a7d132c4edd6653703cb201b67e`); M0 on `dev` (`e0216e9`) |
| **M1** | Unified Rust engine (`date-core`, `percent-core`, `pcalc-api`), raw-ABI `pcalc-wasm`, hardened `pcalc-store`, minimal `src-tauri`, `check-wasm.mjs` parity | Passed local + CI (`46270534224`); pending `@verifier` audit | Pending | `52245aace8a182b5535efd15d1c4dcd82599629b`; 151 Rust tests + 24,626×3 TZ goldens + 200k random + `401,405` B WASM |
| **M2–M10** | Shared UI, Tools, History/Notes, Release `v1.0.0` | Not started | Not applicable | Planned per `Documentation/3- ROADMAP.md` |
