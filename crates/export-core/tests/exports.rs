// Copyright 2026 Ahmed Emara
// SPDX-License-Identifier: Apache-2.0

//! Behaviour of the export pipeline through its public interface: formats, limits, manifests,
//! escaping under hostile input, and the JSON envelope.

use export_core::limits::MAX_ROWS;
use export_core::Scope;
use export_core::{
    export, export_json, sha256_hex, Cell, Column, CsvLocale, Decimal, ExportError, ExportOptions,
    ExportRequest, ExportTable, Fidelity, Format, Limit,
};
use serde_json::Value;

const REV: &str = "sha256:1111111111111111111111111111111111111111111111111111111111111111";

fn num(s: &str) -> Cell {
    Cell::Number(Decimal::parse(s).unwrap())
}
fn text(s: &str) -> Cell {
    Cell::Text(s.to_string())
}
fn approx(s: &str) -> Cell {
    Cell::Approx {
        value: Decimal::parse(s).unwrap(),
        provenance: "binary64".to_string(),
    }
}
fn req(format: Format) -> ExportRequest {
    ExportRequest::new(
        "proj-1",
        REV,
        Scope::project(),
        format,
        ExportOptions::default(),
    )
    .unwrap()
}
fn lossy(out: &export_core::ExportOutcome) -> Vec<(&'static str, usize)> {
    out.manifest
        .lossy_conversions
        .iter()
        .map(|l| (l.code, l.count))
        .collect()
}
fn run(format: Format, table: &ExportTable) -> (String, export_core::ExportOutcome) {
    let out = export(&req(format), table).unwrap();
    (String::from_utf8(out.artifact.bytes.clone()).unwrap(), out)
}

/// A small table that touches every cell kind, a unit and a warning.
fn sample() -> ExportTable {
    ExportTable::new(
        Some("Run #1: 50% done".to_string()),
        vec![
            Column::new("Label", None),
            Column::new("Speed", Some("m/s".to_string())),
        ],
        vec![
            vec![text("start"), num("-5")],
            vec![text("=cmd()"), approx("0.1")],
            vec![
                Cell::Exact("-1/3".to_string()),
                num("1234567890123456789012345678901234"),
            ],
            vec![Cell::Null, Cell::Null],
        ],
        vec!["Input was rounded at step 2".to_string()],
    )
    .unwrap()
}

// ------------------------------------------------------------------ CSV and TSV

#[test]
fn csv_keeps_negative_numbers_as_numbers_and_guards_text() {
    let (csv, out) = run(Format::Csv, &sample());
    assert_eq!(
        csv,
        "Label,Speed [m/s]\r\nstart,-5\r\n'=cmd(),0.1\r\n'-1/3,1234567890123456789012345678901234\r\n,\r\n"
    );
    assert_eq!(
        out.artifact.fidelity,
        Fidelity::ExactTextWithMarkedApproximations
    );
    let notes = out
        .manifest
        .notes
        .iter()
        .map(|n| n.text.as_str())
        .collect::<Vec<_>>()
        .join("\n");
    assert!(notes.contains("R2C2"), "{notes}");
    assert!(notes.contains("square brackets"), "{notes}");
    assert_eq!(
        lossy(&out),
        vec![
            ("formula_guard_prefix_added", 2),
            ("approximation_provenance_not_shown", 1),
            ("cell_kind_not_recorded", 1),
            ("title_not_included", 1),
            ("warnings_in_manifest_only", 1),
        ]
    );
    assert_eq!(
        out.manifest.warnings,
        vec!["Input was rounded at step 2".to_string()]
    );
}

#[test]
fn csv_without_approximations_is_lossless() {
    let t = ExportTable::new(
        None,
        vec![Column::new("x", None)],
        vec![vec![num("-0.5")]],
        vec![],
    )
    .unwrap();
    let (_, out) = run(Format::Csv, &t);
    assert_eq!(out.artifact.fidelity, Fidelity::Lossless);
    assert!(out.manifest.notes.is_empty());
}

