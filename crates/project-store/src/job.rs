// Copyright 2026 Ahmed Emara
// SPDX-License-Identifier: Apache-2.0

//! Job records and the job state machine (V4-04, DESIGN.md section 3).
//!
//! This module has no threads and no I/O, so it builds for every target, wasm included. Its
//! only clock, [`SystemClock`], is left out on `wasm32-unknown-unknown`, where the standard
//! clock is not available; a browser host passes its own [`Clock`]. A host that runs jobs
//! elsewhere (for example a Web Worker) uses these types and the transition table directly.
//! The native threaded runner is in `supervisor`.
//!
//! Which hosts may run heavy jobs at all is decided by [`HostProfile::admit`] (A4-023).

use std::fmt;
use std::sync::Mutex;
use std::time::Duration;
#[cfg(not(all(target_arch = "wasm32", target_os = "unknown")))]
use std::time::Instant;

use crate::canon::{tagged_sha256_hex, CanonError, Value};
use crate::ids::RevisionId;

/// Hash tag for a job id.
pub const TAG_JOB: &str = "agy.job.v1";
/// Hash tag for the digest of a job request (idempotency).
pub const TAG_JOB_REQUEST: &str = "agy.job-request.v1";
/// `schemaVersion` written into [`JobStatus::to_value`].
pub const JOB_STATUS_SCHEMA: &str = "0.1-draft";

/// Largest integer the canonical profile can hold (2^53 - 1).
const MAX_SAFE: u128 = 9_007_199_254_740_991;

/// Where a job is in its life. The last five are terminal.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum JobState {
    Accepted,
    Running,
    Succeeded,
    Failed,
    Cancelled,
    Conflict,
    TimedOut,
}

impl JobState {
    pub const ALL: [JobState; 7] = [
        JobState::Accepted,
        JobState::Running,
        JobState::Succeeded,
        JobState::Failed,
        JobState::Cancelled,
        JobState::Conflict,
        JobState::TimedOut,
    ];

    pub fn as_str(self) -> &'static str {
        match self {
            JobState::Accepted => "accepted",
            JobState::Running => "running",
            JobState::Succeeded => "succeeded",
            JobState::Failed => "failed",
            JobState::Cancelled => "cancelled",
            JobState::Conflict => "conflict",
            JobState::TimedOut => "timed_out",
        }
    }

    pub fn parse(s: &str) -> Option<JobState> {
        JobState::ALL.into_iter().find(|st| st.as_str() == s)
    }

    pub fn is_terminal(self) -> bool {
        !matches!(self, JobState::Accepted | JobState::Running)
    }

    /// The allowed transitions (vectors/job_lifecycle.json). Every other pair is a bug.
    ///
    /// A job that is refused at submission (for example `unsupported_platform`) is created
    /// directly in its terminal state; it never takes a transition.
    pub fn can_move_to(self, to: JobState) -> bool {
        use JobState::*;
        matches!(
            (self, to),
            (Accepted, Running)
                | (Accepted, Cancelled)
                | (Accepted, TimedOut)
                | (Running, Succeeded)
                | (Running, Failed)
                | (Running, Cancelled)
                | (Running, Conflict)
                | (Running, TimedOut)
        )
    }
}

impl fmt::Display for JobState {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

/// Two lanes, each with its own workers and queue, so a heavy job never delays a light one.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Lane {
    Interactive,
    Heavy,
}

impl Lane {
    pub fn as_str(self) -> &'static str {
        match self {
            Lane::Interactive => "interactive",
            Lane::Heavy => "heavy",
        }
    }

    /// Position of the lane in per-lane arrays (0 interactive, 1 heavy).
    pub fn index(self) -> usize {
        match self {
            Lane::Interactive => 0,
            Lane::Heavy => 1,
        }
    }
}

/// Where the app is running, for the one admission rule that depends on it (A4-023).
///
/// Heavy jobs need a worker that can be stopped without freezing the page. The desktop app
/// has worker threads, and the web app has a Web Worker. The single-file web build opened
/// straight from disk may have no Worker at all; there a heavy job is refused up front with
/// `unsupported_platform`, instead of running on the page's only thread with a cancel button
/// that could not work. Light jobs run everywhere.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HostProfile {
    /// Desktop app: native worker threads (the `supervisor` module).
    Desktop,
    /// Web or installed web app with a working Web Worker.
    WebWithWorker,
    /// Single-file web build without a usable Worker.
    SingleFileNoWorker,
}

