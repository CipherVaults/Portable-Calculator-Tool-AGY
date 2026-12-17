# Security Policy

Portable Calculator Tool (`PCT`, `AGY-100 PRO`) is an offline, local-first calculator. This page explains what the app does and does not do, which versions get fixes, and how to report a vulnerability privately.

## How the app is built to limit risk

- **Calculations run locally.** The web app downloads its files, including the WebAssembly module, from the serving site. The browser checks for a new service worker, which verifies application assets against the build hashes before caching them. The desktop and single-file editions include their resources. The calculator has no accounts, cloud sync or telemetry. PCT never uploads calculations, notes or diagnostic reports. Following a link to GitHub or the web app opens the destination in your browser.
- **Content restrictions.** The calculator document sets `connect-src 'none'`, `object-src 'none'`, `base-uri 'none'` and `form-action 'none'`. The browser builds permit WebAssembly compilation. The single-file build authorizes its embedded scripts and styles by hash.
- **Least-privilege desktop shell.** The Tauri capability manifest (`src-tauri/capabilities/default.json`) grants an empty permission list (`"permissions": []`). The app exposes a small, fixed set of its own commands; window labels, theme, language and link targets pass through closed allowlists.
- **Memory-safe engines.** All calculation crates use `#![forbid(unsafe_code)]` and contain no panicking calls in non-test code. `unsafe` exists only in the four raw WebAssembly ABI exports (`crates/pcalc-wasm`). `scripts/check-unsafe.mjs` enforces both rules.
- **Bounded, validated inputs.** Every surface uses the same JSON API (`pcalc-api`) with a closed list of operations. It checks request sizes before parsing and rejects unknown fields. The WebAssembly engine has a 64 MiB memory ceiling. The app checks backups before applying them and attempts to roll back completed stages on failure. See the recovery limits below.
- **Deterministic builds.** The WebAssembly engine is built twice and must be byte-identical, with local paths remapped out of the binary. Native and WebAssembly results are compared on every CI run.
- **No HTML injection sinks.** The web UI builds the DOM with element APIs only; `scripts/check-web.mjs` blocks `innerHTML`-style sinks, `eval`, inline style writes and external URLs.
- **Supply chain.** Every GitHub Action is pinned to a full commit SHA, checkouts set `persist-credentials: false`, and workflow permissions default to read-only.

## Supported versions

| Version | Status |
|---|---|
| 3.0 Beta 1 | Default download for the 3.0 series. Fixes land on `dev` first. |
| 2.3.x | Supported until the final 3.0.0 release. |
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
- **Import recovery has limits.** Browser storage has no single transaction across all stores. A crash or forced tab close during an import can leave part of it applied. Independent review of Linux import recovery is still open. Export a backup before importing and verify the restored data before discarding the original.
- **Long calculations are bounded, not cancellable mid-step.** The web engine runs in a Worker that is restarted after a timeout. When a browser blocks the single-file build's Worker, it falls back to calling the engine directly, and the desktop engine call is synchronous; both rely on the engine's fixed work limits instead of a timeout.
- **Exported files are yours to protect.** CSV exports neutralize spreadsheet formula triggers (`=`, `+`, `-`, `@`, tab, carriage return), but exported data leaves the app's protection once saved.
- **Not a certified instrument.** Results are verified against independent references for the documented cases, but the app has no institutional certification for regulated, safety-critical or legal decisions. See [Scientific Methods and Limits](Documentation/SCIENTIFIC_METHODS_AND_LIMITS.md).
- **External software.** Tools that read the app's files or screen follow their own data policies. Review diagnostic reports and exported data before sharing them.
