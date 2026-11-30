# Execution & Coding Ledger — Portable Calculator Tool (Antigravity Edition)

**Repository:** `CipherVaults/Portable-Calculator-Tool-AGY`
**Ordering:** Chronological (E-01 onward)

---

## E-01 — 2026-11-29 — M0 Bootstrap (`main` Workflow-Free Root & `dev` Governance/CI)

- **Scope:** Install `wasm32-unknown-unknown`, initialize clean repository, create public GitHub repository `CipherVaults/Portable-Calculator-Tool-AGY`, push workflow-free `main`, branch `dev`, author AI PBS v1.1 documentation set, hygiene scripts (`check-unsafe.mjs`, `check-unicode.mjs`, `check-versions.mjs`), and SHA-pinned `.github/workflows/ci.yml`.
- **Commits:**
  - `main`: `3882e61ed6e63a7d132c4edd6653703cb201b67e` (verified `git ls-remote origin main` == local `HEAD`; 0 `.github/workflows/` entries; 4 LF-verified files).
  - `dev` (M0): `e0216e946df16850001c58a2b6d8fcf08d9f5824` (17 files: `AGENTS.md`, `HANDOFF.md`, `Documentation/{1..4,pbs/*}`, `.github/workflows/ci.yml`, `scripts/check-{unsafe,unicode,versions}.mjs`).
- **Checks:**
  - `rustup target list --installed`: `wasm32-unknown-unknown`, `x86_64-pc-windows-msvc` on `rustc 1.99.1`.
  - `node scripts/check-unsafe.mjs`: PASS (`#![forbid(unsafe_code)]`, 0 panics in engine `src/`, `pcalc-wasm` unsafe strictly on 4 C ABI exports, `capabilities/default.json` `permissions === []`, desktop CSP `connect-src 'none'`).
  - `node scripts/check-unicode.mjs`: PASS (91 text files scanned, 0 BOM/invisible/bidi chars in source files, 0 CR bytes in LF-enforced paths; fixture JSON files checked for LF + no leading UTF-8 BOM while preserving intentional adversarial Unicode test vectors).
  - `node scripts/check-versions.mjs`: PASS (`app=0.1.0`, `date-core=1.0.0`, `percent-core=2.3.0`).

---

## E-02 — 2026-11-29 — M1 Unified Rust Engine, Raw-ABI WASM, Hardened Store & Minimal Tauri Shell

- **Scope:** Workspace `Cargo.toml` + `rust-toolchain.toml` (`1.99.1`), hardened `crates/date-core` (`1.0.0`, provenance `f0feb2e7d4cc07f74345c0c7907df905262d0d53`), hardened `crates/percent-core` (`2.3.0`, provenance `6edbfff8a48c3767ec04188cfd3f0465d3ee22da`, `#![forbid(unsafe_code)]` + zero `.expect()`/`.unwrap()` in `src/`), `crates/pcalc-api` (`0.1.0`, 24 closed ops, pre-parse byte caps, `float_roundtrip`, incremental `history.validate_entry`), raw-ABI `crates/pcalc-wasm` (`0.1.0`, `--max-memory=67108864`, zero `wasm-bindgen`), cross-platform atomic `crates/pcalc-store` (`0.1.0`, `docs.lock`, symlink refusal, `schemaVersion`-first, FI-05/FI-13, `notes/`), minimal `src-tauri` (`0.1.0`, `permissions: []`, `connect-src 'none'`, `--smoke-test`), placeholder `web/`, and `scripts/{build-wasm,check-wasm}.mjs`.
- **Commit:**
  - `dev` (M1): `52245aace8a182b5535efd15d1c4dcd82599629b` (verified `git ls-remote origin dev` == local `HEAD`).
