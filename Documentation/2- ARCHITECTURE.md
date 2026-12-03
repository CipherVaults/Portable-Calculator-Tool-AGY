# 2. Architecture — Portable Calculator Tool (Antigravity Edition)

**App Identifier:** `com.portablecalculator.tool`
**App version** · 1.6.0 candidate. The engine crates date-core, calc-num, calc-core, units-core and graph-core report 1.0.0. Percent-core reports 2.3.0.
**Last updated** · 2026-11-30

## Current desktop and web architecture

The 43 operations in `pcalc-api` serve both Tauri IPC and the WASM worker. About reads `meta.versions` from the active runtime. The two About links are user-activated destinations. Desktop opens the selected fixed destination with the OS browser handler.

Main and each numbered Mini run the same tool modules. A desktop reservation covers the interval between choosing a label and finishing WebView construction. Web Locks coordinate named pop-outs in the same browser origin. The launching surface reads the saved default mode. Switching modes inside a window affects its own workspace.

Advanced History entries add an optional `instrumentState` object. Existing v1 snapshots are accepted under their original property name and serialized under the current name. Version 1 carries the active sub-mode, settings, operation inputs, display result and steps within a 48 KiB UTF-8 budget. The enclosing single-entry operation retains its 64 KiB cap. Existing rows use their original restoration path. Native writes use DocStore compare-and-save. Browser writes update individual rows and enforce retention caps in an IndexedDB transaction. BroadcastChannel notifies open surfaces after a successful write.

The following sections preserve the milestone architecture and the governing UI contract.

## 1. Layered Workspace Topology

```
Portable-Calculator-Tool/
├── crates/
│   ├── calc-num/        Pure deterministic 34-digit decimal128-class engine + 63-digit transcendental working precision (#![forbid(unsafe_code)], serde-only, v1.0.0)
│   ├── calc-core/       Pure Standard (Windows % / immediate exec / repeat = / 20-slot memory) & Scientific expression/keypad engines (#![forbid(unsafe_code)], v1.0.0)
│   ├── date-core/       Pure deterministic date engine (#![forbid(unsafe_code)], serde-only, v1.0.0)
│   ├── percent-core/    Pure deterministic percentage engine (#![forbid(unsafe_code)], serde-only, v2.3.0)
│   ├── pcalc-api/       Unified closed-op JSON dispatcher (29 ops) + store/history validators (#![forbid(unsafe_code)], v1.1.0)
│   ├── pcalc-wasm/      Raw-ABI WebAssembly cdylib (pc_abi, pc_in, pc_call, pc_out; zero wasm-bindgen, v1.1.0)
│   └── pcalc-store/     Cross-platform Windows/Linux atomic DocStore + notes/ directory + docs.lock (v1.1.0)
├── src-tauri/           Minimal Tauri v2 desktop shell (permissions: [], connect-src 'none', frontendDist: ../target/web, --smoke-test, v1.1.0)
├── web/                 Faithful dark-terminal UI (role-tokenized logical CSS, 6 Date + 8 Percentage cards, Web Worker WASM host, i18n, PWA/SW)
├── scripts/             Zero-dependency Node 20+ & Python 3 build, hygiene, parity, 60-digit oracle, web audit, loopback server, CDP browser-boot & visual QA scripts
├── .github/workflows/   SHA-pinned CI, release, and Pages workflows
└── Documentation/       AI PBS v1.1 governance & architecture records
```

## 2. Unified API Contract (`pcalc-api`)

- **Entry points:** `pub fn call(op: &str, req: &str) -> String` and `pub fn call_bytes(op: &[u8], req: &[u8]) -> String`.
- **Closed `Op` enum (29 ops):**
  - `date.days_between`, `date.add_subtract`, `date.business_days`, `date.age`, `date.date_info`, `date.countdown`, `date.holidays_in_range`, `date.month_grid`, `date.validate_calendar` (all 9 `date-core` ops).
  - `percent.change`, `percent.percent`, `percent.what`, `percent.discount`, `percent.base`, `percent.markup`, `percent.tax`, `percent.tip` (all 8 `percent-core` ops wrapped in the unified `Outcome<T>` envelope).
  - `calc.standard.press`, `calc.standard.eval`, `calc.scientific.eval`, `calc.scientific.press`, `calc.memory` (all 5 `calc-core` / `calc-num` Standard, Scientific, and 20-slot memory ops).
  - `history.validate_entry`, `history.validate_doc`, `settings.validate`, `state.validate`, `countdowns.validate`, `notes.validate` (incremental per-entry validation built in from Day 1 so history saves stay < 50 ms).
  - `meta.versions` → `{"api":1,"app":"1.1.0","engines":{"dateCore":"1.0.0","percentCore":"2.3.0","calcNum":"1.0.0","calcCore":"1.0.0"}}`.
