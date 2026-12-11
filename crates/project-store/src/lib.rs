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
//!
//! The crate has no network code and no `unsafe`.

#![forbid(unsafe_code)]

pub mod canon;
pub mod error;
pub mod ids;
pub mod migrate;
pub mod simfs;
pub mod store;
pub mod vfs;

pub use canon::{CanonError, Value};
pub use error::StoreError;
pub use ids::{IdempotencyKey, ObjectId, ObjectKey, ProjectId, RevisionId};
pub use store::{
    Actor, Change, CommitOutcome, CommitRequest, GcReport, ProjectStore, Revision, VerifyReport,
};
pub use vfs::{Area, FaultFs, FaultPoint, Phase, RealFs, Vfs};
