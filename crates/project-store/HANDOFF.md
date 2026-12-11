<!--
Copyright 2026 Ahmed Emara
SPDX-License-Identifier: Apache-2.0
-->

# project-store: handoff (V4-03 storage, V4-04 jobs)

## What this crate gives the app

- **Safe saving.** A project is a chain of saved versions ("revisions"). A save either
  lands completely or not at all, even if the app is killed mid-save. Two writers cannot
  overwrite each other: a save names the version it started from and is refused if someone
  else saved first. Repeating a save with the same request key does not save twice. Undo
  makes a new version, so nothing in history is lost.
- **Old backups come in losslessly.** v1 and v2 `portable-calculator-bundle` files import
  into a project and export back to the same data, number spellings and odd characters
  included.
- **Background jobs with limits.** Light and heavy work run in separate lanes, each with a
  queue limit, a waiting limit and a running limit. Cancel works, and a cancelled or
  outdated result is never saved.

## Handoff block

| Field | Value |
|---|---|
| Engine & Branch | Claude (Duet, Opus 5.5) · `duet/v4-storage-jobs` |
| Base SHA | `c5cb56d` (origin/dev when the lane started) |
| Owned Globs | `crates/project-store/**`; plus one shared line each in root `Cargo.toml` (workspace member) and `Cargo.lock` (the new package entry). No other file changed. |
| Requirement IDs | V4-03, V4-04; rev02 tests A4-013, A4-015..A4-023, A4-062 (part), A4-033 (engine part). See the map below. |
| Exact Verified Commands + Counts + OS | See "Checks run". Linux x86_64 only for tests; Windows and wasm are compile and lint checks, not test runs. |
| Open Risks / Next Owner | See "Open risks". Windows save durability is an open blocker for consequential use (SA3-07). Merge and PR wait for dev to pass `c5cb56d` with v3.0.0 closure and the owner's go. |

## rev02 acceptance test map

The test numbers in the Track B `DESIGN.md` section 6 were off for several IDs. This table
follows `v4_acceptance_tests_rev02.csv` and replaces that section for this lane.

| rev02 ID | What rev02 asks | Where it is tested | Status |
|---|---|---|---|
| A4-013 | Import v2 bundle losslessly; pre-migration backup | `tests/migrate.rs` (all fixtures round-trip; edge values keep exact spelling; re-import replays) | Engine covered. Backup: see "Pre-migration backup" below. Named figures/lists/session/memory beyond the five known parts are kept as opaque `legacy:part:*` objects, not typed. |
| A4-014 | Export a selected project with its datasets and two Minis, nothing unrelated | Not in this lane | V4-08 owns it. The store offers one project per folder and a pinned snapshot read (see interfaces). |
| A4-015 | Failure before each write or commit boundary | `tests/crash.rs` (every operation of a save, power-loss model), `tests/vectors.rs` (7 phases), `tests/concurrency.rs` (real disk, stop at every operation) | Covered on Linux |
| A4-016 | Kill the process during import or a save | `tests/concurrency.rs` `sigkill_during_commits_never_breaks_the_project`, `kill_loop_child_writer` | Covered on Linux (real SIGKILL) |
| A4-017 | Human edit races an agent's expected revision | `tests/concurrency.rs` `exactly_one_writer_wins_each_head`; `tests/jobs.rs` `j07_head_moved_before_publish_is_a_conflict` | Engine covered; the agent's result is kept as a draft. The inspect/resolve screen is UI work. |
| A4-018 | Disk full, quota, history cap, rollback failure | `tests/faults.rs` `a4_018_disk_full_quota_and_permission_never_claim_success` (3 error kinds × every step × one-off and lasting), `a4_018_head_moved_but_reported_failure_is_called_unconfirmed`, `a4_018_a_failed_undo_changes_nothing` | Covered on the model filesystem. History is never trimmed by the store, so there is no history cap to protect. |
| A4-019 | Newer schema, invalid manifest, missing hash dependency: refuse without damage | `tests/faults.rs` `a4_019_newer_project_version_is_refused_without_touching_anything` (+ real-disk variant), `a4_019_missing_object_is_reported_and_the_rest_stays_readable`, `a4_019_lost_head_with_history_is_refused_not_read_as_empty`; `tests/crash.rs` `corrupt_files_are_detected_not_trusted`; `tests/migrate.rs` `bad_bundles_are_refused_without_writing` | Covered. A newer project is refused (`unsupported_version`), not opened read-only. |
| A4-020 | Long heavy job next to a quick request | `tests/jobs.rs` `j09_light_job_is_not_queued_behind_heavy_ones` | Covered |
| A4-021 | Cancel a running native computation | `tests/jobs.rs` j01..j04, `cancel_during_publish_is_too_late_and_says_so` | Covered; cancel is cooperative and reports `not_interruptible` honestly |
| A4-022 | Worker crash, timeout, many pending | `tests/jobs.rs` j05, j06 (two), j10, `full_queue_refuses_new_work`, `a_panicking_publisher_fails_the_job_and_the_worker_keeps_going` | Covered |
| A4-023 | No Worker in the single-file build | `job::HostProfile::admit` (unit test in `src/job.rs`); `tests/jobs.rs` `j11_heavy_job_without_a_worker_is_refused`, `heavy_jobs_on_a_no_worker_host_use_the_shared_refusal_code` | Rule and code covered. The web host still has to call `HostProfile::admit`; see below. |
| A4-033 | Same idempotency key after a lost connection | `tests/vectors.rs` trace steps 2..3, `tests/concurrency.rs` `concurrent_idempotent_requests_commit_once`, `tests/faults.rs` `idempotency_records_last_for_1024_revisions`, `tests/jobs.rs` j08 | Engine part covered; the connection layer is V4-06 |
| A4-062 | Kill host or worker during a save or import, another window saving too | A4-015/016/017 tests above | Linux only; Windows not run |

