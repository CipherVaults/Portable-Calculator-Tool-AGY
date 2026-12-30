# Browser recovery checks · 30 December 2026 UTC

[Conformance questions](V3_CONFORMANCE_MATRIX.md) · [Browser cases](../../scripts/recovery-browser-qa.mjs) · [Backup sizes](../../scripts/backup-limits-qa.mjs) · [Import recovery](../../scripts/import-recovery-qa.mjs) · [Storage worker](../../scripts/storage-worker-qa.mjs)

These observations apply to [609270e](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/609270eb9e82dbf631a840e6328916feb13a8133) with the existing WASM engine (`2fd66cf8c558f767aadc951c6be7d63096295dcd57ce6c25202f451653f7de5d`). The new test scripts ran against that unchanged app. All 10 new browser cases passed in Chromium 159 on the web build, with zero uncaught page errors. All inputs were synthetic. The conformance matrix retains its own status.

## Repeating the checks

Build the engine and web app first. The browser script uses Playwright Core, the installed Chromium browser and fresh muted contexts. Use `--engine firefox` or `--engine webkit` with matching Playwright browsers. The `--single` option serves the single HTML file on loopback so two tabs share storage. Run the memory-intensive 128 MiB tests separately.

```powershell
node scripts/recovery-browser-qa.mjs
node scripts/recovery-browser-qa.mjs --single
node scripts/backup-limits-qa.mjs
node scripts/import-recovery-qa.mjs
node scripts/storage-worker-qa.mjs web "control" "no worker, notes refused midway" "no worker, history request error midway" "no worker, undo request error midway" "no worker, 1,999 notes restored"
```

For a shorter browser run select `capacity capacity-no-locks worker`. The worker case takes at least 15 seconds. The five storage cases above also ran on the normal Chromium launcher. Add `"no worker, 28 s, 1,999"` and `"no worker, 1,999 notes undone"` to exercise the long hold and the other full undo.

## Observations and limits

| Question | Result | Boundary |
| --- | --- | --- |
| UX-03 | Corrupt JSON, newer format, a valid document padded to 1 MiB plus one byte and denied storage showed read-only recovery. Quota failure and a newer revision showed distinct warnings. Export stayed available. All six original values survived a reload. | Browser faults were injected. No physical disk was filled. |
| UX-04 | A real JSON download restored in a clean profile. Every part matched the reopened source immediately and after reload, including unfinished Calculate, sheet and graph edits, committed values, memory, lists, a figure, settings, a countdown, History and a linked Unicode note. | The test selects Last App. Reopening the source fills the implicit English graph draft locale. The test allows that one default and imports the untouched live export. |
| UX-05 | Export and WASM import validation preserved all 22 notes at 134,217,727 and 134,217,728 bytes. Both refused 134,217,729. | The file limit and the 6.5 MiB serialized note request limit are separate. A 6 MiB body with many JSON escapes can pass the body check and fail engine validation. Normal saves validate first. |
| UX-06 | The Chromium web recovery run passed 405 checks including 24 stops and 24 refusals. Mid-write cases compare every History row, note and stored count and recheck on reload. | Reload and injected errors do not establish crash durability during power loss. |
| UX-07 | Two tabs started imports against 1,999 pinned rows. Exactly one new row and its note survived, both counts reached 2,000 and every original row matched. This held with and without Web Locks. | The test synchronizes the file reads. The browser schedules the transactions. |
| UX-20 | The newer integral returned first. The late answer changed neither the display nor History. A withheld request timed out on the real 15-second deadline. The draft survived and retry used a new worker. | This exercises delivery order and timeout. Explicit cancellation of long-running sweeps and meshes remains separate. |

## Worker fallback

The 13 import cases passed on each build in Chromium 159, Firefox 159 and WebKit 27.2, with 312 navigations and zero uncaught page errors. The replay used the storage script's exported verifier with a local Playwright transport. The first WebKit single-file control blocked its own Blob worker in the transport. Allowing the page's own Blob URL restored the worker control and all 13 cases passed on rerun. The production policy and time limits stayed unchanged.

| WebKit run | Import including a 28 s hold | Remove 1,999 new notes after failure | Restore 1,999 earlier notes after failure |
| --- | ---: | ---: | ---: |
| Web | 36.715 s | 11.227 s | 12.974 s |
| Single HTML | 41.269 s | 14.096 s | 19.021 s |

The earlier web undo runs took 36.744 and 38.297 seconds. All full undos now fit the ordinary 30-second test limit. The 28-second hold has its own existing 60-second limit. Timings vary with machine load. Desktop persistence, physical devices and user acceptance need separate evidence.
