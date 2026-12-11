// Copyright 2026 Ahmed Emara
// SPDX-License-Identifier: Apache-2.0

//! Concurrency and crash tests against the REAL filesystem (on the machine that runs them).
//!
//! - Several store handles on one directory, each on its own thread, race to move the head.
//!   The cross-process writer lock plus compare-and-swap must give: exactly one winner per
//!   head, no lost update, consecutive revision numbers, one shared history.
//! - Idempotent requests sent concurrently commit once; the rest replay the same answer.
//! - A commit stopped before every mutating operation on the real disk (process-kill model)
//!   leaves the old head or the new one, and a retry finishes it.
//! - On Unix, a child process that commits in a loop is killed with SIGKILL at many points;
//!   every time the project opens, verifies and accepts the next commit.
//!
//! These prove process-crash and concurrency behaviour on the OS that runs them (Linux in
//! this lane's checks). They say nothing about power loss on real hardware; that is covered
//! only by the in-memory model in `crash.rs`.

use std::path::PathBuf;
use std::sync::{Arc, Barrier};

use project_store::vfs::{FaultFs, FaultPoint, RealFs};
use project_store::{
    Actor, Change, CommitOutcome, CommitRequest, IdempotencyKey, ObjectKey, ProjectId,
    ProjectStore, RevisionId, StoreError, Value,
};

struct TempDir(PathBuf);

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn tempdir(tag: &str) -> TempDir {
    use std::sync::atomic::{AtomicUsize, Ordering};
    static N: AtomicUsize = AtomicUsize::new(0);
    let p = std::env::temp_dir().join(format!(
        "agy-store-conc-{tag}-{}-{}",
        std::process::id(),
        N.fetch_add(1, Ordering::Relaxed)
    ));
    let _ = std::fs::remove_dir_all(&p);
    std::fs::create_dir_all(&p).expect("tempdir");
    TempDir(p)
}

fn pid() -> ProjectId {
    ProjectId::new("proj-conc").expect("pid")
}

fn key(k: &str) -> ObjectKey {
    ObjectKey::new(k).expect("key")
}

fn counter(n: i64) -> Value {
    Value::object([("n", Value::int(n).expect("int"))]).expect("obj")
}

fn read_counter(st: &ProjectStore, head: &Option<RevisionId>) -> i64 {
    match head {
        None => 0,
        Some(h) => st
            .get(h, &key("counter"))
            .expect("get")
            .and_then(|v| v.as_obj().and_then(|o| o.get("n")).and_then(Value::as_int))
            .expect("counter present"),
    }
}

fn bump(expected: Option<RevisionId>, to: i64) -> CommitRequest {
    CommitRequest {
        scope: pid(),
        idempotency_key: None,
        expected_head: expected,
        changes: vec![Change::Put {
            key: key("counter"),
            body: counter(to),
        }],
        actor: Actor::Human,
        session: None,
    }
}

/// Every revision from head back to the root, with consecutive numbers ending at 1.
fn check_chain(st: &ProjectStore, expect_len: usize) {
    let hist = st.history(usize::MAX).expect("history");
    assert_eq!(hist.len(), expect_len, "history length");
    for (i, rev) in hist.iter().enumerate() {
        assert_eq!(
            rev.number,
            (expect_len - i) as u64,
            "revision numbers are consecutive"
        );
    }
    st.verify().expect("verify");
}

