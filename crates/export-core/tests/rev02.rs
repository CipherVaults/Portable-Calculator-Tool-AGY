// Copyright 2026 Ahmed Emara
// SPDX-License-Identifier: Apache-2.0

//! rev02 export requirements (A4-043, A4-051, A4-061) and regressions for the independent
//! review's findings (separator-agnostic CSV quoting, TSV quote lead, U+FEFF lead, LaTeX
//! `\item [`, honest fidelity, streaming limits).

use export_core::limits::{MAX_ROWS, MAX_TABLE_JSON_BYTES};
use export_core::{
    export, export_json, Cell, Column, CsvLocale, CsvMode, Decimal, EvidenceStatus, ExportError,
    ExportOptions, ExportOutcome, ExportRequest, ExportTable, Fidelity, Format, Limit, MethodRef,
    Provenance, Scope,
};
use serde_json::{json, Value};

const REV: &str = "sha256:5555555555555555555555555555555555555555555555555555555555555555";

fn text(s: &str) -> Cell {
    Cell::Text(s.to_string())
}
fn num(s: &str) -> Cell {
    Cell::Number(Decimal::parse(s).unwrap())
}
fn failed(code: &str) -> Cell {
    Cell::Failed {
        reason: code.to_string(),
    }
}
fn one_col(cells: Vec<Cell>) -> ExportTable {
    ExportTable::new(
        None,
        vec![Column::new("v", None)],
        cells.into_iter().map(|c| vec![c]).collect(),
        vec![],
    )
    .unwrap()
}
fn csv_req(mode: Option<CsvMode>, locale: Option<CsvLocale>) -> ExportRequest {
    let opts = ExportOptions {
        csv_mode: mode,
        csv_locale: locale,
        ..ExportOptions::default()
    };
    ExportRequest::new("p", REV, Scope::project(), Format::Csv, opts).unwrap()
}
fn run(req: &ExportRequest, t: &ExportTable) -> (String, ExportOutcome) {
    let out = export(req, t).unwrap();
    (String::from_utf8(out.artifact.bytes.clone()).unwrap(), out)
}
fn of(format: Format) -> ExportRequest {
    ExportRequest::new("p", REV, Scope::project(), format, ExportOptions::default()).unwrap()
}
fn lossy(out: &ExportOutcome) -> Vec<(&'static str, usize)> {
    out.manifest
        .lossy_conversions
        .iter()
        .map(|l| (l.code, l.count))
        .collect()
}

// ------------------------------------------------------------------ review blockers

/// A spreadsheet on a system whose list separator is `;` splits a comma file on `;`. A text
/// field holding `;` must therefore be quoted even in a comma file, or `a;=cmd()` would put a
/// formula in its own cell. The same holds the other way round, and for TAB.
#[test]
fn csv_quotes_both_separators_and_tab_whatever_the_file_uses() {
    let t = one_col(vec![text("a;=cmd()"), text("b,=cmd()"), text("c\t=cmd()")]);
    for locale in [CsvLocale::Canonical, CsvLocale::Locale] {
        let (csv, _) = run(&csv_req(None, Some(locale)), &t);
        assert_eq!(
            csv, "v\r\n\"a;=cmd()\"\r\n\"b,=cmd()\"\r\n\"c\t=cmd()\"\r\n",
            "{locale:?}"
        );
    }
}

/// `sep=;` as the first line is Excel's separator directive; quoted, it is plain text.
#[test]
fn csv_first_header_cannot_set_the_separator() {
    let t = ExportTable::new(
        None,
        vec![Column::new("sep=;", None), Column::new("x", None)],
        vec![vec![text("a"), text("b")]],
        vec![],
    )
    .unwrap();
    let (csv, _) = run(&csv_req(None, None), &t);
    assert!(csv.starts_with("\"sep=;\",x\r\n"), "{csv:?}");
    let t2 = ExportTable::new(None, vec![Column::new("SEP=|", None)], vec![], vec![]).unwrap();
    let (csv, _) = run(&csv_req(None, None), &t2);
    assert_eq!(csv, "\"SEP=|\"\r\n");
}

