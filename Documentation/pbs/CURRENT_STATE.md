# Current State — Portable Calculator Tool (Antigravity Edition)

**Last updated:** 2026-12-01
**PBS Version:** AI PBS v1.1
**Repository:** `https://github.com/CipherVaults/Portable-Calculator-Tool-AGY` (public)

## v2.0.0 Iteration 3 UX/UI Overhaul (Stage 1) · Ready on `dev` · 1 December 2026

Stage 1 (Milestones M1–M7) of the approved **Iteration 3 UX/UI Overhaul** is complete and verified on branch `dev` (not yet promoted to `main`).

| Component | Verified v2.0.0 (`dev`) State |
|---|---|
| Custom Window Chrome & Icons | Frameless Tauri windows (`decorations: false`) with unified single-row titlebar, drag regions, top-right `— □ ✕` captions, thin Rust `window_*` + `open_manual_window` commands (`permissions: []` preserved), and 3 pure-SVG theme-adaptive App Icons (`Terminal ±`, `Daylight ±`, `Classic Win95/98 Calculator`). |
| Themes & Retro Exemption | Three first-class WCAG AA (`>= 4.5:1`, 291 pairs) + 7:1 AAA High Contrast (306 pairs) themes: `Terminal Obsidian`, `Daylight Ivory`, and authentic `Classic Retro (Windows 95/98)` across frames, icons, tools, docks, and manuals — with Scientific Pro (`AGY-100 PRO`) explicitly scoped to sculpted `Obsidian Dark` or `Daylight Ivory` physical hardware finish. |
| Zero-Formula, Zero-Scroll Workspaces | Removed all `LIVE FORMULA` panels app-wide (`0` remaining) and the left `SECTIONS` sidebar; replaced stacked PCT/DCT pages with single-active-mode pill strips (`8` PCT modes + Visual Ratio Bar + Quick `%` Chips; `6` DCT modes + `44×46px` touch calendar); promoted All-Units Comparison Matrix & 64-Bit Hardware Toggle Matrix; added dynamic Windows 11-inspired Right History & Memory Dock (`Ctrl+H`) and Focus Profiles (`All-in-One`, `Casual`, `Student Focus`, `Engineer`, `Custom`). |
| Flagship Scientific Pro & Typing Fix | Permanently removed bare `1`–`6` global tab shortcuts (`Alt+1`–`Alt+6` & `Ctrl+K` only); direct physical keyboard typing routes straight into Standard, Scientific Pro, and Programmer with tactile 2px keycap depression; upgraded `AGY-100 PRO` with in-LCD `HOME` 8-app grid and enlarged finger-friendly cross D-pad. Zero Casio branding in product UI or manuals. |
| Dual Dynamic Minis & Offline Manuals | Up to 50 concurrent Mini windows (`Basic 360×560 ↔ 590×560` with dynamic Right History; `Scientific Pro 424×756`), live shared History/Memory; bilingual Offline Interactive HTML Manual (`web/manual/index.html`, theme-synced + EN/AR RTL) + deterministic printable PDF (`docs/Portable_Calculator_Tool_User_Manual.pdf`, 201 KB). |
| Verification & Security Audit | `cargo test --workspace` (all suites passed, 0 failed), `build-web.mjs`, `check-web.mjs` (35 JS + 9 CSS clean), `check-i18n.mjs` (12 locales, 612 shared keys, 0 English leftovers), `check-unsafe.mjs`, `check-unicode.mjs`, `check-versions.mjs`, `browser-boot.mjs`, real Windows release `.exe` `desktop-visual-qa.ps1` (15 native `PrintWindow` scenes + `SMOKE_TEST_OK`), and targeted Claude CLI Security & Hygiene Audit (**5/5 PASS, zero blockers**). |

## v1.6.0 released · 30 November 2026

