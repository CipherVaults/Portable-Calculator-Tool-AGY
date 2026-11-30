# Failure Intelligence — Portable Calculator Tool (Antigravity Edition)

**Last updated:** 2026-11-30
**Scope:** Inherited high-consequence failure prevention rules from CipherVaults sibling projects (`Date-Calculator-Tool`, `Percentage-Calculator-Tool`, and prior Portable Calculator engineering) enforced from Day 1 in this clean repository, plus any new incidents encountered here.

## Inherited & Enforced Failure Controls (Day 1)

Pass 1 measured a 55.3 ms History record median under 4× CPU throttling. The regression gate now times the validated write and list update against a 2,200-row store. It asserts the median directly. Row reuse avoids rebuilding the visible list for a single append. Concurrent import, cap eviction, pinning and undo are exercised separately so a faster write cannot hide lost rows. See [the execution ledger](EXECUTION_AND_CODING_LEDGER.md).

| ID | Failure Pattern | Root Cause Prevented | Day-1 Control in This Repo | Verification Proof |
|---|---|---|---|---|
| **FI-01** | Machine-local paths embedded in `engine.wasm` panic strings | Bare `cargo build` embeds local cargo/repo paths containing user names and breaks cross-machine reproducibility | `scripts/build-wasm.mjs` remaps `CARGO_HOME=/cargo` & `ROOT=/src` via `RUSTFLAGS` and scans output bytes for local paths | `node scripts/build-wasm.mjs --check-twice` byte-identical SHA-256 + local-path scan |
| **FI-05** | System clock set back prunes the backup just created before `clear()` | Timestamp-name pruning sorted newly written backup as oldest and deleted it | `pcalc-store` `backup()` excludes the just-written backup from pruning; `clear()` verifies backup byte-for-byte before removal and refuses newer schemas | `pcalc-store` tests `a_clock_set_back_never_prunes_the_new_backup` & `a_newer_document_is_never_cleared` |
| **FI-11** | Raw invisible / BOM / bidi control characters written into source files | Tooling or copy-paste converts escapes into raw `U+FEFF`, zero-width, or RLO/LRO bidi characters | `scripts/check-unicode.mjs` builds forbidden code points via `String.fromCodePoint(...)` and scans all tracked source files | `node scripts/check-unicode.mjs` in local verification and CI |
| **FI-12** | Multi-window / multi-process stale overwrites on stored documents | Unsynchronized writes overwrite concurrent changes across windows or processes | `pcalc-store` holds an exclusive cross-process OS lock on `docs.lock` and provides compare-and-save (`save_if`) | `pcalc-store` lock & compare-and-save unit tests |
| **FI-13** | "Start fresh" (`clear()`) wipes a document that recovered after a transient read error | `clear()` trusted stale UI state instead of re-checking on-disk validity | `DocStore::clear()` re-reads and re-validates under lock; returns `StoreError::Recovered` without deleting if valid again | `pcalc-store` test `a_valid_recovered_document_is_never_cleared` |
| **FI-14** | Read/parse error treated as empty document, overwriting user data on next save | Returning empty default on read failure allowed next save to clobber history | Any non-NotFound failure sets read-only; saves before initial load trigger load first; `newer` and `tooLarge` are never backed up or cleared | `pcalc-store` read-only / newer / too-large / corrupt unit tests |
| **FI-15** | Async UI action records inputs typed after click instead of computed snapshot | Capturing live DOM values during async write instead of action-time snapshot | Enforced by UI Fidelity Contract #5 for M2+ UI milestones | Verified in M2+ UI safety evaluations |

## Local Incidents (This Repository)

| ID | Failure Pattern | Root Cause | Control | Verification Proof |
|---|---|---|---|---|
| **FI-16** | A URL value matching an inherited object name escapes an allowlist | Since v1.5.0, `web/src/prepaint.js` used `TABLE[key] \|\| null` on plain objects. `?theme=constructor&lang=__proto__` wrote the `Object` function source and `[object Object]` into `data-theme` and `lang` before `main.js` corrected them. This was not a script sink and could not run code. Found in the v1.6.0 independent audit. | Pre-paint uses own-property lookups only. Allowlists elsewhere keyed by untrusted input use `Set`, `Map` or `includes`. | `node scripts/check-web.mjs` runs `prepaint.js` in a Node `vm` sandbox with inherited names and fails on any value outside the allowlist. The check failed on the prior file and passes on the fix. |