/// A byte-order mark at the start of a field hides the formula from a naive check.
#[test]
fn byte_order_mark_lead_is_guarded() {
    let t = one_col(vec![text("\u{feff}=cmd()")]);
    let (csv, out) = run(&csv_req(None, None), &t);
    assert_eq!(csv, "v\r\n'\u{feff}=cmd()\r\n");
    assert_eq!(lossy(&out), vec![("formula_guard_prefix_added", 1)]);
    let (tsv, _) = run(&of(Format::Tsv), &t);
    assert_eq!(tsv, "v\n'\u{feff}=cmd()\n");
}

/// TSV readers strip a leading `"`, which would expose the formula inside.
#[test]
fn tsv_guards_a_leading_quote() {
    let t = one_col(vec![text("\"=cmd()\""), text("plain \"quoted\"")]);
    let (tsv, out) = run(&of(Format::Tsv), &t);
    assert_eq!(tsv, "v\n'\"=cmd()\"\nplain \"quoted\"\n");
    assert_eq!(lossy(&out), vec![("formula_guard_prefix_added", 1)]);
}

/// `\item [x]` would take `[x]` as the item label; `\item {}` stops that.
#[test]
fn latex_warning_cannot_become_an_item_label() {
    let t = ExportTable::new(
        None,
        vec![Column::new("v", None)],
        vec![],
        vec!["[\\textbf{boom}] rest".to_string(), "*star".to_string()],
    )
    .unwrap();
    let (tex, _) = run(&of(Format::Latex), &t);
    for line in tex.lines().filter(|l| l.starts_with("\\item")) {
        assert!(line.starts_with("\\item {}"), "{line}");
    }
    assert!(
        tex.contains("\\item {}[\\textbackslash{}textbf\\{boom\\}] rest"),
        "{tex}"
    );
}

/// Empty text is written as `""` so a reader that cares can tell it from a missing value, but
/// most CSV readers treat both as empty, so the manifest still says they may merge.
#[test]
fn empty_text_and_null_are_reported_when_both_appear() {
    let t = ExportTable::new(
        None,
        vec![Column::new("a", None), Column::new("b", None)],
        vec![vec![text(""), Cell::Null]],
        vec![],
    )
    .unwrap();
    let (csv, out) = run(&csv_req(None, None), &t);
    assert_eq!(csv, "a,b\r\n\"\",\r\n");
    assert_eq!(
        lossy(&out),
        vec![("null_and_empty_text_not_distinguished", 1)]
    );
    // Empty text alone, with no missing values in the table, loses nothing.
    let (_, out) = run(&csv_req(None, None), &one_col(vec![text("")]));
    assert!(lossy(&out).is_empty());
    assert_eq!(out.artifact.fidelity, Fidelity::Lossless);
    // TSV has no quoting, so the two merge, and the manifest says so.
    let (tsv, out) = run(&of(Format::Tsv), &t);
    assert_eq!(tsv, "a\tb\n\t\n");
    assert_eq!(
        lossy(&out),
        vec![("null_and_empty_text_not_distinguished", 1)]
    );
    assert_eq!(
        out.artifact.fidelity,
        Fidelity::ExactTextWithMarkedApproximations
    );
}

/// A one-column row holding only a missing value would be a blank line, which readers skip.
#[test]
fn single_column_null_row_is_not_a_blank_line() {
    let t = one_col(vec![num("1"), Cell::Null, num("2")]);
    let (csv, out) = run(&csv_req(None, None), &t);
    assert_eq!(csv, "v\r\n1\r\n\"\"\r\n2\r\n");
    assert_eq!(
        lossy(&out),
        vec![("null_and_empty_text_not_distinguished", 1)]
    );
}

