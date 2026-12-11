// Copyright 2026 Ahmed Emara
// SPDX-License-Identifier: Apache-2.0

//! Job supervisor tests: the transition table and scenarios J-01..J-11 from
//! `tests/fixtures/job_lifecycle.json`, plus limits (queue size, output size, retention),
//! late cancel during a save, and shutdown.
//!
//! Work functions block on channels the test controls, so each scenario runs in a fixed order
//! with no sleeps deciding the outcome. Time budgets use a manual clock.
//!
//! Native only: the threaded supervisor does not exist on wasm32.

#![cfg(not(target_arch = "wasm32"))]

use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::mpsc::{channel, Receiver, Sender};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use project_store::job::{
    Budgets, CancelLimit, JobErrorCode, JobId, JobState, JobStatus, Lane, ManualClock,
};
use project_store::supervisor::{
    JobContext, JobOutput, JobSpec, PublishError, Publisher, SubmitError, Supervisor,
    SupervisorConfig, Work, WorkError,
};
use project_store::{
    Actor, Change, CommitRequest, IdempotencyKey, ObjectKey, ProjectId, ProjectStore, RevisionId,
    Value,
};

const LONG: Duration = Duration::from_secs(20);

fn fixture() -> Value {
    let path = format!(
        "{}/tests/fixtures/job_lifecycle.json",
        env!("CARGO_MANIFEST_DIR")
    );
    let text = std::fs::read_to_string(path).expect("fixture");
    Value::parse(&text).expect("fixture is canonical-profile JSON")
}

fn s(v: &Value, k: &str) -> String {
    v.as_obj()
        .and_then(|o| o.get(k))
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string()
}

fn arr<'a>(v: &'a Value, k: &str) -> &'a [Value] {
    match v.as_obj().and_then(|o| o.get(k)) {
        Some(Value::Arr(a)) => a,
        _ => &[],
    }
}

type GateRx = Arc<Mutex<Receiver<()>>>;

/// A one-shot gate: the work waits on `Receiver`, the test opens it by sending.
fn gate() -> (Sender<()>, GateRx) {
    let (tx, rx) = channel();
    (tx, Arc::new(Mutex::new(rx)))
}

fn wait_gate(rx: &GateRx) {
    let r = rx.lock().expect("gate lock");
    r.recv_timeout(LONG).expect("gate opened by the test");
}

fn spec(lane: Lane, tag: &str) -> JobSpec {
    JobSpec::new(
        "test.compute",
        lane,
        Value::object([("tag", Value::str(tag))]).expect("obj"),
    )
}

fn rev(n: u8) -> RevisionId {
    RevisionId::parse(&format!("sha256:{}", format!("{n:02x}").repeat(32))).expect("rev")
}

fn key(k: &str) -> ObjectKey {
    ObjectKey::new(k).expect("key")
}

fn change(v: i64) -> Vec<Change> {
    vec![Change::Put {
        key: key("result"),
        body: Value::object([("v", Value::int(v).expect("int"))]).expect("obj"),
    }]
}

/// Records every publish; can hold a publish open until the test lets it finish.
#[derive(Default)]
struct RecordingPublisher {
    published: Mutex<Vec<JobId>>,
    hold: Mutex<Option<(Sender<()>, GateRx)>>,
}

impl RecordingPublisher {
    fn count(&self) -> usize {
        self.published.lock().expect("lock").len()
    }
}

impl Publisher for RecordingPublisher {
    fn publish(
        &self,
        job: &JobId,
        _actor: Actor,
        _base: Option<&RevisionId>,
        _changes: Vec<Change>,
    ) -> Result<RevisionId, PublishError> {
        let hold = self.hold.lock().expect("lock").take();
        if let Some((entered, release)) = hold {
            let _ = entered.send(());
            wait_gate(&release);
        }
        self.published.lock().expect("lock").push(job.clone());
        Ok(rev(7))
    }
}

struct Harness {
    sup: Supervisor,
    clock: Arc<ManualClock>,
    publisher: Arc<RecordingPublisher>,
}

fn harness(interactive: usize, heavy: usize) -> Harness {
    let clock = Arc::new(ManualClock::new());
    let publisher = Arc::new(RecordingPublisher::default());
    let mut cfg = SupervisorConfig::new("test");
    cfg.interactive_workers = interactive;
    cfg.heavy_workers = heavy;
    cfg.clock = clock.clone();
    let p: Arc<dyn Publisher> = publisher.clone();
    let sup = Supervisor::start(cfg, Some(p)).expect("start");
    Harness {
        sup,
        clock,
        publisher,
    }
}

/// Work that signals it started, waits for the gate, then returns `out`.
fn gated(started: Sender<()>, open: GateRx, out: JobOutput) -> Work {
    Box::new(move |_ctx: &JobContext| {
        let _ = started.send(());
        wait_gate(&open);
        Ok(out)
    })
}

fn quick(out: JobOutput) -> Work {
    Box::new(move |_ctx: &JobContext| Ok(out))
}

fn done(h: &Harness, id: &JobId) -> JobStatus {
    let st = h.sup.wait(id, LONG).expect("known job");
    assert!(st.state.is_terminal(), "job {id} still {}", st.state);
    st
}

