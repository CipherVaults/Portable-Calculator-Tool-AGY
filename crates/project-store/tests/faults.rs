// Copyright 2026 Ahmed Emara
// SPDX-License-Identifier: Apache-2.0

//! Failures the operating system reports while the app keeps running (A4-018), data written
//! by a newer version or missing pieces (A4-019), and the limits the store enforces.
//! IDs follow `v4_acceptance_tests_rev02.csv`.

mod common;

use std::io::ErrorKind;
use std::sync::Arc;

use common::ErrFs;
use project_store::simfs::SimFs;
use project_store::{
    Actor, Area, Change, CommitOutcome, CommitRequest, IdempotencyKey, ObjectKey, ProjectId,
    ProjectStore, RevisionId, StoreError, Value, Vfs,
};

fn key(k: &str) -> ObjectKey {
    ObjectKey::new(k).expect("key")
}

fn text(t: &str) -> Value {
    Value::object([("text", Value::str(t))]).expect("obj")
}

fn pid() -> ProjectId {
    ProjectId::new("proj-faults").expect("pid")
}

fn put(k: &str, t: &str) -> Change {
    Change::Put {
        key: key(k),
        body: text(t),
    }
}

fn req(expected: Option<&RevisionId>, idem: Option<&str>, changes: Vec<Change>) -> CommitRequest {
    CommitRequest {
        scope: pid(),
        idempotency_key: idem.map(|k| IdempotencyKey::new(k).expect("idem")),
        expected_head: expected.cloned(),
        changes,
        actor: Actor::Human,
        session: None,
    }
}

fn tmp_files(fs: &SimFs) -> usize {
    fs.files()
        .keys()
        .filter(|(_, n)| n.ends_with(".tmp"))
        .count()
}

/// A project with one saved revision, on a filesystem that can be told to fail.
fn base() -> (Arc<SimFs>, Arc<ErrFs>, RevisionId) {
    let sim = Arc::new(SimFs::new());
    let fs = Arc::new(ErrFs::new(Arc::clone(&sim)));
    let st = ProjectStore::create(Arc::clone(&fs), pid()).expect("create");
    let r1 = st
        .commit(req(None, None, vec![put("note:1", "first")]))
        .expect("r1")
        .head()
        .clone();
    (sim, fs, r1)
}

fn the_edit(old: &RevisionId) -> CommitRequest {
    req(
        Some(old),
        Some("edit-1"),
        vec![put("note:1", "edited"), put("note:2", "new")],
    )
}

// ------------------------------------------------------------------------------- A4-018

#[test]
fn a4_018_disk_full_quota_and_permission_never_claim_success() {
    let kinds = [
        ErrorKind::StorageFull,
        ErrorKind::QuotaExceeded,
        ErrorKind::PermissionDenied,
    ];
    // How many mutating steps one edit takes.
    let (_, fs, r1) = base();
    fs.arm(usize::MAX, ErrorKind::StorageFull, false);
    let new_head = ProjectStore::open(Arc::clone(&fs))
        .expect("open")
        .commit(the_edit(&r1))
        .expect("dry run")
        .head()
        .clone();
    let total = fs.ops();
    assert!(total >= 10, "an edit takes {total} steps");

    let mut cases = 0;
    let mut unconfirmed = 0;
    for kind in kinds {
        for at in 0..total {
            for stays in [false, true] {
                let ctx = format!("{kind:?} at step {at} stays={stays}");
                let (sim, fs, r1) = base();
                let st = ProjectStore::open(Arc::clone(&fs)).expect("open");
                fs.arm(at, kind, stays);
                let err = st
                    .commit(the_edit(&r1))
                    .expect_err(&format!("{ctx}: must not claim success"));
                assert!(fs.fired() >= 1, "{ctx}: fault did not fire");
                let head = st.head().expect("head").expect("head");
                match &err {
                    // Past the commit point: visible, honestly marked as not yet safe.
                    StoreError::Unconfirmed { head: h } => {
                        assert_eq!(h, &new_head, "{ctx}");
                        assert_eq!(head, new_head, "{ctx}: unconfirmed but head did not move");
                        unconfirmed += 1;
                    }
                    // Before it: an explicit error naming the OS problem, nothing changed.
                    StoreError::Io { kind: k, .. } => {
                        assert_eq!(*k, kind, "{ctx}: the error must name the cause");
                        assert_eq!(head, r1, "{ctx}: a failed save moved the head");
                        let v = st.get(&head, &key("note:1")).expect("get");
                        assert_eq!(v, Some(text("first")), "{ctx}: old data changed");
                    }
                    other => panic!("{ctx}: unexpected {other:?}"),
                }
                // A failed write cleans up its own temp file (unless the delete itself failed).
                if !stays {
                    assert_eq!(tmp_files(&sim), 0, "{ctx}: temp file left behind");
                }
                st.verify().unwrap_or_else(|e| panic!("{ctx}: verify {e}"));

                if stays {
                    // While the disk stays full, a retry fails the same honest way.
                    match st.commit(the_edit(&r1)) {
                        Err(StoreError::Io { .. } | StoreError::Unconfirmed { .. }) => {}
                        Err(StoreError::Conflict { .. }) if head == new_head => {}
                        other => panic!("{ctx}: retry while full: {other:?}"),
                    }
                }
                // Space comes back: the same request (same key) finishes at the new head.
                fs.clear();
                let out = st
                    .commit(the_edit(&r1))
                    .unwrap_or_else(|e| panic!("{ctx}: retry after space freed: {e}"));
                assert_eq!(out.head(), &new_head, "{ctx}");
                st.verify()
                    .unwrap_or_else(|e| panic!("{ctx}: verify after retry {e}"));
                st.gc().unwrap_or_else(|e| panic!("{ctx}: gc {e}"));
                assert_eq!(tmp_files(&sim), 0, "{ctx}: gc left temp files");
                assert_eq!(
                    st.get(&new_head, &key("note:2")).expect("get"),
                    Some(text("new"))
                );
                cases += 1;
            }
        }
    }
    assert_eq!(cases, kinds.len() * total * 2);
    assert!(
        unconfirmed > 0,
        "some faults must land past the commit point"
    );
}

