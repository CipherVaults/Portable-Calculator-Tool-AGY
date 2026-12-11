// Copyright 2026 Ahmed Emara
// SPDX-License-Identifier: Apache-2.0

//! Crash enumeration on the in-memory power-loss model.
//!
//! For a commit, the test counts its mutating filesystem operations, then for EVERY operation
//! index stops the commit just before it and checks two recoveries:
//! - process kill (everything already done stays, nothing extra becomes durable);
//! - power loss, for every subset of the not-yet-durable directory changes (or a large
//!   deterministic sample when there are too many).
//!
//! Invariants after every recovery: the project opens, the head is the old revision or the new
//! one (never anything else), the whole history verifies, and the objects match the head
//! exactly. After the commit returned success, power loss may never lose it. A retry of the
//! same idempotent request after a kill must end with the new revision durable.

use std::collections::BTreeMap;
use std::sync::Arc;

use project_store::simfs::SimFs;
use project_store::{
    Actor, Change, CommitOutcome, CommitRequest, IdempotencyKey, ObjectKey, ProjectId,
    ProjectStore, RevisionId, StoreError, Value,
};

type Snap = BTreeMap<ObjectKey, Value>;

fn key(k: &str) -> ObjectKey {
    ObjectKey::new(k).expect("key")
}

fn text(t: &str) -> Value {
    Value::object([("text", Value::str(t))]).expect("obj")
}

fn pid() -> ProjectId {
    ProjectId::new("proj-crash").expect("pid")
}

fn snap(st: &ProjectStore<Arc<SimFs>>, head: &Option<RevisionId>) -> Snap {
    match head {
        Some(h) => st.snapshot(h).expect("snapshot"),
        None => Snap::new(),
    }
}

/// Base project: two revisions, so the commit under test has a parent with history.
fn base() -> (Arc<SimFs>, RevisionId, Snap) {
    let fs = Arc::new(SimFs::new());
    let st = ProjectStore::create(Arc::clone(&fs), pid()).expect("create");
    let r1 = st
        .commit(CommitRequest {
            scope: pid(),
            idempotency_key: Some(IdempotencyKey::new("base-1").expect("k")),
            expected_head: None,
            changes: vec![
                Change::Put {
                    key: key("note:1"),
                    body: text("hello"),
                },
                Change::Put {
                    key: key("note:old"),
                    body: text("to be deleted"),
                },
            ],
            actor: Actor::Human,
            session: None,
        })
        .expect("r1");
    let r2 = st
        .commit(CommitRequest {
            scope: pid(),
            idempotency_key: None,
            expected_head: Some(r1.head().clone()),
            changes: vec![Change::Put {
                key: key("list:1"),
                body: Value::object([(
                    "values",
                    Value::Arr(vec![Value::str("1"), Value::str("2")]),
                )])
                .expect("obj"),
            }],
            actor: Actor::Agent,
            session: Some("sess-1".into()),
        })
        .expect("r2");
    let head = r2.head().clone();
    let s = st.snapshot(&head).expect("snap");
    (fs, head, s)
}

fn request(old: &RevisionId) -> CommitRequest {
    CommitRequest {
        scope: pid(),
        idempotency_key: Some(IdempotencyKey::new("crash-k").expect("k")),
        expected_head: Some(old.clone()),
        changes: vec![
            Change::Put {
                key: key("note:1"),
                body: text("edited"),
            },
            Change::Put {
                key: key("note:2"),
                body: text("brand new"),
            },
            Change::Delete {
                key: key("note:old"),
            },
        ],
        actor: Actor::Human,
        session: None,
    }
}

/// Checks one recovered machine; returns which head it shows.
fn check_recovered(
    fs: Arc<SimFs>,
    old: &(RevisionId, Snap),
    new: &(RevisionId, Snap),
    ctx: &str,
) -> RevisionId {
    let st = ProjectStore::open(Arc::clone(&fs)).unwrap_or_else(|e| panic!("{ctx}: open {e}"));
    let head = st
        .head()
        .unwrap_or_else(|e| panic!("{ctx}: head {e}"))
        .unwrap_or_else(|| panic!("{ctx}: head vanished"));
    assert!(
        head == old.0 || head == new.0,
        "{ctx}: head is neither old nor new: {head}"
    );
    st.verify().unwrap_or_else(|e| panic!("{ctx}: verify {e}"));
    let got = snap(&st, &Some(head.clone()));
    let want = if head == old.0 { &old.1 } else { &new.1 };
    assert_eq!(&got, want, "{ctx}: objects do not match the head");
    // gc never breaks a recovered project, and is idempotent.
    st.gc().unwrap_or_else(|e| panic!("{ctx}: gc {e}"));
    st.verify()
        .unwrap_or_else(|e| panic!("{ctx}: verify after gc {e}"));
    assert_eq!(
        st.gc().expect("gc2"),
        Default::default(),
        "{ctx}: gc not idempotent"
    );
    head
}

