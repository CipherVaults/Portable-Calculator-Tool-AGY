// Copyright 2026 Ahmed Emara
// SPDX-License-Identifier: Apache-2.0

//! Checks against the independent reference vectors from the V4-08 design (Track B):
//! `export_vectors.json` (X-CSV-01, X-ESC-01, X-XLSX-01) and `canonical_json.json` (C-01..C-04).
//! The fixtures are copied unchanged; expected values come from the Python reference, not from
//! this crate.

use export_core::canon::Json;
use export_core::escape::{latex_escape, markdown_escape, tsv_escape, xml_escape};
use export_core::presentation::{plan_xlsx_cell, XlsxCellPlan};
use export_core::Scope;
use export_core::{
    export, Cell, Column, Decimal, ExportOptions, ExportRequest, ExportTable, Format,
};
use serde_json::Value;

const REV: &str = "sha256:0000000000000000000000000000000000000000000000000000000000000000";

fn vectors() -> Value {
    serde_json::from_str(include_str!("fixtures/export_vectors.json")).unwrap()
}

fn cell_from(v: &Value) -> Cell {
    let kind = v["kind"].as_str().unwrap();
    match kind {
        "text" => Cell::Text(v["value"].as_str().unwrap().to_string()),
        "number" => Cell::Number(Decimal::parse(v["value"].as_str().unwrap()).unwrap()),
        "null" => Cell::Null,
        other => panic!("unexpected kind {other}"),
    }
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

#[test]
fn x_csv_01_exact_bytes() {
    let v = vectors();
    let case = &v["csv"][0];
    assert_eq!(case["id"], "X-CSV-01");
    let rows = case["rows"].as_array().unwrap();
    // The vector's first row is the header; the crate writes headers from columns.
    let columns: Vec<Column> = rows[0]
        .as_array()
        .unwrap()
        .iter()
        .map(|c| Column::new(c["value"].as_str().unwrap(), None))
        .collect();
    let data: Vec<Vec<Cell>> = rows[1..]
        .iter()
        .map(|r| r.as_array().unwrap().iter().map(cell_from).collect())
        .collect();
    let table = ExportTable::new(None, columns, data, vec![]).unwrap();
    let req = ExportRequest::new(
        "p1",
        REV,
        Scope::project(),
        Format::Csv,
        ExportOptions::default(),
    )
    .unwrap();
    let out = export(&req, &table).unwrap();
    assert_eq!(
        hex(&out.artifact.bytes),
        case["expected"]["csvUtf8Hex"].as_str().unwrap()
    );
    assert_eq!(
        std::str::from_utf8(&out.artifact.bytes).unwrap(),
        case["expected"]["csvText"].as_str().unwrap()
    );
}

#[test]
fn x_esc_01_latex_tsv_svg_exact() {
    let v = vectors();
    let cases = v["escaping"][0]["cases"].as_array().unwrap();
    assert_eq!(cases.len(), 9);
    for c in cases {
        let input = c["input"].as_str().unwrap();
        assert_eq!(
            latex_escape(input),
            c["latex"].as_str().unwrap(),
            "latex {input:?}"
        );
        assert_eq!(
            tsv_escape(input),
            c["tsv"].as_str().unwrap(),
            "tsv {input:?}"
        );
        assert_eq!(
            xml_escape(input),
            c["svgText"].as_str().unwrap(),
            "svg {input:?}"
        );
    }
}

/// Markdown is deliberately stricter than the vectors: `&`, `$` and `:` are also escaped (an
/// entity reference would change what `&amp;` shows; `$` starts math on GitHub/GitLab; `:`
/// starts GFM URL autolinks and emoji codes). Everything the vectors escape is still escaped the
/// same way.
#[test]
fn x_esc_01_markdown_vector_plus_amp_dollar_and_colon() {
    let v = vectors();
    for c in v["escaping"][0]["cases"].as_array().unwrap() {
        let input = c["input"].as_str().unwrap();
        let vector = c["markdown"].as_str().unwrap();
        let expected = vector
            .replace('&', "\\&")
            .replace('$', "\\$")
            .replace(':', "\\:");
        assert_eq!(markdown_escape(input), expected, "markdown {input:?}");
    }
}

#[test]
fn x_xlsx_01_cell_plan() {
    let v = vectors();
    let cases = v["xlsx"][0]["cases"].as_array().unwrap();
    assert_eq!(cases.len(), 11);
    for c in cases {
        let s = c["value"].as_str().unwrap();
        let d = Decimal::parse(s).unwrap();
        assert_eq!(
            d.significant_digits() as u64,
            c["significantDigits"].as_u64().unwrap(),
            "{s}"
        );
        let expected_approx = c["approxNumeric"]
            .as_str()
            .map(|a| a.parse::<f64>().unwrap());
        match (plan_xlsx_cell(&d), c["cell"].as_str().unwrap()) {
            (XlsxCellPlan::Numeric(f), "numeric") => {
                assert_eq!(f, s.parse::<f64>().unwrap(), "{s}");
                assert!(expected_approx.is_none());
            }
            (XlsxCellPlan::ExactTextPlusApprox(a), "text_exact_plus_marked_approx_numeric") => {
                assert_eq!(a, expected_approx, "{s}");
            }
            (plan, want) => panic!("{s}: got {plan:?}, vector says {want}"),
        }
    }
}

fn to_json(v: &Value) -> Json {
    match v {
        Value::Null => Json::Null,
        Value::Bool(b) => Json::Bool(*b),
        Value::Number(n) => Json::int(n.as_i64().unwrap()).unwrap(),
        Value::String(s) => Json::String(s.clone()),
        Value::Array(a) => Json::Array(a.iter().map(to_json).collect()),
        Value::Object(o) => Json::Object(o.iter().map(|(k, v)| (k.clone(), to_json(v))).collect()),
    }
}

#[test]
fn canonical_json_c01_to_c04() {
    let v: Value = serde_json::from_str(include_str!("fixtures/canonical_json.json")).unwrap();
    let cases = v["cases"].as_array().unwrap();
    assert_eq!(cases.len(), 4);
    for c in cases {
        let got = to_json(&c["input"]).to_canonical_string().unwrap();
        assert_eq!(
            hex(got.as_bytes()),
            c["expected"]["canonicalUtf8Hex"].as_str().unwrap(),
            "{}",
            c["id"]
        );
    }
}

#[test]
fn canonical_json_refuses_out_of_profile_integer() {
    assert!(Json::int(9_007_199_254_740_992_i64).is_err());
    assert!(Json::int(-9_007_199_254_740_991_i64).is_ok());
}