#[test]
fn csv_decimal_comma_option() {
    let t = ExportTable::new(
        None,
        vec![Column::new("a;b", None), Column::new("v", None)],
        vec![vec![text("x;y"), num("-1.25e-3")]],
        vec![],
    )
    .unwrap();
    let opts = ExportOptions {
        csv_locale: Some(CsvLocale::Locale),
        ..ExportOptions::default()
    };
    let r = ExportRequest::new("p", REV, Scope::project(), Format::Csv, opts).unwrap();
    let out = export(&r, &t).unwrap();
    assert_eq!(
        std::str::from_utf8(&out.artifact.bytes).unwrap(),
        "\"a;b\";v\r\n\"x;y\";\"-1,25e-3\"\r\n"
    );
    assert!(out
        .manifest
        .notes
        .iter()
        .any(|n| n.text.contains("semicolons")));
}

#[test]
fn tsv_escapes_and_guards() {
    let t = ExportTable::new(
        None,
        vec![Column::new("a\tb", None), Column::new("n", None)],
        vec![
            vec![text("line1\nline2\\x"), num("-7")],
            vec![text("+SUM(1)"), num("0")],
        ],
        vec![],
    )
    .unwrap();
    let (tsv, _) = run(Format::Tsv, &t);
    assert_eq!(tsv, "a\\tb\tn\nline1\\nline2\\\\x\t-7\n'+SUM(1)\t0\n");
}

// ------------------------------------------------------------------ JSON and JSONL

#[test]
fn json_round_trips_every_value_exactly() {
    let table = sample();
    let (json, out) = run(Format::Json, &table);
    assert_eq!(out.artifact.fidelity, Fidelity::Lossless);
    let v: Value = serde_json::from_str(&json).unwrap();
    assert_eq!(v["format"], "agy-export-table");
    assert_eq!(v["sourceRevision"], REV);
    assert_eq!(v["projectId"], "proj-1");
    assert_eq!(v["columns"][1]["unit"], "m/s");
    assert_eq!(v["rows"][1][1]["kind"], "approx");
    assert_eq!(v["rows"][1][1]["provenance"], "binary64");
    // Feed the table part straight back in: identical table.
    let back = serde_json::json!({
        "title": v["title"], "columns": v["columns"], "rows": v["rows"], "warnings": v["warnings"],
    });
    let back = ExportTable::from_json(&back.to_string()).unwrap();
    assert_eq!(back, table);
}

#[test]
fn json_member_order_is_canonical() {
    let (json, _) = run(Format::Json, &sample());
    let keys: Vec<&str> = [
        "\"columns\":",
        "\"format\":",
        "\"projectId\":",
        "\"rows\":",
        "\"schemaVersion\":",
        "\"sourceRevision\":",
        "\"title\":",
        "\"warnings\":",
    ]
    .to_vec();
    let mut last = 0;
    for k in keys {
        let pos = json.find(k).unwrap_or_else(|| panic!("missing {k}"));
        assert!(pos >= last, "{k} out of order");
        last = pos;
    }
    assert!(!json.ends_with('\n'));
}

#[test]
fn jsonl_has_header_then_one_line_per_row() {
    let table = sample();
    let (jsonl, _) = run(Format::Jsonl, &table);
    assert!(jsonl.ends_with('\n'));
    let lines: Vec<&str> = jsonl.lines().collect();
    assert_eq!(lines.len(), table.rows().len() + 1);
    let header: Value = serde_json::from_str(lines[0]).unwrap();
    assert_eq!(header["kind"], "header");
    for (i, line) in lines[1..].iter().enumerate() {
        let v: Value = serde_json::from_str(line).unwrap();
        assert_eq!(v["kind"], "row");
        assert_eq!(v["row"], i + 1);
    }
    let row1: Value = serde_json::from_str(lines[1]).unwrap();
    assert_eq!(row1["cells"][1]["value"], "-5");
}

// ------------------------------------------------------------------ Markdown

fn unescaped_count(s: &str, target: char) -> usize {
    let mut n = 0;
    let mut escaped = false;
    for ch in s.chars() {
        if escaped {
            escaped = false;
        } else if ch == '\\' {
            escaped = true;
        } else if ch == target {
            n += 1;
        }
    }
    n
}

