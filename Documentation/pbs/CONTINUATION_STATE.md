# Continuation State — Portable Calculator Tool (Antigravity Edition)

**Last updated:** 2026-12-01
**Active handoff** · Stage 1 of the **v2.0.0 Iteration 3 UX/UI Overhaul** (Milestones M1–M7) is complete, verified locally on both Served PWA / Single-File HTML and the real compiled Windows release `.exe`, security-audited by Claude CLI (5/5 PASS, zero blockers), and pushed on branch `dev`. Ready for owner review and PR promotion to `main` + `v2.0.0` release tag when approved.

1. **Done (M1–M6):**
   - Preserved M8 (`v2.0.0`) accessibility baseline (`Ctrl+K`, 100–150% text scale, 7:1 AAA high contrast) as commit `7325b45`.
   - Built custom frameless window chrome (`decorations: false`, top-right `— □ ✕`, thin Rust `window_*` commands preserving `permissions: []`), 3 theme-adaptive SVG App Icons, Classic Win95/98 Retro stylesheet (`retro-win95.css`), Focus Profiles (`All-in-One`, `Casual`, `Student Focus`, `Engineer`, `Custom`), and permanently eliminated bare `1`–`6` tab shortcuts (`Alt+1`–`Alt+6` & `Ctrl+K` only) (`ed60f08`).
   - Built dynamic Right History & Memory Dock (`history-dock.js`, `Ctrl+H` drawer, discrete width steps without `.style` writes), removed `LIVE FORMULA` from Standard with tactile 3D 2px keycap depression, and wired Dual Dynamic Minis (`360×560` Basic ↔ `590×560` Basic + History, `424×756` Scientific Pro) (`5572b99`).
   - Built flagship `AGY-100 PRO` 3D sculpted Scientific Pro chassis with glossy LCD bezel, in-LCD `HOME` 8-app launcher grid, enlarged finger-friendly cross D-pad, direct physical keyboard typing with keycap depression, and scoped Obsidian/Daylight Retro hardware finish exemption (`cc95bc8`).
   - Eliminated all remaining `LIVE FORMULA` panels across Programmer, Units, Date/DCT, and Percentage/PCT (zero left app-wide); built single-active-mode zero-scroll pill strips for PCT (`8 modes` + Visual Ratio Bar + Quick `%` Chips) and DCT (`6 modes` + finger-friendly calendar), promoted All-Units Matrix & 64-Bit Toggle Matrix (`5d855a1`).
   - Built bilingual offline interactive HTML User Manual (`web/manual/index.html`, theme-synced + EN LTR / AR RTL, wired to `?`/`F1`, `Ctrl+K`, and Tauri `open_manual_window`) and generated deterministic printable PDF manual (`docs/Portable_Calculator_Tool_User_Manual.pdf`, 201 KB) (`1a357b6`).
2. **Done (M7):**
   - Verified ALL gates (`cargo test --workspace`, `build-web.mjs`, `check-web.mjs` 35 JS + 9 CSS clean, `check-i18n.mjs` 12 locales / 612 shared keys, `check-unsafe.mjs`, `check-unicode.mjs`, `check-versions.mjs`, `browser-boot.mjs`).
   - Built real Windows release `.exe` (`target\release\portable-calculator-tool.exe`) and passed all 15 native Windows `.exe` Visual QA scenes (`desktop-visual-qa.ps1` + `SMOKE_TEST_OK`) plus 14 CDP multi-theme/multi-locale QA captures in `F:\AGY Working Scratch\qa_v2\`; visually inspected renders and fixed SVG icon token styling, Retro Scientific Pro hardware scope, `--view=graphing` Focus Profile handling, and single-row frameless titlebar wrapping.
   - Completed targeted Claude CLI read-only Security & Hygiene Audit (`F:\AGY Working Scratch\qa_v2\claude_security_audit.txt`): **5/5 PASS, zero blockers** (2 low-severity hardening notes recorded for future follow-up).
3. **Next owner step:** Review `dev`, open PR `dev` → `main` when ready to cut the `v2.0.0` release, or begin Stage 2 (Android/Capacitor packaging & optional LOW-1/LOW-2 hardening).

## Do Not Repeat (Inherited & Local Guardrails)

- Never push directly to `main`; promote `dev` → `main` via verified PR.
- Never fetch i18n JSON at runtime — `src-tauri/tauri.conf.json` enforces `connect-src 'none'`; always keep `web/src/i18n-catalogs.js` synced from all 12 `web/i18n/*.json` files via `scripts/build-web.mjs`.
- Never use `Intl` in `web/src/i18n.js`; keep table-driven CLDR plural rules and locale number formatting zero-dependency.
- Never use raw bidi control characters (`U+200E`, `U+200F`, `U+202A..E`, `U+2066..9`) in source or locale files (`check-unicode.mjs` blocks them); use HTML `dir="rtl"`, `<bdi>`, and CSS `.num-ltr` / `.math-ltr` / `.keypad-ltr` isolation.
- Never add raw color literals outside `web/styles/tokens.css`, physical CSS directional properties, `.style` writes, DOM sinks, or `@keyframes`.
- Always run `node scripts/build-web.mjs` before `cargo clippy --workspace` / `cargo test --workspace` / Tauri builds (`frontendDist: "../target/web"`).
- Always run Cargo/Tauri commands in PowerShell on Windows (never Git Bash).
