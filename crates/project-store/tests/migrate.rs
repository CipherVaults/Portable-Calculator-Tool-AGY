// Copyright 2026 Ahmed Emara
// SPDX-License-Identifier: Apache-2.0

//! Import of existing v1/v2 backups. Fixtures `bundle_v1*.json` and `bundle_v2.json` were
//! written by the app's own exporter (see `gen_legacy_fixtures.mjs`); `bundle_edge_v2.json`
//! is hand-written to hold every value JSON allows that the canonical profile does not.

use std::sync::Arc;

use project_store::migrate::{legacy_objects, parse_legacy, MAX_BUNDLE_BYTES};
use project_store::simfs::SimFs;
use project_store::{
    Actor, Change, CommitOutcome, CommitRequest, ObjectKey, ProjectId, ProjectStore, Value,
};

const FIXTURES: [&str; 4] = [
    "bundle_v1.json",
    "bundle_v1_empty.json",
    "bundle_v2.json",
    "bundle_edge_v2.json",
];

fn read(name: &str) -> String {
    let p = format!(
        "{}/tests/fixtures/legacy/{name}",
        env!("CARGO_MANIFEST_DIR")
    );
    std::fs::read_to_string(p).expect("fixture")
}

fn store() -> ProjectStore<Arc<SimFs>> {
    ProjectStore::create(
        Arc::new(SimFs::new()),
        ProjectId::new("legacy").expect("pid"),
    )
    .expect("create")
}

#[test]
fn every_fixture_round_trips_exactly() {
    let out_dir = std::path::Path::new(env!("CARGO_TARGET_TMPDIR")).join("legacy-exports");
    std::fs::create_dir_all(&out_dir).expect("out dir");
    for name in FIXTURES {
        let src = read(name);
        let st = store();
        let out = st.import_legacy_bundle(&src, None).expect(name);
        assert!(
            matches!(out, CommitOutcome::Committed { number: 1, .. }),
            "{name}"
        );
        let rev = st.read_revision(out.head()).expect("rev");
        assert_eq!(rev.actor, Actor::Import);
        let exported = st.export_legacy_bundle(out.head()).expect(name);
        assert!(
            exported.ends_with("}\n"),
            "{name}: app layout ends with a newline"
        );
        assert_eq!(
            parse_legacy(&exported).expect("export parses"),
            parse_legacy(&src).expect("source parses"),
            "{name}: export differs from source"
        );
        // Exporting is stable: a second import of the export gives the same objects.
        assert_eq!(
            legacy_objects(&exported).expect("objects").len(),
            legacy_objects(&src).expect("objects").len(),
        );
        std::fs::write(out_dir.join(name), &exported).expect("write export");
    }
}

#[test]
fn edge_values_keep_their_exact_spelling() {
    let st = store();
    let out = st
        .import_legacy_bundle(&read("bundle_edge_v2.json"), None)
        .expect("import");
    let text = st.export_legacy_bundle(out.head()).expect("export");
    for needle in [
        r#""ratio": 1.50"#,
        r#""tiny": -0.000001"#,
        r#""negZero": -0"#,
        r#""huge": 1e400"#,
        r#""bigInt": 9007199254740993"#,
        r#""exp": 2E-3"#,
        r#""safe": -9007199254740991"#,
        r#""result": 0.3333333333333333"#,
        r#""lone": "a\ud800b""#,
        "\"pair\": \"\u{1F600}\"",
        // Same characters; DEL and "/" need no escape, so they are written as themselves.
        "\"ctrl\": \"\\u0001\\u001f\u{7f}\\b\\f\\n\\r\\t\\\"\\\\/\"",
        "\"sep\": \"\u{2028}\u{2029}\"",
        r#""$num": "not a tag""#,
        r##""$ref": "#/x""##,
        r#""\udc00key": 1"#,
        r#""futureTopLevel": {"#,
        r#""futurePart": {"#,
        r#""extra": "kept""#,
        // One-key objects that look like the internal encoding stay ordinary objects.
        "\"trapNum\": {\n",
        r#""$num": "12""#,
        r#""$utf16": "0041""#,
        r#""$pairs": []"#,
    ] {
        assert!(text.contains(needle), "missing {needle} in:\n{text}");
    }
    // The app's top-level field order is kept.
    let order: Vec<usize> = [
        "\"bundleFormat\"",
        "\"bundleVersion\"",
        "\"schemaVersion\"",
        "\"appVersion\"",
        "\"exportedAt\"",
        "\"counts\"",
        "\"parts\"",
    ]
    .iter()
    .map(|k| text.find(k).expect("top key"))
    .collect();
    assert!(order.windows(2).all(|w| w[0] < w[1]), "top-level order");
}

