// Copyright 2026 Ahmed Emara
// SPDX-License-Identifier: Apache-2.0

//! Export failures. Codes are stable machine strings; messages are English developer text that
//! never contains user content, host paths or environment values. User-facing wording is chosen
//! by the host from the code, through its 12-locale catalog.

use core::fmt;

use crate::limits;
use crate::request::Format;

/// A limit that an export exceeded.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Limit {
    Rows,
    Columns,
    Cells,
    TextBytes,
    NumberBytes,
    TitleBytes,
    ColumnNameBytes,
    UnitBytes,
    ProvenanceBytes,
    Warnings,
    WarningBytes,
    OutputBytes,
    TableJsonBytes,
    RequestJsonBytes,
    Objects,
    DependencyEdges,
    Receipts,
    Methods,
    OpenGrants,
    GrantBytes,
}

impl Limit {
    /// Stable name of the limit.
    pub fn name(self) -> &'static str {
        match self {
            Limit::Rows => "rows",
            Limit::Columns => "columns",
            Limit::Cells => "cells",
            Limit::TextBytes => "text_bytes",
            Limit::NumberBytes => "number_bytes",
            Limit::TitleBytes => "title_bytes",
            Limit::ColumnNameBytes => "column_name_bytes",
            Limit::UnitBytes => "unit_bytes",
            Limit::ProvenanceBytes => "provenance_bytes",
            Limit::Warnings => "warnings",
            Limit::WarningBytes => "warning_bytes",
            Limit::OutputBytes => "output_bytes",
            Limit::TableJsonBytes => "table_json_bytes",
            Limit::RequestJsonBytes => "request_json_bytes",
            Limit::Objects => "objects",
            Limit::DependencyEdges => "dependency_edges",
            Limit::Receipts => "receipts",
            Limit::Methods => "methods",
            Limit::OpenGrants => "open_grants",
            Limit::GrantBytes => "grant_bytes",
        }
    }

    /// The numeric value of the limit.
    pub fn value(self) -> usize {
        match self {
            Limit::Rows => limits::MAX_ROWS,
            Limit::Columns => limits::MAX_COLUMNS,
            Limit::Cells => limits::MAX_CELLS,
            Limit::TextBytes => limits::MAX_TEXT_BYTES,
            Limit::NumberBytes => limits::MAX_NUMBER_BYTES,
            Limit::TitleBytes => limits::MAX_TITLE_BYTES,
            Limit::ColumnNameBytes => limits::MAX_COLUMN_NAME_BYTES,
            Limit::UnitBytes => limits::MAX_UNIT_BYTES,
            Limit::ProvenanceBytes => limits::MAX_PROVENANCE_BYTES,
            Limit::Warnings => limits::MAX_WARNINGS,
            Limit::WarningBytes => limits::MAX_WARNING_BYTES,
            Limit::OutputBytes | Limit::GrantBytes => limits::MAX_OUTPUT_BYTES,
            Limit::TableJsonBytes => limits::MAX_TABLE_JSON_BYTES,
            Limit::RequestJsonBytes => limits::MAX_REQUEST_JSON_BYTES,
            Limit::Objects => limits::MAX_OBJECTS,
            Limit::DependencyEdges => limits::MAX_DEPENDENCY_EDGES,
            Limit::Receipts => limits::MAX_RECEIPTS,
            Limit::Methods => limits::MAX_METHODS,
            Limit::OpenGrants => limits::MAX_OPEN_GRANTS,
        }
    }
}