fn no_illegal(h: &Harness) {
    assert_eq!(
        h.sup.stats().illegal_transitions,
        0,
        "transition table broken"
    );
}

// ------------------------------------------------------------------------- table and coverage

#[test]
fn states_and_transitions_match_the_vectors() {
    let f = fixture();
    let states: Vec<String> = arr(&f, "states")
        .iter()
        .filter_map(|v| v.as_str().map(str::to_string))
        .collect();
    let ours: Vec<String> = JobState::ALL
        .iter()
        .map(|s| s.as_str().to_string())
        .collect();
    assert_eq!(states, ours);
    let terminal: Vec<&str> = arr(&f, "terminal")
        .iter()
        .filter_map(Value::as_str)
        .collect();
    for st in JobState::ALL {
        assert_eq!(terminal.contains(&st.as_str()), st.is_terminal(), "{st}");
    }
    let mut checked = 0;
    for t in arr(&f, "transitions") {
        let from = JobState::parse(&s(t, "from")).expect("from");
        let to = JobState::parse(&s(t, "to")).expect("to");
        let allowed = matches!(
            t.as_obj().and_then(|o| o.get("allowed")),
            Some(Value::Bool(true))
        );
        assert_eq!(from.can_move_to(to), allowed, "{from} -> {to}");
        checked += 1;
    }
    // Every ordered pair of distinct states is either listed or not allowed.
    for a in JobState::ALL {
        for b in JobState::ALL {
            let listed = arr(&f, "transitions")
                .iter()
                .any(|t| s(t, "from") == a.as_str() && s(t, "to") == b.as_str());
            if !listed {
                assert!(!a.can_move_to(b), "{a} -> {b} allowed but not in vectors");
            }
        }
    }
    assert!(checked >= 20, "transition list loaded ({checked})");
}

#[test]
fn every_scenario_in_the_vectors_has_a_test() {
    const COVERED: [&str; 11] = [
        "J-01", "J-02", "J-03", "J-04", "J-05", "J-06", "J-07", "J-08", "J-09", "J-10", "J-11",
    ];
    let ids: Vec<String> = arr(&fixture(), "scenarios")
        .iter()
        .map(|sc| s(sc, "id"))
        .collect();
    assert_eq!(ids, COVERED);
}

// --------------------------------------------------------------------------------- scenarios

#[test]
fn j01_cancel_before_start() {
    let h = harness(1, 1);
    let (open_a, gate_a) = gate();
    let (started_a, a_started) = channel();
    let a = h
        .sup
        .submit(
            spec(Lane::Interactive, "a"),
            gated(started_a, gate_a, JobOutput::default()),
        )
        .expect("a");
    a_started.recv_timeout(LONG).expect("a running");
    let ran = Arc::new(AtomicBool::new(false));
    let ran2 = ran.clone();
    let b = h
        .sup
        .submit(
            spec(Lane::Interactive, "b"),
            Box::new(move |_| {
                ran2.store(true, Ordering::SeqCst);
                Ok(JobOutput {
                    value: None,
                    changes: change(1),
                })
            }),
        )
        .expect("b");
    assert_eq!(h.sup.status(&b).expect("b").state, JobState::Accepted);
    let st = h.sup.cancel(&b).expect("b");
    assert_eq!(st.state, JobState::Cancelled);
    assert!(!st.compute_started);
    assert!(st.cancel.requested && st.cancel.acknowledged);
    open_a.send(()).expect("open a");
    assert_eq!(done(&h, &a).state, JobState::Succeeded);
    assert!(!ran.load(Ordering::SeqCst), "cancelled job never runs");
    assert_eq!(h.publisher.count(), 0, "nothing committed");
    no_illegal(&h);
}

#[test]
fn j02_cancel_seen_at_a_checkpoint() {
    let h = harness(1, 1);
    let (started, is_started) = channel();
    let id = h
        .sup
        .submit(
            spec(Lane::Interactive, "loop"),
            Box::new(move |ctx: &JobContext| {
                let _ = started.send(());
                loop {
                    ctx.checkpoint()?;
                    std::thread::sleep(Duration::from_millis(1));
                }
            }),
        )
        .expect("submit");
    is_started.recv_timeout(LONG).expect("started");
    let mid = h.sup.cancel(&id).expect("cancel");
    assert!(mid.cancel.requested && mid.cancel.acknowledged);
    let st = done(&h, &id);
    assert_eq!(st.state, JobState::Cancelled);
    assert!(st.cancel.stop_observed, "work stopped at its checkpoint");
    assert_eq!(st.cancel.limit, CancelLimit::None);
    assert_eq!(h.publisher.count(), 0);
    no_illegal(&h);
}

