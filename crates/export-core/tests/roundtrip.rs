// Copyright 2026 Ahmed Emara
// SPDX-License-Identifier: Apache-2.0

//! Seeded random round trips: write random tables full of separators, quotes, line breaks and
//! formula characters, read them back with independent minimal RFC 4180 / Linear TSV readers,
//! and require every value to come back exactly (text that looks like a formula comes back with
//! exactly one leading apostrophe).

use export_core::escape::FORMULA_LEAD;
use export_core::Scope;
use export_core::{
    export, Cell, Column, CsvLocale, Decimal, ExportOptions, ExportRequest, ExportTable, Format,
};

const REV: &str = "sha256:4444444444444444444444444444444444444444444444444444444444444444";

struct Rng(u64);
impl Rng {
    fn next(&mut self) -> u64 {
        // xorshift64*
        self.0 ^= self.0 >> 12;
        self.0 ^= self.0 << 25;
        self.0 ^= self.0 >> 27;
        self.0.wrapping_mul(0x2545_f491_4f6c_dd1d)
    }
    fn below(&mut self, n: usize) -> usize {
        (self.next() % n as u64) as usize
    }
}

const ALPHABET: &[char] = &[
    'a',
    'Z',
    '0',
    '9',
    ' ',
    ',',
    ';',
    '"',
    '\'',
    '\n',
    '\r',
    '\t',
    '\\',
    '=',
    '+',
    '-',
    '@',
    '\u{ff1d}',
    '\u{ff0b}',
    '\u{ff0d}',
    '\u{ff20}',
    '\u{e9}',
    '\u{1f600}',
    '|',
    '.',
];

fn random_text(rng: &mut Rng) -> String {
    let len = rng.below(12);
    (0..len)
        .map(|_| ALPHABET[rng.below(ALPHABET.len())])
        .collect()
}

fn random_number(rng: &mut Rng) -> String {
    let mut s = String::new();
    if rng.below(2) == 0 {
        s.push('-');
    }
    s.push_str(&(rng.next() % 100_000).to_string());
    if rng.below(2) == 0 {
        s.push('.');
        s.push_str(&format!("{:03}", rng.next() % 1000));
    }
    if rng.below(4) == 0 {
        s.push_str(&format!("e-{}", rng.below(400)));
    }
    s
}

fn random_table(rng: &mut Rng) -> ExportTable {
    let ncols = 1 + rng.below(5);
    let columns = (0..ncols)
        .map(|_| Column::new(random_text(rng), None))
        .collect();
    let rows = (0..rng.below(20))
        .map(|_| {
            (0..ncols)
                .map(|_| match rng.below(4) {
                    0 => Cell::Number(Decimal::parse(&random_number(rng)).unwrap()),
                    1 => Cell::Null,
                    _ => Cell::Text(random_text(rng)),
                })
                .collect()
        })
        .collect();
    ExportTable::new(None, columns, rows, vec![]).unwrap()
}

/// Minimal RFC 4180 reader (CRLF records; LF inside quotes is data).
fn read_csv(s: &str, sep: char) -> Vec<Vec<String>> {
    let mut rows = vec![];
    let mut row = vec![];
    let mut field = String::new();
    let mut chars = s.chars().peekable();
    let mut in_quotes = false;
    while let Some(c) = chars.next() {
        if in_quotes {
            if c == '"' {
                if chars.peek() == Some(&'"') {
                    chars.next();
                    field.push('"');
                } else {
                    in_quotes = false;
                }
            } else {
                field.push(c);
            }
        } else if c == '"' && field.is_empty() {
            in_quotes = true;
        } else if c == sep {
            row.push(std::mem::take(&mut field));
        } else if c == '\r' && chars.peek() == Some(&'\n') {
            chars.next();
            row.push(std::mem::take(&mut field));
            rows.push(std::mem::take(&mut row));
        } else {
            assert!(c != '\r' && c != '\n', "bare line break outside quotes");
            field.push(c);
        }
    }
    assert!(
        !in_quotes && field.is_empty() && row.is_empty(),
        "unterminated record"
    );
    rows
}