/// CSV and TSV say "lossless" only when nothing was lost.
#[test]
fn flat_fidelity_is_honest() {
    let lossless = one_col(vec![num("-1.5"), text("plain")]);
    let (_, out) = run(&csv_req(None, None), &lossless);
    assert_eq!(out.artifact.fidelity, Fidelity::Lossless);
    assert!(lossy(&out).is_empty());

    // Text that reads as a number loses its kind in CSV.
    let (_, out) = run(&csv_req(None, None), &one_col(vec![text("1.5")]));
    assert_eq!(lossy(&out), vec![("cell_kind_not_recorded", 1)]);
    assert_eq!(
        out.artifact.fidelity,
        Fidelity::ExactTextWithMarkedApproximations
    );

    // A title has nowhere to go in CSV.
    let titled = ExportTable::new(
        Some("T".into()),
        vec![Column::new("v", None)],
        vec![],
        vec![],
    )
    .unwrap();
    let (_, out) = run(&csv_req(None, None), &titled);
    assert_eq!(lossy(&out), vec![("title_not_included", 1)]);

    // JSON keeps everything.
    let (_, out) = run(&of(Format::Json), &titled);
    assert_eq!(out.artifact.fidelity, Fidelity::Lossless);
    assert!(lossy(&out).is_empty());
}