#[test]
fn j03_late_result_after_cancel_is_discarded() {
    let h = harness(1, 1);
    let (open, g) = gate();
    let (started, is_started) = channel();
    let id = h
        .sup
        .submit(
            spec(Lane::Interactive, "late"),
            gated(
                started,
                g,
                JobOutput {
                    value: Some(Value::str("late")),
                    changes: change(3),
                },
            ),
        )
        .expect("submit");
    is_started.recv_timeout(LONG).expect("started");
    h.sup.cancel(&id).expect("cancel");
    open.send(()).expect("result arrives");
    let st = done(&h, &id);
    assert_eq!(st.state, JobState::Cancelled);
    assert!(
        !st.cancel.stop_observed,
        "the work ignored cancel and returned a result"
    );
    assert_eq!(h.publisher.count(), 0, "late result never publishes");
    assert_eq!(h.sup.result(&id), None, "late value is not kept");
    assert_eq!(st.result_head, None);
    no_illegal(&h);
}

#[test]
fn j04_non_interruptible_job_reports_its_limit() {
    let h = harness(1, 1);
    let (open, g) = gate();
    let (started, is_started) = channel();
    let id = h
        .sup
        .submit(
            spec(Lane::Interactive, "solid"),
            Box::new(move |ctx: &JobContext| {
                ctx.set_non_interruptible();
                let _ = started.send(());
                wait_gate(&g);
                Ok(JobOutput {
                    value: None,
                    changes: change(4),
                })
            }),
        )
        .expect("submit");
    is_started.recv_timeout(LONG).expect("started");
    let mid = h.sup.cancel(&id).expect("cancel");
    assert_eq!(mid.state, JobState::Running, "still computing");
    assert!(mid.cancel.acknowledged);
    assert!(!mid.cancel.stop_observed);
    assert_eq!(mid.cancel.limit, CancelLimit::NotInterruptible);
    open.send(()).expect("compute ends");
    let st = done(&h, &id);
    assert_eq!(st.state, JobState::Cancelled);
    assert!(!st.cancel.stop_observed);
    assert_eq!(st.cancel.limit, CancelLimit::NotInterruptible);
    assert_eq!(h.publisher.count(), 0);
    no_illegal(&h);
}

#[test]
fn j05_run_budget_exceeded_times_out() {
    let h = harness(1, 1);
    let mut sp = spec(Lane::Interactive, "slow");
    sp.budgets.exec = Duration::from_millis(100);
    // Variant 1: the work notices at a checkpoint.
    let (open, g) = gate();
    let (started, is_started) = channel();
    let id = h
        .sup
        .submit(
            sp.clone(),
            Box::new(move |ctx: &JobContext| {
                let _ = started.send(());
                wait_gate(&g);
                ctx.checkpoint()?;
                Ok(JobOutput {
                    value: None,
                    changes: change(5),
                })
            }),
        )
        .expect("submit");
    is_started.recv_timeout(LONG).expect("started");
    h.clock.advance(Duration::from_millis(150));
    open.send(()).expect("go");
    let st = done(&h, &id);
    assert_eq!(st.state, JobState::TimedOut);
    assert_eq!(st.error, Some(JobErrorCode::BudgetExceeded));
    assert!(st.cancel.stop_observed);
    // Variant 2: the work ignores checkpoints and returns a result after the budget.
    sp.input = Value::str("ignores-budget");
    let (open, g) = gate();
    let (started, is_started) = channel();
    let id2 = h
        .sup
        .submit(
            sp,
            gated(
                started,
                g,
                JobOutput {
                    value: Some(Value::str("too late")),
                    changes: change(6),
                },
            ),
        )
        .expect("submit");
    is_started.recv_timeout(LONG).expect("started");
    h.clock.advance(Duration::from_millis(150));
    open.send(()).expect("go");
    let st2 = done(&h, &id2);
    assert_eq!(st2.state, JobState::TimedOut);
    assert_eq!(h.sup.result(&id2), None);
    assert_eq!(h.publisher.count(), 0, "no commit after the run budget");
    no_illegal(&h);
}

#[test]
fn j06_queue_budget_exceeded_times_out_without_running() {
    let h = harness(1, 1);
    let (open, g) = gate();
    let (started, is_started) = channel();
    let a = h
        .sup
        .submit(
            spec(Lane::Interactive, "busy"),
            gated(started, g, JobOutput::default()),
        )
        .expect("a");
    is_started.recv_timeout(LONG).expect("a running");
    let ran = Arc::new(AtomicBool::new(false));
    let ran2 = ran.clone();
    let mut sp = spec(Lane::Interactive, "waits");
    sp.budgets.queue = Duration::from_millis(10);
    let b = h
        .sup
        .submit(
            sp,
            Box::new(move |_| {
                ran2.store(true, Ordering::SeqCst);
                Ok(JobOutput::default())
            }),
        )
        .expect("b");
    h.clock.advance(Duration::from_millis(20));
    let st = h.sup.status(&b).expect("b");
    assert_eq!(
        st.state,
        JobState::TimedOut,
        "reported as soon as it is looked at"
    );
    assert_eq!(st.error, Some(JobErrorCode::BudgetExceeded));
    assert!(!st.compute_started);
    open.send(()).expect("free the worker");
    done(&h, &a);
    // Give the worker a chance to (wrongly) pick b up, then check it never ran.
    let c = h
        .sup
        .submit(
            spec(Lane::Interactive, "after"),
            quick(JobOutput::default()),
        )
        .expect("c");
    done(&h, &c);
    assert!(!ran.load(Ordering::SeqCst));
    no_illegal(&h);
}

