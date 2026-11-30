# Continuation State — Portable Calculator Tool (Antigravity Edition)

**Last updated:** 2026-11-30
**Active handoff** · v1.6.0 is released. No release work remains. The next milestone needs owner direction.

1. **Done.** Claude CLI Opus 5.5 completed the independent security and hygiene audit of `fb5d643`: zero open security findings, FI-16 fixed, all local gates and dual-OS CI green. [Audit record](EXECUTION_AND_CODING_LEDGER.md#e-08--v160-independent-audit)
2. **Done.** Merged [PR #7](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/pull/7) as `5c85732` and fast-forwarded `dev`. Tagged `v1.6.0`, and the release and Pages succeeded. The original instruction read: open PR #7 from `dev` to `main` and merge it with a merge commit. Fast-forward `dev` to the merged `main`, tag `v1.6.0` on that commit, and verify `refs/heads/main`, `refs/heads/dev` and `refs/tags/v1.6.0` with `git ls-remote`.
3. **Done.** Watched `release.yml` on the tag (8 assets including `SHA256SUMS.txt`) and `pages.yml` on `main` until both succeeded, then replaced the generated release notes with the user-facing v1.6.0 notes.
4. Optional manual check that remains: the physical Windows AppKey 18 was not rebound or pressed during automated QA.

## Do Not Repeat (Inherited & Local Guardrails)

- Never push directly to `main`; promote `dev` → `main` via verified PR.
- Never fetch i18n JSON at runtime — `src-tauri/tauri.conf.json` enforces `connect-src 'none'`; always keep `web/src/i18n-catalogs.js` synced from all 12 `web/i18n/*.json` files via `scripts/build-web.mjs`.
- Never use `Intl` in `web/src/i18n.js`; keep table-driven CLDR plural rules and locale number formatting zero-dependency.
- Never use raw bidi control characters (`U+200E`, `U+200F`, `U+202A..E`, `U+2066..9`) in source or locale files (`check-unicode.mjs` blocks them); use HTML `dir="rtl"`, `<bdi>`, and CSS `.num-ltr` / `.math-ltr` / `.keypad-ltr` isolation.
- Never add raw color literals outside `web/styles/tokens.css`, physical CSS directional properties, `.style` writes, DOM sinks, or `@keyframes`.
- Always run `node scripts/build-web.mjs` before `cargo clippy --workspace` / `cargo test --workspace` / Tauri builds (`frontendDist: "../target/web"`).
- Always run Cargo/Tauri commands in PowerShell on Windows (never Git Bash).