#[test]
fn a4_018_head_moved_but_reported_failure_is_called_unconfirmed() {
    // Some platforms rename first and fail a flush after it. Then the new head is already
    // visible, so the store must not answer "nothing changed".
    let (_, fs, r1) = base();
    fs.arm(usize::MAX, ErrorKind::Other, false);
    let new_head = ProjectStore::open(Arc::clone(&fs))
        .expect("open")
        .commit(the_edit(&r1))
        .expect("dry run")
        .head()
        .clone();
    // The commit's last two steps: rename the head file into place, then sync the folder.
    let head_rename = fs.ops() - 2;
    let (_, fs, r1) = base();
    let st = ProjectStore::open(Arc::clone(&fs)).expect("open");
    fs.arm_late(head_rename, ErrorKind::PermissionDenied);
    assert_eq!(
        st.commit(the_edit(&r1)).expect_err("reported failure"),
        StoreError::Unconfirmed {
            head: new_head.clone()
        }
    );
    assert_eq!(st.head().expect("head"), Some(new_head.clone()));
    // Same request again: a replay that finishes the syncs.
    fs.clear();
    assert!(matches!(
        st.commit(the_edit(&r1)).expect("retry"),
        CommitOutcome::Replayed { .. }
    ));

    // The same late failure one step earlier (the head's temp file sync) leaves the head
    // where it was, and the error says so.
    let (_, fs, r1) = base();
    let st = ProjectStore::open(Arc::clone(&fs)).expect("open");
    fs.arm_late(head_rename - 1, ErrorKind::PermissionDenied);
    assert!(matches!(
        st.commit(the_edit(&r1)).expect_err("early"),
        StoreError::Io {
            kind: ErrorKind::PermissionDenied,
            ..
        }
    ));
    assert_eq!(st.head().expect("head"), Some(r1));
}

