# 3. Roadmap — Portable Calculator Tool (Antigravity Edition)

**Repository:** `CipherVaults/Portable-Calculator-Tool-AGY`
**Branching:** `dev` (active milestones) → `main` (PR-gated releases)
**Last updated:** 2026-11-30

## v1.6.0 development candidate

The owner extended the Scientific, Mini and Countdown milestone on 30 November. Pass 2 covers numbered Mini windows, Basic and Advanced launch preferences, replayable Casio History, display controls, About and the non-security sweep. The acceptance gate includes a 2,200-row History record median below 50 ms under 4× CPU throttling and real Windows capture of Advanced Mini and About. [Execution ledger](pbs/EXECUTION_AND_CODING_LEDGER.md)

Claude CLI Opus 5.5 High owns the independent security and hygiene audit. Coordinator sign-off precedes release promotion.

## v0.1.0-dev → v1.0.0 Release Track

| Milestone | Target Version | Scope | Exit Criteria | Status |
|---|---|---|---|---|
| **M0** | `v0.1.0-dev` | Workflow-free `main`, `dev`, AI PBS v1.1 docs, hygiene scripts (`check-unsafe`, `check-unicode`, `check-versions`), SHA-pinned CI workflow | `main` has zero workflows; CI green on `dev`; all hygiene scripts pass | Verified (`@verifier` PASS, CI `46270534224`) |
| **M1** | `v0.1.0-dev` | Workspace `Cargo.toml` + `rust-toolchain.toml`, hardened `date-core` (`1.0.0`) & `percent-core` (`2.3.0`), unified `pcalc-api` (24 ops, pre-parse caps, `float_roundtrip`), raw-ABI `pcalc-wasm` (`--max-memory=67108864`), atomic `pcalc-store` (Windows + Linux, `docs.lock`, FI-05/FI-13, `notes/`), minimal `src-tauri` (`permissions: []`, `--smoke-test`), `build-wasm.mjs` & `check-wasm.mjs` | 100% native vs WASM golden parity (24,626 × 3 TZs) + 200k seeded random + edges; deterministic WASM ≤ 1.5 MB (`401,405` B); CI green | Verified (`@verifier` PASS, CI `46270534224`) |
| **M2-A** | `v0.1.0-dev` | Faithful Dark-Terminal UI (`web/styles/{tokens,base,shell,components,tools}.css`), 6 Date cards + 8 Percentage cards wired to M1 `pcalc-api`, Dedicated Web Worker WASM host + No-WASM rescue view, dual PWA (`target/web/`) & single-file HTML (`target/web-single/`) build, `check-web.mjs`, `check-i18n.mjs`, `serve-web.mjs`, `browser-boot.mjs`, `visual-qa.mjs` (7 PNGs), Tauri `frontendDist` wiring | All 10 Visual Fidelity Contract rules verified on 7 desktop/phone PNGs vs legacy baselines; 16/16 local gates + Ubuntu & Windows CI green | Verified (`@verifier` + `@coordinator` 10/10 visual PASS, CI `46292145492` & `46292573648`) |
| **M2-B** | **`v1.0.0`** | Version bump `0.1.0` → `1.0.0`, SHA-pinned `ci.yml` (Ubuntu Xvfb + Windows `--smoke-test`), SHA-pinned `release.yml`, SHA-pinned `pages.yml`, updated `README.md` and PBS v1.1 records | All 16 local gates + dual-OS CI green; merged to `main` (`f885877`) & tagged `v1.0.0` | Verified & Released (`v1.0.0`) |

## Post-v1.0.0 Roadmap (v1.1.0 → v2.0.0)

| Milestone | Target Version | Scope | Notes |
|---|---|---|---|
| **M3** | **`v1.1.0`** | History-First Incremental IDB (`history_entries`, 2,000 std + 2,000 prot, <50ms @ 2,200 rows / 4x CPU), Shared Notes (`notes` store, 6 MiB guard, JSON bundle export/import, CSV formula defense), Coalesced Auto-Save (~800ms) + Retention (`30d`/`90d`/`1y`/`forever`), Upgraded Countdowns (New/Duplicate + 8 AA-safe named marks/glyphs), Show Working (`ref`-anchored), Edit & Re-run (`parentId` lineage), Field-Level Errors, `±` Sign Toggle & Unified Shortcut Registry (`?`/`F1`) | Implemented on `dev`; verified by `safety-eval.mjs` + 9 visual QA PNGs |
| **M4** | `v1.2.0` | Additional tokenized skins (`Daylight`, `Retro`, `System`) + 11 translated i18n catalogs & Arabic RTL polish | Builds directly on `web/styles/tokens.css` and logical CSS foundation |
| **M5** | `v1.4.0` | `calc-num` exact arithmetic + Standard, Multi-Window Mini, and Scientific calculators | Pure `#![forbid(unsafe_code)]` Rust crates exposed via `pcalc-api` |
| **M6** | `v1.6.0` | Programmer calculator (HEX/DEC/OCT/BIN, 64/32/16/8-bit word sizes, bitwise ops, accessible bit keypad) | BigInt oracle + hand vectors |
| **M7** | `v1.8.0` | 12 Unit Converters (`units-core`) & Offline Graphing (`graph-core` with `libm`, bytecode evaluator, interactive canvas + trace table) | NIST reference vectors & analytic test suite |
| **M8** | **`v2.0.0`** | Matrix/Statistics/Financial modes, encrypted offline backup/sync bundles, multi-workspace notebooks, and v2 schema upgrade with `Status::Newer` safety | Zero telemetry, zero background cloud sync |

## Governing UI Contract

All UI work from M2-A through v2.0.0 must uphold the **10-Point UI Fidelity Contract** specified in [2- ARCHITECTURE.md](2-%20ARCHITECTURE.md#6-10-point-ui-fidelity-contract-m2m10).