#[test]
fn j06_queue_budget_also_applies_when_nobody_looks() {
    let h = harness(1, 1);
    let (open, g) = gate();
    let (started, is_started) = channel();
    let a = h
        .sup
        .submit(
            spec(Lane::Interactive, "busy"),
            gated(started, g, JobOutput::default()),
        )
        .expect("a");
    is_started.recv_timeout(LONG).expect("a running");
    let ran = Arc::new(AtomicBool::new(false));
    let ran2 = ran.clone();
    let mut sp = spec(Lane::Interactive, "waits");
    sp.budgets.queue = Duration::from_millis(10);
    let b = h
        .sup
        .submit(
            sp,
            Box::new(move |_| {
                ran2.store(true, Ordering::SeqCst);
                Ok(JobOutput::default())
            }),
        )
        .expect("b");
    h.clock.advance(Duration::from_millis(20));
    // No status call: the worker itself must refuse to start the overdue job.
    open.send(()).expect("free the worker");
    done(&h, &a);
    let st = done(&h, &b);
    assert_eq!(st.state, JobState::TimedOut);
    assert!(!st.compute_started);
    assert!(!ran.load(Ordering::SeqCst));
    no_illegal(&h);
}

#[test]
fn j07_head_moved_before_publish_is_a_conflict() {
    let dir = std::env::temp_dir().join(format!("agy-jobs-j07-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    let pid = ProjectId::new("proj-jobs").expect("pid");
    let store = Arc::new(ProjectStore::create_dir(&dir, pid.clone()).expect("store"));
    let seed = |v: i64, expected: Option<RevisionId>| CommitRequest {
        scope: pid.clone(),
        idempotency_key: None,
        expected_head: expected,
        changes: vec![Change::Put {
            key: key("note"),
            body: Value::object([("v", Value::int(v).expect("int"))]).expect("obj"),
        }],
        actor: Actor::Human,
        session: None,
    };
    let h0 = store.commit(seed(0, None)).expect("seed").head().clone();

    let mut cfg = SupervisorConfig::new("j07");
    cfg.heavy_workers = 1;
    let p: Arc<dyn Publisher> = store.clone();
    let sup = Supervisor::start(cfg, Some(p)).expect("start");

    // A job based on h0 computes while a person saves something else.
    let (open, g) = gate();
    let (started, is_started) = channel();
    let mut sp = spec(Lane::Heavy, "sweep");
    sp.base_head = Some(h0.clone());
    sp.actor = Actor::Agent;
    let job = sup
        .submit(
            sp,
            gated(
                started,
                g,
                JobOutput {
                    value: Some(Value::str("sweep done")),
                    changes: change(42),
                },
            ),
        )
        .expect("submit");
    is_started.recv_timeout(LONG).expect("started");
    let h1 = store
        .commit(seed(1, Some(h0.clone())))
        .expect("person saves")
        .head()
        .clone();
    open.send(()).expect("result arrives");
    let st = sup.wait(&job, LONG).expect("job");
    assert_eq!(st.state, JobState::Conflict);
    assert_eq!(st.error, Some(JobErrorCode::Conflict));
    assert_eq!(st.result_head, None);
    assert_eq!(
        store.head().expect("head"),
        Some(h1.clone()),
        "stale result not committed"
    );
    assert_eq!(sup.draft(&job), Some(change(42)), "result kept as a draft");

    // Re-applied on the new head, the same result publishes.
    let mut sp2 = spec(Lane::Heavy, "sweep-again");
    sp2.base_head = Some(h1.clone());
    let job2 = sup
        .submit(
            sp2,
            quick(JobOutput {
                value: None,
                changes: change(42),
            }),
        )
        .expect("submit");
    let st2 = sup.wait(&job2, LONG).expect("job2");
    assert_eq!(st2.state, JobState::Succeeded);
    let head = store.head().expect("head").expect("some");
    assert_eq!(st2.result_head.as_ref(), Some(&head));
    assert_eq!(store.read_revision(&head).expect("rev").parent, Some(h1));
    assert!(store.get(&head, &key("result")).expect("get").is_some());
    assert_eq!(store.read_revision(&head).expect("rev").actor, Actor::Human);
    store.verify().expect("verify");
    sup.shutdown(LONG);
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn j08_same_key_same_request_returns_the_same_job() {
    let h = harness(1, 1);
    let runs = Arc::new(AtomicUsize::new(0));
    let mk = |runs: Arc<AtomicUsize>| -> Work {
        Box::new(move |_| {
            runs.fetch_add(1, Ordering::SeqCst);
            Ok(JobOutput::default())
        })
    };
    let mut sp = spec(Lane::Interactive, "same");
    sp.idempotency_key = Some(IdempotencyKey::new("j1").expect("key"));
    let first = h.sup.submit(sp.clone(), mk(runs.clone())).expect("first");
    let second = h.sup.submit(sp.clone(), mk(runs.clone())).expect("second");
    assert_eq!(first, second);
    done(&h, &first);
    let third = h
        .sup
        .submit(sp.clone(), mk(runs.clone()))
        .expect("after finish");
    assert_eq!(first, third, "still the same job after it finished");
    assert_eq!(h.sup.stats().jobs_created, 1);
    assert_eq!(runs.load(Ordering::SeqCst), 1, "work ran once");
    sp.input = Value::str("different");
    assert_eq!(
        h.sup.submit(sp, mk(runs.clone())),
        Err(SubmitError::IdempotencyKeyReused)
    );
    no_illegal(&h);
}

#[test]
fn j09_light_job_is_not_queued_behind_heavy_ones() {
    let h = harness(1, 1);
    let mut opens = Vec::new();
    let (started, heavy_started) = channel();
    let (open, g) = gate();
    opens.push(open);
    let heavy = h
        .sup
        .submit(
            spec(Lane::Heavy, "mesh-0"),
            gated(started, g, JobOutput::default()),
        )
        .expect("heavy");
    heavy_started.recv_timeout(LONG).expect("heavy running");
    // More heavy work waiting behind it.
    let mut queued = Vec::new();
    for n in 1..4 {
        let (open, g) = gate();
        let (started, _keep) = channel();
        opens.push(open);
        queued.push(
            h.sup
                .submit(
                    spec(Lane::Heavy, &format!("mesh-{n}")),
                    gated(started, g, JobOutput::default()),
                )
                .expect("heavy queued"),
        );
    }
    let light = h
        .sup
        .submit(
            spec(Lane::Interactive, "percent.calculate"),
            quick(JobOutput {
                value: Some(Value::str("12.5%")),
                changes: vec![],
            }),
        )
        .expect("light");
    let st = h.sup.wait(&light, LONG).expect("light");
    assert_eq!(st.state, JobState::Succeeded, "light job finished first");
    assert_eq!(h.sup.result(&light), Some(Value::str("12.5%")));
    assert_eq!(
        h.sup.status(&heavy).expect("heavy").state,
        JobState::Running
    );
    for q in &queued {
        assert_eq!(h.sup.status(q).expect("q").state, JobState::Accepted);
    }
    for o in opens {
        o.send(()).expect("release heavy");
    }
    done(&h, &heavy);
    for q in &queued {
        assert_eq!(done(&h, q).state, JobState::Succeeded);
    }
    no_illegal(&h);
}

#[test]
fn j10_a_crashing_job_fails_alone_and_the_worker_keeps_going() {
    let h = harness(2, 1);
    let (open_b, gate_b) = gate();
    let (started_b, b_started) = channel();
    let b = h
        .sup
        .submit(
            spec(Lane::Interactive, "b"),
            gated(
                started_b,
                gate_b,
                JobOutput {
                    value: None,
                    changes: change(10),
                },
            ),
        )
        .expect("b");
    b_started.recv_timeout(LONG).expect("b running");
    let a = h
        .sup
        .submit(
            spec(Lane::Interactive, "a"),
            Box::new(|_ctx: &JobContext| -> Result<JobOutput, WorkError> {
                panic!("simulated crash inside job a")
            }),
        )
        .expect("a");
    let st_a = done(&h, &a);
    assert_eq!(st_a.state, JobState::Failed);
    assert_eq!(st_a.error, Some(JobErrorCode::WorkerCrashed));
    assert_eq!(
        h.sup.status(&b).expect("b").state,
        JobState::Running,
        "b unaffected"
    );
    open_b.send(()).expect("b finishes");
    assert_eq!(done(&h, &b).state, JobState::Succeeded);
    assert_eq!(h.sup.stats().worker_restarts, 1);
    // Both workers still serve: run two jobs that each need a worker at the same time.
    let (open_c, gate_c) = gate();
    let (started_c, c_started) = channel();
    let c = h
        .sup
        .submit(
            spec(Lane::Interactive, "c"),
            gated(started_c, gate_c, JobOutput::default()),
        )
        .expect("c");
    c_started.recv_timeout(LONG).expect("c running");
    let d = h
        .sup
        .submit(spec(Lane::Interactive, "d"), quick(JobOutput::default()))
        .expect("d");
    assert_eq!(done(&h, &d).state, JobState::Succeeded);
    open_c.send(()).expect("c finishes");
    assert_eq!(done(&h, &c).state, JobState::Succeeded);
    assert_eq!(h.publisher.count(), 1, "only b published");
    no_illegal(&h);
}

#[test]
fn j11_heavy_job_without_a_worker_is_refused() {
    let h = harness(1, 0);
    let ran = Arc::new(AtomicBool::new(false));
    let ran2 = ran.clone();
    let id = h
        .sup
        .submit(
            spec(Lane::Heavy, "mesh"),
            Box::new(move |_| {
                ran2.store(true, Ordering::SeqCst);
                Ok(JobOutput::default())
            }),
        )
        .expect("submit returns the refused job");
    let st = h.sup.status(&id).expect("status");
    assert_eq!(st.state, JobState::Failed);
    assert_eq!(st.error, Some(JobErrorCode::UnsupportedPlatform));
    assert!(!st.compute_started);
    // Light jobs still work on this platform.
    let light = h
        .sup
        .submit(
            spec(Lane::Interactive, "light"),
            quick(JobOutput::default()),
        )
        .expect("light");
    assert_eq!(done(&h, &light).state, JobState::Succeeded);
    assert!(!ran.load(Ordering::SeqCst));
    no_illegal(&h);
}

// ------------------------------------------------------------------------------------ limits

#[test]
fn full_queue_refuses_new_work() {
    let mut cfg = SupervisorConfig::new("q");
    cfg.interactive_workers = 1;
    cfg.interactive_queue = 2;
    let sup = Supervisor::start(cfg, None).expect("start");
    let (open, g) = gate();
    let (started, is_started) = channel();
    let busy = sup
        .submit(
            spec(Lane::Interactive, "busy"),
            gated(started, g, JobOutput::default()),
        )
        .expect("busy");
    is_started.recv_timeout(LONG).expect("running");
    let q1 = sup
        .submit(spec(Lane::Interactive, "q1"), quick(JobOutput::default()))
        .expect("q1");
    let q2 = sup
        .submit(spec(Lane::Interactive, "q2"), quick(JobOutput::default()))
        .expect("q2");
    assert_eq!(
        sup.submit(spec(Lane::Interactive, "q3"), quick(JobOutput::default())),
        Err(SubmitError::QueueFull {
            lane: Lane::Interactive
        })
    );
    // A cancelled job frees its place.
    sup.cancel(&q2).expect("cancel q2");
    let q3 = sup
        .submit(spec(Lane::Interactive, "q3"), quick(JobOutput::default()))
        .expect("q3 after a place freed");
    open.send(()).expect("go");
    for id in [&busy, &q1, &q3] {
        assert_eq!(sup.wait(id, LONG).expect("job").state, JobState::Succeeded);
    }
    assert_eq!(sup.stats().illegal_transitions, 0);
}

#[test]
fn oversized_output_fails_and_is_not_published() {
    let h = harness(1, 1);
    let mut sp = spec(Lane::Interactive, "big");
    sp.budgets.max_output_bytes = 1000;
    let id = h
        .sup
        .submit(
            sp,
            quick(JobOutput {
                value: Some(Value::str("x".repeat(2000))),
                changes: change(1),
            }),
        )
        .expect("submit");
    let st = done(&h, &id);
    assert_eq!(st.state, JobState::Failed);
    assert_eq!(st.error, Some(JobErrorCode::BudgetExceeded));
    assert_eq!(h.publisher.count(), 0);
    assert_eq!(h.sup.result(&id), None);
    no_illegal(&h);
}

#[test]
fn work_error_and_missing_publisher_fail_cleanly() {
    let h = harness(1, 1);
    let id = h
        .sup
        .submit(
            spec(Lane::Interactive, "div0"),
            Box::new(|_| Err(WorkError::Failed("division_by_zero"))),
        )
        .expect("submit");
    let st = done(&h, &id);
    assert_eq!(st.state, JobState::Failed);
    assert_eq!(st.error, Some(JobErrorCode::InvalidRequest));

    let sup = Supervisor::start(SupervisorConfig::new("nopub"), None).expect("start");
    let id = sup
        .submit(
            spec(Lane::Interactive, "wants-save"),
            quick(JobOutput {
                value: None,
                changes: change(1),
            }),
        )
        .expect("submit");
    let st = sup.wait(&id, LONG).expect("job");
    assert_eq!(st.state, JobState::Failed);
    assert_eq!(st.error, Some(JobErrorCode::InvalidRequest));
}

#[test]
fn bad_specs_are_refused_before_queueing() {
    let h = harness(1, 1);
    let mut sp = spec(Lane::Interactive, "zero");
    sp.budgets.exec = Duration::ZERO;
    assert!(matches!(
        h.sup.submit(sp, quick(JobOutput::default())),
        Err(SubmitError::Invalid(_))
    ));
    let mut sp = spec(Lane::Interactive, "no-cmd");
    sp.command = String::new();
    assert!(matches!(
        h.sup.submit(sp, quick(JobOutput::default())),
        Err(SubmitError::Invalid(_))
    ));
    assert_eq!(h.sup.stats().jobs_created, 0);
}

#[test]
fn finished_jobs_are_forgotten_past_the_retention_limit() {
    let mut cfg = SupervisorConfig::new("keep");
    cfg.interactive_workers = 1;
    cfg.max_retained = 3;
    let sup = Supervisor::start(cfg, None).expect("start");
    let mut ids = Vec::new();
    for n in 0..5 {
        let mut sp = spec(Lane::Interactive, &format!("n{n}"));
        sp.idempotency_key = Some(IdempotencyKey::new(format!("k{n}")).expect("key"));
        let id = sup.submit(sp, quick(JobOutput::default())).expect("submit");
        assert_eq!(sup.wait(&id, LONG).expect("job").state, JobState::Succeeded);
        ids.push(id);
    }
    assert!(sup.status(&ids[0]).is_none());
    assert!(sup.status(&ids[1]).is_none());
    for id in &ids[2..] {
        assert!(sup.status(id).is_some());
    }
    assert_eq!(sup.stats().evicted, 2);
    // A forgotten key no longer replays: it makes a new job (documented window).
    let mut sp = spec(Lane::Interactive, "n0");
    sp.idempotency_key = Some(IdempotencyKey::new("k0").expect("key"));
    let again = sup.submit(sp, quick(JobOutput::default())).expect("submit");
    assert_ne!(again, ids[0]);
}

#[test]
fn cancel_during_publish_is_too_late_and_says_so() {
    let h = harness(1, 1);
    let (entered_tx, entered) = channel();
    let (release, rel) = gate();
    *h.publisher.hold.lock().expect("lock") = Some((entered_tx, rel));
    let id = h
        .sup
        .submit(
            spec(Lane::Interactive, "saving"),
            quick(JobOutput {
                value: None,
                changes: change(9),
            }),
        )
        .expect("submit");
    entered.recv_timeout(LONG).expect("publish started");
    let mid = h.sup.cancel(&id).expect("cancel");
    assert!(mid.cancel.requested);
    assert!(!mid.cancel.acknowledged, "too late to stop the save");
    release.send(()).expect("save finishes");
    let st = done(&h, &id);
    assert_eq!(
        st.state,
        JobState::Succeeded,
        "it really saved, so it says so"
    );
    assert_eq!(st.result_head, Some(rev(7)));
    assert_eq!(h.publisher.count(), 1);
    no_illegal(&h);
}

#[test]
fn shutdown_cancels_queued_and_stops_running_jobs() {
    let h = harness(1, 1);
    let (started, is_started) = channel();
    let running = h
        .sup
        .submit(
            spec(Lane::Interactive, "loop"),
            Box::new(move |ctx: &JobContext| {
                let _ = started.send(());
                loop {
                    ctx.checkpoint()?;
                    std::thread::sleep(Duration::from_millis(1));
                }
            }),
        )
        .expect("running");
    is_started.recv_timeout(LONG).expect("started");
    let queued = h
        .sup
        .submit(
            spec(Lane::Interactive, "queued"),
            quick(JobOutput::default()),
        )
        .expect("queued");
    let report = h.sup.shutdown(LONG);
    assert_eq!(report.workers_still_running, 0);
    assert_eq!(report.workers_joined, 2);
    assert_eq!(h.sup.status(&queued).expect("q").state, JobState::Cancelled);
    let st = h.sup.status(&running).expect("r");
    assert_eq!(st.state, JobState::Cancelled);
    assert!(st.cancel.stop_observed);
    assert_eq!(
        h.sup
            .submit(spec(Lane::Interactive, "late"), quick(JobOutput::default())),
        Err(SubmitError::ShuttingDown)
    );
    no_illegal(&h);
}

#[test]
fn status_json_has_the_schema_shape() {
    let h = harness(1, 1);
    let mut sp = spec(Lane::Heavy, "shape");
    sp.base_head = Some(rev(1));
    let id = h
        .sup
        .submit(sp, quick(JobOutput::default()))
        .expect("submit");
    let st = done(&h, &id);
    let v = st.to_value().expect("json");
    let o = v.as_obj().expect("object");
    let keys: Vec<&str> = o.keys().map(String::as_str).collect();
    let mut want = vec![
        "schemaVersion",
        "jobId",
        "commandId",
        "lane",
        "state",
        "cancel",
        "budgets",
        "baseHead",
        "resultHead",
        "errorCode",
    ];
    want.sort();
    assert_eq!(keys, want, "exactly the schema's properties");
    assert_eq!(s(&v, "schemaVersion"), "0.1-draft");
    assert!(JobId::parse(&s(&v, "jobId")).is_some());
    assert_eq!(s(&v, "lane"), "heavy");
    assert_eq!(s(&v, "state"), "succeeded");
    assert_eq!(s(&v, "baseHead"), rev(1).as_str());
    assert_eq!(o.get("resultHead"), Some(&Value::Null));
    assert_eq!(o.get("errorCode"), Some(&Value::Null));
    let b = o.get("budgets").and_then(Value::as_obj).expect("budgets");
    assert_eq!(b.get("queueMs").and_then(Value::as_int), Some(60_000));
    assert_eq!(b.get("execMs").and_then(Value::as_int), Some(300_000));
    let c = o.get("cancel").and_then(Value::as_obj).expect("cancel");
    let mut ck: Vec<&str> = c.keys().map(String::as_str).collect();
    ck.sort();
    assert_eq!(ck, ["acknowledged", "limit", "requested", "stopObserved"]);
    assert_eq!(Budgets::HEAVY.validate(), Ok(()));
    no_illegal(&h);
}

// ------------------------------------------------------------------- review follow-ups

struct PanickingPublisher;

impl Publisher for PanickingPublisher {
    fn publish(
        &self,
        _job: &JobId,
        _actor: Actor,
        _base: Option<&RevisionId>,
        _changes: Vec<Change>,
    ) -> Result<RevisionId, PublishError> {
        panic!("publisher bug")
    }
}

#[test]
fn a_panicking_publisher_fails_the_job_and_the_worker_keeps_going() {
    let mut cfg = SupervisorConfig::new("panicky");
    cfg.interactive_workers = 1;
    cfg.heavy_workers = 0;
    let p: Arc<dyn Publisher> = Arc::new(PanickingPublisher);
    let sup = Supervisor::start(cfg, Some(p)).expect("start");
    let out = || JobOutput {
        value: None,
        changes: change(1),
    };
    for tag in ["first", "second"] {
        let id = sup
            .submit(spec(Lane::Interactive, tag), quick(out()))
            .expect("submit");
        let st = sup.wait(&id, LONG).expect("status");
        assert_eq!(st.state, JobState::Failed, "{tag}: never stuck in running");
        assert_eq!(st.error, Some(JobErrorCode::StoreFailed), "{tag}");
        assert_eq!(st.result_head, None, "{tag}");
    }
    // The single worker survived both panics and still runs plain jobs.
    let id = sup
        .submit(
            spec(Lane::Interactive, "plain"),
            quick(JobOutput::default()),
        )
        .expect("submit");
    assert_eq!(sup.wait(&id, LONG).expect("st").state, JobState::Succeeded);
    sup.shutdown(LONG);
}

#[test]
fn keeping_zero_finished_jobs_is_refused() {
    let mut cfg = SupervisorConfig::new("zero");
    cfg.max_retained = 0;
    assert_eq!(
        Supervisor::start(cfg, None).err(),
        Some(SubmitError::Invalid("max_retained_zero"))
    );
}

#[test]
fn job_ids_do_not_repeat_after_a_restart() {
    let id_of = || {
        let mut cfg = SupervisorConfig::new("same-label");
        cfg.heavy_workers = 0;
        let sup = Supervisor::start(cfg, None).expect("start");
        let id = sup
            .submit(spec(Lane::Interactive, "same"), quick(JobOutput::default()))
            .expect("submit");
        sup.shutdown(LONG);
        id
    };
    assert_ne!(id_of(), id_of(), "a restart must not reuse a job id");
}

#[test]
fn heavy_jobs_on_a_no_worker_host_use_the_shared_refusal_code() {
    use project_store::job::HostProfile;
    let host = HostProfile::SingleFileNoWorker;
    let mut cfg = SupervisorConfig::new("single-file");
    cfg.heavy_workers = host.heavy_workers();
    let sup = Supervisor::start(cfg, None).expect("start");
    let id = sup
        .submit(spec(Lane::Heavy, "mesh"), quick(JobOutput::default()))
        .expect("refused job is still recorded");
    let st = sup.status(&id).expect("status");
    assert_eq!(st.state, JobState::Failed);
    assert_eq!(Err(st.error.expect("code")), host.admit(Lane::Heavy));
    sup.shutdown(LONG);
}

mod common;

#[test]
fn a_save_whose_last_sync_fails_is_retried_and_confirmed() {
    use common::ErrFs;
    use project_store::simfs::SimFs;
    let sim = Arc::new(SimFs::new());
    let fs = Arc::new(ErrFs::new(Arc::clone(&sim)));
    let pid = ProjectId::new("proj-unconfirmed").expect("pid");
    let store = Arc::new(ProjectStore::create(Arc::clone(&fs), pid.clone()).expect("create"));
    let h0 = store
        .commit(CommitRequest {
            scope: pid,
            idempotency_key: None,
            expected_head: None,
            changes: change(0),
            actor: Actor::Human,
            session: None,
        })
        .expect("seed")
        .head()
        .clone();

    // Count a publish's steps on a copy, then fail only the last one (the head's sync).
    let probe_sim = Arc::new(sim.after_process_kill());
    let probe = Arc::new(ErrFs::new(Arc::clone(&probe_sim)));
    let probe_store = Arc::new(ProjectStore::open(Arc::clone(&probe)).expect("open"));
    probe.arm(usize::MAX, std::io::ErrorKind::Other, false);
    probe_store
        .publish(
            &JobId::derive("probe", 1, "d"),
            Actor::Agent,
            Some(&h0),
            change(5),
        )
        .expect("probe publish");
    let steps = probe.ops();

    let mut cfg = SupervisorConfig::new("unconfirmed");
    cfg.heavy_workers = 0;
    let p: Arc<dyn Publisher> = store.clone();
    let sup = Supervisor::start(cfg, Some(p)).expect("start");
    fs.arm(steps - 1, std::io::ErrorKind::StorageFull, false);
    let mut sp = spec(Lane::Interactive, "save");
    sp.base_head = Some(h0.clone());
    let id = sup
        .submit(
            sp,
            quick(JobOutput {
                value: None,
                changes: change(5),
            }),
        )
        .expect("submit");
    let st = sup.wait(&id, LONG).expect("status");
    assert_eq!(fs.fired(), 1, "the head's sync failed once");
    assert_eq!(st.state, JobState::Succeeded, "{st:?}");
    let head = store.head().expect("head").expect("some");
    assert_eq!(st.result_head.as_ref(), Some(&head));
    assert_ne!(head, h0);
    // Confirmed means durable: a power cut right now keeps the new head.
    let lost = Arc::new(sim.after_power_loss(|_, _| false));
    let after = ProjectStore::open(lost).expect("open after power loss");
    assert_eq!(after.head().expect("head"), Some(head));
    sup.shutdown(LONG);
}