#[test]
fn many_handles_increment_without_losing_updates() {
    const THREADS: usize = 8;
    const EACH: i64 = 25;
    let dir = tempdir("inc");
    ProjectStore::create_dir(&dir.0, pid()).expect("create");
    let start = Arc::new(Barrier::new(THREADS));
    let mut joins = Vec::new();
    for _ in 0..THREADS {
        let root = dir.0.clone();
        let start = Arc::clone(&start);
        joins.push(std::thread::spawn(move || -> (usize, usize) {
            let st = ProjectStore::open_dir(&root).expect("open");
            start.wait();
            let (mut done, mut conflicts) = (0usize, 0usize);
            while done < EACH as usize {
                let head = st.head().expect("head");
                let next = read_counter(&st, &head) + 1;
                match st.commit(bump(head, next)) {
                    Ok(CommitOutcome::Committed { .. }) => done += 1,
                    Ok(other) => panic!("unexpected outcome {other:?}"),
                    Err(StoreError::Conflict { .. }) => conflicts += 1,
                    Err(e) => panic!("commit failed: {e}"),
                }
            }
            (done, conflicts)
        }));
    }
    let mut total_conflicts = 0;
    for j in joins {
        let (_, c) = j.join().expect("worker thread");
        total_conflicts += c;
    }
    let st = ProjectStore::open_dir(&dir.0).expect("reopen");
    let head = st.head().expect("head");
    assert_eq!(
        read_counter(&st, &head),
        THREADS as i64 * EACH,
        "no lost update"
    );
    check_chain(&st, THREADS * EACH as usize);
    // Not a correctness claim, only a sign the race really happened.
    eprintln!("conflicts observed and retried: {total_conflicts}");
}

#[test]
fn exactly_one_writer_wins_each_head() {
    const THREADS: usize = 12;
    let dir = tempdir("one");
    let base = ProjectStore::create_dir(&dir.0, pid()).expect("create");
    let first = base.commit(bump(None, 0)).expect("seed").head().clone();
    for round in 0..5 {
        let expected = base.head().expect("head");
        let start = Arc::new(Barrier::new(THREADS));
        let joins: Vec<_> = (0..THREADS)
            .map(|t| {
                let root = dir.0.clone();
                let start = Arc::clone(&start);
                let expected = expected.clone();
                std::thread::spawn(move || {
                    let st = ProjectStore::open_dir(&root).expect("open");
                    let req = CommitRequest {
                        scope: pid(),
                        idempotency_key: None,
                        expected_head: expected,
                        changes: vec![Change::Put {
                            key: key("winner"),
                            body: counter(t as i64),
                        }],
                        actor: Actor::Agent,
                        session: Some(format!("t{t}")),
                    };
                    start.wait();
                    st.commit(req)
                })
            })
            .collect();
        let results: Vec<_> = joins
            .into_iter()
            .map(|j| j.join().expect("thread"))
            .collect();
        let winners: Vec<RevisionId> = results
            .iter()
            .filter_map(|r| match r {
                Ok(CommitOutcome::Committed { head, .. }) => Some(head.clone()),
                _ => None,
            })
            .collect();
        assert_eq!(winners.len(), 1, "round {round}: exactly one winner");
        for r in &results {
            match r {
                Ok(CommitOutcome::Committed { .. }) => {}
                Err(StoreError::Conflict { current_head }) => {
                    assert_eq!(
                        current_head.as_ref(),
                        Some(&winners[0]),
                        "losers see winner"
                    );
                }
                other => panic!("round {round}: unexpected {other:?}"),
            }
        }
        assert_eq!(base.head().expect("head").as_ref(), Some(&winners[0]));
    }
    check_chain(&base, 6);
    assert!(base.read_revision(&first).is_ok());
}

