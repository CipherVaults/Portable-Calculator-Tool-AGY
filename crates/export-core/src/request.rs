// Copyright 2026 Ahmed Emara
// SPDX-License-Identifier: Apache-2.0

//! The export request (`schema/export_request.schema.json`, 0.2-draft).
//!
//! The request names *what* to export: project, source revision, scope (with the dependency
//! graph needed to close it), format, options, and the assurance provenance that must travel
//! with the result (receipts, methods, precision tier, evidence status). It never names a file
//! path: where the bytes go is decided by a [`crate::grant`] grant that the host issues after a
//! person picks a destination.

use serde::Deserialize;

use crate::error::{ExportError, Limit};
use crate::limits;
use crate::model::is_code;
use crate::scope::{GraphNode, Scope, ScopeKind};

/// Schema version this crate accepts and writes (0.1-draft from the Track B design is
/// superseded: it had no scope, provenance or CSV mode).
pub const SCHEMA_VERSION: &str = "0.2-draft";

/// Every format named by the schema.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub enum Format {
    Pdf,
    Png,
    Svg,
    Csv,
    Tsv,
    Xlsx,
    Json,
    Jsonl,
    Latex,
    Markdown,
    Bundle,
}

impl Format {
    /// All formats, in schema order.
    pub const ALL: [Format; 11] = [
        Format::Pdf,
        Format::Png,
        Format::Svg,
        Format::Csv,
        Format::Tsv,
        Format::Xlsx,
        Format::Json,
        Format::Jsonl,
        Format::Latex,
        Format::Markdown,
        Format::Bundle,
    ];

    /// The schema's name for the format.
    pub fn as_str(self) -> &'static str {
        match self {
            Format::Pdf => "pdf",
            Format::Png => "png",
            Format::Svg => "svg",
            Format::Csv => "csv",
            Format::Tsv => "tsv",
            Format::Xlsx => "xlsx",
            Format::Json => "json",
            Format::Jsonl => "jsonl",
            Format::Latex => "latex",
            Format::Markdown => "markdown",
            Format::Bundle => "bundle",
        }
    }

    /// Parse the schema's name.
    pub fn parse(s: &str) -> Option<Format> {
        Format::ALL.into_iter().find(|f| f.as_str() == s)
    }

    /// True for the formats this crate writes today.
    pub fn is_built(self) -> bool {
        matches!(
            self,
            Format::Csv
                | Format::Tsv
                | Format::Json
                | Format::Jsonl
                | Format::Latex
                | Format::Markdown
        )
    }

    /// File extension for the artifact name.
    pub fn extension(self) -> &'static str {
        match self {
            Format::Latex => "tex",
            Format::Markdown => "md",
            Format::Bundle => "zip",
            other => other.as_str(),
        }
    }

    /// Media type recorded in the manifest.
    pub fn media_type(self) -> &'static str {
        match self {
            Format::Pdf => "application/pdf",
            Format::Png => "image/png",
            Format::Svg => "image/svg+xml",
            Format::Csv => "text/csv; charset=utf-8; header=present",
            Format::Tsv => "text/tab-separated-values; charset=utf-8",
            Format::Xlsx => "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            Format::Json => "application/json",
            Format::Jsonl => "application/jsonl",
            Format::Latex => "application/x-latex; charset=utf-8",
            Format::Markdown => "text/markdown; charset=utf-8; variant=GFM",
            Format::Bundle => "application/zip",
        }
    }
}

/// CSV number and separator convention.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum CsvLocale {
    /// `,` between fields and `.` as decimal mark, whatever the person's language.
    #[default]
    Canonical,
    /// `;` between fields and `,` as decimal mark, for spreadsheets set to a decimal-comma
    /// language. The host sends this only when the person's own number format uses a comma.
    Locale,
}

/// What a CSV export is for (A4-043).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum CsvMode {
    /// Safe to open in a spreadsheet: text that starts like a formula gets a leading `'`.
    #[default]
    SpreadsheetSafe,
    /// Exact canonical data for software: every text byte as stored, no `'` added. Not safe to
    /// open in a spreadsheet; the artifact name and manifest say so.
    ExactData,
}

