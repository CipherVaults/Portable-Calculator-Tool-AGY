# Source & Ownership Map — Portable Calculator Tool (Antigravity Edition)

**Last updated:** 2026-12-16

| Question / Domain | Single Authoritative Owner | Supporting / Derived Files |
|---|---|---|
| Persistent engineering rules & verification commands | `AGENTS.md` | `.github/workflows/ci.yml`, `scripts/*.mjs` |
| Accepted present state & verified branch SHAs | `Documentation/pbs/CURRENT_STATE.md` | `HANDOFF.md` |
| Exact unfinished work & next permitted step | `Documentation/pbs/CONTINUATION_STATE.md` | `HANDOFF.md` |
| Project mission, provenance & non-negotiables | `Documentation/1- PROJECT_CONTEXT.md` | `README.md`, `LICENSE` |
| License, attribution & contribution terms (Apache-2.0, GOV-01) | `LICENSE` | `NOTICE`, `CONTRIBUTING.md`, `license`/`authors` in every `Cargo.toml` |
| Vulnerability reporting & supported versions | `SECURITY.md` | `Documentation/pbs/SECURITY_HARDENING_DOSSIER.md` |
| System architecture, API contract & 10-point UI Fidelity Contract | `Documentation/2- ARCHITECTURE.md` | `crates/*/src/lib.rs`, `src-tauri/tauri.conf.json` |
| Milestone roadmap (`v0.1.0-dev` → `v1.0.0` → `v2.0.0`) | `Documentation/3- ROADMAP.md` | `Documentation/pbs/CURRENT_STATE.md` |
| Chronological work log, commands, counts & SHAs | `Documentation/pbs/EXECUTION_AND_CODING_LEDGER.md` | `Documentation/4- SESSION_SUMMARY.md` |
| Session narrative & continuity handoff | `Documentation/4- SESSION_SUMMARY.md` | `HANDOFF.md` |
| Failures, near-misses & prevention rules | `Documentation/pbs/FAILURE_INTELLIGENCE.md` | `scripts/check-*.mjs`, crate tests |
| Threat model, CSP, capabilities, unsafe & storage controls | `Documentation/pbs/SECURITY_HARDENING_DOSSIER.md` | `scripts/check-unsafe.mjs`, `src-tauri/capabilities/default.json` |
| Owner acceptance status & release approvals | `Documentation/pbs/ACCEPTANCE_RECORD.md` | `Documentation/pbs/CURRENT_STATE.md` |
| Pure date engine & inherited golden fixtures | `crates/date-core/` | `crates/date-core/tests/fixtures/{vectors,golden}.json` |
| Pure percentage engine & inherited golden fixture | `crates/percent-core/` | `crates/percent-core/tests/fixtures/golden.json` |
| Unified closed-op JSON API & store validators | `crates/pcalc-api/` | `crates/pcalc-wasm/` |
| Cross-platform atomic durable store | `crates/pcalc-store/` | `src-tauri/src/commands.rs` |
| Mini launch, slot ownership and default mode | `src-tauri/src/commands.rs`, `web/src/mini-windows.js` | `web/src/main.js`, `web/src/modals.js`, `scripts/browser-boot.mjs` |
| Scientific history wire format and replay | `crates/pcalc-api/src/store.rs`, `web/src/tools/scientific.js` | `web/src/tools/scientific-panels.js`, `web/src/tools/graphing.js`, `web/src/storage.js` |
| Offline manual chapters and worked examples | `Documentation/manual-source/` | `scripts/build-manual.mjs`, `scripts/manual-qa.mjs` |
| Statistics, inferential distributions and list files | `crates/graph-core/src/numerical/`, `crates/pcalc-api/src/stat_lists.rs` | `web/src/tools/stat-lab.js`, `stat-lists.js` in the same directory, and the statistics oracles in `scripts/` |
| Feature review, case IDs and follow-up checks | [v3 review index](V3_REVIEW_INDEX.md) | [Historical matrix](V3_CONFORMANCE_MATRIX.md), [report cross-check](../../scripts/check-v3-review.mjs), [reviewer guide](../REVIEWER_GUIDE.md) |
| Cross-surface mathematical accuracy | `scripts/math-stress-oracle.py`, `scripts/math-stress-qa.mjs` | `scripts/math-stress-ui.mjs`, `scripts/math-stress-graphs.mjs`, `scripts/math-stress-workspaces.mjs` |
| Product artwork and Windows rendering | [Icon and wordmark sources](../../assets/README.md), `assets/icon-master.svg`, `assets/logo.svg`, `web/src/icons.js` | `scripts/render-icons.mjs`, `scripts/generate-icons.py`, `src-tauri/icons/`, `web/src/install-icons/`, `scripts/desktop-visual-qa.ps1` |
