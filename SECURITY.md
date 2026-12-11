# Security Policy

Portable Calculator Tool (`PCT`, `AGY-100 PRO`) is an offline, local-first calculator. This page explains what the app does and does not do, which versions get fixes, and how to report a vulnerability privately.

## How the app is built to limit risk

- **No network access at runtime.** The desktop and web Content Security Policy sets `connect-src 'none'`, `object-src 'none'`, `base-uri 'none'` and `form-action 'none'`, with no `unsafe-inline` or `unsafe-eval`. The app has no telemetry, accounts, cloud sync or update checks. The only outbound destinations are two fixed links in the About dialog (the live web app and this repository), which open only when you click them.
- **Least-privilege desktop shell.** The Tauri capability manifest (`src-tauri/capabilities/default.json`) grants an empty permission list (`"permissions": []`). The app exposes a small, fixed set of its own commands; window labels, theme, language and link targets pass through closed allowlists.
- **Memory-safe engines.** All calculation crates use `#![forbid(unsafe_code)]` and contain no panicking calls in non-test code. `unsafe` exists only in the four raw WebAssembly ABI exports (`crates/pcalc-wasm`). `scripts/check-unsafe.mjs` enforces both rules.
- **Bounded, validated inputs.** Every surface calls one JSON API (`pcalc-api`) with a closed list of operations. Request sizes are checked before parsing, unknown fields are rejected, and the WebAssembly engine has a fixed 64 MiB memory ceiling. Imported backups are validated in full before anything is written, and a failed import rolls back the stages it already wrote.
- **Deterministic builds.** The WebAssembly engine is built twice and must be byte-identical, with local paths remapped out of the binary. Native and WebAssembly results are compared on every CI run.
- **No HTML injection sinks.** The web UI builds the DOM with element APIs only; `scripts/check-web.mjs` blocks `innerHTML`-style sinks, `eval`, inline style writes and external URLs.
- **Supply chain.** Every GitHub Action is pinned to a full commit SHA, checkouts set `persist-credentials: false`, and workflow permissions default to read-only.

## Supported versions

| Version | Status |
|---|---|
| 3.0.x | Release candidate on the `dev` branch. Fixes land here first. |
| 2.3.x | Latest published release. Supported until 3.0.0 is published. |
| Earlier than 2.3 | Not supported. Please upgrade. |

## Reporting a vulnerability

Please report security problems privately. Do not open a public issue with details.

1. **Preferred:** use GitHub private vulnerability reporting. Open the repository's **Security** tab and choose **Report a vulnerability**.
2. **If that button is not available:** open a public issue titled `Security contact request` that contains **no vulnerability details**. The maintainer will reply with a private channel, normally a draft GitHub Security Advisory with you added as a collaborator.

Helpful details include the affected version or commit, platform (Windows, Linux, browser or installed phone app), steps to reproduce, and what an attacker could achieve. A proof of concept is welcome; please avoid real personal data.

This is a small, volunteer-maintained project. The maintainer aims to acknowledge reports within 7 days and to agree on a fix and disclosure timeline with you. Credit is given in the advisory unless you prefer to stay anonymous.

## Scope

In scope:

- The desktop app, the offline web app (PWA) and the single-file HTML build produced from this repository.
- Import and export of backups, history, notes, CSV and project files.
- The Rust engines and the JSON API boundary, including the WebAssembly engine.
- The build and release workflows in `.github/workflows/`.

Out of scope:

- Vulnerabilities in the operating system, the web view (WebView2 or WebKitGTK) or the browser itself. Please report those to their vendors.
- Attacks that require an already-compromised device or user account, or physical access to an unlocked machine.
- Forks or modified builds not published from this repository.

## Honest limits

- **Data on your device is not encrypted by the app.** History, notes and settings are stored in the browser's storage (IndexedDB/localStorage) and, on desktop, also in the app's data folder in your user profile. Anyone with access to your account can read them.
- **Browser imports are staged, not fully atomic.** Imports are validated completely before any write, and a failed stage rolls back the stages already written. Browser storage has no single transaction across all stores, so a crash or forced tab close during an import can leave part of it applied. Export a backup before large imports.
- **Long calculations are bounded, not cancellable mid-step.** The web engine runs in a Worker that is restarted after a timeout. When a browser blocks the single-file build's Worker, it falls back to calling the engine directly, and the desktop engine call is synchronous; both rely on the engine's fixed work limits instead of a timeout.
- **Exported files are yours to protect.** CSV exports neutralize spreadsheet formula triggers (`=`, `+`, `-`, `@`, tab, carriage return), but exported data leaves the app's protection once saved.
- **Not a certified instrument.** Results are verified against independent references for the documented cases, but the app has no institutional certification for regulated, safety-critical or legal decisions. See [Scientific Methods and Limits](Documentation/SCIENTIFIC_METHODS_AND_LIMITS.md).
- **External AI or automation tools** that read the app's files or screen follow their own data policies. The app itself sends nothing anywhere.