- **Local Verification Results (Windows, `rustc 1.99.1`, Node `v24.14.0`):**
  - `cargo fmt --all -- --check`: PASS.
  - `cargo clippy --workspace --all-targets --locked -- -D warnings`: PASS (0 warnings).
  - `cargo clippy -p date-core -p percent-core -p pcalc-api -p pcalc-wasm --target wasm32-unknown-unknown --locked -- -D warnings`: PASS (0 warnings).
  - `cargo test --workspace --locked`: **151 passed, 0 failed** (`date-core` 104: 23 unit + 7 `business_properties` + 12 `calendar_api` + 8 `copy_text_limits` + 1 `golden_parity` + 20 `holiday_tables` + 5 `oracle_chrono` + 10 `properties` + 9 `safety_evaluations` + 5 `vectors` + 4 `eval_bridge`; `percent-core` 24: 13 unit + 5 `golden_parity` + 6 `safety_evaluations`; `pcalc-api` 9; `pcalc-store` 10; `pcalc-wasm` 2; `portable-calculator-tool` 2).
  - `cargo run -p date-core --example gen_golden --locked -- --check`: PASS (`cases=13965 bytes=22063565`, up to date).
  - `node scripts/build-wasm.mjs --check-twice`: PASS (`401,405` bytes ≤ `1,500,000` B budget, `maxMemory=67,108,864` B, `abi=1`, 0 local-path leaks, second clean build byte-identical SHA-256 `9436b5246b06cb1fc1b1cb33e943a390b9c0c195977d47c09ae351bdb6cca9e5`).
  - `node scripts/check-wasm.mjs`: PASS (13,965 date + 10,661 percent = 24,626 golden cases × 3 TZs [`UTC`, `America/New_York`, `Africa/Cairo`], identical digest `873d8ad214200117...`; 200,000 seeded random requests `seed=20261129` 100% byte-identical; 9 cap/cap+1 edge pairs; 6 invalid UTF-8/malformed/unknown-field edges; 8 `float_roundtrip` last-bit checks).
  - `cargo run -p portable-calculator-tool --locked -- --smoke-test`: PASS (`SMOKE_TEST_OK portable-calc-smoke-test app=0.1.0`, exit code `0`).
- **GitHub Actions CI Evidence:**
  - Run `46270534224` (`https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/46270534224`) on `52245aace8a182b5535efd15d1c4dcd82599629b`: **SUCCESS** (both `Rust, WASM Determinism, Parity & Hygiene (Ubuntu)` job `141370208328` and `Rust Tests, WASM Parity & Hygiene (Windows)` job `141370208559` passed green).

---

## E-03 — 2026-11-29 — M2-A Faithful Dark-Terminal UI, Web Worker WASM Host, Dual Web Bundles, CDP Visual QA & Tauri Wiring

- **Scope:** Freshly engineered iconic dark-terminal UI in `web/` (`web/styles/{tokens,base,shell,components,tools}.css`, `web/index.html`, `web/i18n/en.json`, `web/manifest.webmanifest`, `web/sw.template.js`, `web/src/worker/engine-worker.js`, `web/src/{engine,dom,i18n,storage,calendar-ui,modals,main,tools/date,tools/percent}.js`) with all 6 Date cards + all 8 Percentage cards wired 100% to M1 `pcalc-api` ops, Dedicated Web Worker raw-ABI WASM host + No-WASM rescue view, dual-bundle build (`scripts/build-web.mjs`), static/security/WCAG/CSP/i18n audits (`scripts/check-web.mjs`, `scripts/check-i18n.mjs`), loopback static server (`scripts/serve-web.mjs`), zero-dependency CDP boot & visual QA (`scripts/browser-boot.mjs`, `scripts/visual-qa.mjs`), `src-tauri/tauri.conf.json` `frontendDist: "../target/web"`, and updated SHA-pinned `.github/workflows/ci.yml` (Ubuntu + Windows).
- **Commits:**
  - `dev` (M2-A pre-quota WIP checkpoint): `107bc39118bb54ef9d193bf9d8af16017a8c4655`.
  - `dev` (M2-A implementation + CI + visual polish): `f43e46c415ba1f864f6a7a2c34f7e040c90b75cc` (verified `git ls-remote origin dev` == local `HEAD`).
