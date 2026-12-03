# Portable Calculator Tool (Antigravity Edition)

**v3.0.0 development build** — Offline **Standard**, **Scientific**, **Programmer**, **Unit Converter (12 NIST SP 811 categories)**, **Date**, and **Percentage** Calculator for Windows, Linux, and mobile/web PWA, featuring **3 WCAG AA themes (Terminal / Daylight / Retro + System)**, **12 built-in languages including mirrored Arabic RTL + Western (`0-9`) / Arabic-Indic (`٠-٩`) numeral toggle**, table-driven CLDR plurals, zero-flash pre-paint reload persistence, a compact **Mini Pop-Out** window, and optional Windows Calculator key (`AppKey 18`) binding — powered by a single deterministic Rust calculation engine (`34-digit decimal` + `libm`-only bytecode graphing) and raw-ABI WebAssembly.

## Features

[Open the live web app](https://ciphervaults.github.io/Portable-Calculator-Tool-AGY/). The published site follows the promoted release. The changes described here are on `dev`.

Open **Scientific Pro → HOME → Geometry** to construct a figure, drag a free point with measurements locked, or trace a dependent point as another point travels along a path. The LCD and companion share the drawing. Record the measurements at each step and send them to Statistics or Spreadsheet. The offline manual includes a 3–4–5 triangle, a circle tangent, and a dilation example.

In v2.3.0, open **Scientific Pro → HOME → Statistics** for six persistent list files, twelve regression models, statistical charts, hypothesis tests and confidence intervals. The LCD and desktop companion share inputs and results. The standalone Mini offers the same operations. Open the **Statistics and Data Lab** chapter of the offline manual for worked examples.

- **100% Offline & Private:** Zero telemetry, zero network calls, zero-fetch static 12-locale i18n bundle (`web/src/i18n-catalogs.js`), strict CSP (`connect-src 'none'` on desktop and single-file HTML; SHA-256 hashed Service Worker for PWA), and least-privilege Tauri v2 capabilities (`permissions: []`).
- **3 Complete WCAG AA Themes + `System` + Zero-Flash Pre-Paint:**
  - **Terminal (default):** Signature obsidian dark terminal + warm amber-gold (`#0E0F12` / `#161822` / `#E9A715`).
  - **Daylight:** Warm archival paper palette (`#F4F1EA` / `#FBF9F4` / `#FFFDF8` / `#825800` deep gold, `#1C1B18` ink).
  - **Retro:** Crisp Win95/98 + XP-nod precision classic desktop (`#C0C0C0` / `#D4D0C8` / `#FFFFFF` wells, `#0A246A` title/accent blue, 3D bevels strictly via `box-shadow` with zero layout shift, Tahoma/Segoe UI chrome + monospace tabular numbers).
  - **`System` option** reacting live to `prefers-color-scheme`, synchronous `prepaint.js` zero-flash reload bootstrap, live Canvas 2D Graphing re-render on theme switch, `--theme=` / `--lang=` desktop CLI flags, and built-in `#/specimen` theme/contrast/RTL showcase route.
- **12 Languages + Mirrored Arabic RTL + CLDR Plurals + Numeral Toggle:**
  - Built-in static catalogs for **English (`en`), العربية (`ar`, RTL), Español (`es`), Français (`fr`), Deutsch (`de`), Português (Brasil) (`pt-BR`), Italiano (`it`), Русский (`ru`), Türkçe (`tr`), 简体中文 (`zh-Hans`), 日本語 (`ja`), 한국어 (`ko`)**, plus QA pseudo-locales **`en-XA`** & **`ar-XB`**.
  - Mirrored RTL layout via logical CSS properties (`border-inline-start`, `margin-inline-start`) while keeping mathematical equations, keypads, `HEX`/`BIN`, and plot coordinates strictly LTR-isolated (`.num-ltr` / `.math-ltr` / `<bdi>`).
  - Zero-`Intl` table-driven CLDR pluralizer (including 6-form Arabic & 4-form Slavic rules) and display-layer Western (`0-9`) vs Arabic-Indic (`٠-٩`) numeral toggle in Settings.
- **Standard Calculator (`calc-num` + `calc-core` `1.0.0`):**
  - 34-digit IEEE-754 decimal precision (`±9999` exponent range), Windows Calculator `%` semantics, immediate execution, repeat `=`, unary ops (`1/x`, `x²`, `√x`, `±`), shared 20-slot Memory Bank (`MC`/`MR`/`M+`/`M-`/`MS`/`M▾`), recessed `LIVE FORMULA` trace, and typed handoff (`→ Percentage`, `→ Scientific`).
- **Unified Scientific workspace.** Six top-level tools use Alt+1 through Alt+6. Within Scientific, Alt+F1 through Alt+F6 select Run-Mat, Graph, Table, Equation, Matrix / Vector, and Stat / Dist.
  - Run-Mat displays fractions, radicals and powers in textbook notation. FORMAT cycles through available exact, mixed, decimal, engineering and scientific representations. CATALOG inserts a function at the cursor. TOOLS changes angle units, number format and complex mode. Calculus provides numerical derivatives, signed definite integrals and finite sums.
  - Graph accepts rectangular, polar and parametric curves. G-Solv locates roots, extrema, intercepts and intersections, and hatches the area for a selected integral. The existing `--view=graphing` entry opens F2. F3 builds tables with derivatives and copies formula-safe CSV.
  - Equation solves quadratics, cubics, 2×2 or 3×3 linear systems and numerical roots near a starting point. F5 handles matrices and 3D vectors. F6 reports one-variable statistics and normal or binomial probabilities.
  - Algebra uses decimal arithmetic. Numerical calculus, graphing and probability use deterministic binary64. Quartiles use the median of each half, excluding the central observation for odd sample sizes.
  - The Run-Mat keypad supports full operator precedence, right-associative `^`, implicit multiplication (`2pi`, `3(4+5)`), `DEG | RAD | GRAD` exact special-angle reduction, `2nd` inverse/hyperbolic/exp keypad, inline byte-span syntax/domain errors, `Ans`, shared 20-slot Memory Bank, and typed handoff (`→ Percentage`, `→ Standard`).
- **Programmer Calculator (`calc-core::prog` `1.0.0`):**
  - Exact masked two's-complement integer arithmetic across **QWORD (64-bit), DWORD (32-bit), WORD (16-bit), BYTE (8-bit)** with simultaneous clickable **HEX / DEC (signed & unsigned) / OCT / BIN** readouts, safe `INT_MIN ÷ −1` / `÷ 0` handling, bitwise ops (`AND`, `OR`, `XOR`, `NOT`, `NAND`, `NOR`), **non-wrapping shifts** (`LSH`, arithmetic/logical `RSH`), circular rotates (`ROL`, `ROR`), **rotate-through-carry** (`RoL C`, `RoR C` with explicit 1-bit `CF`), interactive **64-bit Bit-Toggle Keypad**, and `LIVE FORMULA` trace.
- **12 NIST SP 811 Unit Converters (`units-core` `1.0.0`):**
  - Exact 34-digit decimal conversions (zero float drift) across **Length**, **Mass / Weight**, **Temperature** (exact affine `°C`/`°F`/`K`/`°R`), **Area**, **Volume**, **Speed**, **Time**, **Data Storage** (SI decimal `1000^n` & IEC binary `1024^n` + bits), **Energy**, **Power**, **Pressure**, and **Angle**, with `⇅ swap units`, all-units comparison strip, `A → SI base → B` `LIVE FORMULA`, and typed handoff (`→ Standard`, `→ Percentage`, `→ Scientific`).
- **F2 Graph plotter (`graph-core` `1.0.0`):**
  - Pure-Rust `#![forbid(unsafe_code)]`, `libm`-only stack bytecode compiler & adaptive sampler guaranteeing **100% bit-identical native = WASM** math across up to **6 simultaneous `y = f(x)` curves** with WCAG AA-safe curve colors, automatic **vertical asymptote/pole, step-jump & domain-boundary splitting** (`1/x`, `tan(x)`, `sqrt(x)`, `ln(x)`, `floor(x)`), visible **roots, y-intercepts & pairwise intersections**, high-DPI Canvas 2D **affine drag/pan, wheel/pinch zoom + 120 ms debounced settle resample**, **keyboard & pointer trace cursor** (`f(x)`, `dy/dx`, feature snap), **offline SVG & PNG export**, and an accessible **Table of Values** (up to 200 rows + formula-safe CSV copy).
- **Mini Calculator Pop-Out & Windows AppKey 18:**
  - Choose **Settings → Mini default mode** for Basic or Scientific Pro. Open Mini from the toolbar, Ctrl+Shift+M or the configured Windows Calculator key (AppKey 18). Use **+ New Mini** for another calculator, up to 50. Each Mini remembers its size. Desktop windows support Pin on top. Browser pop-outs require popup permission and Web Locks.
  - Each window keeps its own working calculation. Main and Mini share History. **Edit & Re-run** on a saved Scientific Pro calculation restores its sub-mode, inputs, display settings, result and steps. JSON bundles retain the editable state.
- **Spacious Notebook-Inspired Desktop Layout & Date Calculator (6 cards, `date-core` `1.0.0`):**
  - Sticky left notebook sidebar rail (`>= 1100px`, collapsing smoothly on phones with zero horizontal overflow) showing color-coded sections and Saved Countdowns.
  - **Countdown:** Clear `From: Now (live local clock)` → `Target / Finish date` flow, 8 WCAG AA-safe named marks, plain-English actions (`+ New`, `Duplicate`, `Attach Note`, `Delete`), quick pills (`new year`, `+30d`, `+100d`), a compact ticking readout, expandable arithmetic steps, and 42-cell mini calendar above the fold at `1280×800`.
  - **Date Difference**, **Add / Subtract**, **Business Days** (US/UK/Egypt/custom holidays + range calendar), **Age**, and **Date Info**.
- **Percentage Calculator (8 cards, `percent-core` `2.3.0`):**
  - **Percentage Change**, **X Is What % of Y**, **X% of Y**, **Discount**, **Reverse % (Original Value)**, **Markup & Profit Margin**, **Tax / VAT** (`add` / `extract`), and **Tip & Bill Split** (with `10%`/`15%`/`18%`/`20%` presets).
- **Tool-Scoped History, Notes & Hardened Storage (`pcalc-store` + IndexedDB v2):**
  - Defaults to **`This tool`** with segmented **`This tool | All tools | Pinned`** toggle, 2,000 standard + 2,000 protected caps, incremental writes, Show Working, Two-Store Undo, separate 6 MiB-guarded Notes, JSON bundle Export/Import, and formula-injection-safe CSV export.

## Downloads & Web App

- **GitHub Releases:** Windows NSIS installer (`.exe`), Windows MSI (`.msi`), Windows portable (`.zip`), Linux `.deb`, Linux `.AppImage`, offline Web PWA bundle (`.zip`), self-contained single-file HTML (`.html`), and `SHA256SUMS.txt`.
- **Offline Web PWA:** Served via GitHub Pages at `https://ciphervaults.github.io/Portable-Calculator-Tool-AGY/` once `main` is deployed via `.github/workflows/pages.yml`.

## Building & Verifying Locally

Requires Rust (`rust-toolchain.toml` + `wasm32-unknown-unknown` target), Node.js 20+, and Python 3 (for the 60-digit oracle and icon generator). On Windows, run Cargo/Tauri commands from PowerShell.

```powershell
# 1. Build deterministic raw-ABI WASM & dual web bundles (PWA + single-file HTML)
node scripts/build-wasm.mjs --check-twice
node scripts/build-web.mjs

# 2. Run static, i18n, safety, unicode, and version audits
node scripts/check-web.mjs
node scripts/check-i18n.mjs
node scripts/check-unsafe.mjs
node scripts/check-unicode.mjs
node scripts/check-versions.mjs

# 3. Run Rust formatting, clippy (native + wasm32), workspace tests, golden & 60-digit oracle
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

# 4. Run real Tauri smoke test, CDP browser boot (incl. connect-src 'none'), safety-eval, Web & Desktop .exe visual QA
cargo run -p portable-calculator-tool --locked -- --smoke-test
node scripts/browser-boot.mjs
node scripts/safety-eval.mjs
node scripts/visual-qa.mjs
powershell -ExecutionPolicy Bypass -File scripts/desktop-visual-qa.ps1
```

To preview the built PWA locally on loopback (`127.0.0.1`):

```powershell
node scripts/serve-web.mjs 4173
```

## Branching & Governance

Active development takes place on `dev`. The coordinator promotes accepted versions to `main` through a verified pull request and tags releases. See `Documentation/` for AI PBS v1.1 architecture, roadmap, security dossier, and verification records.

## License

See [LICENSE](LICENSE). Copyright (c) 2026 Mohamed Sayed and Ahmed Emara. All rights reserved.