### Where heavy jobs are refused (A4-023)

- The rule lives in one place: `job::HostProfile::admit(lane)`. Only
  `HostProfile::SingleFileNoWorker` refuses, and only heavy jobs, with
  `unsupported_platform`. Light jobs run everywhere.
- Desktop: `Supervisor::start` with `heavy_workers = HostProfile::Desktop.heavy_workers()`;
  `Supervisor::submit` records a refused heavy job as `failed` when there is no heavy worker.
- Web: the threaded supervisor is not compiled for wasm. The web host (JS side, not in this
  lane) must call `HostProfile::admit` before it queues a job, and use
  `SingleFileNoWorker` when the single-file build cannot start a Worker.
- Desktop-only features (Mini calculator, AI through CLI or MCP) are not this crate's
  concern; nothing here assumes them.

### Pre-migration backup (A4-013)

The import never changes the source: `import_legacy_bundle` takes the bundle text and only
reads it. The untouched original file is the pre-migration backup. Its SHA-256 and size
are saved in the `legacy:bundle` object (`sourceSha256`), so the app can later show which
file was imported and check that a kept copy is the same file. The store does not keep a
second copy of the file: the app must not delete the original after import if it promises
a backup.

## Interfaces for V4-08 exports (read side)

Exports should read one pinned revision so a save during the export cannot mix versions.

1. `ProjectStore::open_dir(root)` (or `open(vfs)`); `head()` gives the revision to export.
2. `snapshot(&rev)` returns every object (`ObjectKey -> Value`); `get(&rev, &key)` reads one.
3. `read_revision(&rev)` gives parent, number, actor, session and the `ObjectKey -> ObjectId`
   map. Object ids are content hashes, so a manifest can list them.
4. `verify()` checks the whole history before a consequential export.
5. `export_legacy_bundle(&rev)` writes the v1/v2 bundle format back out.
6. Every error has a stable `code()`: `conflict`, `idempotency_key_reused_with_different_request`,
   `invalid`, `too_large`, `corrupt`, `not_found`, `busy` (unused), `already_exists`, `io`,
   `unsupported_version`, `unconfirmed`, and the canonical JSON codes.