#[test]
fn markdown_neutralizes_hostile_text() {
    let hostile = [
        "[click](javascript:alert(1))",
        "<img src=x onerror=alert(1)>",
        "a | b | c",
        "![x](http://evil)",
        "line1\nline2\r\n# heading",
        "&lt;b&gt; $x^2$",
        "```code```",
        "see https://evil.example/x and www.evil.example",
        ":warning: alert",
        "a\u{2028}b\u{85}c \u{202e}fdp.exe",
    ];
    let rows = hostile.iter().map(|h| vec![text(h), num("-1")]).collect();
    let t = ExportTable::new(
        Some("T\n===".to_string()),
        vec![Column::new("c", None), Column::new("n", None)],
        rows,
        vec!["w <script>".to_string()],
    )
    .unwrap();
    let (md, out) = run(Format::Markdown, &t);
    assert_eq!(out.artifact.fidelity, Fidelity::PresentationOnly);
    for line in md.lines().filter(|l| l.starts_with('|')) {
        assert_eq!(
            unescaped_count(line, '|'),
            3,
            "row breaks the table: {line}"
        );
    }
    for ch in ['<', '>', '[', ']', '(', ')', '`', '&', '$', '!', ':'] {
        assert_eq!(unescaped_count(&md, ch), 0, "unescaped {ch:?} in\n{md}");
    }
    // No URL autolink can form: every `:` is escaped (checked above) and `www.` is broken.
    assert!(!md.contains("www."), "{md}");
    // Unicode line separators and bidi overrides never reach the file.
    for c in ['\u{2028}', '\u{85}', '\u{202e}'] {
        assert!(!md.contains(c), "{c:?} in\n{md}");
    }
    assert!(md.starts_with("# T ===\n\n|"), "{md}");
    assert_eq!(
        md.lines().filter(|l| l.starts_with('|')).count(),
        2 + hostile.len()
    );
    assert_eq!(
        lossy(&out),
        vec![
            ("line_breaks_shown_as_spaces", 3),
            ("control_characters_replaced", 1),
        ]
    );
}

#[test]
fn markdown_marks_approximations_and_warnings() {
    let (md, out) = run(Format::Markdown, &sample());
    assert!(md.contains("| \u{2248} 0.1 |"), "{md}");
    assert!(md.contains("| -5 |"), "{md}");
    assert!(
        md.contains("- \u{26a0} Input was rounded at step 2\n"),
        "{md}"
    );
    assert!(md.contains("Speed \\[m/s\\]"), "{md}");
    assert!(out
        .manifest
        .notes
        .iter()
        .any(|n| n.text.contains("marked with")));
}

// ------------------------------------------------------------------ LaTeX

#[test]
fn latex_neutralizes_hostile_text() {
    let hostile = [
        "\\input{/etc/passwd}",
        "\\write18{rm -rf /}",
        "[2pt] after row",
        "*star",
        "^^5cinput",
        "100% & more_x #1 ~ {}",
        "a\n\nb",
    ];
    let rows = hostile.iter().map(|h| vec![text(h), num("-2")]).collect();
    let t = ExportTable::new(
        None,
        vec![Column::new("c", None), Column::new("n", None)],
        rows,
        vec![],
    )
    .unwrap();
    let (tex, _) = run(Format::Latex, &t);
    // No user text may form a control word: every backslash we emit is one of ours.
    let ours = [
        "\\begin{tabular}",
        "\\end{tabular}",
        "\\hline",
        "\\textbackslash{}",
        "\\textasciicircum{}",
        "\\textasciitilde{}",
        "\\textminus{}",
        "\\\\",
        "\\{",
        "\\}",
        "\\%",
        "\\&",
        "\\_",
        "\\#",
        "\\$",
    ];
    let mut scrubbed = tex.clone();
    for o in ours {
        scrubbed = scrubbed.replace(o, "");
    }
    assert!(!scrubbed.contains('\\'), "stray control sequence in\n{tex}");
    assert!(!tex.contains("\\input") && !tex.contains("\\write18"));
    // Every data row starts with {} so `[2pt]` / `*` cannot attach to the previous `\\`.
    let body: Vec<&str> = tex.lines().filter(|l| l.ends_with(" \\\\")).collect();
    assert_eq!(body.len(), hostile.len() + 1);
    assert!(body.iter().all(|l| l.starts_with("{}")));
    // A blank line inside a cell would end the paragraph and break the table.
    assert!(!tex.contains("\n\n"));
    // Unescaped braces stay balanced.
    assert_eq!(unescaped_count(&tex, '{'), unescaped_count(&tex, '}'));
    assert!(tex.contains("\\textminus{}2"));
}