#[test]
fn concurrent_idempotent_requests_commit_once() {
    const THREADS: usize = 10;
    let dir = tempdir("idem");
    ProjectStore::create_dir(&dir.0, pid()).expect("create");
    let start = Arc::new(Barrier::new(THREADS));
    let joins: Vec<_> = (0..THREADS)
        .map(|t| {
            let root = dir.0.clone();
            let start = Arc::clone(&start);
            std::thread::spawn(move || {
                let st = ProjectStore::open_dir(&root).expect("open");
                // Half the threads send the same request; one thread reuses the key with a
                // different body, which must be refused, not merged.
                let body = if t == THREADS - 1 { 99 } else { 7 };
                let req = CommitRequest {
                    scope: pid(),
                    idempotency_key: Some(IdempotencyKey::new("save-1").expect("idem")),
                    expected_head: None,
                    changes: vec![Change::Put {
                        key: key("counter"),
                        body: counter(body),
                    }],
                    actor: Actor::Human,
                    session: None,
                };
                start.wait();
                (body, st.commit(req))
            })
        })
        .collect();
    let mut committed = Vec::new();
    let mut replayed = Vec::new();
    let mut odd_one_refused = 0;
    for j in joins {
        match j.join().expect("thread") {
            (7, Ok(CommitOutcome::Committed { head, number })) => committed.push((head, number)),
            (7, Ok(CommitOutcome::Replayed { head, number })) => replayed.push((head, number)),
            (99, Err(StoreError::IdempotencyKeyReused)) => odd_one_refused += 1,
            // The odd request may also run first and win; then every same-body request is
            // the one being refused. Either order is valid; the checks below cover both.
            (99, Ok(CommitOutcome::Committed { head, number })) => committed.push((head, number)),
            (7, Err(StoreError::IdempotencyKeyReused)) => odd_one_refused += 1,
            (b, other) => panic!("body {b}: unexpected {other:?}"),
        }
    }
    assert_eq!(committed.len(), 1, "exactly one commit");
    assert!(
        replayed.iter().all(|r| r == &committed[0]),
        "replays repeat the answer"
    );
    assert_eq!(committed.len() + replayed.len() + odd_one_refused, THREADS);
    let st = ProjectStore::open_dir(&dir.0).expect("reopen");
    check_chain(&st, 1);
}

/// Stop a real-disk commit before each of its mutating operations, then reopen with a fresh
/// handle (the "restarted process") and check old-or-new, verify, and an idempotent retry.
#[test]
fn real_disk_commit_stopped_at_every_operation_recovers() {
    // Count the operations of the second commit once.
    let count_dir = tempdir("count");
    let total = {
        let st = ProjectStore::create_dir(&count_dir.0, pid()).expect("create");
        st.commit(bump(None, 1)).expect("first");
        drop(st);
        let ff = FaultFs::new(RealFs::new(&count_dir.0).expect("fs"), None);
        let st = ProjectStore::open(ff).expect("open");
        let head = st.head().expect("head");
        let before = st.fs().ops();
        st.commit(idem_bump(head, 2)).expect("second");
        st.fs().ops() - before
    };
    assert!(
        total >= 8,
        "a commit has at least 8 mutating operations, saw {total}"
    );
    for stop in 0..=total {
        let dir = tempdir("stop");
        let st = ProjectStore::create_dir(&dir.0, pid()).expect("create");
        let old = st.commit(bump(None, 1)).expect("first").head().clone();
        drop(st);
        let ff = FaultFs::new(RealFs::new(&dir.0).expect("fs"), None);
        let st = ProjectStore::open(ff).expect("open");
        let base_ops = st.fs().ops();
        drop(st);
        let ff = FaultFs::new(
            RealFs::new(&dir.0).expect("fs"),
            Some(FaultPoint::Op(base_ops + stop)),
        );
        let st = ProjectStore::open(ff).expect("open");
        let res = st.commit(idem_bump(Some(old.clone()), 2));
        let died = st.fs().fired();
        drop(st);
        let fresh = ProjectStore::open_dir(&dir.0).expect("reopen after stop");
        let head = fresh.head().expect("head").expect("not empty");
        let value = read_counter(&fresh, &Some(head.clone()));
        if head == old {
            assert_eq!(value, 1, "stop {stop}: old head, old value");
        } else {
            assert_eq!(value, 2, "stop {stop}: new head, new value");
            assert_eq!(
                fresh.read_revision(&head).expect("rev").parent,
                Some(old.clone())
            );
        }
        if !died {
            assert!(
                res.is_ok(),
                "stop {stop}: fault never fired, commit must succeed"
            );
        }
        fresh.verify().expect("verify after stop");
        // Retrying the same request must land the new value exactly once.
        let retry = fresh
            .commit(idem_bump(Some(old.clone()), 2))
            .unwrap_or_else(|e| panic!("stop {stop}: retry failed: {e}"));
        assert_eq!(read_counter(&fresh, &Some(retry.head().clone())), 2);
        check_chain(&fresh, 2);
        fresh.gc().expect("gc");
        fresh.verify().expect("verify after gc");
    }
}