- **Envelope:**
  - Success: `{"ok":"true","result":...}`
  - Error: `{"ok":"false","error":{"code":"...","field":null|"...","message":"..."}}` (plus optional `"span":{"start":...,"end":...}` for expression errors).
- **Pre-parse Request Size Caps (checked BEFORE JSON parsing):**
  - Calc / Date / Percent / Meta / `history.validate_entry`: `64 KiB` (`65_536` B)
  - `settings.validate`, `state.validate`, `countdowns.validate`: `256 KiB` (`262_144` B)
  - `history.validate_doc`: `4.5 MiB` (`4_718_592` B)
  - `notes.validate`: `6.5 MiB` (`6_815_744` B)
  - Import cap constant (`CAP_IMPORT` / `MAX_REQUEST_BYTES`): `8 MiB` (`8_388_608` B)
  - Exceeding any cap returns `{"ok":"false","error":{"code":"request_too_large",...}}`.
- **Float Determinism:** `serde_json = { version = "1", features = ["float_roundtrip"] }` ensures IEEE-754 bit-identical parsing across native x86_64/arm64 and `wasm32-unknown-unknown`.

## 3. Raw-ABI WebAssembly (`pcalc-wasm`)

- No `wasm-bindgen`, no generated JS glue to audit.
- Exports: `pc_abi() -> u32`, `pc_in(len: u32) -> u32`, `pc_call(op_len: u32, req_len: u32) -> u32`, `pc_out() -> u32`.
- Memory capped via linker flag `--max-memory=67108864` (64 MiB).
- Built with `[profile.wasm]` (`opt-level = "z"`, `lto = true`, `codegen-units = 1`, `panic = "abort"`, `strip = true`) through `scripts/build-wasm.mjs` with `--remap-path-prefix` so zero local user paths leak into the binary, verified by deterministic double-build SHA-256 comparison and a 1.5 MB size budget.

## 4. Cross-Platform Atomic Store (`pcalc-store`)

- Stores `settings.json`, `state.json`, `history.json`, `countdowns.json`, and per-note files in `notes/<id>.json`.
- **Cross-process locking:** Exclusive OS file lock on `docs.lock` around every mutating operation (`save`, `save_if`, `clear`, note writes/deletes).
- **Symlink & non-regular refusal:** Rejects symlinks, directories, FIFOs, and device files on read and write.
- **Raw `schemaVersion`-first check:** Inspects `schemaVersion` before full validation; any document with `schemaVersion > CURRENT_SCHEMA_VERSION` loads as `Status::Newer` (read-only, untouched, never backed up, never cleared).
- **Clock-setback-safe backups (FI-05):** Timestamped `.bak` files retain the newest 3 backups without ever pruning the backup just created, even if the system clock moved backward.
- **Re-validating `clear()` (FI-13):** Inside `clear()`, re-reads and re-validates the document under lock; if valid again, refuses deletion with `StoreError::Recovered`; if newer, refuses with `StoreError::ReadOnly`; otherwise verifies the written backup byte-for-byte before removing the broken file.

## 5. Faithful Dark-Terminal Web & Desktop UI (M2-A)

