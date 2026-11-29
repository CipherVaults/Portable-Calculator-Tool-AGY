# 3. Roadmap — Portable Calculator Tool (Antigravity Edition)

**Repository:** `CipherVaults/Portable-Calculator-Tool-AGY`
**Branching:** `dev` (active milestones) → `main` (PR-gated releases; workflow-free until M10)
**Last updated:** 2026-11-29

## v0.1.0-dev → v1.0.0 Milestone Plan

| Milestone | Target Version | Scope | Exit Criteria | Status |
|---|---|---|---|---|
| **M0** | `v0.1.0-dev` | Workflow-free `main`, `dev`, AI PBS v1.1 docs, hygiene scripts (`check-unsafe`, `check-unicode`, `check-versions`), SHA-pinned CI workflow | `main` has zero workflows; CI green on `dev`; all hygiene scripts pass | Done locally + CI green (`46270534224`), pending `@verifier` |
| **M1** | `v0.1.0-dev` | Workspace `Cargo.toml` + `rust-toolchain.toml`, hardened `date-core` (1.0.0) & `percent-core` (2.3.0), unified `pcalc-api` (per-op caps, incremental entry validator, `float_roundtrip`), raw-ABI `pcalc-wasm` (`--max-memory=67108864`), atomic `pcalc-store` (Windows + Linux, `docs.lock`, FI-05/FI-13, `notes/`), minimal `src-tauri` (`permissions: []`, `--smoke-test`), `build-wasm.mjs` & `check-wasm.mjs` | 100% native vs WASM golden parity (13,965 date + 10,661 percent) across 3 TZs + 200k seeded random + cap/UTF-8/float_roundtrip checks; deterministic WASM ≤ 1.5 MB; CI green | Done locally + CI green (`46270534224`, `401,405` B WASM), pending `@verifier` |
| **M2** | `v0.2.0-dev` | Shared phone-first `web/` shell, token themes (Terminal/Daylight/Retro), i18n/RTL infrastructure, IndexedDB store parity, hashed service worker + upgrade test, Date tool (all 6 modes + Countdowns), Percentage tool (all 8 modes, text-only results) | 10-point UI Fidelity Contract verified; browser-boot + safety-eval green on Chromium/WebView2 | Planned |
| **M3 / M3b** | `v0.3.0-dev` | Unified expression-based History (incremental validation < 50 ms, compare-and-save multi-window safety, FI-12/13/14/15), Notes (`notes/` store), Auto-save + Manual mode, JSON/CSV Export & Import preview | Corruption, read-error, newer-schema, multi-window, and 2,200-entry performance tests green | Planned |
| **M5** | `v0.5.0-dev` | `calc-num` exact arithmetic + oracle, Standard calculator key machine + memory + `%`, Multi-window Mini Calculator (shared history, Keep on top), Scientific calculator | Key goldens, oracle suite, no-panic fuzz, and two-window smoke test green | Planned |
| **M6** | `v0.6.0-dev` | Programmer calculator (HEX/DEC/OCT/BIN, 64/32/16/8-bit word sizes, bitwise ops, accessible bit keypad) | BigInt oracle + hand vectors + keyboard/a11y checks green | Planned |
| **M7** | `v0.7.0-dev` | 12 Unit Converters (`units-core`) | NIST reference vectors and round-trip tests green | Planned |
| **M8** | `v0.8.0-dev` | Offline Graphing (`graph-core` with `libm`, bytecode evaluator, interactive canvas + accessible trace/table) | Analytic test suite, IPC payload & frame budgets met | Planned |
| **M9** | `v0.9.0-dev` | 11 translated i18n catalogs + Arabic RTL polish, Daylight/Retro/System themes, full accessibility & security hardening pass | `check-i18n`, WCAG AA contrast, pseudo-locales, full audit green | Planned |
| **M10** | **`v1.0.0`** | Production release via PR `dev` → `main` with release workflow, Windows NSIS/MSI/Portable, Linux AppImage/deb, Web/PWA + single-file HTML, `SHA256SUMS.txt` | All release artifacts built, hashed (`sha256sum -c`), smoke-tested, and owner-accepted | Planned |

## v1.0.0 → v2.0.0 Post-v1.0.0 Roadmap

| Milestone | Target Version | Scope | Notes |
|---|---|---|---|
| **M11** | `v1.0.x` | Sibling deprecation notices for standalone Date Calculator Tool and Percentage Calculator Tool ("replaced by Portable Calculator Tool" link only; no legacy migration) | Requires separate owner authorization on sibling repos |
| **M12** | `v1.2.0` | Matrix, Statistics & Financial calculation modes built as pure `#![forbid(unsafe_code)]` engine crates exposed through `pcalc-api` | Extends unified History & Notes cleanly with schema bump |
| **M13** | `v1.5.0` | User-defined offline formulas, custom unit definitions, and deterministic test-vector export | Strictly sandboxed bytecode VM in Rust/WASM (zero JS `eval`) |
| **M14** | **`v2.0.0`** | Full offline workstation & PWA parity: encrypted offline backup/sync bundles (explicit user-triggered export/import), multi-workspace notebooks linking calculations and long-form notes, and v2 schema upgrade with backward-safe `Status::Newer` protection | Zero telemetry, zero background cloud sync |

## Governing UI Contract

All UI work from M2 through v2.0.0 must uphold the **10-Point UI Fidelity Contract** specified in [2- ARCHITECTURE.md](2-%20ARCHITECTURE.md#5-10-point-ui-fidelity-contract-m2m10).
