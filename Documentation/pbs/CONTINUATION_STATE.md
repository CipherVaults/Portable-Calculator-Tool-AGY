# Continuation State — Portable Calculator Tool (Antigravity Edition)

**Last updated:** 2026-11-30
**Status:** M0–M6 (`v1.0.0` → `v1.4.0` on `main` = `acd24dd`) and **M7 (`v1.5.0` — 3 Complete WCAG AA Themes [Terminal / Daylight / Retro + System + Zero-Flash Pre-Paint], 12 Built-In Languages incl. Mirrored Arabic RTL, Western `0-9` / Arabic-Indic `٠-٩` Numeral Toggle, Table-Driven CLDR Plurals, Pseudo-Locales `en-XA`/`ar-XB` & Live `#/specimen` Route)** implemented and verified locally on `dev`.

## Next Work (Release Promotion `v1.5.0`)

1. Independent `@verifier` sign-off on M7 (`dev`):
   - `check-web.mjs`: 279 WCAG AA >= 4.5:1 token pairs across ALL 3 themes (`terminal` min `5.36:1`, `daylight` min `5.09:1`, `retro` min `5.02:1`), 0 DOM sinks / `.style` writes / `@keyframes`, logical CSS, SHA-256 CSP on served + single-file (incl. hashed `prepaint.js`).
   - `check-i18n.mjs`: 100% key parity, placeholder parity, CLDR plural completeness (6-form Arabic, 4-form Slavic, French `0..1`, CJK invariant), 0 raw English leftovers across all 12 locales, synced static zero-fetch `web/src/i18n-catalogs.js`, 0 `fetch()`, 0 `Intl`.
   - `browser-boot.mjs`: 3 themes + zero-flash prepaint, `#/specimen`, Arabic `٠-٩` numeral toggle, 0 overflow at `390px` in `ar`/`de`/`ja`, strict `connect-src 'none'` Desktop-CSP 0-raw-key gate across `en`/`ar`/`de`/`ja`/`en-XA`/`ar-XB`.
   - All Rust fmt/clippy (native + `wasm32`), workspace tests, WASM double-build determinism (884,878 B <= 1.5 MB), 275k parity, Python/JS/Graphing oracles, `safety-eval.mjs`, `check-unsafe.mjs`, `check-unicode.mjs`, `check-versions.mjs` (`app=1.5.0`), real release `.exe` `--smoke-test`, and dual-OS Ubuntu + Windows CI GREEN.
   - Visual inspection of real compiled Windows `.exe` screenshots (`desktop-exe-daylight.png`, `desktop-exe-retro.png`, `desktop-exe-arabic-rtl.png` + existing 8) and web/phone captures (`desktop-specimen-terminal-1280x800.png`, `desktop-daylight-1280x800.png`, `desktop-retro-1280x800.png`, `desktop-arabic-rtl-1280x800.png`, `phone-arabic-rtl-390x844.png`, `phone-german-390x844.png`, `phone-japanese-390x844.png`).
2. Coordinator promotes `dev` → `main` via verified PR and tags `v1.5.0`.

## Do Not Repeat (Inherited & Local Guardrails)

- Never push directly to `main`; promote `dev` → `main` via verified PR.
- Never fetch i18n JSON at runtime — `src-tauri/tauri.conf.json` enforces `connect-src 'none'`; always keep `web/src/i18n-catalogs.js` synced from all 12 `web/i18n/*.json` files via `scripts/build-web.mjs`.
- Never use `Intl` in `web/src/i18n.js`; keep table-driven CLDR plural rules and locale number formatting zero-dependency.
- Never use raw bidi control characters (`U+200E`, `U+200F`, `U+202A..E`, `U+2066..9`) in source or locale files (`check-unicode.mjs` blocks them); use HTML `dir="rtl"`, `<bdi>`, and CSS `.num-ltr` / `.math-ltr` / `.keypad-ltr` isolation.
- Never add raw color literals outside `web/styles/tokens.css`, physical CSS directional properties, `.style` writes, DOM sinks, or `@keyframes`.
- Always run `node scripts/build-web.mjs` before `cargo clippy --workspace` / `cargo test --workspace` / Tauri builds (`frontendDist: "../target/web"`).
- Always run Cargo/Tauri commands in PowerShell on Windows (never Git Bash).
