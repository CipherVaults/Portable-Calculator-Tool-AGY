# Portable Calculator Tool — PCT AGY-100 PRO

**`v3.0.0` (`dev`) · `v2.3.0` (latest promoted release)** · 100% offline, zero-telemetry Rust + raw-ABI WebAssembly calculator suite for **Windows**, **Linux**, **Web PWA**, and **self-contained single-file HTML** — centered on the **`PCT AGY-100 PRO`** scientific handheld workbench alongside five dedicated everyday workspaces.

[**Live Web App**](https://ciphervaults.github.io/Portable-Calculator-Tool-AGY/) · [**Latest Release (`v2.3.0`)**](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/releases/tag/v2.3.0) · [**139-Page Offline Manual (PDF)**](docs/Portable_Calculator_Tool_User_Manual.pdf) · [**Precision & Scope Limits**](#architecture-offline-security--stated-limits) · [**Build Locally**](#building--verifying-locally)

![PCT AGY-100 PRO Desktop Workbench showing Natural Display textbook radical math on the handheld LCD synced with live 2D Graph & Table and shaded definite integral](docs/screenshots/01-hero-agy-100-pro.png)
*`PCT AGY-100 PRO` Desktop Workbench (`v2.3.0`, Terminal theme): 1:1 fixed-deck handheld with Natural Display textbook notation paired with a synchronized desktop Graph & Table companion and shaded definite integral (`∫ = 0.25`).*

> **Active on `dev` (`v3.0.0`):** Adds interactive **Geometry** (`HOME → H`: constructions, locked-measurement dragging, analytic loci, animations, and Statistics/Spreadsheet transfer), GPT-6 Pro audit mathematical & persistence hardening (strict Real/Complex mode, zero-`Intl` locale parsing, atomic v2 project backups, 34-digit decimal Percentage strings, cusp/pole guards, 20-slot shared Graph/Dyna bank, degree 5–6 polynomials, 2048-cell Spreadsheet), and `AGY-100 PRO` mobile touch & edge-to-edge LCD power-off QoL. The gallery below showcases verified native `v2.3.0` builds; `v3.0.0` screenshots refresh on promotion to `main`.

---

## At a Glance — Six Workspaces in One Offline App

Switch workspaces with **`Alt+1` – `Alt+6`**, jump anywhere via the Command Palette (**`Ctrl+K`**), or tailor the top bar with **Focus Profiles** (`All-in-One`, `Casual`, `Student`, `Engineer`, or `Custom`) without losing saved work.

| Workspace | Shortcut | Core Highlights in `v2.3.0` |
| --- | :---: | --- |
| **Standard** | `Alt+1` | 34-digit decimal arithmetic, Windows Calculator `%` semantics, repeat `=`, shared **20-Slot Memory Bank**, typed handoffs |
| **Scientific (`PCT AGY-100 PRO`)** | `Alt+2` | 1:1 original handheld + synchronized desktop companion, **16-App In-LCD `HOME` Launcher**, Natural Display, 2D & 3D Graphing, Statistics & Data Lab, Financial (9 modes), Database (Periodic Table + CODATA), Prob Sim, Spreadsheet |
| **Programmer** | `Alt+3` | Exact masked two's-complement **QWORD / DWORD / WORD / BYTE** integer math, live **HEX / DEC / OCT / BIN**, **16-Pod 64-Bit Toggle Keypad**, bitwise ops, non-wrapping shifts, rotate-through-carry (`CF`) |
| **Units** | `Alt+4` | **12 NIST SP 811 categories** in 34-digit decimal precision, exact affine temperatures, SI decimal & IEC binary data storage, interactive **All-Units Matrix** |
| **Date** | `Alt+5` | Live or custom-start **Countdown** with 8 named marks & 42-cell mini calendar, **Date Difference**, **Add / Subtract**, **Business Days** (US/UK/Egypt/custom holidays), **Age**, **Date Info** |
| **Percentage** | `Alt+6` | **8 dedicated calculators** (`% change`, `% of total`, `x% of y`, `discount`, `reverse %`, `markup & margin`, `tax / vat`, `tip & split`) with live segmented **Ratio Bar** |

---

## `PCT AGY-100 PRO` — Fixed-Deck Handheld, 16-App In-LCD OS & Dual Dynamic Minis

Designed from the ground up as an original **`PCT AGY-100 PRO`** scientific instrument with **zero third-party trademarks**, the handheld keeps its physical key deck strictly locked in place across every mode and language — including Arabic RTL. All menus (`Catalog`, `Tools`, `G-Solv`, `Variable`, `Format`, `Settings`) render cleanly inside the LCD viewport so muscle memory never shifts.

![Dual Dynamic Pocket Minis and PCT AGY-100 PRO In-LCD OS: Basic Pocket Mini, 16-App HOME Launcher, and In-LCD G-Solv overlay](docs/screenshots/02-pocket-minis-in-lcd-os.png)
*Left to right: **Basic Pocket Mini** with active calculation and Memory counter (`M▾ (2)`), **`PCT AGY-100 PRO` Pocket Mini** displaying the **16-App `HOME` Launcher**, and the **In-LCD `G-Solv` overlay** over a live shaded graph while every physical key stays locked in place.*

- **16-App In-LCD `HOME` Launcher (`1` – `G`):** `1` Calculate · `2` Statistics · `3` Distribution · `4` Spreadsheet · `5` Graph & Table · `6` Dynamic graph · `7` Conic · `8` Param / Polar · `9` Recursion · `A` Equation · `B` Inequality · `C` Matrix / Vector · `D` Database · `E` Financial · `F` Probability Sim · `G` 3D Graph.
- **Natural Display & Exact-Form Cycling:** Textbook fractions, radicals, powers, and matrices with **`FORMAT`** cycling (exact fraction/radical, mixed fraction, decimal, engineering, scientific), prime factorization (`Factor`), numerical root-finding (`SolveN`), numerical derivatives (`d/dx`, `d²/dx²`), signed definite integrals, finite sums, Base-N mode, and sparse `A1–Z999` Spreadsheet (`CellIf` and formula recalculation).
- **Dual Dynamic Minis (up to 50 independent windows):** Pop out compact **Basic** or **`PCT AGY-100 PRO`** Minis via the toolbar, **`Ctrl+Shift+M`**, or optional Windows Calculator key (**`AppKey 18`**) registration. Toggle **Basic / Sci Pro** per window, pin windows always-on-top on desktop, persist independent window sizes, share live History across all windows, and restore saved scientific workspaces via **Edit & Re-run**.

---

## 3D Graph Flagship (`v2.2.0`) & 2D Pro Graphing

Both the handheld LCD and desktop canvas stay synchronized against the same Rust graphing engine (`graph-core`).

| 3D Cross-Section Slicing (`Daylight` Theme) | 3D Analytic Line & Plane Relationships (`Terminal` Theme) |
| :---: | :---: |
| ![3D Graph Cross-Section of a radius-5 sphere sliced at Z = 3 yielding a radius-4 circle in the XY inset in Daylight theme](docs/screenshots/04-graph-3d-cross-section-daylight.png) | ![3D Graph Line and Plane intersection showing INTERSECT at (3, 2, 2), 45 degree angle, and 0 shortest distance](docs/screenshots/05-graph-3d-line-plane.png) |
| *Sphere (`x² + y² + z² = 25`) sliced at `Z = 3`: live 2D XY inset and analytic section equation `x² + y² = 16` (`r = 4`) in the **Daylight** theme.* | *Line and plane `Z = 2` analysis: exact intersection point `(3, 2, 2)`, `45°` incidence angle, and `0` shortest distance.* |

![2D Shaded Inequalities with interactive Modify parameter stepping](docs/screenshots/03-graph-2d-inequalities.png)
*2D Graphing with **Shaded Inequalities** (`y ≥ Ax² - 1` solid boundary, `y < 2 - x` dashed boundary), interactive **`Modify`** parameter stepping (`A = 2`), and live Table of Values.*

- **3D Graph (`HOME → G`):** Explicit surfaces `Z = f(X, Y)`, spheres, cylinders, cones, planes, 3D parametric curves, parametric surfaces (such as a torus), and surfaces of revolution (`X`/`Y` axes). Includes isometric/front/top/side presets, auto-rotation, transparent mode, synchronized trace coordinates, **analytic Cross-Section slicing** (`X`, `Y`, `Z` planes with 2D inset), and **geometric Relationship readouts** (intersection points, angles, orthogonal and skew distances).
- **2D Pro Graphing (`HOME → 5–9`):** Up to 6 simultaneous curves (`y = f(x)`, `x = f(y)`, polar, parametric, conic templates, dynamic parameter animation, and recursion cobweb/phase plots), **shaded inequalities** (union & intersection) with live **`Modify`** stepping, **`G-Solv`** (roots, maxima/minima, y-intercepts, intersections, signed definite integrals, `X-Cal`/`Y-Cal`), automatic vertical asymptote/pole and domain-boundary splitting, synced Table of Values (up to 200 rows), and offline SVG, PNG, and formula-safe CSV export.

---

## Full Statistics & Data Lab (`v2.3.0`)

Open **Scientific → `HOME` → Statistics** (in either the full workbench or the standalone Pocket Mini) for a complete offline statistics workspace synced across handheld LCD and desktop panels.

| Simultaneous Multi-Regression & Trace (`Terminal` Theme) | Two-Way ANOVA & Interaction Plot (`Classic Retro` Theme) |
| :---: | :---: |
| ![Statistics and Data Lab displaying three simultaneous regression curves with live trace cursor](docs/screenshots/06-statistics-data-lab.png) | ![Two-Way ANOVA table and interaction plot rendered in the Classic Win95/98 Retro theme](docs/screenshots/07-statistics-anova-retro.png) |
| *Up to 3 simultaneous regression curves (`ax+b`, `ax²+bx+c`, `a+b ln x`) overlaid with interactive point tracing (`2, 5`).* | *Two-Way ANOVA (`SS`, `df`, `MS`, `F`, `p`) with synced interaction plot in the **Classic Win95/98 Retro** theme.* |

- **156 Persistent Data Lists:** 6 persistent list files × 26 lists (`List 1`–`List 26`), custom list names, per-cell color tags, linked multi-list sorting, formula fills (`Seq(x²,x,1,5)`, `List 1 × 2`), and CSV import/export supporting comma or semicolon separators and decimal point or comma formatting.
- **12 Regression Models:** Linear (`ax + b`, `a + bx`), Med–Med, Quadratic, Cubic, Quartic, Logarithmic (`a + b ln x`), Exponential (`a·e^(bx)`, `a·b^x`), Power (`a·x^b`), Sinusoidal (`a sin(bx + c) + d`), and Logistic (`c / (1 + a·e^(-bx))`) — with point prediction (`ŷ`), residual list export, and one-click saving to Graph slots.
- **7 Statistical Charts:** Scatter, Box Plot (with `1.5 × IQR` outlier markers), Histogram (custom start/width + Normal density curve overlay), Broken Line, Bar, Pie, and Normal Q–Q plot.
- **12 Hypothesis Tests & Confidence Intervals:** 1-/2-sample Z and t tests & intervals, 1-/2-proportion Z, Regression t, χ² goodness-of-fit and independence (with contribution lists), 2-sample F, and **One-Way & Two-Way ANOVA** with interaction plots.

---

## Scientific Database, Financial Suite & Probability Sim (`v2.1.0`)

| Full-Color Periodic Table & 2022 CODATA Constants | Financial Suite — 9 Modes (Compound Interest TVM) |
| :---: | :---: |
| ![Database Periodic Table with Gold (79 Au) selected on both handheld LCD and desktop](docs/screenshots/08-database-periodic-table.png) | ![Financial Suite Compound Interest TVM solving for monthly payment on both LCD and desktop](docs/screenshots/09-financial-suite-tvm.png) |
| *118-element color-coded Periodic Table (**IUPAC 2021** / 4 May 2022 table) with `79 · Au Gold` synced across LCD and desktop, plus **355 CODATA 2022** physical constants and custom **My Drawer** favorites.* | *9-mode Financial engine solving Compound Interest TVM (`n = 360`, `I% = 6`, `PV = 100000` → `PMT ≈ -599.5505252`) with full amortization, cash-flow, and bond support.* |

- **Database (`HOME → D`):** Browse all **118 elements** by chemical series and search **355 physical constants** (2022 CODATA / NIST) completely offline. Store any value directly into variables (`A–Z`), Spreadsheet cells, or the active expression, or customize entries in **My Drawer**.
- **Financial Suite (`HOME → E`):** 9 dedicated modes — **Simple Interest**, **Compound Interest (TVM)**, **Cash Flow** (`NPV`, `IRR`, `NFV`, `PBP`, including named `List 1–26` cash flows), **Amortization**, **Interest Conversion** (`EFF` / `APR`), **Cost / Sell / Margin**, **Day Count** (`365` / `360`), **Depreciation** (`SYD`, `SL`, `FP`, `DB`), and **Bond** (Price / Yield).
- **Probability Simulation (`HOME → F`):** 6 seeded offline simulations — **Coin Toss**, **Roll Dice**, **Spinner**, **Draw Marbles**, **Draw Cards**, and **Random Integer** — with custom event weights, live histograms, frequency tables, and direct export to `List 1–26`.

---

## Five Everyday Workspaces

| Standard Calculator & 20-Slot Memory Bank | 64-Bit Programmer & 16-Pod Bit Matrix |
| :---: | :---: |
| ![Standard Calculator showing calculation and populated 20-slot Memory Bank](docs/screenshots/10-standard-memory-bank.png) | ![64-Bit Programmer showing 0xCAFEBABE across HEX, DEC, OCT, BIN and glowing 16-pod bit matrix](docs/screenshots/11-programmer-64bit-matrix.png) |
| *34-digit decimal arithmetic, Windows Calculator `%` behavior, shared **20-Slot Memory Bank** (`M1`–`M20`), and one-click `→ Percentage` / `→ Scientific` handoffs.* | *Exact masked **QWORD / DWORD / WORD / BYTE** two's-complement math (`0xCAFEBABE`), live **HEX / DEC / OCT / BIN**, safe `INT_MIN ÷ −1` / `÷ 0`, non-wrapping shifts, rotate-through-carry (`CF`), and interactive **64-Bit Toggle Keypad**.* |

| 12 NIST SP 811 Unit Converters & All-Units Matrix | Date & Countdown (Custom Start + 42-Cell Calendar) |
| :---: | :---: |
| ![12 NIST Unit Converters converting 1 km to miles to 34 digits alongside the All-Units Matrix](docs/screenshots/12-units-nist-converter.png) | ![Date and Countdown workspace showing active ticking milestone countdown, Custom Start toggle, and 42-cell calendar](docs/screenshots/13-date-countdown-calendar.png) |
| *34-digit decimal conversions across **Length, Mass, Temperature, Area, Volume, Speed, Time, Data Storage (SI & IEC), Energy, Power, Pressure, and Angle**, showing exact definitions and live comparison cards.* | *Live ticking or **Custom Start** countdowns with 8 named marks, 42-cell mini calendar, and Saved Countdowns — alongside **Date Difference**, **Add / Subtract**, **Business Days** (US/UK/Egypt/custom holidays), **Age**, and **Date Info**.* |

![Percentage Calculator showing 8 modes, 20.00% increase result, segmented Ratio Bar, and tool-scoped History](docs/screenshots/14-percentage-ratio-bar.png)
*Percentage Tool (`percent-core 2.3.0`): 8 modes (`% change`, `% of total`, `x% of y`, `discount`, `reverse %`, `markup & margin`, `tax / vat`, `tip & split`), visual **Ratio Bar**, quick adjustment chips, and live tool-scoped History.*

---

## Themes, 6-Section Settings, 12 Languages (Mirrored Arabic RTL) & Offline Manual

| Redesigned 6-Section Settings (High Contrast Default) | Mirrored Arabic RTL Layout |
| :---: | :---: |
| ![Redesigned 6-section PCT Settings modal showing Terminal, Daylight, Retro, System themes and High Contrast default](docs/screenshots/15-settings-high-contrast.png) | ![Full mirrored Arabic RTL Date Countdown workspace with LTR-isolated numbers and dates](docs/screenshots/16-arabic-rtl.png) |
| *6 clear sections, **High contrast** enabled by default, **Terminal / Daylight / Retro / System** themes, 12 languages, and **100% – 150%** text scaling.* | *Full logical-CSS mirrored **Arabic RTL** layout with Western (`0-9`) / Arabic-Indic (`٠-٩`) numeral toggle and strict LTR isolation for math, HEX/BIN, and dates.* |

![PCT AGY-100 PRO 12-Language Offline User Manual open to Chapter 17 Statistics and Data Lab](docs/screenshots/17-offline-manual-12lang.png)
*Built-in **12-Language PCT-Style Offline Manual** (`EN`, `العربية`, `ES`, `FR`, `DE`, `PT-BR`, `IT`, `RU`, `TR`, `中文`, `日本語`, `한국어`) with 17 chapters, chapter search, theme sync, and `Print / PDF` export (also tracked at [docs/Portable_Calculator_Tool_User_Manual.pdf](docs/Portable_Calculator_Tool_User_Manual.pdf)).*

- **3 WCAG AA Themes + `System`:** **Terminal** (obsidian dark + amber-gold), **Daylight** (warm archival paper — shown in 3D Cross-Section above), and **Retro** (classic Win95/98 bevels via `box-shadow` with zero layout shift — shown in Statistics ANOVA above), backed by synchronous `prepaint.js` zero-flash reload.
- **12 Offline Languages & Table-Driven CLDR Plurals:** Static zero-fetch bundle (`web/src/i18n-catalogs.js`) with zero `Intl` dependency, including 6-form Arabic and 4-form Slavic plural rules.
- **Tool-Scoped History, Notes & Local Backups:** Defaults to **`This tool`** with **`This tool | All tools | Pinned`** filters, 2,000 standard + 2,000 protected entry caps, Two-Store Undo, separate 6 MiB-guarded Notes, JSON backup/import, and formula-injection-safe CSV export.

---

## Architecture, Offline Security & Stated Limits

### Workspace Crates & Engine Architecture

A single Rust codebase compiles both into the **native Tauri v2 desktop binary** and into a deterministic **raw-ABI WebAssembly (`wasm32-unknown-unknown`) module** executed inside a dedicated Web Worker (including an embedded Blob Worker in the single-file HTML edition).

- **Pure Rust Core Crates (`#![forbid(unsafe_code)]`):** `calc-num` (`1.0.0`, 34-digit decimal arithmetic), `calc-core` (`1.0.0`, Standard / Scientific / Programmer / Equations / Matrices / Spreadsheet / Statistics), `units-core` (`1.0.0`, 12 NIST SP 811 categories), `graph-core` (`1.0.0`, `libm`-only 2D/3D bytecode compiler & sampler), `date-core` (`1.0.0`, proleptic Gregorian calendar & countdown engine), `percent-core` (`2.3.0`, 8 percentage calculators).
- **Host & Storage Crates:** `pcalc-api` (closed JSON operation router with per-operation request byte caps), `pcalc-wasm` (deterministic raw-ABI WASM export, 64 MiB linear-memory ceiling), `pcalc-store` (durable local desktop storage), and `src-tauri` (Tauri v2 desktop shell).

### Offline Privacy & Security Posture

- **Zero network runtime:** Zero telemetry, zero analytics, zero remote fonts or CDN fetches.
- **Hardened browser & desktop policies:** Strict Content Security Policy (`connect-src 'none'` on desktop and single-file HTML; SHA-256 hashed Service Worker cache for PWA) and least-privilege Tauri v2 capabilities (`permissions: []`).
- **Verified native/WASM parity (`v2.3.0`):** Qualification on the `v2.3.0` build verified 528 independent reference cases (NIST Norris/SiRstv, SciPy, NumPy, mpmath, Python CSV), 24,789 date/core goldens across three time zones, and 275,000 randomized requests byte-identical between native Rust and WASM on tested Windows and Ubuntu x86_64 hosts.

### Stated Precision & Scope Limits

To keep claims accurate and transparent, PCT declares its numeric tiers and boundaries explicitly (also viewable offline inside **About → Stated Limits**):

- **34-digit decimal scalar tier:** Standard, Run-Mat decimal expressions, Unit Converter, and Percentage evaluate decimal scalars to 34 significant digits (`±9999` exponent range). Exact rational / radical display is available on supported Run-Mat exact paths; nonterminating derived constants and conversions round at 34 digits.
- **Deterministic binary64 tier:** 2D/3D graphing, numerical derivatives/integrals, probability distributions, statistical regressions, and inference tests use deterministic `libm`-only IEEE-754 binary64 arithmetic.
- **Numerical search bounds:** Nonlinear regressions (such as sinusoidal and logistic fits) and general 3D implicit contour searches operate over bounded numerical search domains and can miss solutions outside those bounds; the UI identifies unresolved searches.
- **Calendar & holiday bounds:** Proleptic Gregorian civil dates cover `0001-01-01` through `9999-12-31`. Built-in holiday presets cover `1900–2199` (UK one-off bank holidays are verified through 2027; Islamic holiday presets use tabular Hijri estimates and may differ by 1–2 days from locally announced dates; month-end addition clamps, e.g., `Jan 31 + 1 month = Feb 28/29`).
- **Scope in `v2.3.0`:** Interactive Euclidean Geometry is not included in `v2.3.0` (planned for a future release); Python scripting and physical calculator USB connectivity are out of scope.

---

## Downloads & Live Web App

- **Live Offline-Capable Web PWA:** [https://ciphervaults.github.io/Portable-Calculator-Tool-AGY/](https://ciphervaults.github.io/Portable-Calculator-Tool-AGY/)
- **GitHub Releases ([`v2.3.0`](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/releases/tag/v2.3.0)):**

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

Requires **Rust** (pinned by `rust-toolchain.toml` + `wasm32-unknown-unknown` target), **Node.js 22+**, and **Python 3** (for the 60-digit decimal oracle and reference checks). On Windows, run from PowerShell.

```powershell
# 1. Install locked build/QA scripts dependencies
npm ci --ignore-scripts --prefix scripts

# 2. Build deterministic raw-ABI WASM (verified twice for byte-identity) & dual web bundles
node scripts/build-wasm.mjs --check-twice
node scripts/build-web.mjs

# 3. Run static web, i18n, unsafe containment, Unicode hygiene, and version audits
node scripts/check-web.mjs
node scripts/check-i18n.mjs
node scripts/check-unsafe.mjs
node scripts/check-unicode.mjs
node scripts/check-versions.mjs

# 4. Run Rust formatting, Clippy (native + wasm32), workspace tests, goldens & math oracles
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

# 5. Run Tauri smoke test, safety evaluation, browser boot & visual QA (Windows)
cargo run -p portable-calculator-tool --locked -- --smoke-test
node scripts/safety-eval.mjs --ci
node scripts/browser-boot.mjs
node scripts/visual-qa.mjs
powershell -ExecutionPolicy Bypass -File scripts/desktop-visual-qa.ps1
```

Preview the built offline PWA locally on loopback (`127.0.0.1`):

```powershell
node scripts/serve-web.mjs 4173
```

---

## Branching, Documentation & License

- **Governance:** Active feature work takes place on `dev`; verified releases are promoted to `main` via pull request and tagged. See `Documentation/` for PBS architecture, roadmap, security hardening dossier, and qualification records.
- **License:** See [LICENSE](LICENSE). Copyright (c) 2026 Mohamed Sayed and Ahmed Emara. All rights reserved. Source is published for transparency and review (`UNLICENSED`).
