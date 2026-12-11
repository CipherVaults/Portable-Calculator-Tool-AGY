// Copyright 2026 Ahmed Emara
// SPDX-License-Identifier: Apache-2.0

//! Interfaces and rules for the formats designed but not built here: XLSX, SVG, PNG, PDF.
//!
//! The rules that can be stated as pure functions are implemented and tested now, so the lane
//! that builds the renderers inherits checked behaviour instead of prose:
//!
//! - [`plan_xlsx_cell`]: when a decimal may become a spreadsheet number, and when it must stay
//!   exact text with a separately labelled approximate value (A4-044, A4-061).
//! - [`crate::escape::xml_escape`]: SVG text and attribute escaping (A4-046).
//! - [`svg_attribute_allowed`] and [`SVG_FORBIDDEN_ELEMENTS`]: the SVG allow rules.
//!
//! Renderers implement [`PresentationRenderer`] and must reuse [`crate::ExportTable`]; the
//! export pipeline, manifest and grant model stay the same for every format.

use crate::decimal::{binary64_check, Decimal};
use crate::error::ExportError;
use crate::manifest::Fidelity;
use crate::model::ExportTable;
use crate::request::{ExportOptions, Format};

/// Smallest magnitude a spreadsheet keeps as a normal number (smaller values are flushed to 0).
pub const XLSX_MIN_MAGNITUDE: f64 = 1e-307;
/// Largest magnitude a spreadsheet accepts as a number.
pub const XLSX_MAX_MAGNITUDE: f64 = 9.99999999999999e307;

/// How one decimal must be written into an XLSX cell.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum XlsxCellPlan {
    /// A numeric cell holds the value exactly: at most 15 significant digits, binary64
    /// round-trips the decimal exactly, and the value is 0 or inside the spreadsheet range
    /// [`XLSX_MIN_MAGNITUDE`]..=[`XLSX_MAX_MAGNITUDE`].
    Numeric(f64),
    /// The exact decimal goes in a text cell; the nearest binary64 (when finite) goes in a
    /// separately labelled approximate column.
    ExactTextPlusApprox(Option<f64>),
}

/// Decide the XLSX cell for `d`.
pub fn plan_xlsx_cell(d: &Decimal) -> XlsxCellPlan {
    let check = binary64_check(d);
    match check.nearest {
        Some(f)
            if check.round_trips_exactly
                && d.significant_digits() <= 15
                && in_spreadsheet_range(f) =>
        {
            XlsxCellPlan::Numeric(f)
        }
        nearest => XlsxCellPlan::ExactTextPlusApprox(nearest),
    }
}

fn in_spreadsheet_range(f: f64) -> bool {
    let m = f.abs();
    m == 0.0 || (XLSX_MIN_MAGNITUDE..=XLSX_MAX_MAGNITUDE).contains(&m)
}

/// Fidelity each designed format must declare in its manifest entry.
pub fn designed_fidelity(format: Format) -> Option<Fidelity> {
    match format {
        Format::Xlsx => Some(Fidelity::ExactTextWithMarkedApproximations),
        Format::Svg | Format::Png | Format::Pdf => Some(Fidelity::PresentationOnly),
        Format::Bundle => Some(Fidelity::Lossless),
        _ => None,
    }
}

/// SVG elements a renderer must never emit.
pub const SVG_FORBIDDEN_ELEMENTS: [&str; 9] = [
    "script",
    "foreignObject",
    "iframe",
    "object",
    "embed",
    "audio",
    "video",
    "image",
    "style",
];

/// True when a renderer may emit the SVG attribute `name` with `value`.
///
/// Refused: event handlers (`on*`), inline `style`, and any `href` / `xlink:href` other than a
/// same-document fragment (`#id`). Presentation attributes (`fill`, `font-size`, ...) are used
/// instead of `style`.
pub fn svg_attribute_allowed(name: &str, value: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    if lower.starts_with("on") || lower == "style" {
        return false;
    }
    if lower == "href" || lower == "xlink:href" {
        return value.starts_with('#')
            && value
                .bytes()
                .skip(1)
                .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_');
    }
    true
}

/// A renderer for a presentation or spreadsheet format, built in a later lane.
pub trait PresentationRenderer {
    /// The format produced.
    fn format(&self) -> Format;
    /// Renderer name and version, recorded in the manifest notes (PNG and PDF hash stability
    /// depends on it).
    fn renderer_version(&self) -> &str;
    /// Render the table. Must apply the same limits, escaping and typed-cell rules as the
    /// built writers and must not read files, fonts or the network beyond what the host bundles.
    fn render(&self, table: &ExportTable, options: ExportOptions) -> Result<Vec<u8>, ExportError>;
}
