// Copyright 2026 Ahmed Emara
// SPDX-License-Identifier: Apache-2.0

//! Store error type. Messages never include host paths, environment values or stack traces.

use std::fmt;
use std::io;

use crate::canon::CanonError;
use crate::ids::RevisionId;

/// Failure of a store operation. Every variant that comes back from `commit` means
/// nothing new became visible: the head is unchanged.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum StoreError {
    /// `expected_head` is not the current head; nothing was written.
    Conflict { current_head: Option<RevisionId> },
    /// Same idempotency key, different request; nothing was written.
    IdempotencyKeyReused,
    /// The request breaks a validation rule (the code names which).
    Invalid(&'static str),
    /// A size or count limit was hit (the code names which).
    TooLarge { limit: &'static str },
    /// Canonical JSON profile violation.
    Canon(CanonError),
    /// Stored data failed its integrity check; it is refused, never auto-repaired.
    Corrupt { what: &'static str },
    /// The named item does not exist.
    NotFound { what: &'static str },
    /// Another holder has the project's writer lock (only from `try_` operations).
    Busy,
    /// The project root already holds a project.
    AlreadyExists,
    /// An operating-system I/O failure during the named step.
    Io {
        step: &'static str,
        kind: io::ErrorKind,
    },
}

impl StoreError {
    /// Stable machine code.
    pub fn code(&self) -> &'static str {
        match self {
            StoreError::Conflict { .. } => "conflict",
            StoreError::IdempotencyKeyReused => "idempotency_key_reused_with_different_request",
            StoreError::Invalid(_) => "invalid",
            StoreError::TooLarge { .. } => "too_large",
            StoreError::Canon(e) => e.code(),
            StoreError::Corrupt { .. } => "corrupt",
            StoreError::NotFound { .. } => "not_found",
            StoreError::Busy => "busy",
            StoreError::AlreadyExists => "already_exists",
            StoreError::Io { .. } => "io",
        }
    }

    pub(crate) fn io(step: &'static str) -> impl FnOnce(io::Error) -> StoreError {
        move |e| StoreError::Io {
            step,
            kind: e.kind(),
        }
    }
}

impl fmt::Display for StoreError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            StoreError::Conflict { .. } => {
                f.write_str("conflict: the project changed since it was read")
            }
            StoreError::Invalid(what) => write!(f, "invalid: {what}"),
            StoreError::TooLarge { limit } => write!(f, "too_large: {limit}"),
            StoreError::Corrupt { what } => write!(f, "corrupt: {what}"),
            StoreError::NotFound { what } => write!(f, "not_found: {what}"),
            StoreError::Io { step, kind } => write!(f, "io: {step} ({kind})"),
            other => f.write_str(other.code()),
        }
    }
}

impl std::error::Error for StoreError {}

impl From<CanonError> for StoreError {
    fn from(e: CanonError) -> Self {
        StoreError::Canon(e)
    }
}
