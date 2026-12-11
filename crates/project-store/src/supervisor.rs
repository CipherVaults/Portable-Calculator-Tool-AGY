// Copyright 2026 Ahmed Emara
// SPDX-License-Identifier: Apache-2.0

//! Native job runner (V4-04): two bounded lanes of worker threads with queue and run-time
//! budgets, cooperative cancellation, idempotent submission and crash isolation.
//!
//! Rules this module keeps (DESIGN.md 3.3):
//! - A job whose cancel was requested, or whose run budget ran out, never publishes: its result
//!   is discarded, even if it arrives later (J-03, J-05).
//! - Publishing is a store commit with `expected_head = base_head`; a moved head ends the job in
//!   `conflict` and keeps its changes as a draft (J-07).
//! - Interactive and heavy jobs use separate workers and queues (J-09).
//! - A panic inside one job fails only that job; its worker keeps serving (J-10). This needs
//!   the default `panic = "unwind"`; in a `panic = "abort"` build a panic ends the process
//!   (the store itself stays consistent, see `crash.rs`).
//! - With no heavy worker, heavy jobs are refused with `unsupported_platform` (J-11).
//!
//! Cancel or a run-budget overrun that arrives while a result is already being committed is
//! too late: the job ends `succeeded` and reports `cancel.acknowledged = false`.
//!
//! Not for `wasm32-unknown-unknown`, which has no threads; there the host runs jobs and uses
//! `job` directly.

use std::collections::{HashMap, VecDeque};
use std::fmt;
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex, MutexGuard};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use crate::canon::{tagged_sha256_hex, CanonError, Value};
use crate::error::StoreError;
use crate::ids::{IdempotencyKey, RevisionId};
use crate::job::{
    Budgets, CancelInfo, CancelLimit, Clock, JobErrorCode, JobId, JobState, JobStatus, Lane,
    SystemClock, TAG_JOB_REQUEST,
};
use crate::store::{Actor, Change, CommitOutcome, CommitRequest, ProjectStore};
use crate::vfs::Vfs;

/// What a job asks for. `input` describes the request and feeds the idempotency digest; the
/// work itself is a separate closure.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct JobSpec {
    pub command: String,
    pub lane: Lane,
    pub input: Value,
    pub base_head: Option<RevisionId>,
    pub budgets: Budgets,
    pub idempotency_key: Option<IdempotencyKey>,
    pub actor: Actor,
}

impl JobSpec {
    /// A spec with the lane's default budgets, no base head and no idempotency key.
    pub fn new(command: impl Into<String>, lane: Lane, input: Value) -> Self {
        Self {
            command: command.into(),
            lane,
            input,
            base_head: None,
            budgets: Budgets::for_lane(lane),
            idempotency_key: None,
            actor: Actor::Human,
        }
    }

    fn digest(&self) -> Result<String, CanonError> {
        let ms = |d: Duration| Value::int(d.as_millis().min(9_007_199_254_740_991) as i64);
        let v = Value::object([
            ("command", Value::str(self.command.clone())),
            ("lane", Value::str(self.lane.as_str())),
            ("input", self.input.clone()),
            (
                "baseHead",
                match &self.base_head {
                    Some(h) => Value::str(h.as_str()),
                    None => Value::Null,
                },
            ),
            ("queueMs", ms(self.budgets.queue)?),
            ("execMs", ms(self.budgets.exec)?),
            (
                "maxOutputBytes",
                Value::int(self.budgets.max_output_bytes.min(9_007_199_254_740_991) as i64)?,
            ),
            ("actor", Value::str(self.actor.as_str())),
        ])?;
        Ok(tagged_sha256_hex(TAG_JOB_REQUEST, &v.to_canonical()?))
    }
}

/// What a finished job hands back: a value for the caller and changes to publish.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct JobOutput {
    pub value: Option<Value>,
    pub changes: Vec<Change>,
}

/// How the work function can end without output.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WorkError {
    /// A checkpoint said to stop (cancel or run budget).
    Stopped,
    /// The request could not be computed; the reason is a short code.
    Failed(&'static str),
}