impl HostProfile {
    /// `Ok` when a job of `lane` may be queued on this host, otherwise the refusal code the
    /// job is created with (state `failed`, no transition, nothing run).
    pub fn admit(self, lane: Lane) -> Result<(), JobErrorCode> {
        match (self, lane) {
            (HostProfile::SingleFileNoWorker, Lane::Heavy) => {
                Err(JobErrorCode::UnsupportedPlatform)
            }
            _ => Ok(()),
        }
    }

    /// Heavy-lane workers a native supervisor should start on this host.
    pub fn heavy_workers(self) -> usize {
        match self.admit(Lane::Heavy) {
            Ok(()) => 1,
            Err(_) => 0,
        }
    }
}

/// Why a job ended badly. Values match `schemas/job_status.schema.json`, plus `store_failed`
/// (proposed addition: the store refused the publish for a reason other than a stale head).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum JobErrorCode {
    UnsupportedPlatform,
    WorkerCrashed,
    BudgetExceeded,
    InvalidRequest,
    Conflict,
    StoreFailed,
}

impl JobErrorCode {
    pub fn as_str(self) -> &'static str {
        match self {
            JobErrorCode::UnsupportedPlatform => "unsupported_platform",
            JobErrorCode::WorkerCrashed => "worker_crashed",
            JobErrorCode::BudgetExceeded => "budget_exceeded",
            JobErrorCode::InvalidRequest => "invalid_request",
            JobErrorCode::Conflict => "conflict",
            JobErrorCode::StoreFailed => "store_failed",
        }
    }
}

/// Time and size limits for one job.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Budgets {
    /// Longest a job may wait in its queue before it starts.
    pub queue: Duration,
    /// Longest a job may run, from start to the moment its result is checked.
    pub exec: Duration,
    /// Largest result (canonical bytes of the value plus every change) the job may return.
    pub max_output_bytes: usize,
}

impl Budgets {
    /// Proposed defaults for a light command (to confirm against the rev02 caps table).
    pub const INTERACTIVE: Budgets = Budgets {
        queue: Duration::from_secs(2),
        exec: Duration::from_secs(5),
        max_output_bytes: 1024 * 1024,
    };

    /// Proposed defaults for a heavy job such as a large sweep or a mesh.
    pub const HEAVY: Budgets = Budgets {
        queue: Duration::from_secs(60),
        exec: Duration::from_secs(300),
        max_output_bytes: 32 * 1024 * 1024,
    };

    pub fn for_lane(lane: Lane) -> Budgets {
        match lane {
            Lane::Interactive => Budgets::INTERACTIVE,
            Lane::Heavy => Budgets::HEAVY,
        }
    }

    /// Every budget must be at least one millisecond and fit the canonical integer profile.
    pub fn validate(&self) -> Result<(), &'static str> {
        let ok = |d: Duration| d.as_millis() >= 1 && d.as_millis() <= MAX_SAFE;
        if !ok(self.queue) || !ok(self.exec) {
            return Err("budget_ms_out_of_range");
        }
        if self.max_output_bytes == 0 || self.max_output_bytes as u128 > MAX_SAFE {
            return Err("budget_output_out_of_range");
        }
        Ok(())
    }
}

/// What the job reported about stopping.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CancelLimit {
    None,
    /// The job declared that its current step cannot stop early (J-04).
    NotInterruptible,
}

impl CancelLimit {
    pub fn as_str(self) -> &'static str {
        match self {
            CancelLimit::None => "none",
            CancelLimit::NotInterruptible => "not_interruptible",
        }
    }
}

/// The cancel part of a status.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CancelInfo {
    /// Someone asked to cancel.
    pub requested: bool,
    /// The request reached the job in time to keep its result from being published. False
    /// when the result was already being saved (then the job ends `succeeded`).
    pub acknowledged: bool,
    /// The work itself stopped at a checkpoint, or never started.
    pub stop_observed: bool,
    pub limit: CancelLimit,
}

impl CancelInfo {
    pub const NONE: CancelInfo = CancelInfo {
        requested: false,
        acknowledged: false,
        stop_observed: false,
        limit: CancelLimit::None,
    };
}

/// A job id: `"job_"` and 32 lowercase hex characters.
#[derive(Debug, Clone, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct JobId(String);

impl JobId {
    pub fn parse(s: &str) -> Option<JobId> {
        let hex = s.strip_prefix("job_")?;
        let ok = hex.len() == 32
            && hex
                .bytes()
                .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b));
        ok.then(|| JobId(s.to_string()))
    }

    /// Derives an id from an instance label, a sequence number and the request digest.
    pub fn derive(instance: &str, seq: u64, request_digest: &str) -> JobId {
        let h = tagged_sha256_hex(
            TAG_JOB,
            format!("{instance}\n{seq}\n{request_digest}").as_bytes(),
        );
        JobId(format!("job_{}", h.get(..32).unwrap_or_default()))
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }
}

