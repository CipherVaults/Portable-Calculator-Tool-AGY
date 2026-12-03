# Handoff Record — Portable Calculator Tool (Antigravity Edition)

**Repository:** `CipherVaults/Portable-Calculator-Tool-AGY` (public)
**Active branch** · `dev`

**PBS method** · v1.1

**Release** · v1.6.0, 30 November 2026

## Current development build

v2.3.0 Statistics and Data Lab is on `dev`. See [current state](Documentation/pbs/CURRENT_STATE.md) for the product entry point and [continuation](Documentation/pbs/CONTINUATION_STATE.md) for the Windows executable, QA and design evidence.

## v1.6.0 released

[PR #7](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/pull/7) merged as `5c85732`, and the `v1.6.0` tag points to it. The [release](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/releases/tag/v1.6.0) has 8 assets and the [Web App](https://ciphervaults.github.io/Portable-Calculator-Tool-AGY/) is live.

## Independent audit complete

Claude CLI Opus 5.5 audited `fb5d643` (172 changed files since `85b36ad`) and found zero open security findings. It fixed one pre-existing hygiene defect: the pre-paint script ignores inherited object names (FI-16), enforced by `check-web`. All local gates and the dual-OS CI passed. The owner authorized promotion through PR #7 to `main`, the `v1.6.0` tag, the release and Pages. See [the dossier](Documentation/pbs/SECURITY_HARDENING_DOSSIER.md#6-v160-independent-security--hygiene-audit-30-november-2026), [E-08](Documentation/pbs/EXECUTION_AND_CODING_LEDGER.md#e-08--v160-independent-audit) and [Continuation State](Documentation/pbs/CONTINUATION_STATE.md).

## Pass 2 handoff to Claude CLI and the coordinator

The owner authorized Pass 2 from `7203f80`. Product revision `f5d1b80` adds up to 50 Mini slots, a saved Basic/Casio preference, editable Casio history and the FORMAT, Catalog and Tools controls. QA revision `560eb98` exercises the shared history, native lifecycle and locale paths. The local 2,200-row record median was 36.6 ms at 4× CPU throttling. The separate click-to-observed-count median was 66.0 ms.

1. [Current State](Documentation/pbs/CURRENT_STATE.md) records the baseline, delivered scope and ownership.
2. [Execution & Coding Ledger](Documentation/pbs/EXECUTION_AND_CODING_LEDGER.md) records the tested source, command results, precision and screenshot evidence.
3. [Continuation State](Documentation/pbs/CONTINUATION_STATE.md) gives Claude CLI Opus 5.5 High the next independent security and hygiene review and records coordinator ownership of release promotion.
4. [Pass 2 screenshots](Documentation/qa/v1.6.0/pass-2/) include 13 Windows captures and 30 browser captures. Start with [Advanced Mini](Documentation/qa/v1.6.0/pass-2/desktop-exe-mini-casio.png) and [About](Documentation/qa/v1.6.0/pass-2/desktop-exe-about.png). The parent folder preserves the Pass 1 captures.

The [README](README.md) describes the tools, numerical conventions and rebuild commands. Release and visual acceptance remain with the coordinator.

## Continuity and guardrails

- Do not modify sibling repositories (`Date-Calculator-Tool`, `Percentage-Calculator-Tool`) from this workspace.
- Never push directly to `main`; use PR promotion from `dev`.
- Never write local paths, personal emails, or credentials into tracked files.
- Always run `node scripts/build-wasm.mjs` and `node scripts/build-web.mjs` before desktop/Tauri builds (`src-tauri/tauri.conf.json` points `frontendDist` to `../target/web`).