/// The work of one job.
pub type Work = Box<dyn FnOnce(&JobContext) -> Result<JobOutput, WorkError> + Send + 'static>;

struct Token {
    cancel: AtomicBool,
    non_interruptible: AtomicBool,
    stop_observed: AtomicBool,
    deadline: Duration,
    clock: Arc<dyn Clock>,
}

/// Handed to the work function. Call [`JobContext::checkpoint`] often (at least every 50 ms
/// of compute) so cancel and the run budget take effect.
pub struct JobContext {
    token: Arc<Token>,
}

impl JobContext {
    /// `Err(WorkError::Stopped)` once cancel was requested or the run budget ran out.
    pub fn checkpoint(&self) -> Result<(), WorkError> {
        if self.should_stop() {
            self.token.stop_observed.store(true, Ordering::SeqCst);
            return Err(WorkError::Stopped);
        }
        Ok(())
    }

    /// True once cancel was requested or the run budget ran out.
    pub fn should_stop(&self) -> bool {
        self.token.cancel.load(Ordering::SeqCst) || self.token.clock.now() >= self.token.deadline
    }

    /// Declares that the job's remaining work cannot stop early. A cancel is then reported
    /// with the limit `not_interruptible`; the result is still discarded.
    pub fn set_non_interruptible(&self) {
        self.token.non_interruptible.store(true, Ordering::SeqCst);
    }
}

/// Saves a job's changes. Implemented for [`ProjectStore`].
pub trait Publisher: Send + Sync + 'static {
    fn publish(
        &self,
        job: &JobId,
        actor: Actor,
        base_head: Option<&RevisionId>,
        changes: Vec<Change>,
    ) -> Result<RevisionId, PublishError>;
}

/// Why publishing failed.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PublishError {
    /// The head is no longer the job's base head.
    Conflict,
    /// A store limit was exceeded.
    TooLarge,
    /// Anything else the store refused; `code` is the store's error code.
    Failed { code: &'static str },
}

impl<F: Vfs + 'static> Publisher for ProjectStore<F> {
    fn publish(
        &self,
        job: &JobId,
        actor: Actor,
        base_head: Option<&RevisionId>,
        changes: Vec<Change>,
    ) -> Result<RevisionId, PublishError> {
        // The job id is the idempotency key, so a repeated publish of the same job replays.
        let key = IdempotencyKey::new(job.as_str())
            .map_err(|_| PublishError::Failed { code: "invalid" })?;
        let req = CommitRequest {
            scope: self.project_id().clone(),
            idempotency_key: Some(key),
            expected_head: base_head.cloned(),
            changes,
            actor,
            session: None,
        };
        let mut outcome = self.commit(req.clone());
        if let Err(StoreError::Unconfirmed { .. }) = outcome {
            // The head moved but its final sync failed. The same request with the same key
            // replays, and a replay finishes the syncs first, so one retry either confirms
            // the commit or reports why it cannot.
            outcome = self.commit(req);
        }
        match outcome {
            Ok(CommitOutcome::Committed { head, .. })
            | Ok(CommitOutcome::Replayed { head, .. }) => Ok(head),
            Err(StoreError::Conflict { .. }) => Err(PublishError::Conflict),
            Err(StoreError::TooLarge { .. }) => Err(PublishError::TooLarge),
            Err(e) => Err(PublishError::Failed { code: e.code() }),
        }
    }
}

/// Supervisor settings.
#[derive(Clone)]
pub struct SupervisorConfig {
    /// Worker threads for light jobs (at least 1).
    pub interactive_workers: usize,
    /// Worker threads for heavy jobs. 0 means this platform refuses heavy jobs.
    pub heavy_workers: usize,
    /// Most jobs waiting in each lane's queue (at least 1).
    pub interactive_queue: usize,
    pub heavy_queue: usize,
    /// Most finished jobs kept for status and idempotent replay; older ones are forgotten.
    pub max_retained: usize,
    /// Label mixed into job ids. Each start also mixes in a fresh random value, so ids do
    /// not repeat across restarts even with the same label.
    pub instance: String,
    pub clock: Arc<dyn Clock>,
}