/// The table JSON is checked while it is read, so an oversized or wrongly typed table is
/// refused at the first bad element, not after the whole thing is in memory.
#[test]
fn table_json_limits_are_checked_while_reading() {
    // One row too many: refused as too large.
    let mut s = String::from(r#"{"columns":[{"name":"v"}],"rows":["#);
    for i in 0..=MAX_ROWS {
        if i > 0 {
            s.push(',');
        }
        s.push_str(r#"[{"kind":"null","value":null}]"#);
    }
    // A broken row after the limit: refused as too large means reading stopped at the limit
    // and never reached it.
    s.push_str(r#",[{"kind":"not_a_kind","value":null}]]}"#);
    assert_eq!(
        ExportTable::from_json(&s),
        Err(ExportError::TooLarge { limit: Limit::Rows })
    );
    // A cell value that is an object or array is refused at once.
    for v in [r#"{"x":1}"#, "[1,2]"] {
        let s =
            format!(r#"{{"columns":[{{"name":"v"}}],"rows":[[{{"kind":"text","value":{v}}}]]}}"#);
        let e = ExportTable::from_json(&s).unwrap_err();
        assert_eq!(e.reason(), Some("value_must_be_a_string_or_null"), "{v}");
    }
    // Arrays are not accepted where objects are documented.
    for s in [
        r#"{"columns":[["v",null]],"rows":[]}"#,
        r#"{"columns":[{"name":"v"}],"rows":[[["text","x"]]]}"#,
        r#"[[{"name":"v"}],[]]"#,
    ] {
        assert!(ExportTable::from_json(s).is_err(), "{s}");
    }
    // The byte cap is checked before reading anything.
    let huge = " ".repeat(MAX_TABLE_JSON_BYTES + 1);
    assert_eq!(
        ExportTable::from_json(&huge),
        Err(ExportError::TooLarge {
            limit: Limit::TableJsonBytes
        })
    );
}

// ------------------------------------------------------------------ A4-043 exact-data CSV

#[test]
fn exact_data_csv_is_separate_and_clearly_labelled() {
    let t = ExportTable::new(
        None,
        vec![Column::new("expr", None), Column::new("x", None)],
        vec![
            vec![Cell::Exact("-1/3".into()), num("-0.5")],
            vec![text("=SUM(A1)"), num("2")],
        ],
        vec![],
    )
    .unwrap();
    let (safe, safe_out) = run(&csv_req(None, None), &t);
    let (exact, exact_out) = run(&csv_req(Some(CsvMode::ExactData), None), &t);
    assert_eq!(safe, "expr,x\r\n'-1/3,-0.5\r\n'=SUM(A1),2\r\n");
    assert_eq!(exact, "expr,x\r\n-1/3,-0.5\r\n=SUM(A1),2\r\n");

    assert_eq!(safe_out.artifact.path, "artifacts/export.csv");
    assert_eq!(exact_out.artifact.path, "artifacts/export-exact-data.csv");
    let m: Value = serde_json::from_str(&exact_out.manifest_json).unwrap();
    assert_eq!(
        m["csv"],
        json!({"mode":"exact_data","separator":",","decimalMark":".","spreadsheetSafe":false})
    );
    assert!(exact_out
        .manifest
        .notes
        .iter()
        .any(|n| n.text.contains("do not open this file in a spreadsheet")));
    let m: Value = serde_json::from_str(&safe_out.manifest_json).unwrap();
    assert_eq!(m["csv"]["mode"], "spreadsheet_safe");
    assert_eq!(m["csv"]["spreadsheetSafe"], true);
    // No guard prefix in exact data, so nothing was changed but kinds.
    assert_eq!(lossy(&exact_out), vec![("cell_kind_not_recorded", 1)]);
}

#[test]
fn exact_data_takes_only_the_canonical_separator() {
    let opts = ExportOptions {
        csv_mode: Some(CsvMode::ExactData),
        csv_locale: Some(CsvLocale::Locale),
        ..ExportOptions::default()
    };
    let e = ExportRequest::new("p", REV, Scope::project(), Format::Csv, opts).unwrap_err();
    assert_eq!(e.reason(), Some("exact_data_is_canonical_only"));
}

// ------------------------------------------------------------------ A4-051 failed rows

/// A sweep where some points fail keeps every row; failed values are labelled, never blank and
/// never dropped.
#[test]
fn sweep_tables_keep_failed_rows_labelled() {
    let t = ExportTable::new(
        Some("Sweep".into()),
        vec![Column::new("x", None), Column::new("y", None)],
        vec![
            vec![num("-1"), failed("domain_error")],
            vec![num("0"), num("1")],
            vec![num("1"), failed("did_not_converge")],
        ],
        vec![],
    )
    .unwrap();
    let (csv, out) = run(&csv_req(None, None), &t);
    assert_eq!(
        csv,
        "x,y\r\n-1,failed (domain_error)\r\n0,1\r\n1,failed (did_not_converge)\r\n"
    );
    assert_eq!(out.manifest.cell_counts.failed, 2);
    assert!(lossy(&out).contains(&("failed_cells_written_as_text", 2)));
    let notes = out
        .manifest
        .notes
        .iter()
        .map(|n| n.text.as_str())
        .collect::<Vec<_>>()
        .join("\n");
    assert!(
        notes.contains("Failed values (row kept, value missing)"),
        "{notes}"
    );
    assert!(notes.contains("R1C2, R3C2"), "{notes}");

    let (j, _) = run(&of(Format::Json), &t);
    let v: Value = serde_json::from_str(&j).unwrap();
    assert_eq!(v["rows"].as_array().unwrap().len(), 3);
    assert_eq!(
        v["rows"][0][1],
        json!({"kind":"failed","value":null,"reason":"domain_error"})
    );
    // And the table part of the JSON reads back to the same table.
    let part = json!({"title": v["title"], "columns": v["columns"], "rows": v["rows"], "warnings": v["warnings"]});
    let back = ExportTable::from_json(&part.to_string()).unwrap();
    assert_eq!(back.rows(), t.rows());

    let (md, _) = run(&of(Format::Markdown), &t);
    assert!(md.contains("\u{26a0} failed \\(domain\\_error\\)"), "{md}");
    let (tex, _) = run(&of(Format::Latex), &t);
    assert!(tex.contains("\\textit{failed (domain\\_error)}"), "{tex}");
    let (tsv, _) = run(&of(Format::Tsv), &t);
    assert!(tsv.contains("-1\tfailed (domain_error)\n"), "{tsv}");
}

#[test]
fn failure_reasons_are_codes_not_free_text() {
    for bad in ["", "Domain error", "x;=cmd()", &"a".repeat(65)] {
        let r = ExportTable::new(
            None,
            vec![Column::new("v", None)],
            vec![vec![failed(bad)]],
            vec![],
        );
        assert!(r.is_err(), "{bad:?}");
    }
}

// ------------------------------------------------------------------ A4-061 manifest

#[test]
fn manifest_carries_receipts_methods_tier_and_status() {
    let p = Provenance::new(
        vec!["rcpt-2".into(), "rcpt-1".into()],
        vec![MethodRef {
            id: "calc.student_t_inv".into(),
            version: "1.0.0".into(),
        }],
        Some("double_double".into()),
        EvidenceStatus::Checked,
    )
    .unwrap();
    let r = of(Format::Json).with_provenance(p);
    let t = ExportTable::new(
        None,
        vec![Column::new("t", Some("1".into()))],
        vec![vec![num("2.0930240544")]],
        vec!["Domain limited to df >= 1".into()],
    )
    .unwrap();
    let out = export(&r, &t).unwrap();
    let m: Value = serde_json::from_str(&out.manifest_json).unwrap();
    assert_eq!(
        m["provenance"],
        json!({
            "receiptIds": ["rcpt-1", "rcpt-2"],
            "methods": [{"id": "calc.student_t_inv", "version": "1.0.0"}],
            "precisionTier": "double_double",
            "evidenceStatus": "checked"
        })
    );
    assert_eq!(m["precisionPolicy"], "exact_decimal_text");
    assert_eq!(m["columns"], json!([{"name": "t", "unit": "1"}]));
    assert_eq!(m["warnings"], json!(["Domain limited to df >= 1"]));
    assert_eq!(m["lossyConversions"], json!([]));
}

#[test]
fn provenance_is_never_invented() {
    let out = export(&of(Format::Csv), &one_col(vec![num("1")])).unwrap();
    let m: Value = serde_json::from_str(&out.manifest_json).unwrap();
    assert_eq!(
        m["provenance"],
        json!({"receiptIds": [], "methods": [], "precisionTier": "unknown", "evidenceStatus": "unknown"})
    );
}

#[test]
fn provenance_input_is_checked() {
    let m = |id: &str, v: &str| MethodRef {
        id: id.into(),
        version: v.into(),
    };
    let cases: Vec<(Result<Provenance, ExportError>, &str)> = vec![
        (
            Provenance::new(vec!["bad id".into()], vec![], None, EvidenceStatus::Unknown),
            "bad_id",
        ),
        (
            Provenance::new(
                vec!["a".into(), "a".into()],
                vec![],
                None,
                EvidenceStatus::Unknown,
            ),
            "duplicate_id",
        ),
        (
            Provenance::new(vec![], vec![m("x", "1 0")], None, EvidenceStatus::Unknown),
            "bad_method_ref",
        ),
        (
            Provenance::new(
                vec![],
                vec![m("x", "1"), m("x", "1")],
                None,
                EvidenceStatus::Unknown,
            ),
            "duplicate_method",
        ),
        (
            Provenance::new(
                vec![],
                vec![],
                Some("Double Double".into()),
                EvidenceStatus::Unknown,
            ),
            "must_be_a_code",
        ),
    ];
    for (r, reason) in cases {
        assert_eq!(r.unwrap_err().reason(), Some(reason));
    }
}

#[test]
fn json_entry_point_reports_the_tagged_manifest_digest() {
    let req = format!(
        r#"{{"schemaVersion":"0.2-draft","projectId":"p","revision":"{REV}","scope":{{"kind":"project"}},"format":"json","provenance":{{"receiptIds":["r-1"],"evidenceStatus":"exact"}}}}"#
    );
    let table = r#"{"columns":[{"name":"v"}],"rows":[[{"kind":"number","value":"1"}]]}"#;
    let env: Value = serde_json::from_str(&export_json(&req, table)).unwrap();
    assert_eq!(env["ok"], "true", "{env}");
    let manifest = env["result"]["manifest"].clone();
    assert_eq!(manifest["provenance"]["receiptIds"], json!(["r-1"]));
    let digest = env["result"]["manifestDigest"].as_str().unwrap();
    assert_eq!(digest.len(), 64);
    assert!(env["result"].get("manifestSha256").is_none());
}

// ------------------------------------------------------------------ second review

/// In locale CSV the number 1.5 is written `"1,5"`, so the text `1,5` can no longer be told
/// apart from it. Canonical CSV writes the number as `1.5`, so there the text stays text.
#[test]
fn locale_csv_text_that_reads_as_a_number_is_reported() {
    let t = one_col(vec![text("1,5")]);
    let (csv, out) = run(&csv_req(None, Some(CsvLocale::Locale)), &t);
    assert_eq!(csv, "v\r\n\"1,5\"\r\n");
    assert_eq!(lossy(&out), vec![("cell_kind_not_recorded", 1)]);
    assert_ne!(out.artifact.fidelity, Fidelity::Lossless);
    // The number itself is written the same way, which is why the text is reported.
    let (n, _) = run(
        &csv_req(None, Some(CsvLocale::Locale)),
        &one_col(vec![num("1.5")]),
    );
    assert_eq!(n, csv);
    let (_, out) = run(&csv_req(None, Some(CsvLocale::Canonical)), &t);
    assert!(lossy(&out).is_empty());
    assert_eq!(out.artifact.fidelity, Fidelity::Lossless);
}

/// TSV has no quoting, so a one-column row holding nothing is a blank line, which many
/// readers skip; the manifest says so instead of claiming the file is exact.
#[test]
fn single_column_tsv_blank_rows_are_reported() {
    let t = one_col(vec![num("1"), Cell::Null, num("2")]);
    let (tsv, out) = run(&of(Format::Tsv), &t);
    assert_eq!(tsv, "v\n1\n\n2\n");
    assert_eq!(lossy(&out), vec![("empty_rows_written_as_blank_lines", 1)]);
    assert_ne!(out.artifact.fidelity, Fidelity::Lossless);
    let (_, out) = run(&of(Format::Tsv), &one_col(vec![text(""), num("2")]));
    assert_eq!(lossy(&out), vec![("empty_rows_written_as_blank_lines", 1)]);
    // With two columns the row is a lone TAB, not a blank line.
    let two = ExportTable::new(
        None,
        vec![Column::new("a", None), Column::new("b", None)],
        vec![vec![Cell::Null, Cell::Null]],
        vec![],
    )
    .unwrap();
    let (tsv, out) = run(&of(Format::Tsv), &two);
    assert_eq!(tsv, "a\tb\n\t\n");
    assert!(lossy(&out).is_empty());
    // A no-break or ideographic space is visible text to spreadsheet readers, not a blank line.
    let (_, out) = run(
        &of(Format::Tsv),
        &one_col(vec![text("\u{a0}"), text("\u{3000}")]),
    );
    assert!(lossy(&out).is_empty());
}

/// CSV and TSV write an approximate value's digits but not where it came from; they never
/// claim the label survives.
#[test]
fn flat_formats_say_approximation_provenance_is_not_shown() {
    let approx = Cell::Approx {
        value: Decimal::parse("3.14159").unwrap(),
        provenance: "float_eval".to_string(),
    };
    for req in [csv_req(None, None), of(Format::Tsv)] {
        let (_, out) = run(&req, &one_col(vec![approx.clone()]));
        assert_eq!(
            lossy(&out),
            vec![("approximation_provenance_not_shown", 1)],
            "{:?}",
            req.format()
        );
        let notes: Vec<_> = out.manifest.notes.iter().map(|n| n.key).collect();
        assert_eq!(notes, ["export.note.approxAt"]);
    }
}

/// Text that reads as a number loses its kind in TSV too.
#[test]
fn tsv_fidelity_is_honest_too() {
    let (_, out) = run(&of(Format::Tsv), &one_col(vec![num("-1.5"), text("plain")]));
    assert_eq!(out.artifact.fidelity, Fidelity::Lossless);
    let (_, out) = run(&of(Format::Tsv), &one_col(vec![text("1.5")]));
    assert_eq!(lossy(&out), vec![("cell_kind_not_recorded", 1)]);
}

/// The digest is SHA-256 over `agy.manifest.v1`, a zero byte, then the canonical manifest,
/// computed here independently of the crate.
#[test]
fn manifest_digest_is_the_tagged_hash_of_the_exact_manifest_bytes() {
    use sha2::{Digest, Sha256};
    let out = export(&of(Format::Json), &one_col(vec![num("1")])).unwrap();
    let mut h = Sha256::new();
    h.update(b"agy.manifest.v1\0");
    h.update(out.manifest_json.as_bytes());
    let want: String = h.finalize().iter().map(|b| format!("{b:02x}")).collect();
    assert_eq!(out.manifest_digest, want);
    // Not the plain hash of the manifest.
    let plain: String = Sha256::digest(out.manifest_json.as_bytes())
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    assert_ne!(out.manifest_digest, plain);
}

/// Arabic and Hebrew text uses the three direction marks (U+061C, U+200E, U+200F) on
/// purpose; Markdown and LaTeX keep them. Overrides and isolates, which can make text read
/// differently from what it holds, are still replaced.
#[test]
fn markup_keeps_direction_marks_but_not_overrides() {
    let t = one_col(vec![
        text("\u{0633}\u{0639}\u{0631} \u{200f}(\u{0661}\u{0662})"),
        text("x\u{200e}y\u{061c}z"),
        text("a\u{202e}b\u{2067}c"),
    ]);
    for f in [Format::Markdown, Format::Latex] {
        let (doc, out) = run(&of(f), &t);
        for c in ['\u{200f}', '\u{200e}', '\u{061c}'] {
            assert!(doc.contains(c), "{f:?} dropped {c:?}");
        }
        for c in ['\u{202e}', '\u{2067}'] {
            assert!(!doc.contains(c), "{f:?} kept {c:?}");
        }
        assert_eq!(
            lossy(&out),
            vec![("control_characters_replaced", 1)],
            "{f:?}"
        );
    }
}

/// In a one-column file a line of only spaces reads as blank and readers such as pandas skip
/// it. CSV quotes such text (header included); TSV, which cannot quote, reports it.
#[test]
fn single_column_space_only_lines_are_quoted_or_reported() {
    let t = one_col(vec![text("  "), num("1")]);
    let (csv, out) = run(&csv_req(None, None), &t);
    assert_eq!(csv, "v\r\n\"  \"\r\n1\r\n");
    assert!(lossy(&out).is_empty());
    assert_eq!(out.artifact.fidelity, Fidelity::Lossless);
    let exact = csv_req(Some(CsvMode::ExactData), None);
    let (csv, _) = run(&exact, &t);
    assert_eq!(csv, "v\r\n\"  \"\r\n1\r\n");

    for name in [" ", ""] {
        let t = ExportTable::new(
            None,
            vec![Column::new(name, None)],
            vec![vec![num("1")]],
            vec![],
        )
        .unwrap();
        let (csv, out) = run(&csv_req(None, None), &t);
        assert_eq!(csv, format!("\"{name}\"\r\n1\r\n"));
        assert!(lossy(&out).is_empty(), "{name:?}");
        let (tsv, out) = run(&of(Format::Tsv), &t);
        assert_eq!(tsv, format!("{name}\n1\n"));
        assert_eq!(
            lossy(&out),
            vec![("empty_rows_written_as_blank_lines", 1)],
            "{name:?}"
        );
    }
    let (_, out) = run(&of(Format::Tsv), &one_col(vec![text("  "), num("1")]));
    assert_eq!(lossy(&out), vec![("empty_rows_written_as_blank_lines", 1)]);

    // With two columns nothing changes: the separator keeps the line from looking blank.
    let two = ExportTable::new(
        None,
        vec![Column::new("a", None), Column::new("b", None)],
        vec![vec![text("  "), text(" ")]],
        vec![],
    )
    .unwrap();
    let (csv, out) = run(&csv_req(None, None), &two);
    assert_eq!(csv, "a,b\r\n  , \r\n");
    assert!(lossy(&out).is_empty());
}

/// A reader strips a byte-order mark at the very start of a file, so in exact-data CSV (no
/// formula guard) a first header starting with one is quoted.
#[test]
fn exact_data_first_header_with_a_byte_order_mark_is_quoted() {
    let t = ExportTable::new(
        None,
        vec![Column::new("\u{feff}id", None), Column::new("x", None)],
        vec![vec![num("1"), num("2")]],
        vec![],
    )
    .unwrap();
    let (csv, _) = run(&csv_req(Some(CsvMode::ExactData), None), &t);
    assert!(csv.starts_with("\"\u{feff}id\",x\r\n"), "{csv:?}");
}
