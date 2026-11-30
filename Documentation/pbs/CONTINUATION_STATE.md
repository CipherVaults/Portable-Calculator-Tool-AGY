# Continuation State — Portable Calculator Tool (Antigravity Edition)

**Last updated:** 2026-11-30
**Active handoff** · v1.6.0 development candidate on `dev`.

1. Claude CLI Opus 5.5 High takes the independent security and hygiene audit on the pushed `dev` revision. Compare the full SHA with `git ls-remote origin dev`, inspect the diff from `7203f80`, and check the Windows and Ubuntu CI jobs for that revision. [Pass 2 execution record](EXECUTION_AND_CODING_LEDGER.md#e-07--v160-pass-2)
2. Review the [43 Pass 2 screenshots](../qa/v1.6.0/pass-2/). The Windows Advanced Mini and About captures show the native title bars, complete version list and runtime. The other scenes include Countdown, all six tools, the three themes and Arabic RTL.
3. For interactive review, choose Advanced in Settings and open Mini with Ctrl+Shift+M. Evaluate a fraction, open another Mini and use its History to edit the expression. Exercise FORMAT, switch to a matrix or graph, change its inputs, and restore the original saved entry. Check pinning, Ctrl+W and reuse of a closed slot. The optional physical Windows AppKey 18 was not rebound or pressed during automated QA.
4. The coordinator records acceptance after the audit and decides promotion through a PR to `main`.

## Do Not Repeat (Inherited & Local Guardrails)

- Never push directly to `main`; promote `dev` → `main` via verified PR.
- Never fetch i18n JSON at runtime — `src-tauri/tauri.conf.json` enforces `connect-src 'none'`; always keep `web/src/i18n-catalogs.js` synced from all 12 `web/i18n/*.json` files via `scripts/build-web.mjs`.
- Never use `Intl` in `web/src/i18n.js`; keep table-driven CLDR plural rules and locale number formatting zero-dependency.
- Never use raw bidi control characters (`U+200E`, `U+200F`, `U+202A..E`, `U+2066..9`) in source or locale files (`check-unicode.mjs` blocks them); use HTML `dir="rtl"`, `<bdi>`, and CSS `.num-ltr` / `.math-ltr` / `.keypad-ltr` isolation.
- Never add raw color literals outside `web/styles/tokens.css`, physical CSS directional properties, `.style` writes, DOM sinks, or `@keyframes`.
- Always run `node scripts/build-web.mjs` before `cargo clippy --workspace` / `cargo test --workspace` / Tauri builds (`frontendDist: "../target/web"`).
- Always run Cargo/Tauri commands in PowerShell on Windows (never Git Bash).