impl SupervisorConfig {
    /// Proposed defaults: 2 interactive and 1 heavy worker, queues of 64 and 16, 1024 kept.
    pub fn new(instance: impl Into<String>) -> Self {
        Self {
            interactive_workers: 2,
            heavy_workers: 1,
            interactive_queue: 64,
            heavy_queue: 16,
            max_retained: 1024,
            instance: instance.into(),
            clock: Arc::new(SystemClock::new()),
        }
    }
}

impl fmt::Debug for SupervisorConfig {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("SupervisorConfig")
            .field("interactive_workers", &self.interactive_workers)
            .field("heavy_workers", &self.heavy_workers)
            .field("interactive_queue", &self.interactive_queue)
            .field("heavy_queue", &self.heavy_queue)
            .field("max_retained", &self.max_retained)
            .field("instance", &self.instance)
            .finish_non_exhaustive()
    }
}

/// Why a submission was refused (nothing was queued).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SubmitError {
    QueueFull {
        lane: Lane,
    },
    ShuttingDown,
    /// The idempotency key is in use by a different request.
    IdempotencyKeyReused,
    Invalid(&'static str),
}

impl fmt::Display for SubmitError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            SubmitError::QueueFull { lane } => write!(f, "queue_full: {}", lane.as_str()),
            SubmitError::ShuttingDown => f.write_str("shutting_down"),
            SubmitError::IdempotencyKeyReused => f.write_str("idempotency_key_reused"),
            SubmitError::Invalid(w) => write!(f, "invalid: {w}"),
        }
    }
}

impl std::error::Error for SubmitError {}

/// Counters for tests and diagnostics.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct SupervisorStats {
    /// Jobs created (idempotent replays do not count).
    pub jobs_created: u64,
    /// Panics caught in work functions; each one's worker kept running.
    pub worker_restarts: u64,
    /// Finished jobs forgotten because of `max_retained`.
    pub evicted: u64,
    /// Attempts to make a transition the table forbids. Always 0 unless there is a bug.
    pub illegal_transitions: u64,
}

/// What [`Supervisor::shutdown`] found.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ShutdownReport {
    pub workers_joined: usize,
    /// Workers still busy when the wait ran out (detached; a thread cannot be killed).
    pub workers_still_running: usize,
}

struct Job {
    status: JobStatus,
    digest: String,
    work: Option<Work>,
    queue_deadline: Duration,
    token: Option<Arc<Token>>,
    publishing: bool,
    result: Option<Value>,
    draft: Option<Vec<Change>>,
    idempotency_key: Option<IdempotencyKey>,
    actor: Actor,
}

struct State {
    jobs: HashMap<JobId, Job>,
    queues: [VecDeque<JobId>; 2],
    finished: VecDeque<JobId>,
    idem: HashMap<IdempotencyKey, JobId>,
    seq: u64,
    shutting_down: bool,
    stats: SupervisorStats,
}

struct Shared {
    state: Mutex<State>,
    /// `instance` plus this start's random value; mixed into job ids.
    run_label: String,
    changed: Condvar,
    clock: Arc<dyn Clock>,
    publisher: Option<Arc<dyn Publisher>>,
    config: SupervisorConfig,
}

impl Shared {
    fn lock(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(|p| p.into_inner())
    }
}

/// Runs jobs on two lanes of worker threads. Dropping it shuts down with a 2-second wait.
pub struct Supervisor {
    shared: Arc<Shared>,
    workers: Mutex<Vec<JoinHandle<()>>>,
}

impl fmt::Debug for Supervisor {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Supervisor")
            .field("config", &self.shared.config)
            .finish_non_exhaustive()
    }
}

/// Moves a job to `to` if the table allows it; otherwise counts a bug and leaves it alone.
fn set_state(stats: &mut SupervisorStats, job: &mut Job, to: JobState) -> bool {
    if job.status.state.can_move_to(to) {
        job.status.state = to;
        true
    } else {
        stats.illegal_transitions += 1;
        false
    }
}