impl CsvMode {
    /// Wire name.
    pub fn as_str(self) -> &'static str {
        match self {
            CsvMode::SpreadsheetSafe => "spreadsheet_safe",
            CsvMode::ExactData => "exact_data",
        }
    }
}

/// The assurance status of the exported results, as their receipts state it (Standards
/// section 6). Recorded, never upgraded: missing information is `Unknown`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum EvidenceStatus {
    Exact,
    ExactWithinSupportedDomain,
    Approximate,
    Checked,
    Bounded,
    Inconclusive,
    Failed,
    /// Results with different statuses.
    Mixed,
    #[default]
    Unknown,
}

impl EvidenceStatus {
    const ALL: [EvidenceStatus; 9] = [
        EvidenceStatus::Exact,
        EvidenceStatus::ExactWithinSupportedDomain,
        EvidenceStatus::Approximate,
        EvidenceStatus::Checked,
        EvidenceStatus::Bounded,
        EvidenceStatus::Inconclusive,
        EvidenceStatus::Failed,
        EvidenceStatus::Mixed,
        EvidenceStatus::Unknown,
    ];

    /// Wire name.
    pub fn as_str(self) -> &'static str {
        match self {
            EvidenceStatus::Exact => "exact",
            EvidenceStatus::ExactWithinSupportedDomain => "exact_within_supported_domain",
            EvidenceStatus::Approximate => "approximate",
            EvidenceStatus::Checked => "checked",
            EvidenceStatus::Bounded => "bounded",
            EvidenceStatus::Inconclusive => "inconclusive",
            EvidenceStatus::Failed => "failed",
            EvidenceStatus::Mixed => "mixed",
            EvidenceStatus::Unknown => "unknown",
        }
    }

    /// Parse the wire name.
    pub fn parse(s: &str) -> Option<EvidenceStatus> {
        EvidenceStatus::ALL.into_iter().find(|e| e.as_str() == s)
    }
}

/// A method descriptor reference (V4-02 method registry id and its version).
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord)]
pub struct MethodRef {
    pub id: String,
    pub version: String,
}

/// Assurance provenance carried from the receipts into the manifest. Every field defaults to
/// "nothing known" and is recorded as such; the export never invents a stronger claim.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct Provenance {
    receipt_ids: Vec<String>,
    methods: Vec<MethodRef>,
    precision_tier: Option<String>,
    evidence_status: EvidenceStatus,
}

impl Provenance {
    /// Validate and build. Receipt ids and methods are sorted and must be unique.
    pub fn new(
        receipt_ids: Vec<String>,
        methods: Vec<MethodRef>,
        precision_tier: Option<String>,
        evidence_status: EvidenceStatus,
    ) -> Result<Provenance, ExportError> {
        if receipt_ids.len() > limits::MAX_RECEIPTS {
            return Err(ExportError::too_large(Limit::Receipts));
        }
        if methods.len() > limits::MAX_METHODS {
            return Err(ExportError::too_large(Limit::Methods));
        }
        let mut receipt_ids = receipt_ids;
        for (i, r) in receipt_ids.iter().enumerate() {
            if !is_id(r) {
                return Err(ExportError::invalid(
                    format!("provenance.receiptIds[{i}]"),
                    "bad_id",
                ));
            }
        }
        receipt_ids.sort();
        if receipt_ids.windows(2).any(|w| w[0] == w[1]) {
            return Err(ExportError::invalid(
                "provenance.receiptIds",
                "duplicate_id",
            ));
        }
        let mut methods = methods;
        for (i, m) in methods.iter().enumerate() {
            if !is_id(&m.id) || !is_version(&m.version) {
                return Err(ExportError::invalid(
                    format!("provenance.methods[{i}]"),
                    "bad_method_ref",
                ));
            }
        }
        methods.sort();
        if methods.windows(2).any(|w| w[0] == w[1]) {
            return Err(ExportError::invalid(
                "provenance.methods",
                "duplicate_method",
            ));
        }
        if let Some(t) = &precision_tier {
            if !is_code(t) {
                return Err(ExportError::invalid(
                    "provenance.precisionTier",
                    "must_be_a_code",
                ));
            }
        }
        Ok(Provenance {
            receipt_ids,
            methods,
            precision_tier,
            evidence_status,
        })
    }

