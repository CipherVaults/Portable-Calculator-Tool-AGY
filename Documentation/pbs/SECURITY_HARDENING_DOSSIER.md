# Security Hardening Dossier — Portable Calculator Tool (Antigravity Edition)

**Last updated:** 2026-12-11
**Scope:** M0 and M1 hardening controls, the v1.6.0 desktop window, IPC and shared-history controls below, the v1.6.0 independent audit (§6), the v3.0.0 `SA3-07` security, crash-resilience and adversarial boundary audit (§7) and the v3.0.0 Mini window lifecycle (§8).

## 1. Memory Safety & `unsafe` Containment

- **Pure engine crates (`date-core`, `percent-core`, `pcalc-api`):** `#![forbid(unsafe_code)]` at crate root; zero `unwrap()`, `expect(...)`, `panic!`, `unreachable!`, `todo!`, or `unimplemented!` in non-test code.
- **WASM crate (`pcalc-wasm`):** `#![deny(unsafe_code)]` with `#[allow(unsafe_code)]` permitted ONLY on the four `#[unsafe(no_mangle)]` C ABI exports (`pc_abi`, `pc_in`, `pc_call`, `pc_out`). Zero `wasm-bindgen` glue.
- **Store crate (`pcalc-store`):** `unsafe` limited strictly to OS file-locking / permission primitives (or zero `unsafe` where safe std/OS APIs suffice).
- **Automated Gate:** `scripts/check-unsafe.mjs` verifies `#![forbid(unsafe_code)]`, bans panicking macros/calls in pure engines, checks `unsafe` containment, and runs in both Ubuntu and Windows CI jobs.

## 2. Least-Privilege Desktop Capabilities & CSP (Closing Date Dossier Gap)

- **Capability lock.** The manifest allows exactly `main`, `mini` and `mini-*` with an empty permissions array. Runtime construction limits numbered Mini labels to 1 through 50. `scripts/check-unsafe.mjs` enforces the manifest.
- **About links.** The two fixed HTTPS anchors are the only external destinations permitted by the offline web audit. Desktop dispatches a closed choice of project link IDs to the OS browser. The page retains its existing resource CSP.
- **Authenticated local IPC.** Tauri 2.13 initially tries to fetch an IPC URL. The desktop CSP rejects that attempt before Tauri retries with WebView messaging. The app now selects that local transport directly using `tauri::Builder::invoke_system` and `src-tauri/src/ipc.js` on Windows and Linux. Tauri supplies the per-runtime invoke key, validates it on receipt, dispatches only registered commands, and routes replies to its original callback or error ID. All application command payloads are JSON. The `customProtocolIpcBlocked` flag selects Tauri's built-in callback reply path even for larger response objects. The corresponding upstream implementation in the locked `tauri` crate is in `src/app.rs` (`invoke_system`), `scripts/ipc-protocol.js` and `src/ipc/protocol.rs`.
- **Strict Desktop CSP:** `src-tauri/tauri.conf.json` sets:
  `default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`
  No `'unsafe-inline'`, no `'unsafe-eval'`, no `'wasm-unsafe-eval'`, no external origins.

## 3. Input Validation & Resource Bounding (`pcalc-api` & `pcalc-wasm`)

- **Closed Op Enum:** Only explicitly enumerated `Op` variants execute; anything else returns `unknown_op`.
- **Pre-parse Request Caps:** Checked on raw UTF-8 byte length BEFORE invoking `serde_json`:
  - Calc / Date / Percent / Meta / `history.validate_entry`: `64 KiB` (`65,536` B)
  - `settings.validate`, `state.validate`, `countdowns.validate`: `256 KiB` (`262,144` B)
  - `history.validate_doc`: `4.5 MiB` (`4,718,592` B)
  - `notes.validate`: `6.5 MiB` (`6,815,744` B)
  - Import / Global max request cap: `8 MiB` (`8,388,608` B)
- **Strict Schema Parsing:** All request structs carry `#[serde(deny_unknown_fields)]`. Invalid UTF-8 and malformed JSON return structured `invalid_request` errors without panicking.
- **WASM Memory Ceiling:** Linked with `--max-memory=67108864` (64 MiB), preventing unbounded linear-memory growth.
- **No Path Leaks:** `scripts/build-wasm.mjs` remaps local paths (`CARGO_HOME=/cargo`, `ROOT=/src`) and scans the compiled WASM binary for local user/workspace paths before emitting `target/engine/engine.wasm`.