impl fmt::Display for JobId {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

/// Everything a caller can see about one job.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct JobStatus {
    pub id: JobId,
    pub command: String,
    pub lane: Lane,
    pub state: JobState,
    pub cancel: CancelInfo,
    pub budgets: Budgets,
    /// The head the job read; publishing uses it as the expected head.
    pub base_head: Option<RevisionId>,
    /// The revision the job's result created, when it published one.
    pub result_head: Option<RevisionId>,
    pub error: Option<JobErrorCode>,
    /// The work function was called.
    pub compute_started: bool,
}

impl JobStatus {
    /// The status as JSON in the shape of `job_status.schema.json` (0.1-draft).
    pub fn to_value(&self) -> Result<Value, CanonError> {
        let ms = |d: Duration| Value::int(d.as_millis().min(MAX_SAFE) as i64);
        let head = |h: &Option<RevisionId>| match h {
            Some(r) => Value::str(r.as_str()),
            None => Value::Null,
        };
        Value::object([
            ("schemaVersion", Value::str(JOB_STATUS_SCHEMA)),
            ("jobId", Value::str(self.id.as_str())),
            ("commandId", Value::str(self.command.clone())),
            ("lane", Value::str(self.lane.as_str())),
            ("state", Value::str(self.state.as_str())),
            (
                "cancel",
                Value::object([
                    ("requested", Value::Bool(self.cancel.requested)),
                    ("acknowledged", Value::Bool(self.cancel.acknowledged)),
                    ("stopObserved", Value::Bool(self.cancel.stop_observed)),
                    ("limit", Value::str(self.cancel.limit.as_str())),
                ])?,
            ),
            (
                "budgets",
                Value::object([
                    ("queueMs", ms(self.budgets.queue)?),
                    ("execMs", ms(self.budgets.exec)?),
                    (
                        "maxOutputBytes",
                        Value::int((self.budgets.max_output_bytes as u128).min(MAX_SAFE) as i64)?,
                    ),
                ])?,
            ),
            ("baseHead", head(&self.base_head)),
            ("resultHead", head(&self.result_head)),
            (
                "errorCode",
                match self.error {
                    Some(e) => Value::str(e.as_str()),
                    None => Value::Null,
                },
            ),
        ])
    }
}

/// A monotonic clock, injectable so tests control time.
pub trait Clock: Send + Sync {
    /// Time since an arbitrary fixed start. Never goes backwards.
    fn now(&self) -> Duration;
}

/// The real monotonic clock.
#[cfg(not(all(target_arch = "wasm32", target_os = "unknown")))]
#[derive(Debug, Clone, Copy)]
pub struct SystemClock {
    start: Instant,
}

#[cfg(not(all(target_arch = "wasm32", target_os = "unknown")))]
impl SystemClock {
    pub fn new() -> Self {
        Self {
            start: Instant::now(),
        }
    }
}

#[cfg(not(all(target_arch = "wasm32", target_os = "unknown")))]
impl Default for SystemClock {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(not(all(target_arch = "wasm32", target_os = "unknown")))]
impl Clock for SystemClock {
    fn now(&self) -> Duration {
        self.start.elapsed()
    }
}

/// A clock that moves only when told to.
#[derive(Debug, Default)]
pub struct ManualClock {
    now: Mutex<Duration>,
}

impl ManualClock {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn advance(&self, by: Duration) {
        let mut n = self.now.lock().unwrap_or_else(|p| p.into_inner());
        *n = n.saturating_add(by);
    }
}

impl Clock for ManualClock {
    fn now(&self) -> Duration {
        *self.now.lock().unwrap_or_else(|p| p.into_inner())
    }
}

#[cfg(test)]
mod host_tests {
    use super::*;

    #[test]
    fn only_the_no_worker_single_file_build_refuses_heavy_jobs() {
        for p in [HostProfile::Desktop, HostProfile::WebWithWorker] {
            assert_eq!(p.admit(Lane::Heavy), Ok(()));
            assert_eq!(p.admit(Lane::Interactive), Ok(()));
            assert_eq!(p.heavy_workers(), 1);
        }
        let p = HostProfile::SingleFileNoWorker;
        assert_eq!(p.admit(Lane::Heavy), Err(JobErrorCode::UnsupportedPlatform));
        assert_eq!(p.admit(Lane::Interactive), Ok(()));
        assert_eq!(p.heavy_workers(), 0);
    }
}