    /// Receipt ids, sorted.
    pub fn receipt_ids(&self) -> &[String] {
        &self.receipt_ids
    }

    /// Method descriptors, sorted.
    pub fn methods(&self) -> &[MethodRef] {
        &self.methods
    }

    /// Precision tier as a code, or `unknown`.
    pub fn precision_tier(&self) -> &str {
        self.precision_tier.as_deref().unwrap_or("unknown")
    }

    /// Evidence status.
    pub fn evidence_status(&self) -> EvidenceStatus {
        self.evidence_status
    }
}

/// PDF page size.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PageSize {
    A4,
    Letter,
}

/// Format options. Each is refused when the chosen format does not use it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct ExportOptions {
    pub csv_locale: Option<CsvLocale>,
    pub csv_mode: Option<CsvMode>,
    pub include_approx_column: Option<bool>,
    pub page_size: Option<PageSize>,
}

/// A validated export request.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ExportRequest {
    project_id: String,
    revision: String,
    scope: Scope,
    format: Format,
    options: ExportOptions,
    provenance: Provenance,
}

impl ExportRequest {
    /// Build and validate a request with no provenance (recorded as `unknown`).
    pub fn new(
        project_id: &str,
        revision: &str,
        scope: Scope,
        format: Format,
        options: ExportOptions,
    ) -> Result<ExportRequest, ExportError> {
        if !is_id(project_id) {
            return Err(ExportError::invalid("projectId", "bad_id"));
        }
        if !is_revision(revision) {
            return Err(ExportError::invalid("revision", "bad_revision_id"));
        }
        if options.csv_locale.is_some() && format != Format::Csv {
            return Err(ExportError::invalid(
                "options.csvLocale",
                "option_not_used_by_format",
            ));
        }
        if options.csv_mode.is_some() && format != Format::Csv {
            return Err(ExportError::invalid(
                "options.csvMode",
                "option_not_used_by_format",
            ));
        }
        if options.csv_mode == Some(CsvMode::ExactData)
            && options.csv_locale == Some(CsvLocale::Locale)
        {
            return Err(ExportError::invalid(
                "options.csvLocale",
                "exact_data_is_canonical_only",
            ));
        }
        if options.include_approx_column.is_some() && format != Format::Xlsx {
            return Err(ExportError::invalid(
                "options.includeApproxColumn",
                "option_not_used_by_format",
            ));
        }
        if options.page_size.is_some() && format != Format::Pdf {
            return Err(ExportError::invalid(
                "options.pageSize",
                "option_not_used_by_format",
            ));
        }
        Ok(ExportRequest {
            project_id: project_id.to_string(),
            revision: revision.to_string(),
            scope,
            format,
            options,
            provenance: Provenance::default(),
        })
    }

    /// Attach the assurance provenance from the results' receipts.
    pub fn with_provenance(mut self, provenance: Provenance) -> ExportRequest {
        self.provenance = provenance;
        self
    }