- **Role-Tokenized Logical CSS (`web/styles/`):** `tokens.css` (sole home of hex/rgba palette colors; all 37 foreground/background pairs verified >= 4.5:1 WCAG AA), `base.css`, `shell.css`, `components.css`, and `tools.css` using logical properties only (`border-inline-start`, `margin-block-end`, `padding-inline`, `inset-inline-end`) and zero `@keyframes`.
- **10 Visual Fidelity Rules Preserved:** Gold `2px` left accent rail on cards, wide centered desktop layout (`1180px`, no bulky sidebar), compact desktop mouse density vs `>= 44px` phone touch targets (`@media (pointer: coarse)` / `<= 680px`), inline `=` result on the primary row, single `→` result line inside the dark recessed well, `LIVE FORMULA` + compact `copy steps` inside the well, horizontal quick-jump card bar, Countdown mini calendar visible above the fold at `1280x800`, clean `offline · local` brand header, and non-blocking Dedicated Web Worker WASM host (`web/src/worker/engine-worker.js`).
- **Date (6 cards) & Percentage (8 cards):** `Countdown` (multi-countdown + live tick + mini calendar), `Date Difference`, `Add / Subtract`, `Business Days` (mini calendar + holiday hits), `Age`, `Date Info` (mini calendar); `Percentage Change`, `X Is What % of Y`, `X% of Y`, `Discount`, `Reverse %`, `Markup & Profit Margin`, `Tax / VAT`, `Tip & Bill Split` — all wired 100% to `pcalc-api` ops with zero-sink DOM (`createElement`/`textContent`/`replaceChildren`), zero `.style` writes, and a No-WASM Rescue View.
- **Dual Web Outputs (`scripts/build-web.mjs`):**
  - Served PWA & Tauri `frontendDist` in `target/web/` (including `engine.wasm`, icons, `manifest.webmanifest`, and atomic SHA-256 `sw.js`).
  - Self-contained offline single-file HTML in `target/web-single/portable-calculator-tool.html` with exact SHA-256 CSP hashes on inlined `<style>` and `<script>` (`default-src 'none'`, `connect-src 'none'`, zero `'unsafe-inline'`, zero `'unsafe-eval'`, zero external URLs).
- **Automated Web & Visual QA Gates:** `scripts/check-web.mjs`, `scripts/check-i18n.mjs`, `scripts/serve-web.mjs` (127.0.0.1 loopback only), `scripts/browser-boot.mjs` (local Chrome/Edge CDP boot, live Date/Percent ops, zero overflow at 360/390/440/1280px, single-file `file://` boot, no-WASM rescue view), and `scripts/visual-qa.mjs` (7 screenshots in `target/visual-qa/`).

## 6. 10-Point UI Fidelity Contract (M2–M10)

Every UI milestone must satisfy all 10 invariants:

1. **Unified Tokenized Skins:** All colors, borders, radii, spacing, and typography derive strictly from CSS custom properties (`tokens.css`); Terminal, Daylight, and Retro share one structure and pass WCAG AA.
2. **Zero Flash of Wrong Theme & Zero Layout Shift:** Pre-paint theme application prevents theme flash; deterministic structural sizing prevents CLS.
3. **Phone-First Responsive Ergonomics:** Clean, usable layouts at 360px / 390px / 440px (portrait & landscape) with one-handed bottom navigation below desktop widths and docked/rail layouts on desktop.
4. **Structured Live Trace Console:** Every calculator outputs `[{kind, text}]` trace rows with `aria-hidden` symbols and plain-text Copy Steps (preserving LTR numeric runs in RTL locales).
5. **Action-Bound History Recording (FI-15):** Live preview never pollutes history; explicit Save/Calculate captures the exact inputs and outputs of that action without racing subsequent edits.
6. **Zero Unsafe DOM Sinks:** `textContent`, `createElement`, `replaceChildren` only; zero `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `eval`, `new Function`, and zero runtime `.style` writes.
7. **Strict Cross-Surface CSP:** Desktop enforces `connect-src 'none'` with zero `unsafe-*`; web builds SHA-256-pin inline scripts/styles, enforce Trusted Types, and omit `frame-ancestors` in `<meta>` CSP.
8. **Logical CSS & Day-1 i18n/RTL Readiness:** Logical properties only (`margin-inline-start`, `inset-inline-end`, `text-align: start`); all UI strings from `web/i18n/<lang>.json` with CLDR plurals; table-driven formatting (never `Intl`).
9. **Zero Motion / Deterministic Transitions:** No `@keyframes`, `animation`, `element.animate()`, or smooth scrolling; micro-transitions strictly bounded to `var(--transition)`.
10. **Keyboard & Screen-Reader Accessibility:** Complete keyboard operation (shortcuts, focus management, visible focus rings), one polite `aria-live` region per tool, and programmatically associated labels and field errors.