#[test]
fn large_parts_are_paged() {
    let objects = legacy_objects(&read("bundle_v2.json")).expect("objects");
    let keys: Vec<&str> = objects.keys().map(ObjectKey::as_str).collect();
    // 600 history entries -> pages of 256 -> 3 pages; 2 notes -> 1 page.
    for k in [
        "legacy:bundle",
        "legacy:part:settings",
        "legacy:part:countdowns",
        "legacy:part:history",
        "legacy:part:notes",
        "legacy:part:project",
        "legacy:history:00000",
        "legacy:history:00001",
        "legacy:history:00002",
        "legacy:notes:00000",
    ] {
        assert!(keys.contains(&k), "missing {k}: {keys:?}");
    }
    assert!(!keys.contains(&"legacy:history:00003"));
    assert!(!keys.contains(&"legacy:part:other"));
    let v1 = legacy_objects(&read("bundle_v1.json")).expect("objects");
    assert!(!v1.keys().any(|k| k.as_str() == "legacy:part:project"));
}

#[test]
fn reimport_replays_and_later_import_replaces_only_legacy_objects() {
    let st = store();
    let src = read("bundle_v2.json");
    let first = st.import_legacy_bundle(&src, None).expect("import");
    let again = st.import_legacy_bundle(&src, None).expect("retry");
    assert!(matches!(again, CommitOutcome::Replayed { .. }));
    assert_eq!(again.head(), first.head());

    // A user object added after the import survives a second import.
    let mine = ObjectKey::new("note:mine").expect("key");
    let r2 = st
        .commit(CommitRequest {
            scope: st.project_id().clone(),
            idempotency_key: None,
            expected_head: Some(first.head().clone()),
            changes: vec![Change::Put {
                key: mine.clone(),
                body: Value::object([("text", Value::str("keep me"))]).expect("obj"),
            }],
            actor: Actor::Human,
            session: None,
        })
        .expect("r2");
    let small = read("bundle_v1_empty.json");
    let r3 = st
        .import_legacy_bundle(&small, Some(r2.head()))
        .expect("second import");
    assert_eq!(r3.number(), 3);
    let snap = st.snapshot(r3.head()).expect("snap");
    assert!(snap.contains_key(&mine), "non-legacy object kept");
    assert!(
        !snap.keys().any(|k| k.as_str() == "legacy:history:00000"),
        "old pages removed"
    );
    assert_eq!(
        parse_legacy(&st.export_legacy_bundle(r3.head()).expect("export")),
        parse_legacy(&small)
    );
    // Undo back to the first import restores that bundle exactly.
    let u = st
        .undo_to(
            st.project_id(),
            first.head(),
            Some(r3.head()),
            Actor::Human,
            None,
            None,
        )
        .expect("undo");
    assert_eq!(u.number(), 4);
    assert_eq!(
        parse_legacy(&st.export_legacy_bundle(u.head()).expect("export")),
        parse_legacy(&src)
    );
    st.verify().expect("verify");
}

#[test]
fn bad_bundles_are_refused_without_writing() {
    let st = store();
    let cases: &[(&str, &str)] = &[
        ("not json", "invalid_json"),
        ("{} trailing", "invalid_json"),
        ("\u{feff}{}", "invalid_json"),
        (r#"[]"#, "unknown_format"),
        (
            r#"{"bundleFormat":"other","bundleVersion":1,"schemaVersion":1,"parts":{}}"#,
            "unknown_format",
        ),
        (
            r#"{"bundleFormat":"portable-calculator-bundle","bundleVersion":3,"schemaVersion":1,"parts":{}}"#,
            "invalid_version",
        ),
        (
            r#"{"bundleFormat":"portable-calculator-bundle","bundleVersion":2,"schemaVersion":2,"parts":{}}"#,
            "invalid_version",
        ),
        (
            r#"{"bundleFormat":"portable-calculator-bundle","bundleVersion":1.0,"schemaVersion":1,"parts":{}}"#,
            "invalid_version",
        ),
        (
            r#"{"bundleFormat":"portable-calculator-bundle","bundleVersion":1,"schemaVersion":1}"#,
            "missing_parts",
        ),
        (
            r#"{"bundleFormat":"portable-calculator-bundle","bundleVersion":1,"schemaVersion":1,"parts":[]}"#,
            "missing_parts",
        ),
        (
            r#"{"bundleFormat":"portable-calculator-bundle","bundleVersion":1,"schemaVersion":1,"parts":{"notes":[{"a":1,"a":2}]}}"#,
            "duplicate_key",
        ),
    ];
    for (text, code) in cases {
        let err = st.import_legacy_bundle(text, None).expect_err(text);
        assert_eq!(err.to_string(), format!("invalid: {code}"), "{text}");
    }
    let deep = format!("{}{}", "[".repeat(200), "]".repeat(200));
    assert_eq!(parse_legacy(&deep).expect_err("deep").code(), "too_deep");
    let huge = " ".repeat(MAX_BUNDLE_BYTES + 1);
    assert_eq!(
        parse_legacy(&huge).expect_err("huge").code(),
        "bundle_too_large"
    );
    assert_eq!(st.head().expect("head"), None, "nothing was written");
}