## 4. Hardened Offline File Storage (`pcalc-store`)

- **Symlink & Non-Regular File Refusal:** Uses metadata/open checks to refuse symlinks, directories, and special device files so an attacker cannot redirect writes via link attacks.
- **Atomic Private Writes:** Writes to a unique sibling temp file, calls `sync_all()`, restricts Unix permissions (`0o600`), and atomically renames over the target.
- **Cross-Process Lock:** Exclusive OS lock on `docs.lock` serializes writes and clears across processes.
- **Shared Mini history.** Main and numbered Minis compare their canonical history snapshot under that lock through `store_save_if`. An interleaved edit retries against the newer snapshot. The frontend waits for the write before notifying peers. The Casio payload has its own version and a 48 KiB serialized byte limit.
- **Data-Loss Prevention:** Raw `schemaVersion`-first check (`Status::Newer` is read-only, never backed up, never cleared); clock-setback-safe backup pruning (FI-05); re-validating `clear()` returning `Recovered` if valid again (FI-13).

## 5. Supply-Chain & Source Integrity

- **SHA-Pinned CI:** `.github/workflows/ci.yml` pins every GitHub Action to an exact 40-char commit SHA, sets `persist-credentials: false`, and scopes top-level `permissions: { contents: read }`.
- **Workflow-Free `main`:** `main` contains zero `.github/workflows/` until an explicitly authorized release promotion.
- **Unicode / Trojan-Source Defense:** `scripts/check-unicode.mjs` blocks BOM, zero-width, and bidi override/isolate control characters across all tracked source files (FI-11).

## 6. v1.6.0 Independent Security & Hygiene Audit (30 November 2026)

Claude CLI Opus 5.5 reviewed all 172 files changed from `origin/main` `85b36ad` to `dev` `fb5d643`. **Verdict: zero open security findings.** One pre-existing hygiene defect was fixed (FI-16).

| Area | Result |
|---|---|
| Rust safety | `#![forbid(unsafe_code)]` on calc-num, calc-core, units-core, graph-core, date-core, percent-core, pcalc-api, pcalc-store and src-tauri. pcalc-wasm keeps `deny` with the four ABI exports. No new panicking calls in non-test engine code. graph-core uses `libm` for every transcendental. calc-core uses its own 34-digit `Dec` functions with no floats. |
| New engine operations | Six new closed ops (`calc.calculus`, `calc.complex`, `calc.equation`, `calc.matrix`, `calc.vector`, `calc.stats`), 43 in total, all under the 64 KiB pre-parse cap with `deny_unknown_fields`. Work is bounded: matrices and linear systems 2–3, polynomials of degree 2–3, Σ at most 10,000 terms, adaptive integration at most 16,384 evaluations at depth 20, roots at most 96 steps, statistics 1–4,096 values, binomial n ≤ 10,000, integer powers by squaring. |
| Desktop | Capability windows are exactly `main`, `mini` and `mini-*`, with `permissions: []`. The CSP is unchanged with `connect-src 'none'`. Mini labels come from a 50-entry array guarded by a mutex that counts in-flight windows, so the cap cannot be bypassed. Window commands are `async fn`. Theme, language and view reach the Mini URL only through closed `match` allowlists. The slot is an integer. `close_mini_window` closes only its own `mini-*` window. `open_project_link` maps two fixed IDs to fixed HTTPS URLs. The `ipc.js` shim matches Tauri 2.13's own postMessage fallback: the invoke key stays in a closure, and `defineProperty` is non-writable. |
| Web | No HTML sinks, `eval`, `Function`, `.style` writes, `@keyframes`, `fetch` outside the same-origin engine worker, or `Intl`. Only the two About anchors are external URLs. URL parameters pass through allowlists. Web Mini slots are serialized by Web Locks with a cap of 50. Restored Casio snapshots assign only allowlisted op names and string `.value`s. |
| Stored and imported history | Each imported row passes Rust `history.validate_entry` (closed mode and settings enums, version 1, at most 48 KiB serialized, `deny_unknown_fields`). IndexedDB rows are rechecked structurally. A future `casioState.version` makes the store read-only and never backed up or cleared. The 6 MiB note guard and CSV formula defense passed `safety-eval`. |
| Supply chain and hygiene | All 35 `uses:` across ci, pages and release are pinned to 40-character SHAs. All 7 checkouts set `persist-credentials: false`. Write scopes are job-level only (`contents: write` to publish, `pages`/`id-token` to deploy). No invisible or bidi characters. The 84 v1.6.0 screenshots have no PNG text or EXIF chunks, and the diff contains no local paths or emails. The icons decode: a 1024² master, 19 native files and PWA 192/512. |