/// Every subset of pending directory changes when there are at most `limit` of them,
/// otherwise a deterministic sample (all-none, all-kept, each single one, each single
/// omission, and pseudo-random masks).
fn power_loss_masks(pending: usize, limit: usize) -> Vec<Vec<bool>> {
    if pending <= limit {
        return (0u64..(1u64 << pending))
            .map(|m| (0..pending).map(|i| m >> i & 1 == 1).collect())
            .collect();
    }
    let mut out = vec![vec![false; pending], vec![true; pending]];
    for i in 0..pending {
        let mut one = vec![false; pending];
        one[i] = true;
        out.push(one);
        let mut all_but = vec![true; pending];
        all_but[i] = false;
        out.push(all_but);
    }
    let mut x: u64 = 0x9e37_79b9_7f4a_7c15;
    for _ in 0..512 {
        out.push(
            (0..pending)
                .map(|_| {
                    x ^= x << 13;
                    x ^= x >> 7;
                    x ^= x << 17;
                    x & 1 == 1
                })
                .collect(),
        );
    }
    out
}

fn power_loss(fs: &SimFs, mask: &[bool]) -> Arc<SimFs> {
    let mut order = Vec::new();
    for (area, n) in fs.pending() {
        for i in 0..n {
            order.push((area, i));
        }
    }
    assert_eq!(order.len(), mask.len());
    Arc::new(fs.after_power_loss(|a, i| {
        order
            .iter()
            .position(|(oa, oi)| *oa == a && *oi == i)
            .map(|p| mask[p])
            .unwrap_or(false)
    }))
}

fn total_pending(fs: &SimFs) -> usize {
    fs.pending().iter().map(|(_, n)| n).sum()
}

#[test]
fn every_crash_point_recovers_to_old_or_new() {
    let (fs, old_head, old_snap) = base();
    let start = fs.ops();

    // Dry run: the new head and the number of operations a full commit takes.
    let dry = Arc::new(fs.after_process_kill());
    let out = ProjectStore::open(Arc::clone(&dry))
        .expect("open")
        .commit(request(&old_head))
        .expect("dry commit");
    let new_head = out.head().clone();
    let new_snap = ProjectStore::open(Arc::clone(&dry))
        .expect("open")
        .snapshot(&new_head)
        .expect("snap");
    let total = dry.ops() - start;
    assert!(total >= 12, "commit should take many steps, took {total}");
    assert_eq!(
        total_pending(&dry),
        0,
        "a finished commit leaves nothing volatile"
    );

    let old = (old_head.clone(), old_snap);
    let new = (new_head.clone(), new_snap);
    let mut power_cases = 0usize;
    let mut saw_old = false;
    let mut saw_new = false;

    for i in 0..total {
        let m = Arc::new(fs.after_process_kill());
        m.crash_before_op(start + i);
        let res = ProjectStore::open(Arc::clone(&m))
            .expect("open")
            .commit(request(&old_head));
        assert!(res.is_err(), "op {i}: commit should have been stopped");
        assert!(m.crashed(), "op {i}: crash did not fire");

        // 1. process kill
        let killed = Arc::new(m.after_process_kill());
        let h = check_recovered(Arc::clone(&killed), &old, &new, &format!("op {i} kill"));
        saw_old |= h == old.0;
        saw_new |= h == new.0;
        // The error tells the truth about the head: "unconfirmed" exactly when the new head
        // is already visible, a plain failure (head unchanged) otherwise.
        match &res {
            Err(StoreError::Unconfirmed { head }) => {
                assert_eq!(head, &new.0, "op {i}: unconfirmed names the new head");
                assert_eq!(h, new.0, "op {i}: unconfirmed but the head did not move");
            }
            Err(e) => assert_eq!(h, old.0, "op {i}: {e} but the head moved"),
            Ok(_) => unreachable!(),
        }

        // 2. power loss, every (or a sample of) subset of unsynced directory changes
        let pending = total_pending(&m);
        for mask in power_loss_masks(pending, 12) {
            let lost = power_loss(&m, &mask);
            check_recovered(lost, &old, &new, &format!("op {i} power {mask:?}"));
            power_cases += 1;
        }

        // 3. retry after the kill: same request, same key, ends durable at the new head.
        // (Start from the crashed machine itself, not from `killed`, whose gc already
        // made everything durable.)
        let again = Arc::new(m.after_process_kill());
        let st = ProjectStore::open(Arc::clone(&again)).expect("open");
        let out = st.commit(request(&old_head)).unwrap_or_else(|e| {
            panic!("op {i}: retry failed: {e}");
        });
        assert_eq!(out.head(), &new.0, "op {i}: retry head");
        assert!(
            matches!(
                out,
                CommitOutcome::Committed { .. } | CommitOutcome::Replayed { .. }
            ),
            "op {i}"
        );
        for mask in power_loss_masks(total_pending(&again), 10) {
            let lost = power_loss(&again, &mask);
            let h = check_recovered(lost, &old, &new, &format!("op {i} retry+power {mask:?}"));
            assert_eq!(
                h, new.0,
                "op {i}: a returned retry was lost by power loss {mask:?}"
            );
        }
    }
    assert!(saw_old && saw_new, "crash points must cover both outcomes");
    assert!(power_cases > total, "power-loss cases {power_cases}");

    // After success, power loss can never lose the commit.
    for mask in power_loss_masks(total_pending(&dry), 12) {
        let h = check_recovered(power_loss(&dry, &mask), &old, &new, "after success");
        assert_eq!(h, new.0);
    }
}

