// Copyright 2026 Ahmed Emara
// SPDX-License-Identifier: Apache-2.0

//! AGY Export Center core (V4-08).
//!
//! Turns a typed table (numbers as exact decimal strings, exact expressions, text, nulls,
//! labelled approximations and labelled failures) into one export file plus a manifest that
//! records where the data came from, how far it can be trusted, what the format could not carry,
//! and the file's SHA-256, size, media type and fidelity.
//!
//! Built formats: CSV, TSV, JSON, JSONL, Markdown and LaTeX. PNG, SVG, PDF, XLSX and the native
//! bundle are refused with `format_not_built`; their rules live in [`presentation`] and in the
//! crate README so a later lane can build them against the same model.
//!
//! Invariants:
//! - `#![forbid(unsafe_code)]`, no network, no clock, no locale, no randomness. The core does no
//!   I/O; the optional [`fs_sink`] (desktop builds only, never WebAssembly) is the one place that
//!   touches the file system, and only inside a folder a person granted.
//! - Cells are typed before escaping; escaping is a property of the writer, never of the value.
//! - Every limit refuses the whole export; nothing is ever silently truncated.
//! - The crate never sees a file path. Writing goes through a single-use [`grant::GrantLedger`]
//!   grant that the host issues after a person picks a destination.
//! - Error messages never contain user text, host paths or environment values.
#![forbid(unsafe_code)]
#![cfg_attr(
    not(test),
    deny(
        clippy::unwrap_used,
        clippy::expect_used,
        clippy::panic,
        clippy::unreachable,
        clippy::todo,
        clippy::unimplemented
    )
)]

pub mod canon;
pub mod decimal;
pub mod error;
pub mod escape;
#[cfg(not(target_arch = "wasm32"))]
pub mod fs_sink;
pub mod grant;
pub mod limits;
pub mod manifest;
pub mod messages;
pub mod model;
mod parse;
pub mod presentation;
pub mod request;
pub mod scope;
mod writers;

pub use decimal::Decimal;
pub use error::{ExportError, Limit};
pub use manifest::{
    tagged_sha256_hex, Artifact, Fidelity, LossyConversion, Manifest, Note, MANIFEST_TAG,
};
pub use model::{Cell, Column, ExportTable, KindCounts};
pub use request::{
    CsvLocale, CsvMode, EvidenceStatus, ExportOptions, ExportRequest, Format, MethodRef, PageSize,
    Provenance,
};
pub use scope::{GraphNode, Scope, ScopeKind};

use canon::Json;
use sha2::{Digest, Sha256};

/// Generator name written into every manifest.
pub const GENERATOR_NAME: &str = "agy-export-core";
/// Generator version written into every manifest.
pub const GENERATOR_VERSION: &str = env!("CARGO_PKG_VERSION");

/// One finished export: the artifact bytes and the manifest that describes them.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ExportOutcome {
    /// The single file produced by this export.
    pub artifact: Artifact,
    /// The manifest as a typed value.
    pub manifest: Manifest,
    /// The manifest serialized in the AGY canonical JSON profile (RFC 8785, no floats).
    pub manifest_json: String,
    /// The manifest's content address: lower-case hex of
    /// `SHA-256("agy.manifest.v1" || 0x00 || manifest_json)`.
    pub manifest_digest: String,
}

/// Export `table` as described by `request`.
///
/// The caller is responsible for loading `table` from the project revision that
/// `request.revision` names; the manifest records that revision as its source.
pub fn export(request: &ExportRequest, table: &ExportTable) -> Result<ExportOutcome, ExportError> {
    let written = writers::write(request, table)?;
    let artifact = Artifact::new(
        written.path,
        request.format(),
        written.bytes,
        written.fidelity,
    );
    let manifest = Manifest::for_artifact(request, &artifact, written.parts);
    let manifest_json = manifest.to_json()?.to_canonical_string()?;
    let manifest_digest = tagged_sha256_hex(MANIFEST_TAG, manifest_json.as_bytes());
    Ok(ExportOutcome {
        artifact,
        manifest,
        manifest_json,
        manifest_digest,
    })
}

/// JSON entry point in the `pcalc-api` envelope style, for later wiring into the unified API.
///
/// Both inputs are size-checked before parsing. Success:
/// `{"ok":"true","result":{"artifact":{...,"text":"..."},"manifest":{...},"manifestDigest":"..."}}`.
/// Failure: `{"ok":"false","error":{"code":"...","field":null|"...","message":"..."}}`.
pub fn export_json(request_json: &str, table_json: &str) -> String {
    let outcome = ExportRequest::from_json(request_json)
        .and_then(|req| ExportTable::from_json(table_json).map(|t| (req, t)))
        .and_then(|(req, table)| export(&req, &table));
    let envelope = match outcome {
        Ok(out) => success_envelope(&out),
        Err(e) => Ok(error_envelope(&e)),
    };
    match envelope.and_then(|j| j.to_canonical_string()) {
        Ok(s) => s,
        // Only reachable if a manifest held an out-of-profile integer (> 2^53 - 1 bytes),
        // which the output cap already prevents. Kept as a fixed, content-free fallback.
        Err(_) => String::from(
            "{\"error\":{\"code\":\"internal\",\"field\":null,\"message\":\"export failed\"},\"ok\":\"false\"}",
        ),
    }
}

fn success_envelope(out: &ExportOutcome) -> Result<Json, ExportError> {
    let text = String::from_utf8(out.artifact.bytes.clone())
        .map_err(|_| ExportError::internal("artifact_not_utf8"))?;
    let artifact = Json::object([
        ("path", Json::str(&out.artifact.path)),
        ("mediaType", Json::str(out.artifact.media_type)),
        ("bytes", Json::int(out.artifact.bytes.len())?),
        ("sha256", Json::str(&out.artifact.sha256)),
        ("fidelity", Json::str(out.artifact.fidelity.as_str())),
        ("text", Json::String(text)),
    ]);
    let result = Json::object([
        ("artifact", artifact),
        ("manifest", out.manifest.to_json()?),
        ("manifestDigest", Json::str(&out.manifest_digest)),
    ]);
    Ok(Json::object([
        ("ok", Json::str("true")),
        ("result", result),
    ]))
}

fn error_envelope(e: &ExportError) -> Json {
    let field = match e.field() {
        Some(f) => Json::String(f),
        None => Json::Null,
    };
    Json::object([
        ("ok", Json::str("false")),
        (
            "error",
            Json::object([
                ("code", Json::str(e.code())),
                ("field", field),
                ("message", Json::String(e.to_string())),
            ]),
        ),
    ])
}

/// Lower-case hex SHA-256 of `bytes`.
pub fn sha256_hex(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    let mut out = String::with_capacity(64);
    for b in digest.iter() {
        out.push(hex_digit(b >> 4));
        out.push(hex_digit(b & 0x0f));
    }
    out
}

fn hex_digit(n: u8) -> char {
    match n {
        0..=9 => char::from(b'0' + n),
        _ => char::from(b'a' + (n - 10)),
    }
}
