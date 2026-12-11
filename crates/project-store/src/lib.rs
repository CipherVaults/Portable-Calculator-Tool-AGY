// Copyright 2026 Ahmed Emara
// SPDX-License-Identifier: Apache-2.0

//! AGY project store (V4-03) and job supervisor (V4-04).
//!
//! - [`store::ProjectStore`]: crash-safe, revisioned, content-addressed project storage with
//!   compare-and-swap commits, idempotency keys and undo-as-a-new-revision.
//! - [`canon`]: the AGY canonical JSON profile (RFC 8785 JCS, integers only) and tagged hashes.
//! - [`vfs`]: the filesystem surface the store uses, plus a crash-injecting wrapper.
//! - [`migrate`]: lossless import and export of v1/v2 `portable-calculator-bundle` backups.
//! - [`simfs`]: an in-memory power-loss model used by the crash tests.
//! - [`job`]: job states, the transition table, budgets and status records (all targets).
//! - `supervisor` (not on wasm): two lanes of worker threads with budgets, cancel, idempotent
//!   submission, crash isolation and publish-with-expected-head.
//!
//! The crate has no network code and no `unsafe`.

#![forbid(unsafe_code)]

pub mod canon;
pub mod error;
pub mod ids;
pub mod job;
pub mod migrate;
pub mod simfs;
pub mod store;
#[cfg(not(target_arch = "wasm32"))]
pub mod supervisor;
pub mod vfs;

pub use canon::{CanonError, Value};
pub use error::StoreError;
pub use ids::{IdempotencyKey, ObjectId, ObjectKey, ProjectId, RevisionId};
pub use store::{
    Actor, Change, CommitOutcome, CommitRequest, GcReport, ProjectStore, Revision, VerifyReport,
};
pub use vfs::{Area, FaultFs, FaultPoint, Phase, RealFs, Vfs};
