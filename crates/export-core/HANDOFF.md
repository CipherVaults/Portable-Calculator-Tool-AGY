# export-core handoff (lane V4-08, export service)

Copyright 2026 Ahmed Emara. Licensed under Apache-2.0.

## What this is

A new, self-contained Rust crate that turns a calculator result table into export files and a
manifest that proves what was exported. Built and checked on Linux in a Claude Duet session. It
is not wired into the app yet. See `README.md` for the full behaviour.

- Built: CSV (spreadsheet-safe and exact-data modes), TSV, JSON, JSONL, Markdown, LaTeX, the
  export manifest with SHA-256 hashes, single-use file grants, the 100,000-row and 128 MiB
  limits (refuse, never truncate), 12-language message catalogs, and a desktop-only file
  writer that never overwrites without permission and undoes a failed write.
- Interfaces and design rules only: PNG, SVG, PDF, XLSX.

## Handoff block

- **Engine & Branch:** Claude Duet (Opus 5.5) · `duet/v4-exports`
- **Base SHA:** `c5cb56d217a1b2089836f41472d293d62b10b6d6` (origin/dev at start)
- **Owned Globs:** `crates/export-core/**`; plus one workspace member line in `Cargo.toml` and
  the `export-core` entry in `Cargo.lock`.
- **Requirement IDs:** rev02 A4-042, A4-043, A4-046, A4-047, A4-061 (built); A4-044 (formula
  guard rule, built for CSV/TSV); A4-045 (PNG/SVG/PDF/XLSX interfaces only); A4-014 and A4-051
  partial (selected objects plus dependencies, failed rows kept, inside this crate only).
- **Exact Verified Commands + Counts + OS:** Linux (x86_64), Rust 1.99.1, uncommitted tree that
  was then committed unchanged:
  - `cargo test -p export-core` → 125 passed, 0 failed
  - `cargo test --workspace --exclude portable-calculator-tool --locked` → 482 passed, 0 failed
  - `cargo fmt --all -- --check` → clean
  - `cargo clippy -p export-core --all-targets -- -D warnings` → clean
  - `cargo clippy -p export-core --lib --target wasm32-unknown-unknown -- -D warnings` → clean
  - `cargo clippy --workspace --all-targets --exclude portable-calculator-tool --locked -- -D warnings` → clean
  - `node scripts/check-unsafe.mjs`, `check-unicode.mjs`, `check-versions.mjs`,
    `check-i18n.mjs` → all OK (these scan tracked files; the new crate was also scanned by
    hand for CR bytes, BOM/invisible/bidi characters, trademarks and headers: none found)
  - The manifest JSON Schema was validated against 14 generated manifests plus negative cases.
  - Mutation checks: each guard in the undo order, no-overwrite moves, link fallback, formula
    guard, blank-row quoting, file-name checks and error mapping was broken on purpose and
    the tests failed each time. One known equivalent mutation (the `artifact_ok &&` gate before
    putting the old artifact back) survives because that move refuses to overwrite anyway.
  - Not run: Windows, macOS, real FAT/exFAT or network drives, a non-root read-only folder,
    the Tauri app build (`portable-calculator-tool` excluded).
  - Three independent reviews at maximum effort plus a final check of their fixes; every
    blocker and should-fix item was fixed and has a regression test.
- **Open Risks / Next Owner:**
  - `Cargo.toml` workspace members may conflict textually with the project-store and science
    lanes; a one-line merge.
  - `scripts/check-unsafe.mjs` (PURE_CRATES) and the wasm CI job should list `export-core`;
    `scripts/**` is outside this lane. (AGY)
  - Wiring into `pcalc-api` waits for Codex's V4-01/02 command registry and receipts.
  - The Tauri save-dialog capability is AGY's decision; `src-tauri/capabilities/**` untouched.
  - The file writer checks folders by path, not by open handle; `cap-std` would close the
    remaining swap window. Windows junctions, FAT/exFAT and network drives need a real-device
    test.
  - The 12 message catalogs need merging into `web/i18n` (AGY/v3 territory) and review by
    native speakers.
  - The manifest schema in this crate supersedes the 0.1 draft in the Track B pack; the limits
    are proposals for AGY to confirm.
  - LaTeX output needs `\usepackage[T1]{fontenc}`; GFM may autolink email addresses.
  - `GrantOrigin` (a person picked the destination) is enforced by the host, not this crate.
  - The manifest's `artifacts[].path` is the bundle name, not the name on disk.
  - The Export Center screen still has to be designed for all 3 themes and 12 languages.
  - Separate later lane: CSV negatives fix on `duet/fix-csv-negatives`, after AGY's v3 merge.