/// Why an export (or a grant step) was refused.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ExportError {
    /// A request or table field is missing, malformed or not allowed. `field` is a path chosen
    /// by this crate (for example `rows[3][1]`), never user text.
    InvalidRequest { field: String, reason: &'static str },
    /// A limit was exceeded; the whole export was refused.
    TooLarge { limit: Limit },
    /// The format is designed but not built in this crate yet.
    FormatNotBuilt { format: Format },
    /// A file grant could not be issued, used or delivered.
    Grant { reason: &'static str },
    /// An invariant inside this crate failed. Should not happen; reported without detail.
    Internal { reason: &'static str },
}

impl ExportError {
    pub(crate) fn invalid(field: impl Into<String>, reason: &'static str) -> Self {
        ExportError::InvalidRequest {
            field: field.into(),
            reason,
        }
    }

    pub(crate) fn too_large(limit: Limit) -> Self {
        ExportError::TooLarge { limit }
    }

    pub(crate) fn internal(reason: &'static str) -> Self {
        ExportError::Internal { reason }
    }

    /// Stable machine code.
    pub fn code(&self) -> &'static str {
        match self {
            ExportError::InvalidRequest { .. } => "invalid_request",
            ExportError::TooLarge { .. } => "too_large",
            ExportError::FormatNotBuilt { .. } => "format_not_built",
            ExportError::Grant { .. } => "grant_refused",
            ExportError::Internal { .. } => "internal",
        }
    }

    /// The field or limit the error is about, when there is one.
    pub fn field(&self) -> Option<String> {
        match self {
            ExportError::InvalidRequest { field, .. } => Some(field.clone()),
            ExportError::TooLarge { limit } => Some(limit.name().to_string()),
            ExportError::FormatNotBuilt { .. } => Some("format".to_string()),
            ExportError::Grant { .. } | ExportError::Internal { .. } => None,
        }
    }

    /// Translation key for the message a person sees (`i18n/<locale>.json`). Request and table
    /// problems are the host's to fix, so they share one generic message; the `code`, `field`
    /// and `reason` stay available for logs.
    pub fn message_key(&self) -> &'static str {
        match self {
            ExportError::InvalidRequest { .. } => "export.error.invalidRequest",
            ExportError::Internal { .. } => "export.error.internal",
            ExportError::FormatNotBuilt { .. } => "export.error.formatNotBuilt",
            ExportError::TooLarge { limit } => match limit {
                Limit::Rows => "export.error.tooManyRows",
                Limit::Columns => "export.error.tooManyColumns",
                Limit::Cells => "export.error.tooManyCells",
                Limit::TextBytes => "export.error.textTooLong",
                Limit::OutputBytes | Limit::GrantBytes => "export.error.fileTooLarge",
                // Too many save dialogs open at once is the host's problem, not the export's size.
                Limit::OpenGrants => "export.error.internal",
                _ => "export.error.tooLarge",
            },
            ExportError::Grant { reason } => match crate::grant::SinkError::from_reason(reason) {
                Some(e) => e.message_key(),
                None => match *reason {
                    "needs_a_person_to_choose_the_destination" => "export.error.needsPerson",
                    "artifact_hash_mismatch"
                    | "artifact_differs_from_manifest"
                    | "manifest_text_differs_from_manifest"
                    | "manifest_digest_mismatch"
                    | "manifest_must_list_one_artifact" => "export.error.internal",
                    _ => "export.error.pickAgain",
                },
            },
        }
    }

    /// Values for the message's `{{placeholders}}`.
    pub fn message_params(&self) -> Vec<(&'static str, String)> {
        match self {
            ExportError::TooLarge { limit } => match limit {
                Limit::Rows | Limit::Columns | Limit::Cells => {
                    vec![("max", limit.value().to_string())]
                }
                Limit::OutputBytes | Limit::GrantBytes => {
                    vec![("maxMiB", (limit.value() / (1024 * 1024)).to_string())]
                }
                _ => Vec::new(),
            },
            _ => Vec::new(),
        }
    }

    /// The short reason string, where the variant has one.
    pub fn reason(&self) -> Option<&'static str> {
        match self {
            ExportError::InvalidRequest { reason, .. }
            | ExportError::Grant { reason }
            | ExportError::Internal { reason } => Some(reason),
            ExportError::TooLarge { .. } | ExportError::FormatNotBuilt { .. } => None,
        }
    }
}

impl fmt::Display for ExportError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            ExportError::InvalidRequest { field, reason } => {
                write!(f, "export refused: {field} is not valid ({reason})")
            }
            ExportError::TooLarge { limit } => write!(
                f,
                "export refused: over the {} limit of {}; nothing was written",
                limit.name(),
                limit.value()
            ),
            ExportError::FormatNotBuilt { format } => write!(
                f,
                "export refused: the {} format is designed but not built yet",
                format.as_str()
            ),
            ExportError::Grant { reason } => write!(f, "export refused: file grant {reason}"),
            ExportError::Internal { reason } => write!(f, "export failed: {reason}"),
        }
    }
}

impl std::error::Error for ExportError {}