- **Local Verification Results (Windows, `rustc 1.99.1`, Node `v24.14.0`, local Chrome CDP):**
  - `cargo fmt --all -- --check`: PASS.
  - `cargo clippy --workspace --all-targets --locked -- -D warnings`: PASS (0 warnings).
  - `cargo clippy -p date-core -p percent-core -p pcalc-api -p pcalc-wasm --target wasm32-unknown-unknown --locked -- -D warnings`: PASS (0 warnings).
  - `cargo test --workspace --locked`: **151 passed, 0 failed**.
  - `cargo run -p date-core --example gen_golden --locked -- --check`: PASS (`cases=13965 bytes=22063565`).
  - `node scripts/build-wasm.mjs --check-twice`: PASS (`401,405` B <= `1,500,000` B, `maxMemory=67,108,864` B, `abi=1`, 2nd clean build byte-identical SHA-256 `9436b5246b06cb1fc1b1cb33e943a390b9c0c195977d47c09ae351bdb6cca9e5`).
  - `node scripts/check-wasm.mjs`: PASS (24,626 goldens × 3 TZs + 200,000 seeded random `seed=20261129` + 9 cap/cap+1 + 6 UTF-8/edge + 8 `float_roundtrip`).
  - `node scripts/build-web.mjs`: PASS (`target/web/` 22 assets, cache `pcalc-2ef45be17222`; `target/web-single/portable-calculator-tool.html` `785,707` B with exact SHA-256 CSP hashes).
  - `node scripts/check-web.mjs`: PASS (11 JS + 5 CSS clean; 0 DOM sinks, 0 `.style` writes, 0 `@keyframes`, role-token & logical CSS verified, 37 WCAG AA >= 4.5:1 token pairs verified, SHA-256 CSP & 0 external URLs verified on served + single-file outputs).
  - `node scripts/check-i18n.mjs`: PASS (203 keys in `web/i18n/en.json`, 200 referenced keys and placeholders verified).
  - `node scripts/check-unsafe.mjs`: PASS.
  - `node scripts/check-unicode.mjs`: PASS (113 text files scanned, 0 BOM/invisible/bidi chars, 0 CR bytes).
  - `node scripts/check-versions.mjs`: PASS (`app=0.1.0`, `date-core=1.0.0`, `percent-core=2.3.0`).
  - `cargo run -p portable-calculator-tool --locked -- --smoke-test`: PASS (`SMOKE_TEST_OK portable-calc-smoke-test app=0.1.0 date=365d pct=20.00%`, exit code `0`).
  - `node scripts/browser-boot.mjs`: PASS (served PWA Dedicated Web Worker WASM + single-file `file://` HTML + live Date/Percent ops + 0 horizontal overflow at 360/390/440/1280px + 0 console/page errors + no-WASM rescue view).
  - `node scripts/visual-qa.mjs`: PASS (7 PNGs captured in `target/visual-qa/` and visually inspected against legacy baselines; Countdown mini calendar above fold at 1280×800: `top=508px, bottom=759px <= 800px`; 0 console/page errors; 0 horizontal overflow).
- **GitHub Actions CI Evidence:**
  - Run `46292145492` (`https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/46292145492`) on `f43e46c415ba1f864f6a7a2c34f7e040c90b75cc`: **SUCCESS** (`Rust, WASM Determinism, Web UI & Hygiene (Ubuntu)` job `141437913746` in 2m17s + `Rust Tests, WASM Parity, Web UI & Hygiene (Windows)` job `141437913943` in 3m0s).
  - Run `46292573648` (`https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/46292573648`) on `941747b425b4b58183f578d89351076acdbb5f8f`: **SUCCESS** (`@verifier` & `@coordinator` 10/10 visual audit PASS).

---

## E-04 — 2026-11-29 — M2-B `v1.0.0` Release Preparation (Version Bump, Dual-OS Smoke CI, `release.yml`, `pages.yml`, `README.md`)

