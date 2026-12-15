//! Cross-platform atomic document & notes store (`pcalc-store`).
//!
//! Guarantees:
//! - Exclusive cross-process file lock on `docs.lock` around every mutating operation.
//! - Symlink and non-regular file refusal on read, write, and directory setup.
//! - Raw `schemaVersion`-first check: newer documents load read-only (`Status::Newer`),
//!   are never backed up, and are never cleared.
//! - Clock-setback-safe 3-backup pruning (FI-05): the backup just written is never pruned.
//! - Re-validating `clear()` (FI-13): refuses deletion with `StoreError::Recovered` if
//!   the stored file validates cleanly again, and verifies the written backup byte-for-byte
//!   before removing a corrupt file.
//! - Per-note files in `notes/<id>.json` with strict identifier validation.
#![forbid(unsafe_code)]

pub mod diagnostics;
pub mod docs;
pub mod fs;

pub use docs::{DocStore, LoadOutcome, Status, StoreError, BACKUPS_KEPT, LOCK_FILE};
