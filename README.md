# Portable Calculator Tool (Antigravity Edition)

**v1.0.0** — Offline dark-terminal Date & Percentage Calculator for Windows, Linux, and mobile/web PWA, powered by a single pure Rust calculation engine and raw-ABI WebAssembly.

## Features

- **100% Offline & Private:** Zero telemetry, zero network calls, strict CSP (`connect-src 'none'` on desktop and single-file HTML; SHA-256 hashed Service Worker for PWA), and least-privilege Tauri v2 capabilities (`permissions: []`).
- **Date Calculator (6 cards, `date-core` `1.0.0`):**
  - **Countdown:** Live 1-second timer, multiple saved countdowns, quick pills (`new year`, `+30d`, `+100d`), and interactive 42-cell mini calendar above the fold.
  - **Date Difference:** Exact years/months/days breakdown plus totals in days, weeks, hours, minutes, and seconds.
  - **Add / Subtract:** Calendar and business-day arithmetic with month-end clamping (`Jan 31 + 1 month = Feb 28/29`).
  - **Business Days:** Custom weekends, US/UK/Egypt holiday presets, Hijri offset adjustment, custom holidays, interactive range picker mini calendar, and holiday hit list.
  - **Age:** Exact age, lifetime totals, Feb 29 birthday rule (`Feb 28` / `Mar 1`), and next birthday countdown.
  - **Date Info:** Weekday, ISO week, day of year, quarter, leap year, Unix timestamp, Julian day number, and interactive mini calendar.
- **Percentage Calculator (8 cards, `percent-core` `2.3.0`):**
  - **Percentage Change**, **X Is What % of Y**, **X% of Y**, **Discount**, **Reverse % (Original Value)**, **Markup & Profit Margin**, **Tax / VAT** (`add` / `extract`), and **Tip & Bill Split** (with `10%` / `15%` / `18%` / `20%` presets).
- **Single Deterministic Engine:** Native desktop IPC and Web Worker raw-ABI WASM (`pc_abi`, `pc_in`, `pc_call`, `pc_out` — zero `wasm-bindgen`) share 100% byte-identical outputs across `UTC`, `America/New_York`, and `Africa/Cairo`.
- **Hardened Local Storage (`pcalc-store`):** Cross-platform atomic writes, exclusive `docs.lock`, symlink refusal, `schemaVersion`-first read-only protection for newer files, and clock-setback-safe backups.

## Downloads & Web App

- **GitHub Releases:** Windows NSIS installer (`.exe`), Windows MSI (`.msi`), Windows portable (`.zip`), Linux `.deb`, Linux `.AppImage`, offline Web PWA bundle (`.zip`), self-contained single-file HTML (`.html`), and `SHA256SUMS.txt`.
- **Offline Web PWA:** Served via GitHub Pages at `https://ciphervaults.github.io/Portable-Calculator-Tool-AGY/` once `main` is deployed via `.github/workflows/pages.yml`.

## Building & Verifying Locally

Requires Rust (`rust-toolchain.toml` + `wasm32-unknown-unknown` target) and Node.js 20+. On Windows, run Cargo/Tauri commands from PowerShell.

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

# 3. Run Rust formatting, clippy (native + wasm32), workspace tests, and golden parity
cargo fmt --all -- --check
cargo clippy --workspace --all-targets --locked -- -D warnings
cargo clippy -p date-core -p percent-core -p pcalc-api -p pcalc-wasm --target wasm32-unknown-unknown --locked -- -D warnings
cargo test --workspace --locked
cargo run -p date-core --example gen_golden --locked -- --check
node scripts/check-wasm.mjs

# 4. Run real Tauri window smoke test, CDP browser boot, and visual QA
cargo run -p portable-calculator-tool --locked -- --smoke-test
node scripts/browser-boot.mjs
node scripts/visual-qa.mjs
```

To preview the built PWA locally on loopback (`127.0.0.1`):

```powershell
node scripts/serve-web.mjs 4173
```

## Branching & Governance

Active development takes place on `dev`. Releases are promoted to `main` via verified pull requests and tagged (`v1.0.0`). See `Documentation/` for AI PBS v1.1 architecture, roadmap, security dossier, and verification records.

## License

See [LICENSE](LICENSE). Copyright (c) 2026 Mohamed Sayed and Ahmed Emara. All rights reserved.