## 7. v3.0.0 `SA3-07` Security, Crash-Resilience & Adversarial Boundary Audit (11 December 2026)

Claude Code (Opus 5.5) audited the `v3.0.0` release candidate on `dev` from `c5cb56d217a1b2089836f41472d293d62b10b6d6` and added a durable suite, `scripts/security-v3-qa.mjs`. CI runs it on Ubuntu and Windows after `safety-eval`. The suite found four genuine defects, all fixed in the same change. Seven deliberate mutations of the fixes and the CSV guard each turned the suite red. [E-15](EXECUTION_AND_CODING_LEDGER.md#e-15--v300-release-candidate-closure) records the full gate matrix.

### 7.1 What the suite checks

| Part | Checks | Coverage |
|---|---:|---|
| Static policy | 641 | Every capability file keeps `permissions: []` and the `main`/`mini`/`mini-*` window set. The desktop CSP and the served PWA, single-file and both manual CSPs keep `connect-src`, `object-src`, `base-uri` and `form-action` at `'none'`, and every other source must come from an allowlist (`'self'`, SHA-256 hashes, `data:` for images, `blob:` only for the single-file worker, `'wasm-unsafe-eval'` only for web script). Every `uses:` in all workflows is pinned to a 40-character SHA, every checkout sets `persist-credentials: false`, CI defaults to `contents: read` and no workflow uses `pull_request_target`. Web and manual sources contain no HTML-string, `eval`, string-timer, `srcdoc` or `javascript:` sinks. Every CSV writer routes through the shared guard. |
| Node probes | 117 | CSV neutralization of `=`, `+`, `-`, `@`, tab and carriage return, including combined forms such as `-2+3+cmd\|...`, while complete signed decimal literals (`-2`, `+0.5`, `-1.5e-3`) stay numeric. Import validation rejects truncated JSON at five cut points, five non-object roots, an unknown format, newer versions in nine places and twelve corrupt v2 project shapes. The size gate rejects 128 MiB + 1 byte before parsing, passes exactly 128 MiB to the parser, and counts UTF-8 bytes rather than characters. `__proto__`, `constructor` and `prototype` keys at the root, parts, project, memory-slot, settings, history-entry, note, list-file and figure-name levels never alter `Object.prototype`. Protected-history overflow is flagged, never evicted. |
| WASM boundary | 2,885 | All 68 closed `pcalc-api` operations × 21 adversarial requests (1,428 envelopes): empty, non-object roots, polluted keys, 20,000-deep arrays and 10,000-deep objects inside the 64 KiB cap, out-of-range numbers, `NaN`, lone surrogates, duplicate keys, trailing bytes, BOM, control characters, markup strings, and invalid or overlong UTF-8. Every response is a structured envelope with zero WASM traps. Twelve hostile op names return `unknown_op`. `pc_in` refuses reservations above the 8 MiB + 64 B ceiling, mismatched `pc_call` lengths return `invalid_request`, and the engine still answers normally afterwards. |
| Browser fault injection | 51 | Nine scenarios on the real served PWA in headless Chromium, listed below. |

### 7.2 Browser scenarios

1. **Seed and round trip.** A realistic v2 project (history, a pinned row with a note, a countdown, the memory bank, a list file and Geometry figures including one named `__proto__`) imports through the real file input and exports again with every figure present.
2. **Mid-import quota failure.** A `QuotaExceededError` is injected on the second Geometry figure write, after settings, countdowns, notes and history were committed. All five stages roll back. IndexedDB, every localStorage key and the live theme match the pre-import snapshot.
3. **Session quota failure.** The Scientific session write fails after two list files were written. Both list files roll back. `#sessionPersistBanner` shows the quota recovery message with its visible **Export Recovery JSON** button, and clears after a healthy reload.
4. **Truncated and corrupt backups.** A v2 backup cut at 60%, one cut a byte short, and a project with 21 memory slots are rejected without any write.
5. **Oversized payload.** A 128 MiB + 1 byte file is refused from its size before it is read.
6. **Newer schemas.** A bundle with `bundleVersion: 3` is rejected. A Scientific session saved by a newer app version opens read-only with the newer-format banner, and a backup import cannot overwrite it or its list files.
7. **Markup and pollution in imported data.** Script, image, SVG and `javascript:` payloads in history, notes, countdown titles, memory labels and Geometry figure names, plus `__proto__`/`constructor` keys in the bundle, import as inert text: no handler attributes, no new script or image elements, no execution and no prototype change.
8. **Protected-history cap.** With exactly 2,000 protected rows, importing another pinned row is refused with the visible limit message. An unprotected row still imports and no protected row is evicted.
9. **URL parameters.** Markup and `__proto__`/`constructor` values in `view`, `theme`, `lang`, `digits`, `scale`, `contrast`, `slot`, `hist` and the hash stay inert. Legacy `?mini=3` on a 390 × 844 phone viewport and `?mini=1` on a desktop browser open the normal Scientific workspace with the `platform.miniRoute` notice. Saved browser Mini data stays byte-identical.

### 7.3 Defects found and fixed

| Defect | Effect before the fix | Fix |
|---|---|---|
| Rollback registered only after a stage succeeded (`web/src/main.js`) | A storage failure while writing Geometry figures, or while writing the Scientific session after its list files, left that stage's earlier keys written: a partial commit. | Each project stage registers its rollback before it runs. The restores are idempotent snapshot rewrites. |
| Import ignored a newer-format Scientific session (`web/src/tools/instrument-session.js`, `web/src/main.js`) | A backup import replaced a session saved by a newer app version and reported success, bypassing the read-only guard that history, settings and the legacy-Mini migration already honor. | `replaceDocument` and `importAllListFiles` refuse while the session protects newer data (a newer schema or another window's newer generation), and the import preflight explains why before any write. |
| A figure named `__proto__` vanished from backups (`web/src/storage.js`, `web/src/storage-core.js`) | The Geometry UI accepts that name, but plain assignment replaced the figure map's prototype, so export and import silently dropped the figure. No global prototype was affected. | `setOwnEntry` stores user-named entries as own properties. |
| One unreadable figure ended the backup export loop (`web/src/storage.js`) | A single corrupt figure stopped enumeration, silently omitting every later figure from the backup. | Each figure is parsed on its own and unreadable ones are skipped. |

The shared CSV guard also now keeps complete signed decimal literals numeric. Before, `-2` in a History or Table export became the text `'-2`. Any other cell that starts with a trigger character is still neutralized.

### 7.4 Mutation proofs

Restoring each pre-fix file, or weakening the guard, made the suite fail on the expected check: export without own-property storage, rollback registered after the stage, the session without its newer-data guard, the validator with plain assignment, a CSV guard that skips `+` and `-`, one that exempts any leading minus, and one that loses the numeric-literal exemption. Four consecutive full runs of the fixed suite passed.

### 7.5 Remaining limits

- **Browser crash atomicity.** Web imports are validated in full first and roll back stage by stage, but IndexedDB and localStorage offer no transaction across stores. A crash, forced tab close or power loss during an import can still leave part of it applied. A journaled or compare-and-swap commit with crash recovery belongs to `V4-03`/`V4-04`, with native SQLite or file-CAS fault tests.
- **Bounded execution.** The web engine runs in a Worker with a timeout and restart. When a browser blocks the single-file build's Blob Worker, that build calls the engine directly, and the desktop `engine_call` is synchronous. Both rely on the engine's fixed work limits rather than cancellation.
- **Desktop save durability (deferred to `V4-03`).** `pcalc-store` writes each document to a unique sibling temp file, calls `sync_all()` on that file and then renames it over the target. The rename itself is not made durable: on Linux the parent directory is not fsynced after the rename, and on Windows `std::fs::rename` does not request write-through (`MOVEFILE_WRITE_THROUGH`). The save is atomic, so a reader sees the old or the new document, never a torn one. A power loss or OS crash in the moments after a save can still bring back the previously saved version. Parent-directory sync, Windows write-through and their fault tests are owned by `V4-03` on `duet/v4-storage-jobs`; v3.0.0 ships without them.
- **Fault model.** Storage failures were injected at the `Storage.prototype.setItem` boundary in Chromium. Process kills, IndexedDB transaction aborts, other browser engines, WebKitGTK and the desktop `pcalc-store` file paths were not fault-injected in this audit.
- **Recovery banner lifetime.** After a failed import the session banner shows the quota message. A later unchanged autosave can return it to "saved", which is accurate for the live session; the import error remains in the History status line.
- **Repository settings.** GitHub private vulnerability reporting is disabled on the repository. `SECURITY.md` gives a fallback; enabling it is an owner action.
- **Out of scope.** Agent control, MCP/CLI adapters, file grants and their adversarial suites remain gated for `V4-05`..`V4-08`. No penetration test, physical-device test or independent third-party review is implied.

## 8. v3.0.0 Mini window opening and standby lifecycle (11 December 2026)

Owner report: opening a desktop Mini flashed white and briefly showed the Date view before the calculator appeared. The fix changes window lifecycle code only; capabilities stay `"permissions": []`, and no CSP, sink, `.style` or `@keyframes` rule changed.

- **Hidden until painted.** Every Mini is created with `.visible(false)` on a native and WebView2 surface set to the `--bg-canvas` token of its theme and contrast (Terminal, Daylight or Retro; `system` follows the Windows app theme). The page keeps its body hidden until the Basic or Scientific Pro view is mounted, then calls `mini_window_ready` after two animation frames. A 1.5 s native timer shows the window anyway if no frame reports, so a Mini can never stay hidden.
- **Standby Mini.** About 2 s after the first window opens, one hidden standby Mini loads `index.html?standby=1` and parks before it reads any setting, history row or slot session. A Mini request promotes it: the native side sets the title, size and surface, then hands over the same closed-list route a cold Mini would load (`?mini=1&slot=N&view=…`). The page checks that route against a fixed pattern, applies it with `history.replaceState`, reruns pre-paint and boots normally on current data. A replacement standby is prepared 1.2 s later. Rapid requests that find no standby create a hidden Mini instead. Smoke tests never create a standby.
- **New IPC.** `mini_window_ready` only shows a window that is waiting for its first frame. `mini_standby_wait` returns nothing to any window that is not the registered standby. Both are app commands taking no caller-supplied paths or strings.
- **Exit and orphans.** When the last visible window closes, the hidden standby is destroyed, so the process exits. A standby still being built when that happens is destroyed as soon as it finishes.
- **WebView2 switches.** All windows share one browser process, so they all pass wry's default `--disable-features` list plus `CalculateNativeWinOcclusion`. Without it, WebView2 could show a frame from before the window was hidden. The trade-off is that a covered or minimized window is not throttled by occlusion tracking.
- **Evidence.** A per-window `PrintWindow` capture of 12 openings (standby and cold, three themes, two orders) found no white frame and no Date-view frame. Nine openings showed the finished calculator in the first captured frame. The three earliest openings in a session showed the plain theme surface for about 200 to 280 ms first. Promotion to a painted, shown window took 77 ms in the timing probe; a cold hidden Mini took about 390 ms to 760 ms. `ORPHAN_PROCESS_COUNT=0` after every run.
- **Repeat on the final candidate.** The same 12 openings on the final executable (SHA-256 `8e5bfc82b77f3dcf5c9facc9d599b2428e19484bbddb6561cac3b982eaea4a92`) again showed no white and no Date-view frame. Eight showed the finished calculator in the first frame and one after 40 ms. The first two openings of a session showed the plain theme surface for 214, 293 and 467 ms. Both runs exited with code 0 and 0 orphan processes.

## 9. Local diagnostic reports

- The desktop command `desktop_diagnostics` accepts an enum with four actions (`inspect`, `enable`, `disable`, `clear`). It returns the preference and a typed previous interruption. A caller cannot select a path, supply message text, read a dump or use it to send a report. The Tauri capability list and CSP remain unchanged.
- The desktop journal holds a non-blocking exclusive lock in a dedicated directory. Regular-file checks, a strict versioned schema, a 1,024-byte cap and atomic private writes protect the marker. Before an update, the process compares the file to the bytes it last accepted. A conflicting replacement stops the write. This protects cooperating writers and common restore races. It cannot protect against a hostile process with the same user's file access.
- The UI sanitizes both current and restored records. Only bounded numeric fields and known codes are retained. A saved or copied report uses a frozen preview. A web storage update from another tab invalidates that preview. No additional upload, fetch or permission is involved.
- The [diagnostic guide](../DIAGNOSTICS.md) lists the fields, retention, limitations and verification commands. A report is user-provided evidence and can be edited. Do not use it to authenticate a build or draw conclusions about a calculation without reproducing it.