    /// Parse and validate the wire shape. The byte cap is checked before parsing.
    pub fn from_json(json: &str) -> Result<ExportRequest, ExportError> {
        if json.len() > limits::MAX_REQUEST_JSON_BYTES {
            return Err(ExportError::too_large(Limit::RequestJsonBytes));
        }
        let raw: RawRequest = serde_json::from_str(json)
            .map_err(|_| ExportError::invalid("request", "malformed_or_unexpected_json"))?;
        if raw.schema_version != SCHEMA_VERSION {
            return Err(ExportError::invalid(
                "schemaVersion",
                "unsupported_schema_version",
            ));
        }
        let format = Format::parse(&raw.format)
            .ok_or_else(|| ExportError::invalid("format", "unknown_format"))?;
        let mut options = ExportOptions::default();
        if let Some(o) = raw.options {
            options.csv_locale = match o.csv_locale.as_deref() {
                None => None,
                Some("canonical") => Some(CsvLocale::Canonical),
                Some("locale") => Some(CsvLocale::Locale),
                Some(_) => return Err(ExportError::invalid("options.csvLocale", "unknown_value")),
            };
            options.csv_mode = match o.csv_mode.as_deref() {
                None => None,
                Some("spreadsheet_safe") => Some(CsvMode::SpreadsheetSafe),
                Some("exact_data") => Some(CsvMode::ExactData),
                Some(_) => return Err(ExportError::invalid("options.csvMode", "unknown_value")),
            };
            options.include_approx_column = o.include_approx_column;
            options.page_size = match o.page_size.as_deref() {
                None => None,
                Some("A4") => Some(PageSize::A4),
                Some("Letter") => Some(PageSize::Letter),
                Some(_) => return Err(ExportError::invalid("options.pageSize", "unknown_value")),
            };
        }
        let kind = ScopeKind::parse(&raw.scope.kind)
            .ok_or_else(|| ExportError::invalid("scope.kind", "unknown_value"))?;
        let graph: Vec<GraphNode> = raw
            .scope
            .graph
            .unwrap_or_default()
            .into_iter()
            .map(|n| GraphNode {
                id: n.id,
                depends_on: n.depends_on,
            })
            .collect();
        let scope = Scope::close(kind, raw.scope.objects.unwrap_or_default(), &graph)?;
        let provenance = match raw.provenance {
            None => Provenance::default(),
            Some(p) => {
                let status = match p.evidence_status.as_deref() {
                    None => EvidenceStatus::Unknown,
                    Some(s) => EvidenceStatus::parse(s).ok_or_else(|| {
                        ExportError::invalid("provenance.evidenceStatus", "unknown_value")
                    })?,
                };
                Provenance::new(
                    p.receipt_ids.unwrap_or_default(),
                    p.methods
                        .unwrap_or_default()
                        .into_iter()
                        .map(|m| MethodRef {
                            id: m.id,
                            version: m.version,
                        })
                        .collect(),
                    p.precision_tier,
                    status,
                )?
            }
        };
        Ok(
            ExportRequest::new(&raw.project_id, &raw.revision, scope, format, options)?
                .with_provenance(provenance),
        )
    }

    /// Project id.
    pub fn project_id(&self) -> &str {
        &self.project_id
    }

    /// Source revision id (`sha256:` + 64 hex).
    pub fn revision(&self) -> &str {
        &self.revision
    }

    /// The closed scope.
    pub fn scope(&self) -> &Scope {
        &self.scope
    }

    /// Assurance provenance.
    pub fn provenance(&self) -> &Provenance {
        &self.provenance
    }

    /// Requested format.
    pub fn format(&self) -> Format {
        self.format
    }

    /// Options.
    pub fn options(&self) -> ExportOptions {
        self.options
    }
}

/// `^[A-Za-z0-9._+-]{1,64}$`
fn is_version(s: &str) -> bool {
    (1..=64).contains(&s.len())
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'+' | b'-'))
}

/// `^[A-Za-z0-9._:-]{1,128}$`
pub(crate) fn is_id(s: &str) -> bool {
    (1..=128).contains(&s.len())
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b':' | b'-'))
}

/// `^sha256:[0-9a-f]{64}$`
fn is_revision(s: &str) -> bool {
    match s.strip_prefix("sha256:") {
        Some(hex) => {
            hex.len() == 64
                && hex
                    .bytes()
                    .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
        }
        None => false,
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct RawRequest {
    schema_version: String,
    project_id: String,
    revision: String,
    scope: RawScope,
    format: String,
    #[serde(default)]
    options: Option<RawOptions>,
    #[serde(default)]
    provenance: Option<RawProvenance>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct RawScope {
    kind: String,
    #[serde(default)]
    objects: Option<Vec<String>>,
    #[serde(default)]
    graph: Option<Vec<RawNode>>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct RawNode {
    id: String,
    depends_on: Vec<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct RawOptions {
    #[serde(default)]
    csv_locale: Option<String>,
    #[serde(default)]
    csv_mode: Option<String>,
    #[serde(default)]
    include_approx_column: Option<bool>,
    #[serde(default)]
    page_size: Option<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct RawProvenance {
    #[serde(default)]
    receipt_ids: Option<Vec<String>>,
    #[serde(default)]
    methods: Option<Vec<RawMethod>>,
    #[serde(default)]
    precision_tier: Option<String>,
    #[serde(default)]
    evidence_status: Option<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct RawMethod {
    id: String,
    version: String,
}
