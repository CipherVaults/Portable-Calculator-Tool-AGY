// Copyright 2026 Ahmed Emara
// SPDX-License-Identifier: Apache-2.0

//! Everything a person reads about an export has a translation key, and every key has a text in
//! all 12 app languages with the same placeholders (`i18n/<locale>.json`).

use std::collections::{BTreeMap, BTreeSet};

use export_core::grant::SinkError;
use export_core::limits::MAX_LISTED_LOCATIONS;
use export_core::messages::{
    csv_mode_message_key, fidelity_message_key, lossy_message_key, LOCALES, LOSSY_CODES,
    MESSAGE_KEYS,
};
use export_core::{
    export, Cell, Column, CsvLocale, CsvMode, Decimal, ExportError, ExportOptions, ExportRequest,
    ExportTable, Fidelity, Format, Limit, Note, Scope,
};

const REV: &str = "sha256:6666666666666666666666666666666666666666666666666666666666666666";

fn catalog_path(locale: &str) -> std::path::PathBuf {
    std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("i18n")
        .join(format!("{locale}.json"))
}

fn catalog(locale: &str) -> BTreeMap<String, String> {
    let raw = std::fs::read(catalog_path(locale)).unwrap();
    serde_json::from_slice(&raw).unwrap()
}

fn placeholders(text: &str) -> BTreeSet<String> {
    let mut out = BTreeSet::new();
    let mut rest = text;
    while let Some(i) = rest.find("{{") {
        let after = &rest[i + 2..];
        let end = after.find("}}").expect("unclosed placeholder");
        out.insert(after[..end].to_string());
        rest = &after[end + 2..];
    }
    out
}

fn known_keys() -> BTreeMap<&'static str, BTreeSet<String>> {
    MESSAGE_KEYS
        .iter()
        .map(|(k, p)| (*k, p.iter().map(|s| s.to_string()).collect()))
        .collect()
}

#[test]
fn every_language_has_exactly_the_keys_with_the_same_placeholders() {
    let known = known_keys();
    assert_eq!(known.len(), MESSAGE_KEYS.len(), "duplicate key");
    let mut seen = BTreeSet::new();
    for locale in LOCALES {
        assert!(seen.insert(locale));
        let cat = catalog(locale);
        let keys: BTreeSet<&str> = cat.keys().map(|k| k.as_str()).collect();
        let want: BTreeSet<&str> = known.keys().copied().collect();
        assert_eq!(keys, want, "{locale}");
        for (key, text) in &cat {
            assert!(!text.trim().is_empty(), "{locale} {key}");
            assert_eq!(text.trim(), text, "{locale} {key}: stray spaces");
            assert_eq!(placeholders(text), known[key.as_str()], "{locale} {key}");
            assert!(
                !text.chars().any(|c| c.is_control()),
                "{locale} {key}: control character"
            );
        }
    }
    assert_eq!(LOCALES.len(), 12);
}

#[test]
fn catalog_files_are_plain_utf8_with_lf_and_sorted_keys() {
    for locale in LOCALES {
        let raw = std::fs::read(catalog_path(locale)).unwrap();
        assert!(!raw.starts_with(&[0xEF, 0xBB, 0xBF]), "{locale}: BOM");
        assert!(!raw.contains(&b'\r'), "{locale}: CR");
        assert!(raw.ends_with(b"}\n"), "{locale}: final newline");
        let text = String::from_utf8(raw).unwrap();
        let keys: Vec<&str> = text
            .lines()
            .filter_map(|l| l.trim_start().strip_prefix('"'))
            .filter_map(|l| l.split('"').next())
            .collect();
        let mut sorted = keys.clone();
        sorted.sort_unstable();
        assert_eq!(keys, sorted, "{locale}: keys not sorted");
    }
}