A long export should run as a heavy-lane job (`supervisor::Supervisor`), with the pinned
revision as the job's base head. Exports write their own files; they do not save into the
store.

## Limits (kept as adopted; target hardware is laptops, desktops, phones and tablets)

| Limit | Value | Why |
|---|---|---|
| Project size (all objects of one revision) | 128 MiB | Board-adopted bundle cap |
| One object | 40 MiB | Keeps one read under the project cap with room |
| Objects per revision / changes per save | 10,000 | Bounds one save's work |
| Idempotency window | 1,024 revisions | A retried request is recognised this far back |
| Legacy bundle | 128 MiB, nesting 96, pages of 256 items or 8 MiB | Board cap; refuses rather than truncates |
| Jobs (proposed defaults) | light: 2 s queue, 5 s run, 1 MiB result; heavy: 60 s queue, 300 s run, 32 MiB result; queues 64 and 16; 1,024 finished jobs kept | Responsiveness; callers can set their own budgets within validation |

## Checks run (Linux x86_64 unless noted)

- `cargo test -p project-store --release`: 59 passed (3 unit, 6 concurrency, 3 crash,
  11 faults, 27 jobs, 5 migrate, 4 vectors). Same 59 in a debug build.
- `cargo test -p project-store --release --test concurrency --test jobs --test faults`:
  5 repeat runs, all green.
- `cargo clippy -p project-store --all-targets --release [--target x86_64-pc-windows-gnu |
  --target wasm32-unknown-unknown] -- -D warnings`: clean on all three.
- `cargo build -p project-store --release --target wasm32-unknown-unknown`: OK.
- `cargo fmt --all -- --check`: clean. `node scripts/check-unicode.mjs`: OK. No trademark
  terms, LF only, headers present, no `unwrap`/`expect`/`panic` outside tests.
- wasm32-wasip1 tests under Node 22 WASI: unit 3, crash 3, faults 10, vectors 3 (real-disk
  vector skipped). migrate: 3 pass one by one; `bad_bundles_are_refused_without_writing`
  reports ok and then the Node runner itself crashes on exit; `every_fixture` cannot create
  its output folder under Node WASI. Both are test-runner limits, not product failures, but
  a full migrate run on wasm has not been shown.
- Mutation checks: every guard added after review was broken on purpose once (14 breaks),
  and a test failed each time. Earlier rounds did the same for the commit order, the file
  lock, compare-and-swap, the "no late commit" rule, lane separation and crash isolation.
- Independent review (separate agent, maximum effort): no blockers; all six "should fix"
  items are fixed in `6f76ded`.

## Open risks

1. **Windows save durability is not verified (blocker for consequential use, SA3-07).**
   Rust's standard library has no safe way to flush a folder on Windows, so the folder sync
   is skipped there and the file is re-synced after the rename instead. Nothing was run on
   Windows. On FAT or exFAT drives a rename is not atomic.
2. Power loss is proven on the in-memory model (`simfs`), not on real hardware.
3. Crash and kill tests ran on Linux only; macOS, Android and iOS were not run.
4. The new step that syncs freshly created parent folders cannot be observed by a Linux
   test; it is reviewed, not tested.
5. Readers can briefly see a new head before its final sync; a crash then can roll it back
   (the writer gets `unconfirmed`, never "success").
6. The writer lock waits with no timeout; on filesystems where folder sync is refused, the
   store cannot save.
7. `gc` and `verify` load the whole history into memory.
8. Legacy import refuses (does not truncate) bundles nested deeper than 96 or whose
   encoding would pass the caps; duplicate keys are refused; string escape spelling is not
   preserved (the decoded text is).
9. `scripts/check-unsafe.mjs` does not list this crate yet (the crate itself has
   `#![forbid(unsafe_code)]`); that script is outside this lane.
10. The job id now carries a per-start random part, so ids are unique but not repeatable
    across runs; the request digest stays deterministic.

Next owner: the local coordinator merges after v3.0.0 closure and the owner's go; V4-08
(exports) builds on the read interfaces above; the web host wires `HostProfile::admit`.