- **Scope:** Bumped app version `0.1.0` → `1.0.0` across `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml`, `crates/pcalc-api/Cargo.toml`, `crates/pcalc-wasm/Cargo.toml`, `crates/pcalc-store/Cargo.toml`, `Cargo.lock`, and `web/index.html` fallback (preserving `date-core=1.0.0` and `percent-core=2.3.0`); set `tauri.conf.json` `bundle.targets: "all"`; enhanced `.github/workflows/ci.yml` to run real Tauri `--smoke-test` on Ubuntu (Xvfb) and Windows plus full Windows clippy/parity/hygiene; added 40-char SHA-pinned `.github/workflows/release.yml` (Windows NSIS/MSI/Portable + Linux `.deb`/`.AppImage` + Web PWA `.zip` + Single-File HTML + verified `SHA256SUMS.txt` + `gh release create`) and `.github/workflows/pages.yml` (`target/web/`); updated `README.md` and AI PBS v1.1 records.
- **Commit:**
  - `dev` (M2-B implementation): `4d0c55a452fe3b0eb9311e9c2ceb19c71b542cd2` (verified `git ls-remote origin dev` == local `HEAD`).
- **Local Verification Results (Windows, `rustc 1.99.1`, Node `v24.14.0`, local Chrome CDP):**
  - 40-char workflow SHA-pin audit across `ci.yml`, `release.yml`, `pages.yml`: PASS (0 unpinned `uses:`).
  - `cargo fmt --all -- --check`, native + `wasm32-unknown-unknown` `clippy -D warnings`: PASS (0 warnings).
  - `cargo test --workspace --locked`: **151 passed, 0 failed**.
  - `cargo run -p date-core --example gen_golden --locked -- --check`: PASS (13,965 cases).
  - `node scripts/build-wasm.mjs --check-twice`: PASS (`401,397` B <= 1.5 MB, `maxMemory=67,108,864` B, `abi=1`, byte-identical SHA-256 `d580c61ca7ac16202368e5ffcf25099ca561bd3ebb303f128b97564b472704c2`).
  - `node scripts/check-wasm.mjs`: PASS (24,626 goldens × 3 TZs + 200,000 seeded random + 9 cap/cap+1 + 6 UTF-8/edge + 8 `float_roundtrip`).
  - `node scripts/build-web.mjs`: PASS (`target/web/` 22 assets, cache `pcalc-20b527c32dd6`; `target/web-single/portable-calculator-tool.html` `785,695` B).
  - `node scripts/check-web.mjs`, `check-i18n.mjs` (203 keys), `check-unsafe.mjs`, `check-unicode.mjs` (115 files), `check-versions.mjs` (`app=1.0.0`, `date-core=1.0.0`, `percent-core=2.3.0`): ALL PASS.
  - `cargo run -p portable-calculator-tool --locked -- --smoke-test`: PASS (`SMOKE_TEST_OK portable-calc-smoke-test app=1.0.0 date=365d pct=20.00%`).
  - `node scripts/browser-boot.mjs` & `node scripts/visual-qa.mjs`: PASS (7 PNGs, Countdown calendar `508..759px <= 800px`, 0 errors, 0 overflow).
- **GitHub Actions CI Evidence:**
  - Run `46293946269` (`https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/46293946269`) on `4d0c55a452fe3b0eb9311e9c2ceb19c71b542cd2`: **SUCCESS** (`Rust, WASM Determinism, Web UI, Smoke & Hygiene (Ubuntu)` job `141443563783` in 2m6s including real Xvfb `--smoke-test` + `Rust Tests, WASM Parity, Web UI, Smoke & Hygiene (Windows)` job `141443564034` in 4m7s including real Windows `--smoke-test`).

---

## E-05 — 2026-11-29 — M3 `v1.1.0` & M4-A Pure-Rust Calculator Engine (`calc-num` + `calc-core` + 60-Digit Oracle)

