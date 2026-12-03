# Current State — Portable Calculator Tool (Antigravity Edition)

**Last updated:** 2026-12-03
**PBS Version:** AI PBS v1.1
**Repository:** `https://github.com/CipherVaults/Portable-Calculator-Tool-AGY` (public)

## v2.3.0 Statistics and Data Lab on dev · 3 December 2026

Open **Scientific Pro → HOME → Statistics** on the desktop or in the standalone Mini. Six persistent files each hold 26 lists. Linked sorting carries the selected dependent lists and cell tags with the key. CSV and formula fill work offline. The LCD and desktop companion share their charts, trace and zoom, test results and two-way ANOVA interaction plots. The seven chart types and 12 regression choices are described in the Statistics and Data Lab chapter of each offline manual.

The verified Windows executable was built at `beb031580d3d26c65f23c67a170074b47499dbd1`. It passed the 15 standard scenes, 15 statistics scenes and five 3D scenes. 528/528 independent native and WASM cases, 528 byte-identical envelopes and 607/607 real UI observations. The UI exercised every oracle case. The set includes 96 Statistics and Data Lab cases. See [E-12](EXECUTION_AND_CODING_LEDGER.md#e-12--v230-statistics-and-data-lab) for the numerical conventions, screenshots and executable identity. Owner visual acceptance and release promotion are pending.

## v2.2.0 3D Graph on dev · 3 December 2026

The qualified product revision is `6ecb116ff0aeb634536e836fe6bef1696a40e49f`. Open Scientific Pro → HOME → 3D Graph (option G) on desktop or in the standalone Scientific Pro Mini. Up to three objects share a scene. The LCD and desktop companion show the same geometry, camera, trace position and cut. Lines, planes, spheres, cylinders, cones, explicit surfaces, parametric curves and surfaces, and profiles revolved about X or Y are available. The enclosure retains its 88 × 187.5 mm proportions.

Cross X/Y/Z displays the contour in the two remaining coordinates. The relationship solver classifies two lines, a line and a plane, or two planes. It returns a reduced rational point or line for an intersection of the stored binary64 inputs, plus the angle and shortest distance. General entered surfaces use a bounded numerical contour search and display its limits. All 12 offline manuals include the operations and worked examples.

The Windows executable passed 15 standard scenes, five dedicated 3D scenes, smoke and process cleanup. See [ledger E-11](EXECUTION_AND_CODING_LEDGER.md#e-11--v220-3d-graph) for the exact build, tests and limits.

## v2.1.0 Everyday Power on dev · 3 December 2026

The qualified product revision is `77ac5560ffa757f21e99fc029e460e8f623ac6dc`. Scientific Pro has 15 HOME apps. Calculate supports the 15 priority levels, numbered menus and dialogs, cascading edits, 26 list registers, numerical derivatives, multi-root SolveN, fraction steps and seeded sampling. Database, Financial and Probability Simulation work from the instrument and its synchronized desktop companion. Graph & Table supports horizontal and composite functions, parameter families, restricted domains, shaded inequalities, coefficient stepping, ten sketch tools and a linked table. The recurrence, distribution and spreadsheet tools share data with Calculate.

The release executable passed 15 Windows scenes and the smoke test with zero remaining processes. The five pillars passed 385/385 independent native and WASM cases with identical envelopes and 413/413 real browser observations. The database qualification also checked all 118 elements and 355 constants on both displays. The offline manual has 15 chapters in each of the 12 languages. See the [verification ledger](EXECUTION_AND_CODING_LEDGER.md#e-10--v210-everyday-power) for the build, local proof and coverage limits.

## Stage D release candidate on dev · 3 December 2026

The Windows, offline web and single-file builds passed local qualification at `079fe953653a45d1ff083693370f3ba3eaddd416`. The candidate is ready for Antigravity Swarm Gate D review. The coordinator and owner decide visual acceptance and release promotion.

The Scientific Pro enclosure uses 88 × 187.5 mm proportions in the editable FigCraft source, browser, and native Mini. Its 36 CSS px caption sits above the enclosure. HOME has four columns and three rows. The black status strip, numbered menus, tab directions and restored Mini size follow the measured reference workflows. The 390 × 844 phone retained at least 45.35 CSS px per hardware target. Windows at 125% restored the 292 × 656 client and Basic Mini with History open.

The context dock supports all 108 unit names in twelve languages. Date exposes six worked-step panels with Copy, Percentage hands off the signed numeric result, and narrow navigation accommodates long labels. The three themes, two contrast preferences, twelve locales and four form factors were exercised in the walkthrough. 264/264 independent mathematical cases passed on native and WASM, with byte-identical envelopes. The real UI passed 275/275 observations and covered all 264 engine cases.

The [execution ledger](EXECUTION_AND_CODING_LEDGER.md#e-09--v20-stage-d-release-candidate) indexes the gates, performance and reference limits. The [roadmap](../3-%20ROADMAP.md#after-the-v20-release-candidate) records the research-backed v2.1–v2.3 plans and decisions still needed through v3.0.

## Stage C on dev · 3 December 2026

The Scientific Pro bezel and app chrome use **PCT**. Settings has six navigable sections, twelve languages and a high-contrast first-run preference. Settings schema 2 preserves saved preferences and keeps newer profiles read-only. A Retro user can choose either hardware finish.

The HTML manual ships in all twelve languages on desktop, PWA and the single-file calculator. Its authored chapters live in `Documentation/manual-source/`. Run `node scripts/build-manual.mjs --check` to compare the checked-in manual with its sources.

The mathematical accuracy suite compares native and WASM envelopes with independent Decimal and 80-digit mpmath oracles, then exercises the corresponding inputs through the real calculator UI. Install the browser driver with `npm ci --prefix scripts` and Python's `mpmath==1.3.0`. After building WASM and web, run `node scripts/math-stress-qa.mjs`. Its itemized Markdown and JSON reports go to `target/math-stress/` or the directory selected by `PCT_MATH_QA_DIR`.

The preceding milestone records below describe their own builds.

## v2.0.0 Iteration 3 UX/UI Overhaul, ArtCraft 10/10 Elevation & Owner Feedback Polish Pass · Verified on `dev` · 2 December 2026

Stage 1 (Milestones M1–M7), the **ArtCraft v2.0 10/10 Visual Fidelity Elevation** (`8d5ce72`), and the **v2.0.0 Owner Feedback Fixes & Hardware Polish Pass** (verified on `dev`, pending final commit & push — not yet promoted to `main`) are complete across all automated, WASM, and visual QA gates.

| Component | Verified v2.0.0 (`dev`) State |
|---|---|
| Custom Window Chrome, Zero-Scroll Shell, Help/Manual & Credits | Frameless Tauri windows (`decorations: false`) with airy single-row titlebar, clear labeled `Help` (`#shortcutsBtn`) + `Manual` (`#manualTopBtn`) buttons, seamless borderless Windows 11-style `— □ ✕` captions (kept physically top-right even in Arabic RTL), zero outer desktop vertical scrollbar (`100dvh` containment at `>= 1024px` while preserving `130%`/`150%` AAA text scale and `< 1024px` scrolling), vertical 3-dot workbench splitter, thin Rust `window_*` + `open_manual_window` commands (`permissions: []` preserved), 3 pure-SVG theme-adaptive App Icons, clean CipherVaults publisher attribution across `#appFooter`, `#aboutModal` (`Ahmed Emara` & `CipherVaults`), all 12 locales, and the offline manual, and all cheap marketing taglines/tip banners removed. |
| Themes, Focus Polish, Settings Modal & Retro Exemption | Three first-class WCAG AA (`>= 4.5:1`, 291 pairs) + 7:1 AAA High Contrast (306 pairs) themes: `Terminal Obsidian`, `Daylight Ivory`, and authentic `Classic Retro (Windows 95/98)` across frames, icons, tools, docks, and manuals; unified single-border input focus across composite & standalone fields (zero nested double-oval outlines); rebuilt ArtCraft 04A Workspace & Focus Profiles modal (4 Focus Profile cards, 2×3 pure-CSS RTL-safe emerald pill toggle switches, `Confirm before editing saved countdowns` toggle, collapsible advanced hardware preferences); Scientific Pro (`AGY-100 PRO`) explicitly scoped to sculpted `Obsidian Dark` or `Daylight Ivory` physical hardware finish inside Retro with zero D-pad light-leak and high-contrast multi-curve Retro Graph colors (`y₁` royal blue, `y₂` vivid crimson, `y₃` forest green). |
| Flagship `AGY-100 PRO` & Archival Graph Workbench | Permanently removed bare `1`–`6` global tab shortcuts (`Alt+1`–`Alt+6` & `Ctrl+K` only); direct physical keyboard typing with 2px keycap depression; rebuilt ArtCraft 02A/02B/04B/07B `AGY-100 PRO` chassis with plump convex 3D satin-silver capsule keycaps, teal/amber dual printed legends above every keycap, dark graphite 3-zone control deck + circular matte-black D-pad (`OK` dark pill, zero Win95 bleed) + vertical `« / »` page rocker, pure archival white LCD (`NATURAL DISPLAY · 34-DIGIT RUST CORE`), colorful 3×4 12-app in-LCD `HOME` grid, and archival white high-DPI Graph Workbench (`G-Solv ▾`, `Trace`, `View Window ▾`, floating glass legend, floating dark `G-SOLV` pill, translucent shaded integral, side-by-side `FUNCTIONS` + scrollbar-free `VALUE TABLE`). Zero Casio branding in product UI or manuals. |
| ArtCraft Zero-Formula Instruments, Full DCT Overhaul & Right Dock | Zero `LIVE FORMULA` panels app-wide (`0` remaining) and no left `SECTIONS` sidebar; ArtCraft 03A Standard (clean `STANDARD` header, crisp white glyphs, full vertical fill, borderless ghost memory bar); 05A PCT (2×4 mode pills, Hero Well, Visual Ratio Bar, dual inputs + swap dial, quick `%` chips, luminous gold CTA); 05B DCT full overhaul across all 6 modes (`Countdown`, `Date Difference`, `Add / Subtract`, `Business Days`, `Age`, `Date Info`) with dynamic `#dctHeaderTitle`/`#dctHeaderSub`, cohesive Hero Wells & rounded touch calendars, Countdown `Now (live)` / `Custom start` date+time range (persisted on `CountdownItem` `startDate`/`startTime`), protected saved countdowns with theme-matched `#confirmCountdownModal` (`Update saved` / `Start new countdown` / `Cancel` + `Don't show this again`), automatic Right Dock switching (`Countdowns` ↔ `History`), and eliminated Countdown tick & partial-typing Date history spam (`allowAutoSave` only on complete date commits + 1.5s dedup); 06A Units; 06B 64-Bit Programmer; sleek Right History & Memory Dock (`Ctrl+H`). |
| Persistent Corner-Resizable Dual Minis & Offline Manuals | Up to 50 concurrent Mini windows defaulting to unpinned (`always_on_top: false`) with hardware Windows Calculator-key multi-window spawning (`new_window = true`), seamless `— □ ✕` controls, and smooth user-geometry persistence (`SettingsDoc` + `localStorage`): Basic Mini (`380×590 ↔ 655×590`, remembers custom width/height & History open/closed state via `&hist=1`) and compact corner-resizable proportional Scientific Pro Mini (`354×620` default clamped to `<= 82%` monitor height, scaling smoothly via pure-CSS container queries from `290×508` to `540×940` with zero dead space below `EXE`); bilingual Offline Interactive HTML Manual (`web/manual/index.html`, theme-synced + EN/AR RTL) + deterministic printable PDF (`docs/Portable_Calculator_Tool_User_Manual.pdf`, 201 KB). |
| Verification & Security Audit | All 10 automated gates + WASM rebuild/parity passed: `build-wasm.mjs` & `check-wasm.mjs` (`1,118,519 B <= 1.5 MB`, `299,691+` native=WASM parity), `build-web.mjs` (64 served assets + single-file HTML SHA-256 CSP), `check-web.mjs` (35 JS + 9 CSS clean; 291 AA + 306 AAA pairs clean; 0 DOM sinks / `.style` writes / `@keyframes` / physical props / raw colors), `check-i18n.mjs` (12 locales, 624 shared keys + 4 CLDR plural groups, 0 English leftovers, 0 `fetch()`, 0 `Intl`), `check-unicode.mjs` (194 text files clean), `check-unsafe.mjs`, `check-versions.mjs` (`app=2.0.0`), `cargo test --workspace`, `browser-boot.mjs`, `cargo build --release -p portable-calculator-tool --locked`, and real Windows release `.exe` `desktop-visual-qa.ps1` (15/15 native `PrintWindow` scenes + `SMOKE_TEST_OK`, `ORPHAN_PROCESS_COUNT=0`) plus targeted 10/10 Owner Feedback visual & behavioral verification captures in `F:\AGY Working Scratch\qa_v2_pass2\`; Stage 1 Claude CLI Security & Hygiene Audit (**5/5 PASS, zero blockers**). |

### Planned Next Stage — Standalone In-LCD Scientific Pro (fx-CG100-Class Independent Unit)

- **Architectural Direction:** Evolve `AGY-100 PRO` so BOTH Desktop and Scientific Pro Mini operate 100% independently inside the handheld's color LCD canvas — matching a true physical fx-CG100-class standalone graphing unit while preserving zero Casio trademarks and deterministic Rust math (`graph-core` + `calc-core`).
- **In-LCD Canvas Views & Menus:** Render live interactive multi-curve plots, `G-Solv` roots/extrema/intersections/shaded integrals, `Table of Values`, and `Equation` / `Matrix` / `Stat & Distribution` / `Calculus` / `Complex` app views and soft-key menus directly inside the handheld color LCD canvas (with Desktop's side Graph Workbench optional/synchronized rather than required for Mini).
- **Complete Physical Keycap & D-Pad Routing:** Route every physical hardware keycap, circular D-pad directional arrow + `OK`, `SHIFT`/`ALPHA`, `HOME`, `BACK`, `PAGE «/»`, `CATALOG`, `TOOLS`, `FORMAT`, and `EXE` cleanly through the active in-LCD app view so every workflow works seamlessly via hardware clicks or keyboard in both Desktop and compact Mini windows.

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