#[test]
fn translations_are_not_left_in_english() {
    let en = catalog("en");
    for locale in LOCALES.iter().filter(|l| **l != "en") {
        let cat = catalog(locale);
        let same: Vec<_> = cat.iter().filter(|(k, v)| en[*k] == **v).collect();
        assert!(same.is_empty(), "{locale}: {same:?}");
    }
}

fn assert_known(key: &str, params: &[(&str, String)]) {
    let known = known_keys();
    let want = known
        .get(key)
        .unwrap_or_else(|| panic!("{key} is not in the catalog"));
    let got: BTreeSet<String> = params.iter().map(|(n, _)| n.to_string()).collect();
    assert_eq!(&got, want, "{key}");
}

const ALL_LIMITS: [Limit; 20] = [
    Limit::Rows,
    Limit::Columns,
    Limit::Cells,
    Limit::TextBytes,
    Limit::NumberBytes,
    Limit::TitleBytes,
    Limit::ColumnNameBytes,
    Limit::UnitBytes,
    Limit::ProvenanceBytes,
    Limit::Warnings,
    Limit::WarningBytes,
    Limit::OutputBytes,
    Limit::TableJsonBytes,
    Limit::RequestJsonBytes,
    Limit::Objects,
    Limit::DependencyEdges,
    Limit::Receipts,
    Limit::Methods,
    Limit::OpenGrants,
    Limit::GrantBytes,
];

#[test]
fn every_error_has_a_key_and_the_right_placeholders() {
    let mut errors = vec![
        ExportError::InvalidRequest {
            field: "rows[3][1]".into(),
            reason: "bad",
        },
        ExportError::Internal { reason: "x" },
        ExportError::FormatNotBuilt {
            format: Format::Png,
        },
        ExportError::Grant {
            reason: "needs_a_person_to_choose_the_destination",
        },
        ExportError::Grant {
            reason: "manifest_digest_mismatch",
        },
        ExportError::Grant {
            reason: "grant_already_used",
        },
    ];
    errors.extend(ALL_LIMITS.map(|limit| ExportError::TooLarge { limit }));
    errors.extend(
        SinkError::ALL
            .iter()
            .map(|e| ExportError::Grant { reason: e.reason() }),
    );
    for e in &errors {
        assert_known(e.message_key(), &e.message_params());
    }
    // ALL is generated from the same list as the enum, so it holds every variant once.
    let reasons: BTreeSet<_> = SinkError::ALL.iter().map(|e| e.reason()).collect();
    assert_eq!(reasons.len(), SinkError::ALL.len());
    // Too many open save dialogs is not the export being too large.
    assert_eq!(
        ExportError::TooLarge {
            limit: Limit::OpenGrants
        }
        .message_key(),
        "export.error.internal"
    );
    // Every sink failure has its own message.
    let keys: BTreeSet<_> = SinkError::ALL.iter().map(|e| e.message_key()).collect();
    assert_eq!(keys.len(), SinkError::ALL.len());
    for &e in SinkError::ALL {
        assert_eq!(
            ExportError::Grant { reason: e.reason() }.message_key(),
            e.message_key()
        );
    }
}

#[test]
fn limit_messages_show_the_real_limit() {
    let en = catalog("en");
    let fill = |key: &str, params: &[(&str, String)]| {
        params.iter().fold(en[key].clone(), |s, (n, v)| {
            s.replace(&format!("{{{{{n}}}}}"), v)
        })
    };
    let rows = ExportError::TooLarge { limit: Limit::Rows };
    assert_eq!(
        fill(rows.message_key(), &rows.message_params()),
        "This export has more than 100000 rows, the most one file can hold. Nothing was cut off; choose fewer rows."
    );
    let out = ExportError::TooLarge {
        limit: Limit::OutputBytes,
    };
    assert_eq!(
        fill(out.message_key(), &out.message_params()),
        "The file would be larger than 128 MiB, the most one export can be."
    );
}