`main` and `dev` are at `5c857324b691bb21f169432141cf32b27278bcee` (PR #7 merge). The annotated tag `v1.6.0` points to that commit. The [GitHub Release](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/releases/tag/v1.6.0) has 8 assets, including `SHA256SUMS.txt`. The [live Web App](https://ciphervaults.github.io/Portable-Calculator-Tool-AGY/) serves v1.6.0. Release run `46488018498`, Pages run `46487927331` and the CI on `main` and `dev` all succeeded.

### Candidate record

Release baseline `85b36adafd19da0eb9a3af8128ebc90371adc2be`. The owner authorized Pass 2 from `7203f80d4b20f7248fec44c9a4075a7ba8ffa215` on `dev`. Product changes are at `f5d1b80` and their QA harness at `560eb98`. The independent security and hygiene audit of `fb5d643` found zero open security findings. One pre-existing hygiene defect in the pre-paint allowlist was fixed with a regression check. See [the dossier](SECURITY_HARDENING_DOSSIER.md#6-v160-independent-security--hygiene-audit-30-november-2026) and [E-08](EXECUTION_AND_CODING_LEDGER.md#e-08--v160-independent-audit). The owner authorized promotion to `main` and the `v1.6.0` tag on 30 November 2026.

| Component | Candidate state |
|---|---|
| Desktop and web | Settings persists the new Mini's default. Up to 50 numbered Minis share History and restore advanced calculations. About displays the live runtime, engine versions and both project links. Desktop plugin permissions are empty. |
| Date | Countdown shows the state and mark, ticking duration, target line and full calendar. Its timestamp arithmetic expands on request and remains available to Copy Steps. |
| Scientific | Six soft keys cover seven editable history sub-modes. FORMAT includes mixed fractions and engineering notation. Catalog, Tools, cursor controls and EXE work in Main and Advanced Mini. Legacy graph routes remain supported. |
| History performance | At 2,200 rows and 4× CPU throttling the final five-record median was 36.6 ms and the maximum was 40.0 ms. The separate click-to-observed-count median was 66.0 ms. |
| Engines | The unified API has 43 operations. Existing engine version numbers stay decoupled from the 1.6.0 app crates. Numerical calculus, probability and graphing use deterministic binary64. Algebra and the Run-Mat decimal evaluator use 34 significant digits. |
| Security audit | Zero open security findings across 172 changed files. Fixed FI-16: pre-paint now ignores inherited object names such as `constructor`. `check-web` executes the script to enforce this. |
| Evidence and next step | The command results and capture locations are in [the execution ledger](EXECUTION_AND_CODING_LEDGER.md). Release promotion is in [Continuation State](CONTINUATION_STATE.md). |

## Historical v1.5.0 checkpoint

The following tables record the prior milestone at the time of its handoff.

### v1.5.0 authority

- **Completed bounded scope:** **M0 (`v0.1.0-dev`)**, **M1 (Unified Rust Engine, Raw-ABI WASM & Atomic Store)**, **M2-A/M2-B (`v1.0.0`, `main` = `f885877`)**, **M3 (`v1.1.0`, `main` = `29152b5`)**, **M4-A/M4-B (`v1.2.0`, `main` = `6acc696`, tagged `v1.2.0`)**, **M5 (`v1.3.0`, `main` = `f31605e`, tagged `v1.3.0`)**, **M6 (`v1.4.0`, `main` = `acd24dd`, tagged `v1.4.0`)**, and **M7 (`v1.5.0` — 3 Complete WCAG AA Themes [Terminal / Daylight / Retro + System + Zero-Flash Pre-Paint], 12 Built-In Languages incl. Mirrored Arabic RTL, Western `0-9` / Arabic-Indic `٠-٩` Numeral Toggle, Table-Driven CLDR Plurals, Pseudo-Locales `en-XA`/`ar-XB` & Live `#/specimen` Route)** on branch `dev`.
- **Out of scope:** Modifying sibling repositories, directly pushing to `main`, creating release tags, or deploying Pages without coordinator promotion.

### Branches at v1.5.0 handoff

| Branch | Verified SHA | Remote (`origin`) | Notes |
|---|---|---|---|
| `main` | `acd24dd` | Matches `origin/main` | `v1.4.0` release (PR #5 merged from `dev`, tag `v1.4.0` pushed) |
| `dev` (M0–M6) | `acd24dd` | Merged into `main` | Full `v1.0.0` → `v1.1.0` → `v1.2.0` → `v1.3.0` → `v1.4.0` release chain |
| `dev` (M7) | Active on `dev` | Pushed on `origin/dev` | `v1.5.0` — 3 WCAG AA >= 4.5:1 themes (279 token pairs audited: Terminal min `5.36:1`, Daylight min `5.09:1`, Retro min `5.02:1`), `System` live `matchMedia`, synchronous `prepaint.js` zero-flash bootstrap (SHA-256 CSP on single-file), Canvas 2D Graphing theme re-render, 12 statically bundled zero-fetch locales (`web/src/i18n-catalogs.js`, 450 shared keys + 4 CLDR plural groups, 0 `fetch()`, 0 `Intl`), Mirrored Arabic RTL + LTR math/keypad isolation, `0-9`/`٠-٩` numeral toggle, `en-XA`/`ar-XB` pseudo-locales, live `#/specimen` route, `--theme=` & `--lang=` desktop CLI flags, 26 web/phone/Mini + 11 real Windows `.exe` visual QA captures |

### v1.5.0 component status

| Component | Version | Status | Verified Evidence |
|---|---|---|---|
| `crates/calc-num` | `1.0.0` | Verified locally + CI | `#![forbid(unsafe_code)]`, serde-only, 0 panics in `src/`, 0 `f32`/`f64`, 34-digit half-even decimal (`±9999`), 4 Rust tests + 729 Python 60-digit oracle checks |
| `crates/calc-core` | `1.0.0` | Verified locally + CI | `#![forbid(unsafe_code)]`, 0 panics in `src/`, Standard + Scientific + Programmer (`prog` module), 6 Rust tests + 423 JS `BigInt` oracle checks |
| `crates/units-core` | `1.0.0` | Verified locally + CI | `#![forbid(unsafe_code)]`, `calc-num` + `serde` only, 0 panics in `src/`, 12 NIST SP 811 / SI / IEC categories, 3 Rust tests + 524 oracle checks |
| `crates/graph-core` | `1.0.0` | Verified locally + CI | `#![forbid(unsafe_code)]`, `libm` + `serde` only, 0 panics in `src/`, 5 Rust tests + 68 analytic oracle checks (`4-fn × 1200px` WASM median `3.29 ms <= 16 ms`, native IPC median `1.85 ms <= 50 ms`) |
| `crates/date-core` | `1.0.0` | Verified locally + CI | `#![forbid(unsafe_code)]`, serde-only, 104 Rust tests + `gen_golden --check` (13,965 cases byte-exact) |
| `crates/percent-core` | `2.3.0` | Verified locally + CI | `#![forbid(unsafe_code)]`, 0 `.expect()`/`.unwrap()` in `src/`, 24 Rust tests (10,661 golden cases byte-exact) |
| `crates/pcalc-api` | `1.5.0` | Verified locally + CI | `#![forbid(unsafe_code)]`, 37 closed ops, pre-parse byte caps, `float_roundtrip`, `#[serde(deny_unknown_fields)]`, 13 Rust tests |
| `crates/pcalc-wasm` | `1.5.0` | Verified locally + CI | Raw ABI (`pc_abi`/`pc_in`/`pc_call`/`pc_out`), `--max-memory=67108864`, 884,878 B <= 1.5 MB, deterministic double-build SHA-256 verified, 24,691 goldens × 3 TZs + 275,000 random native=WASM parity |
| `crates/pcalc-store` | `1.5.0` | Verified locally + CI | `#![forbid(unsafe_code)]`, Windows + Linux atomic `DocStore`, `docs.lock`, symlink refusal, `schemaVersion`-first, FI-05/FI-13, `notes/`, 10 Rust tests |
| `src-tauri` | `1.5.0` | Verified locally + CI | `com.portablecalculator.tool`, `permissions: []`, `connect-src 'none'`, `--mini`, `--view=...`, `--theme=terminal\|daylight\|retro\|system`, `--lang=...`, `tauri-plugin-single-instance`, Windows `appkey.rs`, `--smoke-test` verified (`app=1.5.0 ... i18n=clean`) |
| `web/` & Dual Bundles | `1.5.0` | Verified locally + CI | 3 WCAG AA themes (279 token pairs >= 4.5:1), `System` option, synchronous `prepaint.js` zero-flash bootstrap (SHA-256 CSP), 12 statically bundled zero-fetch locales (`web/src/i18n-catalogs.js`, 450 shared keys + 4 CLDR plural groups, 0 `fetch()`, 0 `Intl`), Mirrored Arabic RTL + LTR math/keypad isolation, `0-9`/`٠-٩` toggle, `en-XA`/`ar-XB` pseudo-locales, live `#/specimen` route, 0 DOM sinks / `.style` writes / `@keyframes`, 26 web/phone/Mini + 11 real Windows `.exe` visual QA PNGs |
| `scripts/safety-eval.mjs` | `1.5.0` | Verified locally + CI | 2,200-row 4x-CPU latency median=26.6ms / max=41.4ms (< 50ms target), two-store Undo, newer-schema read-only guard, corrupt backup/recovery, CSV formula defense, 6 MiB note guard, 4 mutant proofs |

### v1.5.0 acceptance posture

- **Engineering verification:** M7 (`v1.5.0`) passed all local Rust, WASM, graphing/prog/units/calc oracles, 275k native=WASM parity, 3-theme 279-pair WCAG AA web audit, 12-locale CLDR i18n audit, browser-boot (3 themes + `ar`/`de`/`ja` 390px 0-overflow + `connect-src 'none'` zero-raw-key gate across `en`/`ar`/`de`/`ja`/`en-XA`/`ar-XB` + `#/specimen` + zero-flash prepaint), safety-eval, 26-shot web/phone/Mini visual QA, and 11-shot real Windows release `.exe` visual QA + `--smoke-test`; pushing `dev` for Ubuntu + Windows CI and handing off to `@verifier`.
- **Owner acceptance:** Pending `@verifier` sign-off and coordinator PR promotion to `main` + `v1.5.0` tag.