- **M3 (`v1.1.0`):** Merged to `main` via PR #2 (`29152b5`) and tagged `v1.1.0`.
- **M4-A Scope (on `dev`, app version held at `1.1.0` for M4-B UI):**
  - Added pure-Rust `crates/calc-num` (`1.0.0`, `#![forbid(unsafe_code)]`, serde-only, 0 panicking calls in `src/`, 0 `f32`/`f64`): 34-digit IEEE-754 decimal128-class `Dec` (`±9999`, half-even rounding, explicit `DivideByZero`/`Overflow`/`Underflow`/`Domain`/`Parse`), 63-digit base-`10^9` `WorkDec` internal working precision for transcendentals (`exp`, `ln`, `log10`, `log2`, `pow`, `pow_int`, `sqrt`, `cbrt`, `sin`/`cos`/`tan`/`asin`/`acos`/`atan` with exact `Deg`/`Grad` reduction + 108-digit `HALF_PI` radian reduction, `sinh`/`cosh`/`tanh`/`asinh`/`acosh`/`atanh`, `factorial`/Stirling-Gamma, `nPr`, `nCr`, `PI`, `E`).
  - Added pure-Rust `crates/calc-core` (`1.0.0`, `#![forbid(unsafe_code)]`, 0 panicking calls in `src/`): Standard state machine (Windows `%` semantics, immediate execution, repeat `=`, `1/x`, `x²`, `√x`, `±`, `CE`, `C`, `⌫`, 20-slot memory, live expression & trace steps) and Scientific recursive-descent evaluator + keypad reducer (full precedence, implicit multiplication, right-associative `^`, `Deg`/`Rad`/`Grad`, bounded depth 64 / token cap 1024 / byte cap 4096, `Ans`, 20-slot memory, structured `steps` and byte-span errors).
  - Wired 5 closed ops into `crates/pcalc-api` (`calc.standard.press`, `calc.standard.eval`, `calc.scientific.eval`, `calc.scientific.press`, `calc.memory` — 29 total ops, all `CAP_ENGINE` = 64 KiB, `#[serde(deny_unknown_fields)]`, `meta.versions` reports `calcNum` & `calcCore`).
  - Added independent 60+ digit Python `decimal` oracle (`scripts/check-calc-oracle.py`, 729 checks), expanded `scripts/check-wasm.mjs` with 42 `calc.*` goldens × 3 TZs + 50,000 seeded random `calc.*` requests (250,000 total random requests) + 5 new `cap`/`cap+1` pairs, updated `scripts/check-unsafe.mjs`, `scripts/check-versions.mjs`, and `.github/workflows/ci.yml`.

---

## E-06 — 2026-11-30 — v1.6.0 Scientific, Mini and Countdown candidate

Development started on `dev` at `85b36adafd19da0eb9a3af8128ebc90371adc2be`. The engine and independent oracle are in `01a888d69ad4139bb7961d7ea54527d1aabb8bb7`. The tested implementation, including the desktop driver, browser code, locales, packaging and CI, is `ecffb620cc2834e38443ce91f93e4f296f0577b6`. Its successor adds the documentation and the screenshots copied from these runs. The checks covered the integrated source on Windows with Rust 1.99.1, Node 24.14.0 and Python 3.14.3.

### Build identity

| Artifact | Verified output |
|---|---|
| Engine | 1,097,017 bytes, ABI 1, four exports, 64 MiB maximum memory. SHA-256 `cd0d542786facf481a85bbc1e01800922b627445f0908f03cf633be20f16c2cc`. |
| Offline web | 51 PWA assets, cache `pcalc-57a9f4251f9a`, single-file HTML 2,464,833 bytes. |
| Windows | Release executable 12,217,856 bytes. SHA-256 `9b4af1f04d81b1677b873805a0b58405d85ef82efe5302e4543238a270d1c814`. |

### Local verification

All 21 commands exited 0. Native and WASM comparisons below cover the full serialized response, including structured errors.

