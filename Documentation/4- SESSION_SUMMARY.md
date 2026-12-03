# 4. Session Summary — Portable Calculator Tool (Antigravity Edition)

**Project:** Portable Calculator Tool (`CipherVaults/Portable-Calculator-Tool-AGY`)
**PBS Format:** AI PBS v1.1

## 3 December 2026 · v2.3.0 Statistics and Data Lab

### 1. Session Metadata

Codex worked in the Antigravity checkout on `dev` from `98f8e7f9d8f66eae4cae43bb4b91e77e1b111b58`. The requested destinations were the development branch, the project scratch folders and the two named Notion records.

### 2. What Was Accomplished

The instrument, companion and Mini gained the six-file list editor, 12 regression models, seven chart types, three simultaneous StatGraphs, hypothesis tests and confidence intervals. The 12 manuals include worked statistics examples. Thirteen editable design frames document the screens and their interactions.

### 3. Decisions & Trade-offs

Both ANOVA forms are available under one test family. The statistical engine reports finite-precision results, supports bounded nonlinear fitting and applies the ANOVA conventions documented in [E-12](pbs/EXECUTION_AND_CODING_LEDGER.md#e-12--v230-statistics-and-data-lab).

### 4. Verification Summary

528/528 independent native and WASM cases, 528 byte-identical envelopes and 607/607 real UI observations. The UI exercised every oracle case. The set includes 96 Statistics and Data Lab cases. The Windows release build passed all three native capture suites. The ledger and project scratch QA index contain executable and WASM hashes and further results.

### 5. Open Risks & Next Action

Owner visual review and promotion remain open. The verified executable and editable design are available for comparison.

## 3 December 2026 · v2.0 Stage D

### 1. Session Metadata

Codex worked on the Antigravity checkout, branch `dev`, starting at `5316835`. The owner requested native and web product changes, verification, continuity, a development push and project-hub sync.

### 2. What Was Accomplished

Calibrated the hardware and Mini to 88 × 187.5 mm, revised HOME and the LCD controls, repaired DPI-sensitive window restoration and localized populated calculator results. The walkthrough and two editable FigCraft documents connect design decisions to the native captures.

### 3. Decisions & Trade-offs

The physical face excludes the window caption. The owner-supplied dimensions govern the ratio. The supplied PDFs provided the photographic and software reference. Archived saved data retains its original schema and calculation provenance. The published research plan ends at v2.3 and the later version assignments need an owner decision.

### 4. Verification Summary

The local gates, including the release executable, qualified `079fe953653a45d1ff083693370f3ba3eaddd416`. 264/264 independent mathematical cases passed on native and WASM, with byte-identical envelopes. The real UI passed 275/275 observations and covered all 264 engine cases. [E-09](pbs/EXECUTION_AND_CODING_LEDGER.md#e-09--v20-stage-d-release-candidate) records the commands, coverage and evidence locations.

### 5. Open Risks & Next Action

The coordinator and owner review the Stage D native proof, physical reference limits and whole-app walkthrough for Gate D. See the [continuation state](pbs/CONTINUATION_STATE.md).

## 30 November 2026 · v1.6.0 Pass 2

### 1. Session Metadata

The owner authorized Codex to continue on `dev` from the verified Pass 1 tip `7203f80`. The scope included product changes, local Windows and browser QA, PBS reconciliation and a verified push to `origin/dev`. Claude CLI Opus 5.5 High and the coordinator retain the independent audit and release decisions.

### 2. What Was Accomplished

Basic and Advanced Mini share editable Casio calculations across independently numbered windows. Settings persists the launch preference, the shell reuses closed slots, and the real Windows title bars carry the project artwork. FORMAT, Catalog, Tools and the cursor pad operate in Main and Mini. Versioned history restores original operands, including the value of Ans, graph inputs and bounds, table settings, matrices, vectors and statistics data.

The sweep fixed concurrent record eviction and field updates, filtered clear/Undo, an immediate graph-save race, Arabic numeral preference persistence, and untranslated calendar headings and unit chips. About now presents actual engine versions, runtime and both copyable project links. All six tools were exercised across the requested languages and themes.

### 3. Decisions & Trade-offs

Opening the primary Mini again focuses its working calculation. **+ New Mini** creates a window using the current default. Modern browsers coordinate slot ownership with Web Locks and synchronize committed IDB updates through BroadcastChannel. Unsupported browsers receive a localized status. The app follows the owner's five-position FORMAT shortcut. Fractional and mixed forms depend on the exact representation available from the evaluator.

The two user-activated About links are exempted specifically by the offline resource audit. Data and calculations remain local. The native caption artwork is checked after Windows DPI resampling, and the packaged icon files are checked at pixel level.

### 4. Verification Summary

Product revision `f5d1b80` and QA revision `560eb98` have a deterministic 1,110,693-byte WASM build, 180 passing Rust tests, 275,000 seeded parity requests and 43 archived desktop/browser captures. History's final 2,200-row record-to-DOM median was 36.6 ms at 4× CPU throttling. Timing boundaries, individual samples, retry history and command results are in [E-07](pbs/EXECUTION_AND_CODING_LEDGER.md#e-07--v160-pass-2).

### 5. Open Risks & Next Action

Review the pushed revision and CI jobs, then run the independent security and hygiene audit. A browser run opened 50 actual Minis, refused the 51st and reused a closed slot. The native test used real simultaneous windows for behavior and a deterministic allocator test for all 50 slots. Physical AppKey input and coordinator visual acceptance remain outside the observed results. [Continuation State](pbs/CONTINUATION_STATE.md)

---

## Session 1 — 2026-11-29 — M0 Bootstrap (`v0.1.0-dev`) & M1 Unified Engine, Raw-ABI WASM, and Hardened Store

### 1. Session Metadata
- **Date:** 2026-11-29
- **Role / Executor:** `m0-m1-builder` (Antigravity swarm worker)
- **Authorized Scope:** M0 (`v0.1.0-dev` repository bootstrap, workflow-free `main`, `dev` branch, AI PBS v1.1 docs, hygiene scripts, SHA-pinned CI) and M1 (workspace setup, `date-core` 1.0.0, `percent-core` 2.3.0, `pcalc-api`, raw-ABI `pcalc-wasm`, hardened `pcalc-store`, minimal `src-tauri` skeleton, `build-wasm.mjs` & `check-wasm.mjs` parity verification).

### 2. What Was Accomplished
- Installed `wasm32-unknown-unknown` target alongside `x86_64-pc-windows-msvc` on `rustc 1.99.1`.
- Created clean public GitHub repository `https://github.com/CipherVaults/Portable-Calculator-Tool-AGY` and pushed workflow-free `main` (`3882e61ed6e63a7d132c4edd6653703cb201b67e`, verified matching `origin/main` with zero `.github/workflows/`).
- Branched `dev` and delivered M0 (`e0216e9`) + M1 (`52245aace8a182b5535efd15d1c4dcd82599629b`):
  - Complete AI PBS v1.1 documentation set (including the v1.0.0→v2.0.0 roadmap and 10-point UI Fidelity Contract).
  - Zero-dependency Node hygiene scripts (`check-unsafe.mjs`, `check-unicode.mjs`, `check-versions.mjs`) and SHA-pinned dual-OS CI (`.github/workflows/ci.yml`).
  - Hardened `crates/date-core` (`1.0.0`, provenance `f0feb2e`) and `crates/percent-core` (`2.3.0`, provenance `6edbfff`, `#![forbid(unsafe_code)]`, 0 `.expect()`/`.unwrap()` in `src/`).
  - Unified `crates/pcalc-api` (`0.1.0`, 24 closed ops, pre-parse byte caps, `float_roundtrip`, incremental `history.validate_entry`).
  - Raw-ABI `crates/pcalc-wasm` (`0.1.0`, `--max-memory=67108864`, zero `wasm-bindgen`, `401,405` B deterministic WASM).
  - Cross-platform atomic `crates/pcalc-store` (`0.1.0`, `docs.lock`, symlink refusal, `schemaVersion`-first, FI-05/FI-13, `notes/`).
  - Minimal `src-tauri` (`0.1.0`, `permissions: []`, `connect-src 'none'`, `--smoke-test` verified).

### 3. Decisions & Trade-offs
- **Raw-ABI WASM (`pc_abi`, `pc_in`, `pc_call`, `pc_out`)** chosen over `wasm-bindgen` so zero generated JS glue requires auditing or pinning.
- **Zero-`unsafe` cross-platform `docs.lock`:** Used Rust 1.99 `std::fs::File::lock()` / `try_lock()`, allowing `pcalc-store` itself to carry `#![forbid(unsafe_code)]` while maintaining real cross-process locking on both Windows and Linux.
- **Unicode Hygiene vs. Inherited Oracle Fixtures:** `check-unicode.mjs` enforces zero BOM/invisible/bidi characters on all tracked source files while preserving exact byte parity of `date-core`'s `golden.json` (which intentionally tests adversarial BOM/bidi input strings and is checked byte-for-byte by `gen_golden --check`), still verifying LF-only and no leading UTF-8 BOM on fixtures.

### 4. Verification Summary
- **Local (Windows, `rustc 1.99.1`, Node `v24.14.0`):**
  - `cargo fmt --all -- --check`: PASS.
  - `cargo clippy` (native workspace + `wasm32-unknown-unknown`, `-D warnings`): PASS.
  - `cargo test --workspace --locked`: **151 passed, 0 failed** (104 `date-core`, 24 `percent-core`, 9 `pcalc-api`, 10 `pcalc-store`, 2 `pcalc-wasm`, 2 `src-tauri`).
  - `cargo run -p date-core --example gen_golden --locked -- --check`: PASS (13,965 cases, `22,063,565` B).
  - `node scripts/build-wasm.mjs --check-twice`: PASS (`401,405` B ≤ 1.5 MB, SHA-256 `9436b5246b06cb1fc1b1cb33e943a390b9c0c195977d47c09ae351bdb6cca9e5`, 100% deterministic, 0 local-path leaks).
  - `node scripts/check-wasm.mjs`: PASS (24,626 goldens × 3 TZs [`UTC`, `America/New_York`, `Africa/Cairo`] + 200,000 seeded random [`seed=20261129`] + 9 cap/cap+1 + 6 UTF-8/edge + 8 `float_roundtrip`).
  - `node scripts/check-unsafe.mjs`, `check-unicode.mjs`, `check-versions.mjs`: ALL PASS.
  - `cargo run -p portable-calculator-tool --locked -- --smoke-test`: PASS (`SMOKE_TEST_OK portable-calc-smoke-test app=0.1.0`, exit `0`).
- **GitHub Actions CI:**
  - Run `46270534224` (`https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/46270534224`) on `52245aace8a182b5535efd15d1c4dcd82599629b`: **SUCCESS** (Ubuntu + Windows both green).

### 5. Open Risks & Next Action
- Handed off to `@verifier` for independent verification of M0 + M1.
- Next milestone after verification: **M2** (shared phone-first `web/` shell, themes, i18n/RTL, IndexedDB store, Date & Percentage UIs under the 10-point UI Fidelity Contract).

---

## Session 2 — 2026-11-29 — M2-A Faithful Dark-Terminal UI & M2-B `v1.0.0` Release Preparation

### 1. Session Metadata
- **Date:** 2026-11-29
- **Role / Executor:** `m2-ui-builder` (Antigravity swarm worker), verified by `verifier` and audited by `coordinator`
- **Authorized Scope:** M2-A (Faithful Dark-Terminal UI, 6 Date + 8 Percentage cards, Web Worker WASM host, dual PWA/single-file build, static/CSP/WCAG/i18n/browser/visual-QA scripts, Tauri `frontendDist` wiring) and M2-B (`v1.0.0` version bump, Ubuntu Xvfb + Windows `--smoke-test` in `ci.yml`, SHA-pinned `release.yml` & `pages.yml`, `README.md` & PBS v1.1 readiness).

### 2. What Was Accomplished
- **M2-A (`107bc39`, `f43e46c`, `941747b` — Verified PASS):**
  - Built 100% fresh role-tokenized logical CSS (`web/styles/{tokens,base,shell,components,tools}.css`) preserving all 10 iconic visual fidelity rules (gold left rail, wide centered desktop layout, compact desktop density vs `>= 44px` mobile targets, inline `=` primary row, single `→` result inside dark formula well, `LIVE FORMULA` + compact `copy steps` inside well, horizontal quick-jump bar, Countdown mini calendar above the fold at 1280×800, clean `offline · local` header, Dedicated Web Worker WASM host).
  - Wired all 6 Date cards (`Countdown`, `Date Difference`, `Add / Subtract`, `Business Days`, `Age`, `Date Info`) and all 8 Percentage cards (`Percentage Change`, `X Is What % of Y`, `X% of Y`, `Discount`, `Reverse %`, `Markup & Profit Margin`, `Tax / VAT`, `Tip & Bill Split`) directly to M1 `pcalc-api` ops with zero DOM sinks, zero `.style` writes, and a No-WASM rescue view.
  - Added `scripts/{build-web,check-web,check-i18n,serve-web,browser-boot,visual-qa}.mjs`, wired `src-tauri/tauri.conf.json` `frontendDist: "../target/web"`, verified all 16 local gates + 7 visually inspected PNG screenshots + dual-OS GitHub Actions CI (`46292145492`, `46292573648`).
- **M2-B (`v1.0.0` Release Preparation on `dev`):**
  - Bumped app version `0.1.0` → `1.0.0` across `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml`, `crates/pcalc-api/Cargo.toml`, `crates/pcalc-wasm/Cargo.toml`, `crates/pcalc-store/Cargo.toml`, and `Cargo.lock` (preserving `date-core=1.0.0`, `percent-core=2.3.0`).
  - Enhanced `.github/workflows/ci.yml` to run real Tauri `--smoke-test` on Ubuntu (`xvfb-run`) and Windows (`Start-Process -Wait -PassThru`).
  - Added 40-char SHA-pinned `.github/workflows/release.yml` (Windows NSIS/MSI/Portable + Linux `.deb`/`.AppImage` + Web PWA `.zip` + Single-File HTML + verified `SHA256SUMS.txt`) and `.github/workflows/pages.yml` (`target/web/`).
  - Updated `README.md` and AI PBS v1.1 continuity records for `v1.0.0` release verification and PR promotion to `main`.