#[test]
fn every_lossy_code_fidelity_and_csv_mode_has_a_key() {
    let known = known_keys();
    for code in LOSSY_CODES {
        let key = lossy_message_key(code).unwrap();
        assert!(known.contains_key(key), "{code}");
    }
    assert_eq!(lossy_message_key("not_a_code"), None);
    // The writers report no code that is not listed.
    let src = include_str!("../src/writers.rs");
    let reported: BTreeSet<&str> = src
        .split("add(")
        .skip(1)
        .filter_map(|chunk| chunk.trim_start().strip_prefix('"'))
        .map(|chunk| chunk.split('"').next().unwrap())
        .collect();
    assert_eq!(reported, LOSSY_CODES.into_iter().collect::<BTreeSet<_>>());
    for f in [
        Fidelity::Lossless,
        Fidelity::ExactTextWithMarkedApproximations,
        Fidelity::PresentationOnly,
    ] {
        assert!(known.contains_key(fidelity_message_key(f)));
    }
    for m in [CsvMode::SpreadsheetSafe, CsvMode::ExactData] {
        assert!(known.contains_key(csv_mode_message_key(m)));
    }
    // Every catalog key is reachable from one of the above, or is a note or an error.
    for key in known.keys() {
        assert!(
            [
                "export.error.",
                "export.note.",
                "export.lossy.",
                "export.fidelity.",
                "export.csvMode."
            ]
            .iter()
            .any(|p| key.starts_with(p)),
            "{key}"
        );
    }
}

fn approx(v: &str) -> Cell {
    Cell::Approx {
        value: Decimal::parse(v).unwrap(),
        provenance: "float_eval".to_string(),
    }
}

fn notes_of(format: Format, opts: ExportOptions, t: &ExportTable) -> Vec<Note> {
    let r = ExportRequest::new("p", REV, Scope::project(), format, opts).unwrap();
    export(&r, t).unwrap().manifest.notes
}

/// Each note's English text is the catalog's English text with its values filled in, so the
/// manifest and the app say the same thing.
#[test]
fn every_note_matches_its_english_catalog_text() {
    let en = catalog("en");
    let mut seen = BTreeSet::new();
    let check = |notes: Vec<Note>, seen: &mut BTreeSet<&'static str>| {
        for n in notes {
            assert_known(n.key, &n.params);
            let filled = n.params.iter().fold(en[n.key].clone(), |s, (name, v)| {
                s.replace(&format!("{{{{{name}}}}}"), v)
            });
            assert_eq!(n.text, filled, "{}", n.key);
            seen.insert(n.key);
        }
    };
    let many = MAX_LISTED_LOCATIONS + 5;
    let table = |cells: Vec<Cell>| {
        ExportTable::new(
            None,
            vec![Column::new("v", Some("m".to_string()))],
            cells.into_iter().map(|c| vec![c]).collect(),
            vec![],
        )
        .unwrap()
    };
    let failed = || Cell::Failed {
        reason: "domain_error".to_string(),
    };
    let few = table(vec![approx("1.5"), failed()]);
    let lots = table((0..many).flat_map(|_| [approx("1.5"), failed()]).collect());
    for t in [&few, &lots] {
        check(
            notes_of(Format::Csv, ExportOptions::default(), t),
            &mut seen,
        );
        check(
            notes_of(Format::Markdown, ExportOptions::default(), t),
            &mut seen,
        );
    }
    let exact = ExportOptions {
        csv_mode: Some(CsvMode::ExactData),
        ..ExportOptions::default()
    };
    check(notes_of(Format::Csv, exact, &few), &mut seen);
    let locale = ExportOptions {
        csv_locale: Some(CsvLocale::Locale),
        ..ExportOptions::default()
    };
    check(notes_of(Format::Csv, locale, &few), &mut seen);
    let all_notes: BTreeSet<&str> = MESSAGE_KEYS
        .iter()
        .map(|(k, _)| *k)
        .filter(|k| k.starts_with("export.note."))
        .collect();
    assert_eq!(seen, all_notes);
}