| Command | Observed result |
|---|---|
| `cargo fmt --all -- --check` | Clean. |
| `cargo clippy --workspace --all-targets --locked -- -D warnings` | Passed on Windows. |
| `cargo clippy -p date-core -p percent-core -p calc-num -p calc-core -p units-core -p graph-core -p pcalc-api -p pcalc-wasm --target wasm32-unknown-unknown --locked -- -D warnings` | Passed for all eight packages. |
| `cargo test --workspace --locked` | 177 passed, zero failed. |
| `cargo run -p date-core --example gen_golden --locked -- --check` | 13,965 cases, 22,063,565 bytes matched the inherited fixture. |
| `node scripts/build-wasm.mjs --check-twice` | Two clean builds produced the engine hash above, within the 1.5 MB limit. |
| `node scripts/build-web.mjs` | Packaged the PWA and self-contained HTML and regenerated the static catalogs. |
| `node scripts/check-wasm.mjs` | 24,691 goldens in each of UTC, New York and Cairo. All 275,000 seeded requests, 28 byte-cap pairs, six malformed-input cases and eight last-bit cases matched. |
| `python scripts/check-calc-oracle.py` | 729 checks against an independent 60+ digit decimal oracle. |
| `node scripts/check-prog-units-oracle.mjs` | 423 integer operations and 524 unit checks. |
| `node scripts/check-graph-oracle.mjs` | 68 analytic and parity checks. Four-curve sampling medians were 3.87 ms in WASM and 2.45 ms over native IPC. |
| `node scripts/check-casio-oracle.mjs` | 550 analytic and rejection cases across exact forms, calculus, complex arithmetic, equations, matrices, vectors, statistics, distributions and projected graphs. All native and WASM responses matched byte for byte. |
| `node scripts/check-web.mjs` | 26 JS and six CSS files. All 291 contrast pairs passed. Terminal minimum 5.36:1, Daylight 5.09:1, Retro 5.02:1. DOM sinks, style writes, keyframes and external URL checks passed. |
| `node scripts/check-i18n.mjs` | All 12 locales matched on 489 shared keys and four plural groups. Checked 433 UI keys, static catalog sync, zero runtime fetch and zero Intl use. |
| `node scripts/check-unsafe.mjs` | Enforced pure-crate safety, panic restrictions, graph libm usage, four WASM ABI exports, empty permissions for Main and Mini, and desktop CSP. |
| `node scripts/check-unicode.mjs` | Passed forbidden-code-point and line-ending checks, including the Windows QA script. |
| `node scripts/check-versions.mjs` | App 1.6.0 across Tauri config and four crates. Percent engine 2.3.0, other calculation engines 1.0.0. |
| `node scripts/browser-boot.mjs` | Worker/WASM, single-file HTML, restrictive CSP, real Mini popup, six Scientific panels and no-WASM fallback passed. Zero raw keys on the CSP check, zero console/page errors and zero horizontal overflow at 360, 390, 440 and 1280 CSS px. |
| `node scripts/safety-eval.mjs` | Four mutation proofs, CSV defense, recovery, note guard and two-store Undo passed. With 2,200 rows and 4× CPU throttling, the frozen run measured 55.3 ms median and 59.0 ms maximum. The enforced limit is 100 ms. The median exceeded the 50 ms target. An earlier run measured 41.7 ms median and 62.4 ms maximum. |
| `node scripts/visual-qa.mjs` | 30 browser captures. Countdown's calendar occupied y=290–538 at 1280×800. Zero page/console errors and zero horizontal overflow. |
| `powershell -ExecutionPolicy Bypass -File scripts/desktop-visual-qa.ps1` | Built the release executable, verified its 1.6.0 smoke result and captured 11 native windows through PrintWindow. Main and Mini passed focus, shortcut, pin state, concurrent writes, import, clear and Undo checks against their shared native store. |

### Observations for review

The Windows run exposed a lost-history race, insufficient contrast in the pinned state, and a stale formula after selecting a graph preset. The final native run checks each behavior. F2 displays the curve x² − 4 and shades its integral from 0 to 2, reporting −5.33333333333. The Chromium smoke process emitted Windows diagnostic 1412 during window-class teardown. Its exit code, application smoke result and subsequent 11 WebView checks all passed.

An early double-build spanned a change to derivative handling. The accepted comparison used the frozen source for both builds. The numerical calculus, graph and probability routines use deterministic binary64. The algebra and Run-Mat engines use 34-significant-digit decimal arithmetic. S⇔D uses a symbolic result when the exact evaluator can establish it.

All [41 original PNGs](../qa/v1.6.0/) matched the local capture files by SHA-256. The four primary native views are [Countdown](../qa/v1.6.0/desktop-exe-date.png), [Run-Mat](../qa/v1.6.0/desktop-exe-scientific.png), [Graph](../qa/v1.6.0/desktop-exe-graphing.png) and [Mini](../qa/v1.6.0/desktop-exe-mini.png). The coordinator owns independent visual acceptance and promotion after reviewing CI on the pushed revision.
