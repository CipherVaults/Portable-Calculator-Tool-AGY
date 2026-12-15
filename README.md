# Portable Calculator Tool — PCT AGY-100 PRO

[![License: Apache-2.0](https://img.shields.io/badge/License-Apache_2.0-blue.svg)](LICENSE)
[![CI](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/workflows/ci.yml/badge.svg?branch=dev)](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/workflows/ci.yml)

**`v3.0.0` release candidate on `dev` · `v2.3.0` is the latest published release** · An offline calculator suite with no telemetry, built on Rust and raw-ABI WebAssembly for **Windows**, **Linux**, the **web (installable PWA)** and a **self-contained single-file HTML** page. It centers on the **`PCT AGY-100 PRO`** scientific instrument alongside five everyday workspaces.

[**Live Web App**](https://ciphervaults.github.io/Portable-Calculator-Tool-AGY/) (serves `v2.3.0` until `v3.0.0` is published) · [**Latest Release (`v2.3.0`)**](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/releases/tag/v2.3.0) · [**Scientific Methods & Limits**](Documentation/SCIENTIFIC_METHODS_AND_LIMITS.md) · [**Security**](SECURITY.md) · [**Contributing**](CONTRIBUTING.md) · [**Build Locally**](#building--verifying-locally)

![PCT AGY-100 PRO desktop workbench in the Terminal theme: the flat-key handheld shows sqrt(8)/3 + 2^3 in Natural Display with the exact form 8 + 2√2/3, and the desktop companion shows the 34-digit decimal value](docs/screenshots/01-hero-agy-100-pro.png)
*`PCT AGY-100 PRO` on the Windows desktop (`v3.0.0` release candidate, Terminal theme). The flat-top keys keep their positions in every mode and language. The LCD shows the exact form `8 + 2√2/3` and the companion shows the 34-digit decimal value.*

> **Release status.** `v3.0.0` is a release candidate on the `dev` branch. It has passed the automated verification recorded in [Current State](Documentation/pbs/CURRENT_STATE.md). It becomes a release only after the owner's hands-on acceptance and explicit promotion to `main`. Until then, downloads and the live web app remain `v2.3.0`.

---

## What's New in `v3.0.0`

[Read the 3.0 patch notes](Documentation/RELEASE_NOTES_v3.0.0.md) for three examples and the settings that affect them. Open **About** for a shorter summary in your language.

- **Scientific opens in Calculate.** Press `HOME → I → 0` to choose Calculate, HOME or the last app at power-on. Switching workspaces preserves your draft. Choose whether to use an answer or edit the formula after a calculation.
- **Independent finishes.** Choose the AGY-100 Pro finish separately from the app theme. The P on the title bar, Mini and About follows the app theme. Obsidian brings back gold keys, blue details and charcoal surfaces. The manual pairs a textured cover with smooth pages and warm ink.
- **Offline updates.** The web app verifies each file before offering a new version. An incomplete update leaves the previous offline copy in place.

- **Geometry (`HOME → H`).** Construct points, lines, circles and polygons, lock lengths or angles and drag free points while every measurement updates. Trace analytic loci, animate a point and send the measurement table to Statistics lists or the Spreadsheet.
- **General multi-variable solver.** Solve an equation for any named variable with the others bound, for example `H = V·T − 0.5·G·T²` for `V` with `H = 14`, `T = 2`, `G = 9.8` gives `V = 16.8`. The result reports its method, status and residual.
- **Algebra and data.** Named matrix and vector registers, complex matrix entries, row operations, degree 5–6 polynomials, seeded random and modular functions, a 2,048-cell Spreadsheet with named workbooks, 999-row recurrences and a shared 20-slot Graph/Dyna function bank.
- **Statistics.** Weighted regression (including zero-frequency rows), Wilson and Clopper–Pearson binomial intervals, one-way Welch ANOVA and explicit status for improper integrals.
- **Scientific assurance (`SA3`).** Results state which arithmetic produced them: exact forms, 34-digit decimal or binary64 numerical methods, with diagnostics where they apply. See [Scientific Methods and Limits](Documentation/SCIENTIFIC_METHODS_AND_LIMITS.md).
- **A layout for each platform.** The Windows and Linux desktop app keeps independent Basic and Scientific Mini windows, and Windows can bind the keyboard's Calculator key. Browsers, tablets and phones get the full workspace sized for touch: tapping the instrument's keys does not summon the on-screen keyboard, and the PWA installs to a phone home screen with standard, maskable and Apple touch icons.
- **Illustrated offline manual.** Search 44 chapters in 12 languages. Each calculator app has a path from HOME, its controls and worked results. Select an image to enlarge it. Wide screens show the contents and a chapter outline alongside the text. On a phone, open Contents as needed. About and credits have their own entry at the end.
- **Windows Minis.** The app prepares one Mini and waits for the calculator to paint before showing it. Keep a Mini ready in the system tray or turn that off in **Settings → Advanced**. Choose **Quit completely** before unplugging a portable drive.
- **Precision fixes.** Powers of `e` are computed at the full 34 significant digits, and Student *t* and *F* results stay accurate at very large degrees of freedom.
- **Safer data handling.** Full project backups include the memory bank, Scientific session, list files and Geometry figures. PCT validates a full backup before writing it. Keep your original copy until you have checked the restored data. Linux import recovery remains under review. Pinned, marked or noted history is never evicted silently.
- **Open source.** PCT is now licensed under the [Apache License 2.0](LICENSE).

---

## At a Glance — Six Workspaces in One Offline App

Switch workspaces with **`Alt+1` – `Alt+6`**, jump anywhere with the Command Palette (**`Ctrl+K`**), or tailor the top bar with **Focus Profiles** (`All-in-One`, `Casual`, `Student`, `Engineer` or `Custom`) without losing saved work.

| Workspace | Shortcut | Highlights |
| --- | :---: | --- |
| **Standard** | `Alt+1` | 34-digit decimal arithmetic, Windows Calculator `%` behavior, repeat `=`, shared **20-slot Memory Bank**, handoffs to other tools |
| **Scientific (`PCT AGY-100 PRO`)** | `Alt+2` | Handheld instrument with a desktop companion that can follow the calculator or show an independent view, **17 HOME apps plus Settings**, Natural Display, Geometry, 2D and 3D graphing, Statistics & Data Lab, Financial (9 modes), Database (periodic table + CODATA 2022), Probability Simulation, Spreadsheet, general solver |
| **Programmer** | `Alt+3` | Exact masked two's-complement **QWORD / DWORD / WORD / BYTE** math, live **HEX / DEC / OCT / BIN**, 64-bit toggle keypad, bitwise ops including XNOR, non-wrapping shifts, rotate through carry (`CF`) |
| **Units** | `Alt+4` | **12 NIST SP 811 categories** in 34-digit decimal precision, exact affine temperatures, SI decimal and IEC binary data sizes, **All-Units Matrix** with exact-versus-rounded factor labels |
| **Date** | `Alt+5` | Live or custom-start **Countdown** with 8 named marks and a 42-cell calendar, **Date Difference**, **Add / Subtract**, **Business Days** (US/UK/Egypt/custom holidays), **Age**, **Date Info** |
| **Percentage** | `Alt+6` | **8 calculators** (`% change`, `% of total`, `x% of y`, `discount`, `reverse %`, `markup & margin`, `tax / vat`, `tip & split`) with a segmented **Ratio Bar** |

---

## `PCT AGY-100 PRO`

The **`PCT AGY-100 PRO`** is an original instrument design. Its key deck stays in place across every mode and language, including Arabic RTL. Menus such as `Catalog`, `Tools`, `G-Solv`, `Variable`, `Format` and `Settings` open inside the LCD, so key positions never shift.

![Native desktop Mini windows: a Basic Mini and a PCT AGY-100 PRO Mini with the HOME launcher](docs/screenshots/02-pocket-minis-in-lcd-os.png)
*Desktop Mini windows (Windows app): independent Basic and Scientific Minis share History and keep their own sizes.*

- **`HOME` shortcuts** — `1` Calculate · `2` Equation · `3` Distribution · `4` Statistics · `5` Graph & Table · `6` Inequality · `7` Recursion · `8` Conic · `9` 3D Graph · `A` Dynamic graph · `B` Spreadsheet · `C` Database · `D` Financial · `E` Probability Sim · `F` Param / Polar · `G` Matrix / Vector · `H` Geometry · `I` Settings.
- **Natural Display and exact forms:** Textbook fractions, radicals, powers and matrices. **`FORMAT`** cycles exact fraction or radical, mixed fraction, decimal, engineering and scientific forms, with `FIX`, `SCI` and a normal-notation threshold. Also prime factorization, `SolveN`, numerical derivatives, signed definite integrals, finite sums and Base-N mode.
- **Desktop Minis (desktop app only):** Open up to 50 Basic or Scientific Mini windows from the toolbar, **`Ctrl+Shift+M`** or, on Windows, the optional Calculator key binding. Pin a Mini on top, keep separate window sizes, share History across windows and restore saved work with **Edit & Re-run**. Browsers and phones use the regular workspace instead; existing browser Mini data can be imported once with a backup.

---

## Geometry and the General Solver (`v3.0.0`)

| Locked Right Angle While Dragging | Analytic Locus and Animation Table |
| :---: | :---: |
| ![Geometry with a locked right angle: dragging a vertex keeps the measured angle at 90 degrees on both the LCD and the desktop canvas](docs/screenshots/18-geometry-locked-angle.png) | ![Geometry locus: the midpoint M of a moving point traces a dashed circle, with the animation table below](docs/screenshots/19-geometry-locus.png) |
| *Lock a length or angle, then drag a free point. The constraint holds and the measurements update on both displays.* | *Trace the locus of a constructed point and step an animation. The table can be sent to Statistics lists or the Spreadsheet.* |

![General multi-variable solver: H = V·T − 0.5·G·T² solved for V with H = 14, T = 2 and G = 9.8 gives V = 16.8 with method and residual details](docs/screenshots/20-multi-variable-solver.png)
*General solver (`HOME → 2 → Solve for a variable`) solves `H = V·T − 0.5·G·T²` for `V` with `H = 14`, `T = 2`, `G = 9.8` and returns `V = 16.8`. The result lists its method, status and residual.*

---

## 3D and 2D Graphing

The handheld LCD and the desktop canvas draw from the same Rust graphing engine (`graph-core`).

| 3D Cross-Section (`Daylight` Theme) | 3D Line and Plane Relationship (`Terminal` Theme) |
| :---: | :---: |
| ![3D Graph cross-section of a radius-5 sphere at Z = 3, giving a radius-4 circle in the XY inset, in the Daylight theme](docs/screenshots/04-graph-3d-cross-section-daylight.png) | ![3D Graph line and plane relationship showing the intersection point, angle and shortest distance](docs/screenshots/05-graph-3d-line-plane.png) |
| *Sphere `x² + y² + z² = 25` cut at `Z = 3`: the XY inset shows the section `x² + y² = 16` (`r = 4`).* | *Line and plane analysis with the exact intersection point, incidence angle and shortest distance.* |

![2D graphing with shaded inequalities and interactive Modify parameter stepping](docs/screenshots/03-graph-2d-inequalities.png)
*2D graphing with **shaded inequalities**, interactive **`Modify`** coefficient stepping and a linked table of values.*

- **3D Graph (`HOME → 9`).** Explicit surfaces `Z = f(X, Y)`, spheres, cylinders, cones, planes, parametric curves and surfaces, and surfaces of revolution about X or Y. View presets, auto-rotation, transparency, synchronized trace, **cross-sections** on X, Y or Z planes, and **relationship readouts** (intersection, angle, distance). Independent axis ranges and edge masks where a surface crosses an undefined region.
- **2D graphing (`HOME → 5, 6, 7, 8, A or F`).** Overlay Cartesian, polar and parametric curves, conic templates, Dyna parameter animation and recursion cobweb/phase plots. Shaded inequalities, **`G-Solv`** (roots, extrema, intercepts, intersections, signed integrals, `X-Cal`/`Y-Cal`), cusp and vertical-tangent classification, pole and domain splitting, a linked table of up to 200 rows, and SVG, PNG and formula-safe CSV export.

---

## Statistics & Data Lab

| Multiple Regressions with Trace | Two-Way ANOVA (`Classic Retro` Theme) |
| :---: | :---: |
| ![Statistics and Data Lab showing several regression curves over a scatter plot with a trace cursor](docs/screenshots/06-statistics-data-lab.png) | ![Two-way ANOVA table rendered in the Classic Retro theme](docs/screenshots/07-statistics-anova-retro.png) |
| *Up to 3 regression curves over the same data with point tracing.* | *Two-way ANOVA (`SS`, `df`, `MS`, `F`, `p`) in the **Classic Retro** theme.* |

- **156 persistent lists:** 6 files × 26 lists with names, per-cell color tags, linked multi-list sorting, formula fills and CSV import/export with comma or semicolon separators and decimal point or comma.
- **12 regression models**, **7 chart types** (scatter, box, histogram with Normal overlay, broken line, bar, pie, Normal Q–Q) and **hypothesis tests and intervals**: Z and t, proportions, regression t, χ² goodness of fit and independence, 2-sample F, one-way ANOVA (including Welch) and two-way ANOVA with interaction plots.
- **New in `v3.0.0`:** weighted regression with frequency columns, Wilson and Clopper–Pearson binomial intervals, and central Normal bounds.

---

## Database, Financial Suite & Probability Simulation

| Periodic Table and CODATA 2022 Constants | Financial Suite — Compound Interest (TVM) |
| :---: | :---: |
| ![Database with gold (79 Au) selected on the handheld LCD and the desktop companion](docs/screenshots/08-database-periodic-table.png) | ![Financial suite solving the monthly payment for n = 360, I% = 6, PV = 100000](docs/screenshots/09-financial-suite-tvm.png) |
| *118 elements (IUPAC 2021 atomic weights, 4 May 2022 table) and **355 CODATA 2022** constants, offline.* | *Compound-interest TVM: `n = 360`, `I% = 6`, `PV = 100000` gives `PMT ≈ -599.5505252`.* |

- **Database (`HOME → C`).** Browse elements by series and search constants. Store a value into a variable, a Spreadsheet cell or the current expression, or keep favorites in **My Drawer**. All 118 elements can be sent to four Spreadsheet columns.
- **Financial (`HOME → D`).** Simple interest, compound interest (TVM), cash flow (`NPV`, `IRR`, `NFV`, `PBP`), amortization, interest conversion, cost/sell/margin, day count, depreciation and bonds.
- **Probability Simulation (`HOME → E`).** Compare binary outcomes, dice with 4 to 20 faces, spinners, marbles, cards or random integers. A seed reproduces a run. Without replacement, cards and marbles carry their remaining stock between trials. Integer draws repeat only across trials.

---

## Five Everyday Workspaces

| Standard Calculator & 20-Slot Memory Bank | 64-Bit Programmer |
| :---: | :---: |
| ![Standard calculator with a populated 20-slot memory bank](docs/screenshots/10-standard-memory-bank.png) | ![64-bit Programmer showing 0xCAFEBABE across HEX, DEC, OCT and BIN with the bit keypad](docs/screenshots/11-programmer-64bit-matrix.png) |
| *34-digit decimal arithmetic, Windows Calculator `%` behavior and a shared **20-slot Memory Bank**.* | *Exact masked integer math with live **HEX / DEC / OCT / BIN** and a 64-bit toggle keypad.* |

| 12 NIST SP 811 Unit Converters | Date & Countdown |
| :---: | :---: |
| ![Unit converter showing 1 km in miles to 34 digits with the All-Units Matrix](docs/screenshots/12-units-nist-converter.png) | ![Date workspace with a live countdown, custom start and calendar](docs/screenshots/13-date-countdown-calendar.png) |
| *34-digit decimal conversions with exact definitions marked separately from rounded expansions.* | *Live or custom-start countdowns with named marks and a 42-cell calendar, plus five more date calculators.* |

![Percentage calculator showing a 20.00% increase with the Ratio Bar](docs/screenshots/14-percentage-ratio-bar.png)
*Percentage (`percent-core 2.3.0`): 8 calculators with a visual **Ratio Bar** and tool-scoped History. Large inputs keep full decimal precision.*

> Images 03, 10, 11 and 14 are `v2.3.0` native captures of views that did not change visually in `v3.0.0`. All other screenshots come from the `v3.0.0` release candidate: the Windows app, or the web app at phone size.

---

## Phones, Themes, 12 Languages & the Offline Manual

| Phone Workspace (Web App, 390 × 844) | Mobile-First Manual Reader (Web App, 390 × 844) |
| :---: | :---: |
| ![The web app on a phone-sized screen with the PCT AGY-100 PRO instrument sized for touch](docs/screenshots/22-phone-scientific.png) | ![The offline manual on a phone-sized screen showing the Conic parameters and resulting ellipse](docs/screenshots/24-guide-phone.png) |
| *The instrument keys respond to touch without opening the on-screen keyboard.* | *The reference shows the parameter order, input screen and resulting graph on a phone-sized display.* |

| Settings (High Contrast) | Arabic RTL |
| :---: | :---: |
| ![Settings dialog with themes, languages and high contrast](docs/screenshots/15-settings-high-contrast.png) | ![The app mirrored for Arabic right-to-left with numbers and dates kept left-to-right](docs/screenshots/16-arabic-rtl.png) |
| *Six sections, high contrast on by default, **Terminal / Daylight / Retro / System** themes, 12 languages and 100–150% text scaling.* | *Mirrored Arabic RTL layout with a Western or Arabic-Indic digit choice and left-to-right isolation for math, HEX/BIN and dates.* |

![The Windows offline guide with navigation, the Scientific launcher and a table of HOME shortcuts](docs/screenshots/23-guide-desktop.png)
*The reference covers all six workspaces. Press `/` to search while reading. Enlarge a display, follow a link to a related topic or use Print to save a PDF. The [older PDF](docs/Portable_Calculator_Tool_User_Manual.pdf) documents v2.3.0.*

- **Three themes plus `System`:** **Terminal** (dark), **Daylight** (light) and **Retro** (classic Windows 95/98 bevels), each checked for WCAG AA contrast, with a 7:1 high-contrast mode and no flash on reload.
- **12 offline languages:** Bundled locally with no network fetch and no `Intl` dependency, including Arabic and Slavic plural rules and localized number entry (for example German `1,5` and Arabic `١٫٥`).
- **History, notes and backups:** History filters (`This tool`, `All tools`, `Pinned`), 2,000 standard and 2,000 protected entries, two-store Undo, separate notes up to 6 MiB, full JSON project backups up to 128 MiB and formula-safe CSV export.

---

## Scientific Assurance & Stated Limits

PCT states which arithmetic produced each result and what was verified. These are software checks on recorded inputs, tolerances and builds. **PCT has no institutional certification and is not approved for regulated, safety-critical or legal decisions.** See [Scientific Methods and Limits](Documentation/SCIENTIFIC_METHODS_AND_LIMITS.md) for the full method inventory.

- **Exact forms** (rational, radical and π multiples) apply only to supported expressions, special angles, odd roots, conics and 3D linear relationships.
- **34-digit decimal arithmetic** (`±9999` exponent range) is used by Standard, Calculate, Units, Financial and decimal-string Percentage requests. Nonterminating results round at 34 significant digits.
- **Binary64 numerical methods** (`libm` only, deterministic) are used for graph sampling, numerical calculus, statistics, distributions and conics. These report their method and diagnostics; an error estimate is shown only where the method provides one.
- **References are pinned:** SI definitions to the BIPM SI Brochure, 9th edition, version 4.01 (2026); constants to CODATA 2022; four NIST StRD datasets check selected statistics with declared tolerances.
- **Bounded searches:** Nonlinear regressions and general 3D contour searches work inside bounded domains and can miss solutions outside them; the UI marks unresolved searches.
- **Measurement uncertainty is not propagated.** A small residual describes one computed solution, not model suitability or measurement uncertainty.
- **Calendar bounds:** Proleptic Gregorian dates from `0001-01-01` to `9999-12-31`. Holiday presets cover 1900–2199; UK one-off holidays are verified through 2027, and Islamic holidays use tabular Hijri estimates that can differ by 1–2 days.
- **Out of scope in `v3.0.0`:** Android packaging, a programming runtime, physical calculator connections, live hardware data and exam mode.

---

## Architecture, Privacy & Security

A single Rust codebase builds the **native Tauri v2 desktop app** and a deterministic **raw-ABI WebAssembly module** that runs in a Web Worker (an embedded Blob Worker in the single-file edition).

- **Pure Rust engines (`#![forbid(unsafe_code)]`):** `calc-num` (`1.0.0`, 34-digit decimal), `calc-core` (`1.0.0`, standard, scientific, programmer, equations, matrices, spreadsheet, statistics), `units-core` (`1.0.0`), `graph-core` (`1.0.0`, `libm`-only 2D/3D), `date-core` (`1.0.0`), `percent-core` (`2.3.0`).
- **Host crates:** `pcalc-api` (closed JSON operation router with per-operation size caps), `pcalc-wasm` (raw-ABI WebAssembly with a 64 MiB memory ceiling), `pcalc-store` (atomic local desktop storage) and `src-tauri` (desktop shell).
- **No network at runtime:** No telemetry, analytics, remote fonts or CDN requests. The Content Security Policy sets `connect-src 'none'` on desktop, web and single-file builds, and the desktop app grants no Tauri plugin permissions (`permissions: []`).
- **Tested boundaries:** Every CI run checks native and WebAssembly results for byte-identical output, and an adversarial suite (`scripts/security-v3-qa.mjs`) exercises malformed requests, oversized and corrupt backups, storage failures in the middle of an import, and script or prototype-pollution payloads in imported data and URLs.
- **Reporting a vulnerability:** See [SECURITY.md](SECURITY.md) for supported versions, private reporting and the honest limits of the offline design.

---

## Downloads & Live Web App

- **Live web app (installable PWA, `v2.3.0` until promotion):** [https://ciphervaults.github.io/Portable-Calculator-Tool-AGY/](https://ciphervaults.github.io/Portable-Calculator-Tool-AGY/)
- **Latest published release ([`v2.3.0`](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/releases/tag/v2.3.0)).** `v3.0.0` assets will be published with the same names after promotion.

| Platform / Format | Release Asset (`v2.3.0`) |
| --- | --- |
| **Windows Installer (NSIS)** | `portable-calculator-tool-v2.3.0-windows-x64-setup.exe` |
| **Windows Installer (MSI)** | `portable-calculator-tool-v2.3.0-windows-x64.msi` |
| **Windows Portable** | `portable-calculator-tool-v2.3.0-windows-portable.zip` |
| **Linux (Debian / Ubuntu)** | `portable-calculator-tool-v2.3.0-linux-amd64.deb` |
| **Linux (AppImage)** | `portable-calculator-tool-v2.3.0-linux-x86_64.AppImage` |
| **Offline Web PWA Bundle** | `portable-calculator-tool-v2.3.0-web-pwa.zip` |
| **Self-Contained Single-File HTML** | `portable-calculator-tool-v2.3.0-single-file.html` |
| **Checksums** | `SHA256SUMS.txt` |

---

## Building & Verifying Locally

Requires **Rust** (pinned by `rust-toolchain.toml`, with the `wasm32-unknown-unknown` target), **Node.js 22+**, **Python 3** for the reference oracles and Chromium or Chrome for the browser suites. On Windows, run `cargo` from PowerShell. [CONTRIBUTING.md](CONTRIBUTING.md) lists every gate.

```powershell
# 1. Install the locked build and QA tools
npm ci --ignore-scripts --prefix scripts

# 2. Build the deterministic WebAssembly engine (built twice, must match), the manual and both web bundles
node scripts/build-wasm.mjs --check-twice
node scripts/build-manual.mjs --check
node scripts/build-web.mjs

# 3. Static web, i18n, unsafe containment, Unicode hygiene and version checks
node scripts/check-web.mjs
node scripts/check-i18n.mjs
node scripts/check-unsafe.mjs
node scripts/check-unicode.mjs
node scripts/check-versions.mjs

# 4. Rust formatting, Clippy (native + wasm32), tests, golden data, oracles and native/WASM parity
cargo fmt --all -- --check
cargo clippy --workspace --all-targets --locked -- -D warnings
cargo clippy -p calc-num -p calc-core -p units-core -p graph-core -p date-core -p percent-core -p pcalc-api -p pcalc-wasm --target wasm32-unknown-unknown --locked -- -D warnings
cargo test --workspace --locked
cargo run -p date-core --example gen_golden --locked -- --check
python scripts/check-calc-oracle.py
node scripts/check-prog-units-oracle.mjs
node scripts/check-graph-oracle.mjs
node scripts/check-scientific-oracle.mjs
node scripts/check-wasm.mjs

# 5. Safety, security and browser suites
node scripts/safety-eval.mjs --ci
node scripts/security-v3-qa.mjs
node scripts/browser-boot.mjs
node scripts/manual-qa.mjs

# 6. Desktop build and native visual QA (Windows)
cargo build --release --locked -p portable-calculator-tool
powershell -ExecutionPolicy Bypass -File scripts/desktop-visual-qa.ps1 -SkipBuild
```

Preview the built offline PWA on loopback (`127.0.0.1`):

```powershell
node scripts/serve-web.mjs 4173
```

---

## Contributing, Governance & License

- **Contributing:** Read [CONTRIBUTING.md](CONTRIBUTING.md). Pull requests target `dev`; `main` receives reviewed release promotions only. Report vulnerabilities privately as described in [SECURITY.md](SECURITY.md).
- **Project records.** Start with the [reviewer guide](Documentation/REVIEWER_GUIDE.md) for numerical references, acceptance checks and open questions. See also [methods and limits](Documentation/SCIENTIFIC_METHODS_AND_LIMITS.md) and the [v3 scope matrix](Documentation/pbs/V3_CONFORMANCE_MATRIX.md).
- **License:** Copyright 2026 Ahmed Emara. Licensed under the [Apache License, Version 2.0](LICENSE). See [NOTICE](NOTICE) for attributions, third-party components and reference data. Releases before `v3.0.0` were published without an open-source license; their terms are unchanged.

---

## Credits

- **Creator and sole owner:** Ahmed Emara.
- **Publisher:** [CipherVaults](https://github.com/CipherVaults).
- **AI development credits:** Gemini 4 Neon xHigh · GPT-6.2 Astra Ultra · Claude Opus 5.5 xHigh · GPT-6.3 Astra Persistent. These AI models helped write and verify the code, tests and documentation under the owner's direction. The app's About dialog and the offline manual list the same credits.

### Tools used

We used ArtCraft and other tools to design, build and test PCT. You don’t need to install them.

| Work | Tools |
| --- | --- |
| Interface and key markings | FigCraft · VectorCraft |
| Case and key geometry | CADCraft · SolidCraft |
| Materials and surface grain | MaterialCraft · TextureCraft |
| Video analysis | FilmCraft · FFmpeg |
| Key sound studies | SoundCraft |
| 3D modeling and assembly | Blender |
| Path-traced lighting references | Unreal Engine 5.9 |
| Interactive 3D prototype | WebGL 2 |
| Calculation engine and desktop app | Rust · WebAssembly · Tauri |
| Automated tests | Playwright · GitHub Actions |