/// Ends a job, records it as finished and forgets the oldest finished jobs past the limit.
fn finish(st: &mut State, retain: usize, id: &JobId, to: JobState, err: Option<JobErrorCode>) {
    let State {
        jobs,
        finished,
        stats,
        ..
    } = st;
    if let Some(job) = jobs.get_mut(id) {
        if set_state(stats, job, to) {
            job.status.error = err;
            job.work = None;
            finished.push_back(id.clone());
        }
    }
    evict(st, retain);
}

fn evict(st: &mut State, retain: usize) {
    while st.finished.len() > retain {
        let Some(old) = st.finished.pop_front() else {
            break;
        };
        if let Some(job) = st.jobs.remove(&old) {
            if let Some(k) = job.idempotency_key {
                if st.idem.get(&k) == Some(&old) {
                    st.idem.remove(&k);
                }
            }
            st.stats.evicted += 1;
        }
    }
}

/// A queued job whose queue budget ran out is timed out without running (J-06).
fn expire_if_overdue(st: &mut State, retain: usize, id: &JobId, now: Duration) {
    let overdue = st
        .jobs
        .get(id)
        .is_some_and(|j| j.status.state == JobState::Accepted && now >= j.queue_deadline);
    if overdue {
        if let Some(job) = st.jobs.get_mut(id) {
            job.status.cancel.stop_observed = true;
        }
        finish(
            st,
            retain,
            id,
            JobState::TimedOut,
            Some(JobErrorCode::BudgetExceeded),
        );
    }
}

fn output_size(out: &JobOutput) -> Result<usize, CanonError> {
    let mut n = match &out.value {
        Some(v) => v.to_canonical()?.len(),
        None => 0,
    };
    for c in &out.changes {
        n = n.saturating_add(match c {
            Change::Put { key, body } => key.as_str().len() + body.to_canonical()?.len(),
            Change::Delete { key } => key.as_str().len(),
        });
    }
    Ok(n)
}

impl Supervisor {
    /// Starts the workers. `publisher` saves job changes; without one, a job that returns
    /// changes fails with `invalid_request`.
    pub fn start(
        config: SupervisorConfig,
        publisher: Option<Arc<dyn Publisher>>,
    ) -> Result<Supervisor, SubmitError> {
        if config.interactive_workers == 0 {
            return Err(SubmitError::Invalid("interactive_workers_zero"));
        }
        if config.interactive_queue == 0 || config.heavy_queue == 0 {
            return Err(SubmitError::Invalid("queue_zero"));
        }
        if config.max_retained == 0 {
            // A finished job must stay visible at least until its submitter can read it.
            return Err(SubmitError::Invalid("max_retained_zero"));
        }
        let run_label = format!("{}\n{:016x}", config.instance, run_nonce());
        let shared = Arc::new(Shared {
            state: Mutex::new(State {
                jobs: HashMap::new(),
                queues: [VecDeque::new(), VecDeque::new()],
                finished: VecDeque::new(),
                idem: HashMap::new(),
                seq: 0,
                shutting_down: false,
                stats: SupervisorStats::default(),
            }),
            changed: Condvar::new(),
            clock: Arc::clone(&config.clock),
            publisher,
            run_label,
            config,
        });
        let sup = Supervisor {
            shared: Arc::clone(&shared),
            workers: Mutex::new(Vec::new()),
        };
        let plan = [
            (Lane::Interactive, shared.config.interactive_workers),
            (Lane::Heavy, shared.config.heavy_workers),
        ];
        for (lane, count) in plan {
            for n in 0..count {
                let sh = Arc::clone(&shared);
                let spawned = std::thread::Builder::new()
                    .name(format!("agy-job-{}-{n}", lane.as_str()))
                    .spawn(move || worker_loop(&sh, lane));
                match spawned {
                    Ok(h) => sup.workers_lock().push(h),
                    Err(_) => {
                        sup.shutdown(Duration::from_secs(2));
                        return Err(SubmitError::Invalid("worker_spawn_failed"));
                    }
                }
            }
        }
        Ok(sup)
    }

