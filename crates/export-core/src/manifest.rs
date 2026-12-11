// Copyright 2026 Ahmed Emara
// SPDX-License-Identifier: Apache-2.0

//! Export manifest (`schema/export_manifest.schema.json`, 0.2-draft).
//!
//! The manifest says what the file is and how far it can be trusted (rev02 Standards section 6,
//! A4-061): which revision and scope it came from, the receipts, methods, precision tier and
//! evidence status of the results, the precision policy, every column's unit, the warnings,
//! how many cells are approximate or failed, every lossy conversion the format forced, and for
//! the artifact its path, SHA-256, size, media type and fidelity.
//!
//! The artifact `sha256` is the plain SHA-256 of the file, so anyone can check it with a
//! standard tool. The manifest's own digest uses the AGY content-address form
//! `SHA-256("agy.manifest.v1" || 0x00 || canonical bytes)`, the same form the V4-03 store uses.

use crate::canon::Json;
use crate::error::ExportError;
use crate::model::{Column, KindCounts};
use crate::request::{CsvLocale, CsvMode, ExportRequest, Format, SCHEMA_VERSION};
use crate::scope::Scope;
use crate::{sha256_hex, Provenance, GENERATOR_NAME, GENERATOR_VERSION};

/// Bundle format name required by the schema.
pub const BUNDLE_FORMAT: &str = "agy-project-bundle";

/// Domain tag of the manifest digest.
pub const MANIFEST_TAG: &str = "agy.manifest.v1";

/// How every built format writes numbers: the decimal digits exactly as the calculation produced
/// them, never rounded and never passed through binary floating point.
pub const PRECISION_POLICY: &str = "exact_decimal_text";

/// How faithfully an artifact carries the source values.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Fidelity {
    /// Every value, kind, label and unit can be read back exactly.
    Lossless,
    /// Every value is exact text, but the format lost something it cannot express (listed in
    /// `lossyConversions`), such as approximation labels or the difference between a number and
    /// text that looks like one.
    ExactTextWithMarkedApproximations,
    /// Made for people to read or print; not meant to be read back by software.
    PresentationOnly,
}

impl Fidelity {
    /// Schema name.
    pub fn as_str(self) -> &'static str {
        match self {
            Fidelity::Lossless => "lossless",
            Fidelity::ExactTextWithMarkedApproximations => "exact_text_with_marked_approximations",
            Fidelity::PresentationOnly => "presentation_only",
        }
    }
}

/// Something the format could not carry, and how many times it happened.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct LossyConversion {
    pub code: &'static str,
    pub count: usize,
}

/// One produced file.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Artifact {
    /// Bundle-relative path. Built only from fixed words and the format, never from user text.
    pub path: String,
    pub media_type: &'static str,
    pub bytes: Vec<u8>,
    /// Lower-case hex SHA-256 of `bytes`.
    pub sha256: String,
    pub fidelity: Fidelity,
}

impl Artifact {
    pub(crate) fn new(
        path: String,
        format: Format,
        bytes: Vec<u8>,
        fidelity: Fidelity,
    ) -> Artifact {
        Artifact {
            path,
            media_type: format.media_type(),
            sha256: sha256_hex(&bytes),
            bytes,
            fidelity,
        }
    }

    /// True when `sha256` matches `bytes` (for checking a file read back from disk).
    pub fn verify(&self, bytes: &[u8]) -> bool {
        bytes.len() == self.bytes.len() && sha256_hex(bytes) == self.sha256
    }
}

/// One manifest entry.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ManifestArtifact {
    pub path: String,
    pub sha256: String,
    pub bytes: usize,
    pub media_type: String,
    pub fidelity: Fidelity,
}

/// CSV settings, recorded so a reader knows how to parse the file and whether it is safe to
/// open in a spreadsheet.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CsvSettings {
    pub mode: CsvMode,
    pub locale: CsvLocale,
}

/// The manifest.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Manifest {
    pub project_id: String,
    pub source_revision: String,
    pub format: Format,
    pub scope: Scope,
    pub provenance: Provenance,
    pub columns: Vec<Column>,
    pub cell_counts: KindCounts,
    pub warnings: Vec<String>,
    pub csv: Option<CsvSettings>,
    pub lossy_conversions: Vec<LossyConversion>,
    pub artifacts: Vec<ManifestArtifact>,
    pub notes: Vec<Note>,
}

pub(crate) struct ManifestParts {
    pub columns: Vec<Column>,
    pub cell_counts: KindCounts,
    pub warnings: Vec<String>,
    pub csv: Option<CsvSettings>,
    pub lossy_conversions: Vec<LossyConversion>,
    pub notes: Vec<Note>,
}

/// A plain-language note about the file. `key` and `params` let the host show it in the
/// person's language (`i18n/<locale>.json`, `{{name}}` placeholders); `text` is the English
/// wording, kept so the manifest also reads on its own.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Note {
    pub key: &'static str,
    pub params: Vec<(&'static str, String)>,
    pub text: String,
}

impl Note {
    pub(crate) fn plain(key: &'static str, text: &str) -> Note {
        Note {
            key,
            params: Vec::new(),
            text: text.to_string(),
        }
    }
}