fn idem_bump(expected: Option<RevisionId>, to: i64) -> CommitRequest {
    CommitRequest {
        scope: pid(),
        idempotency_key: Some(IdempotencyKey::new("bump-2").expect("idem")),
        expected_head: expected,
        changes: vec![Change::Put {
            key: key("counter"),
            body: counter(to),
        }],
        actor: Actor::Human,
        session: None,
    }
}

const CHILD_ENV: &str = "AGY_STORE_KILL_CHILD_DIR";

/// Child side of the SIGKILL test. Does nothing unless the parent set `CHILD_ENV`.
#[test]
fn kill_loop_child_writer() {
    let Some(root) = std::env::var_os(CHILD_ENV) else {
        return;
    };
    let st = ProjectStore::open_dir(PathBuf::from(root)).expect("child open");
    loop {
        let head = st.head().expect("head");
        let next = read_counter(&st, &head) + 1;
        let body = "x".repeat(4096 + (next as usize % 7) * 1000);
        let req = CommitRequest {
            scope: pid(),
            idempotency_key: None,
            expected_head: head,
            changes: vec![
                Change::Put {
                    key: key("counter"),
                    body: counter(next),
                },
                Change::Put {
                    key: key(&format!("page.{}", next % 5)),
                    body: Value::object([("pad", Value::str(body))]).expect("obj"),
                },
            ],
            actor: Actor::Agent,
            session: None,
        };
        st.commit(req).expect("child commit");
    }
}

#[cfg(unix)]
#[test]
fn sigkill_during_commits_never_breaks_the_project() {
    use std::process::{Command, Stdio};
    use std::time::{Duration, Instant};

    let dir = tempdir("kill");
    ProjectStore::create_dir(&dir.0, pid()).expect("create");
    let exe = std::env::current_exe().expect("test binary");
    let mut last_number = 0u64;
    for round in 0..40u64 {
        let mut child = Command::new(&exe)
            .args(["kill_loop_child_writer", "--exact", "--test-threads=1"])
            .env(CHILD_ENV, &dir.0)
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .expect("spawn child");
        // Spread kill times so they land in different commit phases.
        let wait = Duration::from_micros(3_000 + (round * 7_919) % 45_000);
        let t0 = Instant::now();
        while t0.elapsed() < wait {
            if let Ok(Some(status)) = child.try_wait() {
                panic!("round {round}: child exited early: {status}");
            }
            std::thread::sleep(Duration::from_micros(500));
        }
        child.kill().expect("SIGKILL");
        let _ = child.wait();
        let st = recover(&dir.0, round);
        let head = st.head().expect("head");
        let number = head
            .as_ref()
            .map(|h| st.read_revision(h).expect("rev").number)
            .unwrap_or(0);
        assert!(
            number >= last_number,
            "round {round}: history went backwards"
        );
        assert_eq!(
            read_counter(&st, &head),
            number as i64,
            "round {round}: head value matches its revision"
        );
        last_number = number;
    }
    assert!(last_number > 0, "the child made progress");
    let st = recover(&dir.0, 999);
    let head = st.head().expect("head");
    let next = read_counter(&st, &head) + 1;
    st.commit(bump(head, next)).expect("commit after kills");
    st.gc().expect("gc");
    st.verify().expect("verify");
    eprintln!("revisions after kill loop: {}", last_number + 1);
}

#[cfg(unix)]
fn recover(root: &std::path::Path, round: u64) -> ProjectStore {
    let st = ProjectStore::open_dir(root)
        .unwrap_or_else(|e| panic!("round {round}: reopen after SIGKILL: {e}"));
    st.verify()
        .unwrap_or_else(|e| panic!("round {round}: verify after SIGKILL: {e}"));
    st
}
