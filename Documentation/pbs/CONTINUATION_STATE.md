# Continuation State — Portable Calculator Tool (Antigravity Edition)

**Last updated:** 2026-11-30
**Active handoff** · v1.6.0 development candidate on `dev`.

1. Review the candidate on the exact pushed revision. Read the [execution ledger](EXECUTION_AND_CODING_LEDGER.md) for the local checks, engine hash and evidence. Check the Ubuntu and Windows CI jobs on the same revision.
2. Review the [41 archived screenshots](../qa/v1.6.0/). Start with the native Countdown, Run-Mat, F2 Graph and Mini captures. The archive includes all 11 Windows and 30 browser captures. The two visual QA scripts regenerate them under `target/visual-qa/`.
3. For interactive review, launch the executable with `--view=graphing`, verify that Scientific opens on F2, then open Mini from the toolbar or with Ctrl+Shift+M. Check the Arabized RTL layout in the three themes and the Countdown disclosure with Copy Steps.
4. Coordinator records acceptance and decides PR promotion and tagging.

## Do Not Repeat (Inherited & Local Guardrails)

- Never push directly to `main`; promote `dev` → `main` via verified PR.
- Never fetch i18n JSON at runtime — `src-tauri/tauri.conf.json` enforces `connect-src 'none'`; always keep `web/src/i18n-catalogs.js` synced from all 12 `web/i18n/*.json` files via `scripts/build-web.mjs`.
- Never use `Intl` in `web/src/i18n.js`; keep table-driven CLDR plural rules and locale number formatting zero-dependency.
- Never use raw bidi control characters (`U+200E`, `U+200F`, `U+202A..E`, `U+2066..9`) in source or locale files (`check-unicode.mjs` blocks them); use HTML `dir="rtl"`, `<bdi>`, and CSS `.num-ltr` / `.math-ltr` / `.keypad-ltr` isolation.
- Never add raw color literals outside `web/styles/tokens.css`, physical CSS directional properties, `.style` writes, DOM sinks, or `@keyframes`.
- Always run `node scripts/build-web.mjs` before `cargo clippy --workspace` / `cargo test --workspace` / Tauri builds (`frontendDist: "../target/web"`).
- Always run Cargo/Tauri commands in PowerShell on Windows (never Git Bash).