    fn workers_lock(&self) -> MutexGuard<'_, Vec<JoinHandle<()>>> {
        self.workers.lock().unwrap_or_else(|p| p.into_inner())
    }

    /// Queues a job. With the same idempotency key and the same request, returns the earlier
    /// job's id and creates nothing (J-08).
    pub fn submit(&self, spec: JobSpec, work: Work) -> Result<JobId, SubmitError> {
        spec.budgets.validate().map_err(SubmitError::Invalid)?;
        if spec.command.is_empty() || spec.command.len() > 128 {
            return Err(SubmitError::Invalid("command_id"));
        }
        let digest = spec
            .digest()
            .map_err(|_| SubmitError::Invalid("input_not_canonical"))?;
        let cfg = &self.shared.config;
        let now = self.shared.clock.now();
        let mut st = self.shared.lock();
        if st.shutting_down {
            return Err(SubmitError::ShuttingDown);
        }
        if let Some(k) = &spec.idempotency_key {
            if let Some(existing) = st.idem.get(k).cloned() {
                return match st.jobs.get(&existing) {
                    Some(j) if j.digest == digest => Ok(existing),
                    Some(_) => Err(SubmitError::IdempotencyKeyReused),
                    None => Err(SubmitError::Invalid("idempotency_index")),
                };
            }
        }
        let lane = spec.lane;
        let unsupported = lane == Lane::Heavy && cfg.heavy_workers == 0;
        let cap = match lane {
            Lane::Interactive => cfg.interactive_queue,
            Lane::Heavy => cfg.heavy_queue,
        };
        if !unsupported {
            // Jobs already timed out or cancelled do not take queue space.
            let queued: Vec<JobId> = st.queues[lane.index()].iter().cloned().collect();
            for id in &queued {
                expire_if_overdue(&mut st, cfg.max_retained, id, now);
            }
            let State { queues, jobs, .. } = &mut *st;
            queues[lane.index()].retain(|id| {
                jobs.get(id)
                    .is_some_and(|j| j.status.state == JobState::Accepted)
            });
            if queues[lane.index()].len() >= cap {
                return Err(SubmitError::QueueFull { lane });
            }
        }
        st.seq += 1;
        let id = JobId::derive(&self.shared.run_label, st.seq, &digest);
        let mut job = Job {
            status: JobStatus {
                id: id.clone(),
                command: spec.command,
                lane,
                state: JobState::Accepted,
                cancel: CancelInfo::NONE,
                budgets: spec.budgets,
                base_head: spec.base_head,
                result_head: None,
                error: None,
                compute_started: false,
            },
            digest,
            work: Some(work),
            queue_deadline: now.saturating_add(spec.budgets.queue),
            token: None,
            publishing: false,
            result: None,
            draft: None,
            idempotency_key: spec.idempotency_key.clone(),
            actor: spec.actor,
        };
        st.stats.jobs_created += 1;
        if unsupported {
            // Refused up front (J-11): created already failed; it never took a transition.
            job.status.state = JobState::Failed;
            job.status.error = Some(JobErrorCode::UnsupportedPlatform);
            job.work = None;
            st.finished.push_back(id.clone());
        } else {
            st.queues[lane.index()].push_back(id.clone());
        }
        if let Some(k) = spec.idempotency_key {
            st.idem.insert(k, id.clone());
        }
        st.jobs.insert(id.clone(), job);
        evict(&mut st, cfg.max_retained);
        drop(st);
        self.shared.changed.notify_all();
        Ok(id)
    }

    /// Current status, or `None` for an unknown or forgotten id. A queued job past its queue
    /// budget is reported (and recorded) as timed out.
    pub fn status(&self, id: &JobId) -> Option<JobStatus> {
        let now = self.shared.clock.now();
        let mut st = self.shared.lock();
        expire_if_overdue(&mut st, self.shared.config.max_retained, id, now);
        let s = Self::live_status(st.jobs.get(id)?);
        Some(s)
    }

    fn live_status(job: &Job) -> JobStatus {
        let mut s = job.status.clone();
        if let Some(t) = &job.token {
            if t.non_interruptible.load(Ordering::SeqCst) && s.cancel.requested {
                s.cancel.limit = CancelLimit::NotInterruptible;
            }
            if t.stop_observed.load(Ordering::SeqCst) {
                s.cancel.stop_observed = true;
            }
        }
        s
    }

    /// Asks a job to stop. A queued job is cancelled at once; a running one is told to stop
    /// and ends `cancelled` when its work returns, with its result discarded. Returns the
    /// status after the request, or `None` for an unknown id.
    pub fn cancel(&self, id: &JobId) -> Option<JobStatus> {
        let retain = self.shared.config.max_retained;
        let now = self.shared.clock.now();
        let mut st = self.shared.lock();
        expire_if_overdue(&mut st, retain, id, now);
        let state = st.jobs.get(id)?.status.state;
        match state {
            JobState::Accepted => {
                if let Some(job) = st.jobs.get_mut(id) {
                    job.status.cancel = CancelInfo {
                        requested: true,
                        acknowledged: true,
                        stop_observed: true,
                        limit: CancelLimit::None,
                    };
                }
                finish(&mut st, retain, id, JobState::Cancelled, None);
            }
            JobState::Running => {
                if let Some(job) = st.jobs.get_mut(id) {
                    job.status.cancel.requested = true;
                    if !job.publishing {
                        job.status.cancel.acknowledged = true;
                        if let Some(t) = &job.token {
                            t.cancel.store(true, Ordering::SeqCst);
                        }
                    }
                }
            }
            _ => {}
        }
        let s = st.jobs.get(id).map(Self::live_status);
        drop(st);
        self.shared.changed.notify_all();
        s
    }

    /// Waits until the job is terminal or `timeout` (real time) passes, and returns its status.
    pub fn wait(&self, id: &JobId, timeout: Duration) -> Option<JobStatus> {
        let end = deadline_after(timeout);
        let retain = self.shared.config.max_retained;
        let mut st = self.shared.lock();
        loop {
            expire_if_overdue(&mut st, retain, id, self.shared.clock.now());
            let job = st.jobs.get(id)?;
            if job.status.state.is_terminal() {
                return Some(Self::live_status(job));
            }
            let left = end.saturating_duration_since(Instant::now());
            if left.is_zero() {
                return Some(Self::live_status(job));
            }
            // Wake at least every 10 ms so a manual clock's queue deadlines are noticed.
            let (g, _) = self
                .shared
                .changed
                .wait_timeout(st, left.min(Duration::from_millis(10)))
                .unwrap_or_else(|p| p.into_inner());
            st = g;
        }
    }

    /// The value a succeeded job returned.
    pub fn result(&self, id: &JobId) -> Option<Value> {
        self.shared.lock().jobs.get(id)?.result.clone()
    }

    /// The changes of a job that ended in `conflict`, kept so the user can re-apply them.
    pub fn draft(&self, id: &JobId) -> Option<Vec<Change>> {
        self.shared.lock().jobs.get(id)?.draft.clone()
    }

    pub fn stats(&self) -> SupervisorStats {
        self.shared.lock().stats
    }

    /// Stops taking jobs, cancels queued ones, asks running ones to stop, and waits up to
    /// `wait` for the workers to exit.
    pub fn shutdown(&self, wait: Duration) -> ShutdownReport {
        let retain = self.shared.config.max_retained;
        {
            let mut st = self.shared.lock();
            st.shutting_down = true;
            let ids: Vec<JobId> = st.jobs.keys().cloned().collect();
            for id in ids {
                let state = st.jobs.get(&id).map(|j| j.status.state);
                match state {
                    Some(JobState::Accepted) => {
                        if let Some(job) = st.jobs.get_mut(&id) {
                            job.status.cancel = CancelInfo {
                                requested: true,
                                acknowledged: true,
                                stop_observed: true,
                                limit: CancelLimit::None,
                            };
                        }
                        finish(&mut st, retain, &id, JobState::Cancelled, None);
                    }
                    Some(JobState::Running) => {
                        if let Some(job) = st.jobs.get_mut(&id) {
                            job.status.cancel.requested = true;
                            if !job.publishing {
                                job.status.cancel.acknowledged = true;
                                if let Some(t) = &job.token {
                                    t.cancel.store(true, Ordering::SeqCst);
                                }
                            }
                        }
                    }
                    _ => {}
                }
            }
            st.queues = [VecDeque::new(), VecDeque::new()];
        }
        self.shared.changed.notify_all();
        let end = deadline_after(wait);
        let mut handles = std::mem::take(&mut *self.workers_lock());
        let mut joined = 0;
        loop {
            let mut still = Vec::new();
            for h in handles {
                if h.is_finished() {
                    let _ = h.join();
                    joined += 1;
                } else {
                    still.push(h);
                }
            }
            handles = still;
            if handles.is_empty() || Instant::now() >= end {
                break;
            }
            std::thread::sleep(Duration::from_millis(2));
        }
        ShutdownReport {
            workers_joined: joined,
            workers_still_running: handles.len(),
        }
    }
}