#[test]
fn latex_title_approx_units_and_warnings() {
    let (tex, _) = run(Format::Latex, &sample());
    assert!(
        tex.starts_with("\\textbf{Run \\#1: 50\\% done}\\par\\medskip\n"),
        "{tex}"
    );
    assert!(tex.contains("$\\approx$\\,0.1"), "{tex}");
    assert!(tex.contains("Speed [m/s]"), "{tex}");
    assert!(
        tex.contains("\\begin{itemize}\n\\item {}Input was rounded at step 2\n\\end{itemize}\n")
    );
}

// ------------------------------------------------------------------ limits

#[test]
fn row_cap_refuses_one_over_and_accepts_exactly_the_cap() {
    // The agreed v4.0 cap, written as a literal so a changed constant cannot pass unnoticed.
    assert_eq!(MAX_ROWS, 100_000);
    let cols = vec![Column::new("n", None)];
    let at_cap: Vec<Vec<Cell>> = (0..MAX_ROWS).map(|_| vec![num("1")]).collect();
    let t = ExportTable::new(None, cols.clone(), at_cap, vec![]).unwrap();
    let out = export(&req(Format::Csv), &t).unwrap();
    assert_eq!(
        out.artifact.bytes.len(),
        "n\r\n".len() + MAX_ROWS * "1\r\n".len()
    );

    let over: Vec<Vec<Cell>> = (0..=MAX_ROWS).map(|_| vec![num("1")]).collect();
    assert_eq!(
        ExportTable::new(None, cols, over, vec![]),
        Err(ExportError::TooLarge { limit: Limit::Rows })
    );
}