#[test]
fn every_crash_point_of_the_first_commit_recovers() {
    // Empty project -> first revision: the "old" state has no head at all.
    let fs = Arc::new(SimFs::new());
    ProjectStore::create(Arc::clone(&fs), pid()).expect("create");
    let start = fs.ops();
    let req = || CommitRequest {
        scope: pid(),
        idempotency_key: Some(IdempotencyKey::new("first").expect("k")),
        expected_head: None,
        changes: vec![Change::Put {
            key: key("note:1"),
            body: text("hello"),
        }],
        actor: Actor::Human,
        session: None,
    };
    let dry = Arc::new(fs.after_process_kill());
    let new_head = ProjectStore::open(Arc::clone(&dry))
        .expect("open")
        .commit(req())
        .expect("dry")
        .head()
        .clone();
    let total = dry.ops() - start;
    for i in 0..total {
        let m = Arc::new(fs.after_process_kill());
        m.crash_before_op(start + i);
        assert!(ProjectStore::open(Arc::clone(&m))
            .expect("open")
            .commit(req())
            .is_err());
        let mut machines = vec![Arc::new(m.after_process_kill())];
        for mask in power_loss_masks(total_pending(&m), 12) {
            machines.push(power_loss(&m, &mask));
        }
        for (j, mm) in machines.into_iter().enumerate() {
            let st = ProjectStore::open(Arc::clone(&mm)).expect("open");
            match st.head().expect("head") {
                None => assert!(st.history(10).expect("h").is_empty()),
                Some(h) => {
                    assert_eq!(h, new_head, "op {i} case {j}");
                    st.verify().expect("verify");
                }
            }
            st.gc().expect("gc");
            // The project stays usable: the same request now commits or replays.
            let out = st
                .commit(req())
                .unwrap_or_else(|e| panic!("op {i} case {j}: {e}"));
            assert_eq!(out.head(), &new_head);
        }
    }
}

#[test]
fn corrupt_files_are_detected_not_trusted() {
    let (fs, head, _) = base();
    let st = ProjectStore::open(Arc::clone(&fs)).expect("open");
    let rev = st.read_revision(&head).expect("rev");
    let blob = rev.objects.values().next().expect("blob").clone();
    drop(st);
    assert!(fs.corrupt(
        project_store::Area::Blobs,
        &format!("{}.json", blob.hex()),
        br#"{"text":"tampered"}"#
    ));
    let st = ProjectStore::open(Arc::clone(&fs)).expect("open");
    assert_eq!(st.verify().expect_err("corrupt").code(), "corrupt");
    assert_eq!(
        st.read_object(&blob).expect_err("corrupt").code(),
        "corrupt"
    );
    assert!(fs.corrupt(
        project_store::Area::Revisions,
        &format!("{}.json", head.hex()),
        b"{}"
    ));
    assert_eq!(st.head().expect("head"), Some(head.clone()));
    assert_eq!(
        st.read_revision(&head).expect_err("corrupt").code(),
        "corrupt"
    );
}