impl Drop for Supervisor {
    fn drop(&mut self) {
        let _ = self.shutdown(Duration::from_secs(2));
    }
}

/// `now + d`, or a point far enough ahead when that would overflow.
fn deadline_after(d: Duration) -> Instant {
    let now = Instant::now();
    now.checked_add(d)
        .or_else(|| now.checked_add(Duration::from_secs(60 * 60 * 24 * 365)))
        .unwrap_or(now)
}

/// A value that differs between starts of the process and between supervisors.
fn run_nonce() -> u64 {
    use std::hash::{BuildHasher, Hasher};
    let mut h = std::collections::hash_map::RandomState::new().build_hasher();
    h.write_u128(
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0, |d| d.as_nanos()),
    );
    h.finish()
}

fn worker_loop(sh: &Shared, lane: Lane) {
    let retain = sh.config.max_retained;
    loop {
        // --- take the next startable job --------------------------------------------------
        let (id, work, token) = {
            let mut st = sh.lock();
            loop {
                if let Some(id) = st.queues[lane.index()].pop_front() {
                    let now = sh.clock.now();
                    expire_if_overdue(&mut st, retain, &id, now);
                    let State { jobs, stats, .. } = &mut *st;
                    let Some(job) = jobs.get_mut(&id) else {
                        continue;
                    };
                    if job.status.state != JobState::Accepted {
                        continue;
                    }
                    let Some(work) = job.work.take() else {
                        continue;
                    };
                    if !set_state(stats, job, JobState::Running) {
                        continue;
                    }
                    let token = Arc::new(Token {
                        cancel: AtomicBool::new(false),
                        non_interruptible: AtomicBool::new(false),
                        stop_observed: AtomicBool::new(false),
                        deadline: now.saturating_add(job.status.budgets.exec),
                        clock: Arc::clone(&sh.clock),
                    });
                    job.status.compute_started = true;
                    job.token = Some(Arc::clone(&token));
                    break (id, work, token);
                }
                if st.shutting_down {
                    return;
                }
                st = sh.changed.wait(st).unwrap_or_else(|p| p.into_inner());
            }
        };
        sh.changed.notify_all();

        // --- run it outside the lock ------------------------------------------------------
        let ctx = JobContext {
            token: Arc::clone(&token),
        };
        let ran = catch_unwind(AssertUnwindSafe(move || work(&ctx)));

        // --- decide, under the lock, whether the result may be published ------------------
        let mut st = sh.lock();
        let cancelled = token.cancel.load(Ordering::SeqCst);
        let observed = token.stop_observed.load(Ordering::SeqCst);
        if let Some(job) = st.jobs.get_mut(&id) {
            job.status.cancel.stop_observed |= observed;
            if cancelled && token.non_interruptible.load(Ordering::SeqCst) {
                job.status.cancel.limit = CancelLimit::NotInterruptible;
            }
        }
        let now = sh.clock.now();
        let out = match ran {
            Err(_) => {
                st.stats.worker_restarts += 1;
                finish(
                    &mut st,
                    retain,
                    &id,
                    JobState::Failed,
                    Some(JobErrorCode::WorkerCrashed),
                );
                None
            }
            // The "no late commit" rule: cancel first, then the run budget.
            Ok(_) if cancelled => {
                finish(&mut st, retain, &id, JobState::Cancelled, None);
                None
            }
            Ok(r) if now >= token.deadline || r == Err(WorkError::Stopped) => {
                finish(
                    &mut st,
                    retain,
                    &id,
                    JobState::TimedOut,
                    Some(JobErrorCode::BudgetExceeded),
                );
                None
            }
            Ok(Err(_)) => {
                finish(
                    &mut st,
                    retain,
                    &id,
                    JobState::Failed,
                    Some(JobErrorCode::InvalidRequest),
                );
                None
            }
            Ok(Ok(out)) => Some(out),
        };
        let Some(out) = out else {
            drop(st);
            sh.changed.notify_all();
            continue;
        };
        let limit = st
            .jobs
            .get(&id)
            .map_or(0, |j| j.status.budgets.max_output_bytes);
        match output_size(&out) {
            Err(_) => {
                finish(
                    &mut st,
                    retain,
                    &id,
                    JobState::Failed,
                    Some(JobErrorCode::InvalidRequest),
                );
            }
            Ok(n) if n > limit => {
                finish(
                    &mut st,
                    retain,
                    &id,
                    JobState::Failed,
                    Some(JobErrorCode::BudgetExceeded),
                );
            }
            Ok(_) if out.changes.is_empty() => {
                if let Some(job) = st.jobs.get_mut(&id) {
                    job.result = out.value;
                }
                finish(&mut st, retain, &id, JobState::Succeeded, None);
            }
            Ok(_) => match &sh.publisher {
                None => {
                    finish(
                        &mut st,
                        retain,
                        &id,
                        JobState::Failed,
                        Some(JobErrorCode::InvalidRequest),
                    );
                }
                Some(publisher) => {
                    let (base, actor) = match st.jobs.get_mut(&id) {
                        Some(job) => {
                            // From here a cancel is too late (see the module notes).
                            job.publishing = true;
                            (job.status.base_head.clone(), job.actor)
                        }
                        None => (None, Actor::Human),
                    };
                    drop(st);
                    let changes = out.changes.clone();
                    // A publisher that panics must not kill the worker or leave the job
                    // Running forever.
                    let published = catch_unwind(AssertUnwindSafe(|| {
                        publisher.publish(&id, actor, base.as_ref(), changes)
                    }))
                    .unwrap_or(Err(PublishError::Failed {
                        code: "publisher_panicked",
                    }));
                    st = sh.lock();
                    if let Some(job) = st.jobs.get_mut(&id) {
                        job.publishing = false;
                    }
                    match published {
                        Ok(head) => {
                            if let Some(job) = st.jobs.get_mut(&id) {
                                job.status.result_head = Some(head);
                                job.result = out.value;
                            }
                            finish(&mut st, retain, &id, JobState::Succeeded, None);
                        }
                        Err(PublishError::Conflict) => {
                            if let Some(job) = st.jobs.get_mut(&id) {
                                job.draft = Some(out.changes);
                                job.result = out.value;
                            }
                            finish(
                                &mut st,
                                retain,
                                &id,
                                JobState::Conflict,
                                Some(JobErrorCode::Conflict),
                            );
                        }
                        Err(PublishError::TooLarge) => finish(
                            &mut st,
                            retain,
                            &id,
                            JobState::Failed,
                            Some(JobErrorCode::BudgetExceeded),
                        ),
                        Err(PublishError::Failed { .. }) => finish(
                            &mut st,
                            retain,
                            &id,
                            JobState::Failed,
                            Some(JobErrorCode::StoreFailed),
                        ),
                    }
                }
            },
        }
        drop(st);
        sh.changed.notify_all();
    }
}