#[test]
fn a4_018_a_failed_undo_changes_nothing() {
    let (_, fs, r1) = base();
    let st = ProjectStore::open(Arc::clone(&fs)).expect("open");
    let r2 = st
        .commit(req(Some(&r1), None, vec![put("note:1", "second")]))
        .expect("r2")
        .head()
        .clone();
    // A target from another project's history is not in this one.
    let other = Arc::new(SimFs::new());
    let o = ProjectStore::create(Arc::clone(&other), pid()).expect("create");
    let foreign = o
        .commit(req(None, None, vec![put("note:9", "elsewhere")]))
        .expect("foreign")
        .head()
        .clone();
    let undo = |target: &RevisionId, expected: Option<&RevisionId>| {
        st.undo_to(&pid(), target, expected, Actor::Human, None, None)
    };
    assert_eq!(
        undo(&foreign, Some(&r2)).expect_err("foreign"),
        StoreError::NotFound {
            what: "undo_target"
        }
    );
    assert!(matches!(
        undo(&r1, Some(&r1)).expect_err("stale"),
        StoreError::Conflict { .. }
    ));
    // Disk full during the undo: explicit error, head and data unchanged.
    fs.arm(0, ErrorKind::StorageFull, true);
    assert!(matches!(
        undo(&r1, Some(&r2)).expect_err("full"),
        StoreError::Io {
            kind: ErrorKind::StorageFull,
            ..
        }
    ));
    fs.clear();
    assert_eq!(st.head().expect("head"), Some(r2.clone()));
    assert_eq!(
        st.get(&r2, &key("note:1")).expect("get"),
        Some(text("second"))
    );
    // And it works once space is back: undo is a new revision, history kept.
    let r3 = undo(&r1, Some(&r2)).expect("undo").head().clone();
    assert_eq!(
        st.get(&r3, &key("note:1")).expect("get"),
        Some(text("first"))
    );
    assert_eq!(st.history(10).expect("history").len(), 3);

    // Undo in an empty project has no target.
    let empty = ProjectStore::create(Arc::new(SimFs::new()), pid()).expect("create");
    assert_eq!(
        empty
            .undo_to(&pid(), &r1, None, Actor::Human, None, None)
            .expect_err("empty"),
        StoreError::NotFound {
            what: "undo_target"
        }
    );
}

// ------------------------------------------------------------------------------- A4-019

#[test]
fn a4_019_newer_project_version_is_refused_without_touching_anything() {
    let (sim, fs, _) = base();
    let mut project = sim
        .files()
        .remove(&(Area::Root, "project.json".to_string()))
        .expect("project file");
    let text = String::from_utf8(project.clone()).expect("utf8");
    assert!(text.contains("agy.project.v1"));
    project = text
        .replace("agy.project.v1", "agy.project.v2")
        .into_bytes();
    assert!(sim.corrupt(Area::Root, "project.json", &project));
    let before = sim.files();

    let err = ProjectStore::open(Arc::clone(&fs))
        .err()
        .expect("newer must be refused");
    assert_eq!(
        err,
        StoreError::Unsupported {
            what: "project_format"
        }
    );
    assert_eq!(err.code(), "unsupported_version");
    assert_eq!(sim.files(), before, "refusing must not change any file");
    assert!(
        sim.pending().iter().all(|(_, n)| *n == 0),
        "nothing written"
    );

    // Something that is not a version number is damage, not a newer version.
    for bad in [
        "agy.project.v",
        "agy.project.v1x",
        "agy.project.v+2",
        "agy.project.v0",
        "other",
    ] {
        let raw = String::from_utf8(project.clone())
            .expect("utf8")
            .replace("agy.project.v2", bad);
        assert!(sim.corrupt(Area::Root, "project.json", raw.as_bytes()));
        assert_eq!(
            ProjectStore::open(Arc::clone(&fs)).err(),
            Some(StoreError::Corrupt { what: "project" }),
            "{bad}"
        );
    }
}

