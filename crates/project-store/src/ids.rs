// Copyright 2026 Ahmed Emara
// SPDX-License-Identifier: Apache-2.0

//! Validated identifiers: content ids, object keys, project ids, idempotency keys.

use std::fmt;

use crate::canon::{hex, tagged_sha256_hex};
use crate::error::StoreError;

/// Longest object key, in bytes.
pub const MAX_KEY_BYTES: usize = 128;
/// Longest idempotency key, in bytes.
pub const MAX_IDEMPOTENCY_KEY_BYTES: usize = 128;
/// Longest project id, in bytes.
pub const MAX_PROJECT_ID_BYTES: usize = 64;

fn is_hex64(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

macro_rules! content_id {
    ($name:ident, $what:literal) => {
        /// Content address `"sha256:<64 lowercase hex>"`.
        #[derive(Debug, Clone, PartialEq, Eq, Hash, PartialOrd, Ord)]
        pub struct $name(String);

        impl $name {
            /// Parses and validates `"sha256:<64 lowercase hex>"`.
            pub fn parse(s: &str) -> Result<Self, StoreError> {
                match s.strip_prefix("sha256:") {
                    Some(h) if is_hex64(h) => Ok(Self(s.to_string())),
                    _ => Err(StoreError::Invalid($what)),
                }
            }

            pub(crate) fn from_hex(h: String) -> Self {
                Self(format!("sha256:{h}"))
            }

            /// The full `"sha256:<hex>"` text.
            pub fn as_str(&self) -> &str {
                &self.0
            }

            /// The 64-character hex part (used as the file stem).
            pub fn hex(&self) -> &str {
                &self.0[7..]
            }
        }

        impl fmt::Display for $name {
            fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
                f.write_str(&self.0)
            }
        }
    };
}

content_id!(RevisionId, "revision_id");
content_id!(ObjectId, "object_id");

/// Key of an object inside a revision, e.g. `note:1`, `list:3`, `legacy:settings`.
/// Charset `[A-Za-z0-9._:-]`, 1..=128 bytes.
#[derive(Debug, Clone, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct ObjectKey(String);

impl ObjectKey {
    pub fn new(s: impl Into<String>) -> Result<Self, StoreError> {
        let s = s.into();
        let ok = !s.is_empty()
            && s.len() <= MAX_KEY_BYTES
            && s.bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b':' | b'-'));
        if ok {
            Ok(Self(s))
        } else {
            Err(StoreError::Invalid("object_key"))
        }
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }
}

impl fmt::Display for ObjectKey {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

fn simple_token(s: &str, max: usize) -> bool {
    !s.is_empty()
        && s.len() <= max
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
}

/// Project identifier, charset `[A-Za-z0-9._-]`, 1..=64 bytes.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct ProjectId(String);

impl ProjectId {
    pub fn new(s: impl Into<String>) -> Result<Self, StoreError> {
        let s = s.into();
        if simple_token(&s, MAX_PROJECT_ID_BYTES) {
            Ok(Self(s))
        } else {
            Err(StoreError::Invalid("project_id"))
        }
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }
}

/// Client-chosen idempotency key, charset `[A-Za-z0-9._-]`, 1..=128 bytes.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct IdempotencyKey(String);

impl IdempotencyKey {
    pub fn new(s: impl Into<String>) -> Result<Self, StoreError> {
        let s = s.into();
        if simple_token(&s, MAX_IDEMPOTENCY_KEY_BYTES) {
            Ok(Self(s))
        } else {
            Err(StoreError::Invalid("idempotency_key"))
        }
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }

    /// File stem for the idempotency record of `(scope, key)`.
    pub(crate) fn record_stem(&self, scope: &ProjectId) -> String {
        let mut material = Vec::new();
        material.extend_from_slice(scope.as_str().as_bytes());
        material.push(0);
        material.extend_from_slice(self.0.as_bytes());
        tagged_sha256_hex("agy.idempotency.v1", &material)
    }
}

/// Lowercase hex of `bytes` (re-exported for callers building ids).
pub fn to_hex(bytes: &[u8]) -> String {
    hex(bytes)
}