impl Manifest {
    pub(crate) fn for_artifact(
        req: &ExportRequest,
        a: &Artifact,
        parts: ManifestParts,
    ) -> Manifest {
        Manifest {
            project_id: req.project_id().to_string(),
            source_revision: req.revision().to_string(),
            format: req.format(),
            scope: req.scope().clone(),
            provenance: req.provenance().clone(),
            columns: parts.columns,
            cell_counts: parts.cell_counts,
            warnings: parts.warnings,
            csv: parts.csv,
            lossy_conversions: parts.lossy_conversions,
            artifacts: vec![ManifestArtifact {
                path: a.path.clone(),
                sha256: a.sha256.clone(),
                bytes: a.bytes.len(),
                media_type: a.media_type.to_string(),
                fidelity: a.fidelity,
            }],
            notes: parts.notes,
        }
    }

    /// Schema-shaped JSON value.
    pub fn to_json(&self) -> Result<Json, ExportError> {
        let strs = |v: &[String]| Json::Array(v.iter().map(|s| Json::str(s)).collect());
        let mut artifacts = Vec::with_capacity(self.artifacts.len());
        for a in &self.artifacts {
            artifacts.push(Json::object([
                ("path", Json::str(&a.path)),
                ("sha256", Json::str(&a.sha256)),
                ("bytes", Json::int(a.bytes)?),
                ("mediaType", Json::str(&a.media_type)),
                ("fidelity", Json::str(a.fidelity.as_str())),
            ]));
        }
        let columns = Json::Array(
            self.columns
                .iter()
                .map(|c| {
                    Json::object([
                        ("name", Json::str(c.name())),
                        ("unit", c.unit().map(Json::str).unwrap_or(Json::Null)),
                    ])
                })
                .collect(),
        );
        let k = self.cell_counts;
        let cell_counts = Json::object([
            ("number", Json::int(k.number)?),
            ("exact", Json::int(k.exact)?),
            ("text", Json::int(k.text)?),
            ("null", Json::int(k.null)?),
            ("approximate", Json::int(k.approximate)?),
            ("failed", Json::int(k.failed)?),
        ]);
        let mut lossy = Vec::with_capacity(self.lossy_conversions.len());
        for l in &self.lossy_conversions {
            lossy.push(Json::object([
                ("code", Json::str(l.code)),
                ("count", Json::int(l.count)?),
            ]));
        }
        let p = &self.provenance;
        let provenance = Json::object([
            ("receiptIds", strs(p.receipt_ids())),
            (
                "methods",
                Json::Array(
                    p.methods()
                        .iter()
                        .map(|m| {
                            Json::object([
                                ("id", Json::str(&m.id)),
                                ("version", Json::str(&m.version)),
                            ])
                        })
                        .collect(),
                ),
            ),
            ("precisionTier", Json::str(p.precision_tier())),
            ("evidenceStatus", Json::str(p.evidence_status().as_str())),
        ]);
        let scope = Json::object([
            ("kind", Json::str(self.scope.kind().as_str())),
            ("objects", strs(self.scope.objects())),
            ("dependencies", strs(self.scope.dependencies())),
        ]);
        let mut members = vec![
            ("schemaVersion".to_string(), Json::str(SCHEMA_VERSION)),
            ("bundleFormat".to_string(), Json::str(BUNDLE_FORMAT)),
            (
                "generator".to_string(),
                Json::object([
                    ("name", Json::str(GENERATOR_NAME)),
                    ("version", Json::str(GENERATOR_VERSION)),
                ]),
            ),
            ("projectId".to_string(), Json::str(&self.project_id)),
            (
                "sourceRevision".to_string(),
                Json::str(&self.source_revision),
            ),
            ("format".to_string(), Json::str(self.format.as_str())),
            ("scope".to_string(), scope),
            ("provenance".to_string(), provenance),
            ("precisionPolicy".to_string(), Json::str(PRECISION_POLICY)),
            ("columns".to_string(), columns),
            ("cellCounts".to_string(), cell_counts),
            ("warnings".to_string(), strs(&self.warnings)),
            ("lossyConversions".to_string(), Json::Array(lossy)),
            ("artifacts".to_string(), Json::Array(artifacts)),
            (
                "notes".to_string(),
                Json::Array(
                    self.notes
                        .iter()
                        .map(|n| {
                            Json::object([
                                ("key", Json::str(n.key)),
                                (
                                    "params",
                                    Json::Object(
                                        n.params
                                            .iter()
                                            .map(|(k, v)| (k.to_string(), Json::str(v)))
                                            .collect(),
                                    ),
                                ),
                                ("text", Json::str(&n.text)),
                            ])
                        })
                        .collect(),
                ),
            ),
        ];
        if let Some(csv) = self.csv {
            members.push((
                "csv".to_string(),
                Json::object([
                    ("mode", Json::str(csv.mode.as_str())),
                    (
                        "separator",
                        Json::str(match csv.locale {
                            CsvLocale::Canonical => ",",
                            CsvLocale::Locale => ";",
                        }),
                    ),
                    (
                        "decimalMark",
                        Json::str(match csv.locale {
                            CsvLocale::Canonical => ".",
                            CsvLocale::Locale => ",",
                        }),
                    ),
                    (
                        "spreadsheetSafe",
                        Json::Bool(csv.mode == CsvMode::SpreadsheetSafe),
                    ),
                ]),
            ));
        }
        Ok(Json::Object(members))
    }
}

/// `SHA-256(tag || 0x00 || bytes)` as lower-case hex: the AGY content-address form.
pub fn tagged_sha256_hex(tag: &str, bytes: &[u8]) -> String {
    let mut buf = Vec::with_capacity(tag.len() + 1 + bytes.len());
    buf.extend_from_slice(tag.as_bytes());
    buf.push(0);
    buf.extend_from_slice(bytes);
    sha256_hex(&buf)
}