#[cfg(not(target_arch = "wasm32"))]
#[test]
fn a4_019_newer_version_on_a_real_disk_keeps_every_byte() {
    use std::collections::BTreeMap;
    use std::path::Path;
    fn read_all(dir: &Path, out: &mut BTreeMap<String, Vec<u8>>) {
        for e in std::fs::read_dir(dir).expect("dir") {
            let p = e.expect("entry").path();
            if p.is_dir() {
                read_all(&p, out);
            } else {
                out.insert(p.display().to_string(), std::fs::read(&p).expect("read"));
            }
        }
    }
    let root = Path::new(env!("CARGO_TARGET_TMPDIR")).join("a4-019-newer");
    let _ = std::fs::remove_dir_all(&root);
    let st = ProjectStore::create_dir(&root, pid()).expect("create");
    st.commit(req(None, None, vec![put("note:1", "keep me")]))
        .expect("commit");
    drop(st);
    let pf = root.join("project.json");
    let raw = std::fs::read_to_string(&pf).expect("read");
    std::fs::write(&pf, raw.replace("agy.project.v1", "agy.project.v7")).expect("write");
    let mut before = BTreeMap::new();
    read_all(&root, &mut before);
    assert_eq!(
        ProjectStore::open_dir(&root).err(),
        Some(StoreError::Unsupported {
            what: "project_format"
        })
    );
    let mut after = BTreeMap::new();
    read_all(&root, &mut after);
    assert_eq!(before, after, "refusing changed the folder");
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn a4_019_missing_object_is_reported_and_the_rest_stays_readable() {
    let (sim, fs, r1) = base();
    let st = ProjectStore::open(Arc::clone(&fs)).expect("open");
    let r2 = st
        .commit(req(Some(&r1), None, vec![put("note:2", "will vanish")]))
        .expect("r2")
        .head()
        .clone();
    let rev = st.read_revision(&r2).expect("rev");
    let lost = rev.objects.get(&key("note:2")).expect("obj").clone();
    assert!(sim
        .files()
        .contains_key(&(Area::Blobs, format!("{}.json", lost.hex()))));
    fs.remove(Area::Blobs, &format!("{}.json", lost.hex()))
        .expect("remove");

    assert_eq!(
        st.verify().expect_err("verify"),
        StoreError::NotFound { what: "object" }
    );
    assert_eq!(
        st.get(&r2, &key("note:2")).expect_err("missing"),
        StoreError::NotFound { what: "object" }
    );
    // Everything else is still there.
    assert_eq!(
        st.get(&r2, &key("note:1")).expect("other"),
        Some(text("first"))
    );
    assert_eq!(
        st.get(&r1, &key("note:1")).expect("older"),
        Some(text("first"))
    );
    // A save that would carry the missing object forward is refused; the head stays put.
    let before = sim.files();
    assert_eq!(
        st.commit(req(Some(&r2), None, vec![put("note:3", "x")]))
            .expect_err("refuse"),
        StoreError::Corrupt {
            what: "object_missing"
        }
    );
    assert_eq!(st.head().expect("head"), Some(r2));
    assert_eq!(sim.files(), before, "a refused save wrote something");
}

#[test]
fn a4_019_lost_head_with_history_is_refused_not_read_as_empty() {
    let (sim, fs, r1) = base();
    let st = ProjectStore::open(Arc::clone(&fs)).expect("open");
    st.commit(req(Some(&r1), None, vec![put("note:1", "second")]))
        .expect("r2");
    fs.remove(Area::Root, "HEAD").expect("remove head");
    let before = sim.files();

    let corrupt = StoreError::Corrupt { what: "head" };
    assert_eq!(st.head().expect_err("head"), corrupt);
    assert_eq!(st.verify().expect_err("verify"), corrupt);
    assert_eq!(st.gc().expect_err("gc"), corrupt);
    assert_eq!(
        st.commit(req(None, None, vec![put("note:1", "fresh start")]))
            .expect_err("commit"),
        corrupt
    );
    assert_eq!(sim.files(), before, "history must not be touched");
}

// ------------------------------------------------------------------------- store limits

#[test]
fn oversized_requests_are_refused_before_anything_is_written() {
    let (sim, fs, r1) = base();
    let st = ProjectStore::open(Arc::clone(&fs)).expect("open");
    let before = sim.files();

    // One object over 40 MiB.
    let big = Value::object([(
        "text",
        Value::str("x".repeat(project_store::store::MAX_OBJECT_BYTES)),
    )])
    .expect("big");
    let err = st
        .commit(req(
            Some(&r1),
            None,
            vec![Change::Put {
                key: key("note:big"),
                body: big,
            }],
        ))
        .expect_err("object");
    assert_eq!(
        err,
        StoreError::TooLarge {
            limit: "object_bytes"
        }
    );

    // More changes than one commit may carry.
    let many: Vec<Change> = (0..=project_store::store::MAX_CHANGES_PER_COMMIT)
        .map(|i| put(&format!("n:{i}"), "v"))
        .collect();
    assert_eq!(
        st.commit(req(Some(&r1), None, many)).expect_err("changes"),
        StoreError::TooLarge {
            limit: "changes_per_commit"
        }
    );
    assert_eq!(sim.files(), before);
    assert_eq!(st.head().expect("head"), Some(r1));
}

#[test]
fn a_project_may_not_grow_past_its_object_count_or_size() {
    use project_store::store::{MAX_OBJECTS_PER_REVISION, MAX_PROJECT_LOGICAL_BYTES};
    let (sim, fs, r1) = base();
    let st = ProjectStore::open(Arc::clone(&fs)).expect("open");

    // Object count: the base has 1 object; fill to exactly the limit, then one more.
    let fill: Vec<Change> = (1..MAX_OBJECTS_PER_REVISION)
        .map(|i| put(&format!("n:{i}"), "v"))
        .collect();
    let full = st
        .commit(req(Some(&r1), None, fill))
        .expect("exactly at the limit is allowed")
        .head()
        .clone();
    assert_eq!(
        st.read_revision(&full).expect("rev").objects.len(),
        MAX_OBJECTS_PER_REVISION
    );
    let before = sim.files();
    assert_eq!(
        st.commit(req(Some(&full), None, vec![put("n:extra", "v")]))
            .expect_err("one over"),
        StoreError::TooLarge {
            limit: "objects_per_revision"
        }
    );
    assert_eq!(sim.files(), before);

    // Total size: objects already saved count too, not only the new ones.
    let (sim, fs, r1) = base();
    let st = ProjectStore::open(Arc::clone(&fs)).expect("open");
    let chunk = 33 * 1024 * 1024;
    let mut head = r1;
    let mut saved = 0u64;
    let mut i = 0;
    let err = loop {
        let body = Value::object([("text", Value::str(i.to_string().repeat(chunk)))]).expect("v");
        match st.commit(req(
            Some(&head),
            None,
            vec![Change::Put {
                key: key(&format!("big:{i}")),
                body,
            }],
        )) {
            Ok(out) => {
                head = out.head().clone();
                saved += chunk as u64;
                i += 1;
                assert!(saved <= MAX_PROJECT_LOGICAL_BYTES, "grew past the cap");
            }
            Err(e) => break e,
        }
    };
    assert_eq!(
        err,
        StoreError::TooLarge {
            limit: "project_logical_bytes"
        }
    );
    assert_eq!(
        i, 3,
        "three 33 MiB objects fit under 128 MiB, the fourth does not"
    );
    assert_eq!(st.head().expect("head"), Some(head));
    drop(sim);
}

#[test]
fn a_damaged_copy_of_an_object_is_rewritten_when_saved_again() {
    let (sim, fs, r1) = base();
    let st = ProjectStore::open(Arc::clone(&fs)).expect("open");
    let oid = st
        .read_revision(&r1)
        .expect("rev")
        .objects
        .get(&key("note:1"))
        .expect("obj")
        .clone();
    let name = format!("{}.json", oid.hex());
    assert!(sim.corrupt(Area::Blobs, &name, b"{\"text\":\"rot\"}"));
    assert!(st.verify().is_err(), "damage is detected");
    // Saving the same content again (same object id) must replace the damaged file, not
    // trust it because a file with that name exists.
    let r2 = st
        .commit(req(Some(&r1), None, vec![put("note:copy", "first")]))
        .expect("save")
        .head()
        .clone();
    st.verify().expect("repaired by the new save");
    assert_eq!(
        st.get(&r2, &key("note:1")).expect("get"),
        Some(text("first"))
    );
}

#[test]
fn idempotency_records_last_for_1024_revisions() {
    use project_store::store::IDEMPOTENCY_WINDOW;
    let sim = Arc::new(SimFs::new());
    let st = ProjectStore::create(Arc::clone(&sim), pid()).expect("create");
    let first = req(None, Some("once"), vec![put("note:1", "a")]);
    let r1 = st.commit(first.clone()).expect("r1").head().clone();
    let mut head = r1.clone();
    // Revisions 2 ..= WINDOW: the record (number 1) is still inside the window.
    for i in 2..=IDEMPOTENCY_WINDOW {
        head = st
            .commit(req(Some(&head), None, vec![put("note:n", &i.to_string())]))
            .expect("commit")
            .head()
            .clone();
        if i == IDEMPOTENCY_WINDOW {
            match st.commit(first.clone()).expect("replay at the edge") {
                CommitOutcome::Replayed { head: h, number } => {
                    assert_eq!(h, r1);
                    assert_eq!(number, 1);
                }
                other => panic!("expected replay, got {other:?}"),
            }
            assert_eq!(st.gc().expect("gc").removed_idempotency_records, 0);
        }
    }
    // One more revision: the record falls out of the window and is no longer a replay.
    head = st
        .commit(req(Some(&head), None, vec![put("note:n", "last")]))
        .expect("commit")
        .head()
        .clone();
    assert!(matches!(
        st.commit(first.clone())
            .expect_err("stale key is a new request"),
        StoreError::Conflict { .. }
    ));
    assert_eq!(st.gc().expect("gc").removed_idempotency_records, 1);
    assert_eq!(st.head().expect("head"), Some(head));
}