#[test]
fn row_cap_is_checked_on_the_json_path_too() {
    let row = r#"[{"kind":"number","value":"1"}]"#;
    let rows = vec![row; MAX_ROWS + 1].join(",");
    let json = format!(r#"{{"columns":[{{"name":"n"}}],"rows":[{rows}]}}"#);
    let e = ExportTable::from_json(&json).unwrap_err();
    assert_eq!(e, ExportError::TooLarge { limit: Limit::Rows });
}

#[test]
fn other_table_limits_refuse() {
    let one = || vec![Column::new("n", None)];
    let long = "x".repeat(export_core::limits::MAX_TEXT_BYTES + 1);
    assert_eq!(
        ExportTable::new(None, one(), vec![vec![text(&long)]], vec![]),
        Err(ExportError::TooLarge {
            limit: Limit::TextBytes
        })
    );
    let warnings = vec!["w".to_string(); export_core::limits::MAX_WARNINGS + 1];
    assert_eq!(
        ExportTable::new(None, one(), vec![], warnings),
        Err(ExportError::TooLarge {
            limit: Limit::Warnings
        })
    );
    let cols = (0..=export_core::limits::MAX_COLUMNS).map(|i| Column::new(i.to_string(), None));
    assert_eq!(
        ExportTable::new(None, cols.collect(), vec![], vec![]),
        Err(ExportError::TooLarge {
            limit: Limit::Columns
        })
    );
    assert!(matches!(
        ExportTable::new(None, vec![], vec![], vec![]),
        Err(ExportError::InvalidRequest { .. })
    ));
}

// ------------------------------------------------------------------ table and request validation

fn table_err(json: &str) -> ExportError {
    ExportTable::from_json(json).unwrap_err()
}

#[test]
fn table_json_refuses_bad_cells() {
    let wrap = |cell: &str| format!(r#"{{"columns":[{{"name":"n"}}],"rows":[[{cell}]]}}"#);
    for (cell, reason) in [
        (
            r#"{"kind":"number","value":-5}"#,
            "numbers_must_be_decimal_strings",
        ),
        (r#"{"kind":"number","value":"+5"}"#, "not_a_decimal_number"),
        (
            r#"{"kind":"number","value":"=1+1"}"#,
            "not_a_decimal_number",
        ),
        (r#"{"kind":"number","value":""}"#, "empty_number"),
        (r#"{"kind":"formula","value":"x"}"#, "unknown_cell_kind"),
        (
            r#"{"kind":"null","value":"x"}"#,
            "null_cell_value_must_be_null",
        ),
        (
            r#"{"kind":"approx","value":"0.1"}"#,
            "approx_needs_provenance",
        ),
        (
            r#"{"kind":"text","value":"x","provenance":"p"}"#,
            "provenance_only_for_approx",
        ),
        (
            r#"{"kind":"text","value":5}"#,
            "numbers_must_be_decimal_strings",
        ),
        (
            r#"{"kind":"text","value":true}"#,
            "value_must_be_a_string_or_null",
        ),
        (r#"{"kind":"text","value":null}"#, "value_must_be_a_string"),
        (r#"{"kind":"failed","value":null}"#, "failed_needs_reason"),
        (
            r#"{"kind":"failed","value":null,"reason":"Not A Code"}"#,
            "failure_reason_must_be_a_code",
        ),
        (
            r#"{"kind":"failed","value":"1","reason":"domain_error"}"#,
            "failed_cell_value_must_be_null",
        ),
        (
            r#"{"kind":"text","value":"x","reason":"domain_error"}"#,
            "reason_only_for_failed",
        ),
    ] {
        let e = table_err(&wrap(cell));
        assert_eq!(e.reason(), Some(reason), "{cell}");
        assert_eq!(e.field().as_deref(), Some("rows[0][0]"), "{cell}");
    }
    let e = table_err(
        r#"{"columns":[{"name":"a"},{"name":"b"}],"rows":[[{"kind":"null","value":null}]]}"#,
    );
    assert_eq!(e.reason(), Some("row_width_differs_from_columns"));
}

#[test]
fn errors_never_echo_user_text() {
    let secret = "SECRET-USER-TEXT-/home/someone";
    let inputs = [
        format!(r#"{{"columns":[{{"name":"n"}}],"rows":[],"{secret}":1}}"#),
        format!(
            r#"{{"columns":[{{"name":"n"}}],"rows":[[{{"kind":"number","value":"{secret}"}}]]}}"#
        ),
        format!(r#"{{"columns":[{{"name":"n"}}],"rows":[[{{"kind":"{secret}","value":"1"}}]]}}"#),
    ];
    for input in inputs {
        let e = ExportTable::from_json(&input).unwrap_err();
        assert!(!e.to_string().contains("SECRET"), "{e}");
        let env = export_json(&request_json("csv"), &input);
        assert!(!env.contains("SECRET"), "{env}");
    }
}

fn request_json(format: &str) -> String {
    format!(
        r#"{{"schemaVersion":"0.2-draft","projectId":"p1","revision":"{REV}","scope":{{"kind":"project"}},"format":"{format}"}}"#
    )
}

#[test]
fn request_validation() {
    let p = r#""scope":{"kind":"project"}"#;
    let bad = [
        (
            format!(r#"{{"schemaVersion":"0.1-draft","projectId":"p","revision":"REV",{p},"format":"csv"}}"#),
            "schemaVersion",
        ),
        (
            format!(r#"{{"schemaVersion":"0.2-draft","projectId":"a/b","revision":"REV",{p},"format":"csv"}}"#),
            "projectId",
        ),
        (
            format!(r#"{{"schemaVersion":"0.2-draft","projectId":"p","revision":"sha256:ABC",{p},"format":"csv"}}"#),
            "revision",
        ),
        (
            format!(r#"{{"schemaVersion":"0.2-draft","projectId":"p","revision":"REV",{p},"format":"docx"}}"#),
            "format",
        ),
        (
            format!(r#"{{"schemaVersion":"0.2-draft","projectId":"p","revision":"REV",{p},"format":"json","options":{{"csvLocale":"locale"}}}}"#),
            "options.csvLocale",
        ),
        (
            format!(r#"{{"schemaVersion":"0.2-draft","projectId":"p","revision":"REV",{p},"format":"json","options":{{"csvMode":"exact_data"}}}}"#),
            "options.csvMode",
        ),
        (
            format!(r#"{{"schemaVersion":"0.2-draft","projectId":"p","revision":"REV",{p},"format":"csv","options":{{"csvMode":"exact_data","csvLocale":"locale"}}}}"#),
            "options.csvLocale",
        ),
        (
            format!(r#"{{"schemaVersion":"0.2-draft","projectId":"p","revision":"REV",{p},"format":"csv","path":"/tmp/x"}}"#),
            "request",
        ),
        (
            r#"{"schemaVersion":"0.2-draft","projectId":"p","revision":"REV","format":"csv"}"#.to_string(),
            "request",
        ),
        (
            r#"{"schemaVersion":"0.2-draft","projectId":"p","revision":"REV","scope":{"kind":"project","objects":["a"]},"format":"csv"}"#.to_string(),
            "scope.objects",
        ),
        (
            r#"{"schemaVersion":"0.2-draft","projectId":"p","revision":"REV","scope":{"kind":"selected_objects","objects":["ok","bad id"],"graph":[{"id":"ok","dependsOn":[]}]},"format":"csv"}"#.to_string(),
            "scope.objects[1]",
        ),
        (
            r#"{"schemaVersion":"0.2-draft","projectId":"p","revision":"REV","scope":{"kind":"selected_objects","objects":["a"],"graph":[{"id":"a","dependsOn":["gone"]}]},"format":"csv"}"#.to_string(),
            "scope.graph",
        ),
        (
            format!(r#"{{"schemaVersion":"0.2-draft","projectId":"p","revision":"REV",{p},"format":"csv","provenance":{{"evidenceStatus":"certified"}}}}"#),
            "provenance.evidenceStatus",
        ),
    ];
    for (json, field) in bad {
        let json = json.replace("REV", REV);
        let e = ExportRequest::from_json(&json).unwrap_err();
        assert_eq!(e.field().as_deref(), Some(field), "{json}");
    }
    let ok = request_json("markdown");
    assert_eq!(
        ExportRequest::from_json(&ok).unwrap().format(),
        Format::Markdown
    );
}

/// A4-014: a selected-object export names its objects and every dependency they need, and
/// nothing unrelated.
#[test]
fn selected_objects_close_over_dependencies_only() {
    let json = format!(
        r#"{{"schemaVersion":"0.2-draft","projectId":"p","revision":"{REV}","scope":{{"kind":"selected_objects","objects":["plot-1"],"graph":[{{"id":"plot-1","dependsOn":["fn-f"]}},{{"id":"fn-f","dependsOn":["const-k"]}},{{"id":"const-k","dependsOn":[]}},{{"id":"unrelated","dependsOn":["const-k"]}}]}},"format":"json"}}"#
    );
    let r = ExportRequest::from_json(&json).unwrap();
    assert_eq!(r.scope().objects(), ["plot-1"]);
    assert_eq!(r.scope().dependencies(), ["const-k", "fn-f"]);
    let out = export(&r, &sample()).unwrap();
    let m: Value = serde_json::from_str(&out.manifest_json).unwrap();
    assert_eq!(m["scope"]["kind"], "selected_objects");
    assert_eq!(m["scope"]["objects"], serde_json::json!(["plot-1"]));
    assert_eq!(
        m["scope"]["dependencies"],
        serde_json::json!(["const-k", "fn-f"])
    );
    assert!(!out.manifest_json.contains("unrelated"));
}

#[test]
fn unbuilt_formats_are_refused_not_faked() {
    for f in [
        Format::Pdf,
        Format::Png,
        Format::Svg,
        Format::Xlsx,
        Format::Bundle,
    ] {
        assert_eq!(
            export(&req(f), &sample()),
            Err(ExportError::FormatNotBuilt { format: f })
        );
    }
}

// ------------------------------------------------------------------ manifest

#[test]
fn manifest_hashes_verify_and_shape_matches_schema() {
    for f in [
        Format::Csv,
        Format::Tsv,
        Format::Json,
        Format::Jsonl,
        Format::Markdown,
        Format::Latex,
    ] {
        let out = export(&req(f), &sample()).unwrap();
        assert_eq!(
            out.manifest_digest,
            export_core::tagged_sha256_hex("agy.manifest.v1", out.manifest_json.as_bytes())
        );
        assert_ne!(
            out.manifest_digest,
            sha256_hex(out.manifest_json.as_bytes())
        );
        let m: Value = serde_json::from_str(&out.manifest_json).unwrap();
        let top: Vec<&String> = m.as_object().unwrap().keys().collect();
        let mut want = vec![
            "schemaVersion",
            "bundleFormat",
            "generator",
            "projectId",
            "sourceRevision",
            "format",
            "scope",
            "provenance",
            "precisionPolicy",
            "columns",
            "cellCounts",
            "warnings",
            "lossyConversions",
            "artifacts",
            "notes",
        ];
        if f == Format::Csv {
            want.push("csv");
        }
        let mut got: Vec<&str> = top.iter().map(|k| k.as_str()).collect();
        got.sort_unstable();
        want.sort_unstable();
        assert_eq!(got, want);
        assert_eq!(m["schemaVersion"], "0.2-draft");
        assert_eq!(m["projectId"], "proj-1");
        assert_eq!(m["precisionPolicy"], "exact_decimal_text");
        assert_eq!(m["provenance"]["precisionTier"], "unknown");
        assert_eq!(m["provenance"]["evidenceStatus"], "unknown");
        assert_eq!(
            m["columns"],
            serde_json::json!([{"name":"Label","unit":null},{"name":"Speed","unit":"m/s"}])
        );
        assert_eq!(
            m["cellCounts"],
            serde_json::json!({"number":2,"exact":1,"text":2,"null":2,"approximate":1,"failed":0})
        );
        assert_eq!(
            m["warnings"],
            serde_json::json!(["Input was rounded at step 2"])
        );
        assert_eq!(m["bundleFormat"], "agy-project-bundle");
        assert_eq!(m["generator"]["name"], "agy-export-core");
        assert_eq!(m["sourceRevision"], REV);
        assert_eq!(m["format"], f.as_str());
        let a = &m["artifacts"][0];
        assert_eq!(a.as_object().unwrap().len(), 5);
        assert_eq!(a["sha256"], sha256_hex(&out.artifact.bytes));
        assert_eq!(a["bytes"], out.artifact.bytes.len());
        assert!(a["path"].as_str().unwrap().starts_with("artifacts/export."));
        for n in m["notes"].as_array().into_iter().flatten() {
            let n = n.as_object().unwrap();
            assert_eq!(n.len(), 3, "a note is exactly key, params and text");
            assert!(n["key"].as_str().unwrap().starts_with("export.note."));
            assert!(n["params"].is_object());
            assert!(n["text"].as_str().unwrap().chars().count() <= 500);
        }
        // Tampering is detected.
        let mut tampered = out.artifact.bytes.clone();
        tampered[0] ^= 1;
        assert!(!out.artifact.verify(&tampered));
        assert!(out.artifact.verify(&out.artifact.bytes));
    }
}

#[test]
fn exports_are_deterministic() {
    for f in [
        Format::Csv,
        Format::Json,
        Format::Jsonl,
        Format::Markdown,
        Format::Latex,
        Format::Tsv,
    ] {
        let a = export(&req(f), &sample()).unwrap();
        let b = export(&req(f), &sample()).unwrap();
        assert_eq!(a, b);
    }
}

#[test]
fn many_approximations_are_counted_exactly_and_listed_briefly() {
    let rows: Vec<Vec<Cell>> = (0..50)
        .map(|_| vec![approx("0.30000000000000004")])
        .collect();
    let t = ExportTable::new(None, vec![Column::new("a", None)], rows, vec![]).unwrap();
    let out = export(&req(Format::Csv), &t).unwrap();
    let notes = out
        .manifest
        .notes
        .iter()
        .map(|n| n.text.as_str())
        .collect::<Vec<_>>()
        .join("\n");
    assert_eq!(
        lossy(&out),
        vec![("approximation_provenance_not_shown", 50)]
    );
    assert_eq!(out.manifest.cell_counts.approximate, 50);
    assert!(notes.contains("R20C1, and 30 more"), "{notes}");
    assert!(!notes.contains("R21C1"));
}

// ------------------------------------------------------------------ JSON envelope

#[test]
fn envelope_success_and_failure() {
    let table =
        r#"{"columns":[{"name":"v","unit":"kg"}],"rows":[[{"kind":"number","value":"-2.50"}]]}"#;
    let env: Value = serde_json::from_str(&export_json(&request_json("csv"), table)).unwrap();
    assert_eq!(env["ok"], "true");
    assert_eq!(env["result"]["artifact"]["text"], "v [kg]\r\n-2.50\r\n");
    assert_eq!(
        env["result"]["artifact"]["sha256"],
        sha256_hex("v [kg]\r\n-2.50\r\n".as_bytes())
    );
    assert_eq!(
        env["result"]["manifest"]["artifacts"][0]["fidelity"],
        "lossless"
    );

    let env: Value = serde_json::from_str(&export_json(&request_json("pdf"), table)).unwrap();
    assert_eq!(env["ok"], "false");
    assert_eq!(env["error"]["code"], "format_not_built");

    let huge = "x".repeat(export_core::limits::MAX_REQUEST_JSON_BYTES + 1);
    let env: Value = serde_json::from_str(&export_json(&huge, table)).unwrap();
    assert_eq!(env["error"]["code"], "too_large");
    assert_eq!(env["error"]["field"], "request_json_bytes");
}
