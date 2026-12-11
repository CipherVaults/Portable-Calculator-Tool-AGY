// Copyright 2026 Ahmed Emara
// SPDX-License-Identifier: Apache-2.0

//! Translation keys for everything a person can read about an export.
//!
//! The exported data itself is locale-neutral (decimal points, codes, ISO forms) except where a
//! person asked for locale CSV. What a person reads around it (errors, notes in the manifest,
//! what a format loses, fidelity and CSV mode labels) is identified by a stable key. The texts
//! for all 12 app languages are in `i18n/<locale>.json` in this crate, flat keys with
//! `{{name}}` placeholders, the same shape as `web/i18n/*.json`, ready to merge into the app's
//! catalogs when the Export Center is wired in. No message needs plural forms.

use crate::manifest::Fidelity;
use crate::request::CsvMode;

/// The 12 app languages, as in `web/i18n/`.
pub const LOCALES: [&str; 12] = [
    "en", "ar", "es", "fr", "de", "pt-BR", "it", "ru", "tr", "zh-Hans", "ja", "ko",
];

/// Every lossy-conversion code the writers can report.
pub const LOSSY_CODES: [&str; 10] = [
    "formula_guard_prefix_added",
    "approximation_provenance_not_shown",
    "failed_cells_written_as_text",
    "cell_kind_not_recorded",
    "null_and_empty_text_not_distinguished",
    "title_not_included",
    "warnings_in_manifest_only",
    "empty_rows_written_as_blank_lines",
    "line_breaks_shown_as_spaces",
    "control_characters_replaced",
];

/// Translation key for a lossy-conversion code (shown with its count).
pub fn lossy_message_key(code: &str) -> Option<&'static str> {
    Some(match code {
        "formula_guard_prefix_added" => "export.lossy.formulaGuardPrefixAdded",
        "approximation_provenance_not_shown" => "export.lossy.approximationProvenanceNotShown",
        "failed_cells_written_as_text" => "export.lossy.failedCellsWrittenAsText",
        "cell_kind_not_recorded" => "export.lossy.cellKindNotRecorded",
        "null_and_empty_text_not_distinguished" => "export.lossy.nullAndEmptyTextNotDistinguished",
        "title_not_included" => "export.lossy.titleNotIncluded",
        "warnings_in_manifest_only" => "export.lossy.warningsInManifestOnly",
        "empty_rows_written_as_blank_lines" => "export.lossy.emptyRowsWrittenAsBlankLines",
        "line_breaks_shown_as_spaces" => "export.lossy.lineBreaksShownAsSpaces",
        "control_characters_replaced" => "export.lossy.controlCharactersReplaced",
        _ => return None,
    })
}

/// Translation key for a fidelity label.
pub fn fidelity_message_key(f: Fidelity) -> &'static str {
    match f {
        Fidelity::Lossless => "export.fidelity.lossless",
        Fidelity::ExactTextWithMarkedApproximations => {
            "export.fidelity.exactTextWithMarkedApproximations"
        }
        Fidelity::PresentationOnly => "export.fidelity.presentationOnly",
    }
}

/// Translation key for a CSV mode label.
pub fn csv_mode_message_key(m: CsvMode) -> &'static str {
    match m {
        CsvMode::SpreadsheetSafe => "export.csvMode.spreadsheetSafe",
        CsvMode::ExactData => "export.csvMode.exactData",
    }
}

/// Every key, with the placeholders its text must contain. The catalogs in `i18n/` hold exactly
/// these keys for every locale in [`LOCALES`] (checked by `tests/messages.rs`).
pub const MESSAGE_KEYS: &[(&str, &[&str])] = &[
    ("export.error.invalidRequest", &[]),
    ("export.error.internal", &[]),
    ("export.error.formatNotBuilt", &[]),
    ("export.error.tooLarge", &[]),
    ("export.error.tooManyRows", &["max"]),
    ("export.error.tooManyColumns", &["max"]),
    ("export.error.tooManyCells", &["max"]),
    ("export.error.textTooLong", &[]),
    ("export.error.fileTooLarge", &["maxMiB"]),
    ("export.error.needsPerson", &[]),
    ("export.error.pickAgain", &[]),
    ("export.error.writeFailed", &[]),
    ("export.error.destinationGone", &[]),
    ("export.error.cancelled", &[]),
    ("export.error.diskFull", &[]),
    ("export.error.permissionDenied", &[]),
    ("export.error.symlinkRefused", &[]),
    ("export.error.outsideFolder", &[]),
    ("export.error.alreadyExists", &[]),
    ("export.error.badFileName", &[]),
    ("export.error.verifyFailed", &[]),
    ("export.error.cleanupFailed", &[]),
    ("export.note.exactData", &[]),
    ("export.note.localeSeparators", &[]),
    ("export.note.unitsInBrackets", &[]),
    ("export.note.approxAt", &["places"]),
    ("export.note.approxAtMore", &["places", "more"]),
    ("export.note.approxMarked", &["count"]),
    ("export.note.failedAt", &["places"]),
    ("export.note.failedAtMore", &["places", "more"]),
    ("export.lossy.formulaGuardPrefixAdded", &[]),
    ("export.lossy.approximationProvenanceNotShown", &[]),
    ("export.lossy.failedCellsWrittenAsText", &[]),
    ("export.lossy.cellKindNotRecorded", &[]),
    ("export.lossy.nullAndEmptyTextNotDistinguished", &[]),
    ("export.lossy.titleNotIncluded", &[]),
    ("export.lossy.warningsInManifestOnly", &[]),
    ("export.lossy.emptyRowsWrittenAsBlankLines", &[]),
    ("export.lossy.lineBreaksShownAsSpaces", &[]),
    ("export.lossy.controlCharactersReplaced", &[]),
    ("export.fidelity.lossless", &[]),
    ("export.fidelity.exactTextWithMarkedApproximations", &[]),
    ("export.fidelity.presentationOnly", &[]),
    ("export.csvMode.spreadsheetSafe", &[]),
    ("export.csvMode.exactData", &[]),
];
