# Handoff Record — Portable Calculator Tool (Antigravity Edition)

**Repository:** `CipherVaults/Portable-Calculator-Tool-AGY` (public)
**Active branch** · `dev`

**PBS method** · v1.1

**Candidate** · v1.6.0, 30 November 2026

## Handoff to the coordinator

This revision brings the scientific keypad and plotter into one six-panel Scientific workspace. The previous Graphing route opens its Graph panel. Countdown's full trace is available behind Show details. Mini uses a separate native WebView or a named browser popup and shares calculation history with Main.

1. [Current State](Documentation/pbs/CURRENT_STATE.md) records the baseline, delivered scope and ownership.
2. [Execution & Coding Ledger](Documentation/pbs/EXECUTION_AND_CODING_LEDGER.md) records the tested source, command results, precision and screenshot evidence.
3. [Continuation State](Documentation/pbs/CONTINUATION_STATE.md) gives the coordinator's independent review steps.
4. [The screenshot archive](Documentation/qa/v1.6.0/) includes 11 captures of the Windows executable and 30 browser captures. The files named `desktop-exe-date.png`, `desktop-exe-scientific.png`, `desktop-exe-graphing.png` and `desktop-exe-mini.png` show the four requested native views.

The [README](README.md) describes the tools, numerical conventions and rebuild commands. Release and visual acceptance remain with the coordinator.

## Continuity and guardrails

- Do not modify sibling repositories (`Date-Calculator-Tool`, `Percentage-Calculator-Tool`) from this workspace.
- Never push directly to `main`; use PR promotion from `dev`.
- Never write local paths, personal emails, or credentials into tracked files.
- Always run `node scripts/build-wasm.mjs` and `node scripts/build-web.mjs` before desktop/Tauri builds (`src-tauri/tauri.conf.json` points `frontendDist` to `../target/web`).