fn read_tsv(s: &str) -> Vec<Vec<String>> {
    s.split_terminator('\n')
        .map(|line| {
            line.split('\t')
                .map(|f| {
                    let mut out = String::new();
                    let mut it = f.chars();
                    while let Some(c) = it.next() {
                        if c == '\\' {
                            match it.next() {
                                Some('t') => out.push('\t'),
                                Some('n') => out.push('\n'),
                                Some('r') => out.push('\r'),
                                Some('\\') => out.push('\\'),
                                other => panic!("bad escape {other:?}"),
                            }
                        } else {
                            out.push(c);
                        }
                    }
                    out
                })
                .collect()
        })
        .collect()
}

fn expected_text(s: &str) -> String {
    if s.starts_with(FORMULA_LEAD) {
        format!("'{s}")
    } else {
        s.to_string()
    }
}

fn expected_rows(t: &ExportTable, mark: char, tsv: bool) -> Vec<Vec<String>> {
    let guard_tsv = |s: &str| {
        // TSV escapes first; a raw TAB or CR lead becomes a backslash and is no longer a lead.
        // A leading `"` is guarded too: spreadsheet TSV readers strip quotes, so `"=1+1"` would
        // otherwise arrive as the formula `=1+1`.
        let escaped_lead = s.starts_with(['\t', '\r']);
        if escaped_lead {
            s.to_string()
        } else if s.starts_with('"') {
            format!("'{s}")
        } else {
            expected_text(s)
        }
    };
    let txt = |s: &str| if tsv { guard_tsv(s) } else { expected_text(s) };
    let mut rows = vec![t.columns().iter().map(|c| txt(c.name())).collect()];
    for r in t.rows() {
        rows.push(
            r.iter()
                .map(|c| match c {
                    Cell::Number(d) => d.as_str().replace('.', &mark.to_string()),
                    Cell::Null => String::new(),
                    Cell::Text(s) => txt(s),
                    other => panic!("not generated: {other:?}"),
                })
                .collect(),
        );
    }
    rows
}

#[test]
fn csv_round_trips_random_tables() {
    let mut rng = Rng(0x9e37_79b9_7f4a_7c15);
    for _ in 0..500 {
        let t = random_table(&mut rng);
        for (locale, sep, mark) in [
            (CsvLocale::Canonical, ',', '.'),
            (CsvLocale::Locale, ';', ','),
        ] {
            let opts = ExportOptions {
                csv_locale: Some(locale),
                ..ExportOptions::default()
            };
            let r = ExportRequest::new("p", REV, Scope::project(), Format::Csv, opts).unwrap();
            let out = export(&r, &t).unwrap();
            let text = String::from_utf8(out.artifact.bytes).unwrap();
            assert_eq!(
                read_csv(&text, sep),
                expected_rows(&t, mark, false),
                "{text:?}"
            );
        }
    }
}

#[test]
fn tsv_round_trips_random_tables() {
    let mut rng = Rng(0x0123_4567_89ab_cdef);
    for _ in 0..500 {
        let t = random_table(&mut rng);
        let r = ExportRequest::new(
            "p",
            REV,
            Scope::project(),
            Format::Tsv,
            ExportOptions::default(),
        )
        .unwrap();
        let text = String::from_utf8(export(&r, &t).unwrap().artifact.bytes).unwrap();
        // Unescape; the only change allowed is the formula apostrophe.
        let want = expected_rows(&t, '.', true);
        assert_eq!(read_tsv(&text), want, "{text:?}");
    }
}

#[test]
fn no_text_field_reaches_a_spreadsheet_as_a_formula() {
    let mut rng = Rng(42);
    for _ in 0..500 {
        let t = random_table(&mut rng);
        let r = ExportRequest::new(
            "p",
            REV,
            Scope::project(),
            Format::Csv,
            ExportOptions::default(),
        )
        .unwrap();
        let text = String::from_utf8(export(&r, &t).unwrap().artifact.bytes).unwrap();
        for (ri, row) in read_csv(&text, ',').iter().enumerate() {
            for (ci, field) in row.iter().enumerate() {
                let is_number = ri > 0 && matches!(t.rows()[ri - 1][ci], Cell::Number(_));
                if !is_number {
                    assert!(
                        !field.starts_with(FORMULA_LEAD),
                        "formula reached output: {field:?}"
                    );
                }
            }
        }
    }
}
