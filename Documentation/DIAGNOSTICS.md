# A report you can check before sharing

Open **Settings → Diagnostics**. If PCT cannot start its calculation engine, the same controls may appear on the startup screen. You can also search for **Diagnostics** with **Ctrl+K**.

1. Try to reproduce the problem with invented numbers. If PCT stopped completely, reopen it.
2. Select **Review report**. Read through the preview. **Hide report** and review again to include a later incident.
3. Choose **Save JSON** or **Copy** if you want a copy. Both use the snapshot you reviewed. Neither sends a report.
4. If you decide to share it, add what you pressed, the expected result, the observed result and whether it happens again. Include the calculator's angle unit and number display setting for a numerical discrepancy. Check any attachments yourself for personal information.

For example, “In Calculate, with degrees selected, I entered sin(30). I expected 0.5. The display stayed blank twice after reopening the window.” This is an example of a useful report. It describes enough to try without sending a history file.

**Clear diagnostics** removes the retained incidents, the previous desktop interruption and this window's timing samples. Turn off **Keep technical errors on this device** to clear and stop recording. These controls leave your notes, settings and calculations alone. Separately saved reports and clipboard contents remain in your control. A different browser profile, installation or offline file can have a separate storage area.

## Reading the fields

| Field | How to interpret it |
| --- | --- |
| `version`, `build` | The application version and a short reference derived from the packaged sources. Compare with a known build. Use the separately verified full file hash to identify an executable. |
| `host`, `os`, `layout`, `language`, `window` | Broad environment categories. The OS is a browser hint and can be wrong. A tablet in desktop mode may report a desktop OS. |
| `engine`, `workerRestarts` | The active native or WebAssembly path and successful automatic worker restarts in the current window. |
| `phase`, `startupMs` | Startup, ready or rescue. Elapsed milliseconds to ready or rescue from this page's time origin, or from activation of a prepared Mini. This excludes earlier OS process launch work. |
| `engineRoundTrip` | Number of samples, median, 95th percentile and maximum for up to 64 recent engine calls from this window, including dispatch and waiting. Cancelled calls are excluded. Very short calls can round to zero. |
| `longTasks` | Up to 64 recent long main-thread tasks observed while visible, when available. A long task can delay interaction. These figures do not measure GPU load or isolate the cause. |
| `protectedDocuments` | How many document stores report read-only status. PCT omits their names and contents. |
| `enabled`, `storage`, `nativeStatus` | Whether recording is enabled and whether each local store was available. A limited-storage warning means a change may be temporary. |
| `lastDesktopInterruption` | The newest unresolved incomplete desktop session detected on a later launch. It includes the version and phase. A Rust panic can add a broad module and a line number. A power cut, forced quit or system shutdown can leave the same evidence. |
| `incidents` | Up to 12 recent technical errors. Each carries a build reference, phase, workspace, window type and rounded time since that window started. Some also carry an operation family, error class, known module, line or column. Times are relative to different sessions and cannot be used as a shared clock. |

An unavailable measurement appears as a dash in the panel or `null` in the report. Durations round to the nearest millisecond and stop at 3,600,000. Percentiles use the nearest rank in the sorted sample. With few samples a single slow startup call may determine the 95th percentile. Compare the same build, device, workload and startup conditions before drawing conclusions.

## What PCT keeps

- Diagnostics are local and enabled initially. The web interface keeps a bounded record under `pcalc:diagnostics:v1` in the current storage area. Storage writes are limited to a preference change, a clear or an incident. PCT records at most one incident in a 200 ms burst per window. Concurrent windows can miss or overwrite an incident. A missing record does not rule out a failure.
- The desktop app keeps one marker of up to 1,024 bytes in `diagnostics/run-v1.json` under its app data directory, separate from calculation documents. A clean exit closes the current marker. Closing to the tray leaves the process running. An earlier interruption stays visible until cleared, disabled or replaced by a more recent interruption. The marker is a best-effort signal. An early failure, unavailable lock, failed disk write or inaccessible data directory can leave no useful signal.
- Timing samples remain in memory. The report has fixed fields and accepts a short list of codes. PCT excludes calculation inputs and results, note contents, clipboard data, filenames and paths, URLs, raw exception messages, stack traces, memory dumps and a full browser identification string. Normal mathematical errors such as division by zero are outside this technical log.
- No automatic upload or background reporting runs. A saved report includes device categories and information about which workspaces encountered errors. Treat it as private until you have reviewed it. Operating systems and browsers may separately run their own crash reporting services.
- If saved diagnostic data has an unsupported format, PCT preserves it and displays a warning. If storage is blocked, PCT may keep a temporary report in this window. The calculator can continue working without a report.

## Reproducing the checks

Run from the repository root after building the matching engine, manual and web outputs as described in the [reviewer guide](REVIEWER_GUIDE.md).

```sh
node --test scripts/diagnostics.test.mjs
cargo test -p pcalc-store --locked diagnostics::
cargo test -p portable-calculator-tool --locked diagnostics::
node scripts/settings-qa.mjs
```

The browser suite uses isolated contexts. It injects sample errors and checks the report bytes, a simulated clipboard, opt-out in another window, denied storage, a future schema, a failed worker and rescue without WebAssembly. The desktop tests simulate an interrupted child process using an isolated storage directory. On a Windows release build, `node scripts/desktop-workflows-qa.mjs` also checks the real desktop command from an isolated main window and Mini and intercepts the report before the OS file picker.

For a wrong answer, see [how to reproduce a calculation](REVIEWER_GUIDE.md#reproduce-a-calculation). Error counts and response times cannot establish numerical accuracy.
