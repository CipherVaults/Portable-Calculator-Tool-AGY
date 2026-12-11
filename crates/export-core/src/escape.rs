// Copyright 2026 Ahmed Emara
// SPDX-License-Identifier: Apache-2.0

//! Per-format escaping of text. These functions only ever see text cells, exact expressions,
//! titles, headers and warnings. Validated decimal numbers bypass them because the decimal
//! grammar cannot express a formula, a command or markup.

/// Leading characters that make a spreadsheet treat a text field as a formula: the OWASP CSV
/// injection list, the full-width forms of `= + - @`, and U+FEFF (a byte-order mark at the very
/// start of a file is dropped by Excel and by `utf-8-sig` readers, exposing what follows).
pub const FORMULA_LEAD: [char; 11] = [
    '=', '+', '-', '@', '\t', '\r', '\u{ff1d}', '\u{ff0b}', '\u{ff0d}', '\u{ff20}', '\u{feff}',
];

/// True when a spreadsheet could read `s` as a formula.
pub fn needs_formula_guard(s: &str) -> bool {
    s.starts_with(FORMULA_LEAD)
}

/// Prefix a formula-looking text with `'`. Returns the text and whether it was guarded.
pub fn formula_guard(s: &str) -> (String, bool) {
    if needs_formula_guard(s) {
        (format!("'{s}"), true)
    } else {
        (s.to_string(), false)
    }
}

/// TSV readers such as Python `csv` and pandas treat a leading `"` as a text qualifier and
/// strip it, so `"=f()"` would reach the spreadsheet as `=f()`. TSV adds `"` to the leads.
pub fn needs_tsv_formula_guard(s: &str) -> bool {
    needs_formula_guard(s) || s.starts_with('"')
}

/// Characters that force CSV quoting whatever separator is in use. Both list separators (`,`
/// and `;`) and TAB are included because spreadsheets split a `.csv` on the separator of the
/// person's system, not the one the file was written with.
pub const CSV_QUOTE_TRIGGERS: [char; 6] = [',', ';', '\t', '"', '\r', '\n'];

/// RFC 4180 field quoting: quote when the field is empty or holds `,` `;` TAB `"` CR or LF;
/// double every inner quote. An empty field is quoted so empty text is not a missing value.
pub fn csv_quote(field: &str) -> String {
    if field.is_empty() || field.contains(CSV_QUOTE_TRIGGERS) {
        format!("\"{}\"", field.replace('"', "\"\""))
    } else {
        field.to_string()
    }
}

/// True when the first header field would read as Excel's `sep=` separator directive.
pub fn is_separator_directive(first_field: &str) -> bool {
    first_field
        .get(..4)
        .is_some_and(|p| p.eq_ignore_ascii_case("sep="))
}

/// TSV escaping (Linear TSV convention): `\` `TAB` `LF` `CR` become `\\` `\t` `\n` `\r`.
pub fn tsv_escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for ch in s.chars() {
        match ch {
            '\\' => out.push_str("\\\\"),
            '\t' => out.push_str("\\t"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            c => out.push(c),
        }
    }
    out
}

/// LaTeX text-mode escaping of the ten special characters. No user string can open a control
/// sequence, a group, a math shift, a comment, an alignment tab or a `^^` character code.
pub fn latex_escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for ch in s.chars() {
        match ch {
            '\\' => out.push_str("\\textbackslash{}"),
            '#' => out.push_str("\\#"),
            '$' => out.push_str("\\$"),
            '%' => out.push_str("\\%"),
            '&' => out.push_str("\\&"),
            '_' => out.push_str("\\_"),
            '{' => out.push_str("\\{"),
            '}' => out.push_str("\\}"),
            '~' => out.push_str("\\textasciitilde{}"),
            '^' => out.push_str("\\textasciicircum{}"),
            c => out.push(c),
        }
    }
    out
}

/// Characters backslash-escaped in Markdown.
///
/// The CommonMark specials from the design vectors, plus `&` (would start an entity reference,
/// so `&amp;` would show as `&`), `$` (starts math on GitHub and GitLab) and `:` (stops GFM
/// autolinks such as `http://localhost/x` and `:emoji:` codes). All are ASCII punctuation,
/// which CommonMark lets any character be escaped as.
pub const MARKDOWN_SPECIAL: &str = "\\`*_{}[]()#+-.!|<>~&$:";

/// Markdown escaping: every special gets a backslash, so no user text can form a link, an
/// image, raw HTML, emphasis, a table pipe, a heading, a list or math.
pub fn markdown_escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for ch in s.chars() {
        if MARKDOWN_SPECIAL.contains(ch) {
            out.push('\\');
        }
        out.push(ch);
    }
    out
}

/// XML text escaping for SVG text nodes and attribute values.
pub fn xml_escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for ch in s.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            c => out.push(c),
        }
    }
    out
}

/// What [`flatten_for_markup`] had to change.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Flattened {
    pub line_breaks: bool,
    pub control_chars: bool,
}

/// True for Unicode's bidirectional controls: the Arabic letter mark (U+061C), the left-to-right
/// and right-to-left marks (U+200E, U+200F), and the embedding, override and isolate controls
/// (U+202A..U+202E, U+2066..U+2069). They can make text display differently from how it is
/// stored.
pub fn is_bidi_control(c: char) -> bool {
    matches!(
        c,
        '\u{061c}' | '\u{200e}' | '\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}'
    )
}

/// The three bidi marks (U+061C, U+200E, U+200F). Arabic and Hebrew text uses them legitimately,
/// and they only set the direction of one invisible character, so markup output keeps them;
/// file names refuse them with the other bidi controls.
pub fn is_bidi_mark(c: char) -> bool {
    matches!(c, '\u{061c}' | '\u{200e}' | '\u{200f}')
}

/// Characters that are invisible or change how text around them reads, and so have no place in
/// a file name: soft hyphen, zero-width space, word joiner and invisible operators, line and
/// paragraph separators, the byte-order mark, deprecated format controls, interlinear
/// annotation marks, shorthand format controls, blank fillers that render as nothing (Hangul
/// fillers, braille blank, combining grapheme joiner, Khmer inherent vowels), invisible
/// musical-symbol controls, Unicode tag characters and unassigned code points in those blocks.
///
/// Allowed because ordinary names need them: zero-width non-joiner and joiner (Persian, Indic
/// scripts, emoji sequences), variation selectors (emoji such as U+2764 U+FE0F, Japanese
/// ideograph variants) and the Mongolian vowel separator and free variation selectors.
/// Tag characters stay refused, so subdivision flag emoji are refused too: tags can carry
/// hidden ASCII text.
pub fn is_invisible_format_char(c: char) -> bool {
    matches!(
        c,
        '\u{00ad}'
            | '\u{034f}'
            | '\u{115f}'
            | '\u{1160}'
            | '\u{17b4}'
            | '\u{17b5}'
            | '\u{200b}'
            | '\u{2028}'
            | '\u{2029}'
            | '\u{2060}'..='\u{2065}'
            | '\u{206a}'..='\u{206f}'
            | '\u{2800}'
            | '\u{3164}'
            | '\u{feff}'
            | '\u{ffa0}'
            | '\u{fff0}'..='\u{fffb}'
            | '\u{1bca0}'..='\u{1bca3}'
            | '\u{1d173}'..='\u{1d17a}'
            | '\u{e0000}'..='\u{e00ff}'
            | '\u{e01f0}'..='\u{e0fff}'
    )
}

/// Prepare text for a one-line markup slot (a table cell, heading or list item): each CR, LF,
/// CRLF, NEL (U+0085), LINE SEPARATOR or PARAGRAPH SEPARATOR becomes one space; other control
/// characters (C0 except TAB, DEL, C1) and bidi controls become U+FFFD. Markdown tables and
/// LaTeX `tabular` cells cannot hold a line break.
pub fn flatten_for_markup(s: &str) -> (String, Flattened) {
    let mut out = String::with_capacity(s.len());
    let mut flags = Flattened::default();
    let mut chars = s.chars().peekable();
    while let Some(ch) = chars.next() {
        match ch {
            '\r' => {
                if chars.peek() == Some(&'\n') {
                    chars.next();
                }
                out.push(' ');
                flags.line_breaks = true;
            }
            '\n' | '\u{85}' | '\u{2028}' | '\u{2029}' => {
                out.push(' ');
                flags.line_breaks = true;
            }
            '\t' => out.push('\t'),
            c if c.is_control() || (is_bidi_control(c) && !is_bidi_mark(c)) => {
                out.push('\u{fffd}');
                flags.control_chars = true;
            }
            c => out.push(c),
        }
    }
    (out, flags)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn guard_covers_every_lead() {
        for lead in FORMULA_LEAD {
            let s = format!("{lead}x");
            assert!(needs_formula_guard(&s), "{s:?}");
        }
        assert!(!needs_formula_guard("x=1"));
        assert!(!needs_formula_guard(""));
        assert!(needs_tsv_formula_guard("\"=f()\""));
        assert!(!needs_formula_guard("\"=f()\""));
    }

    #[test]
    fn csv_quotes_every_separator_and_empty_text() {
        assert_eq!(csv_quote("a,b"), "\"a,b\"");
        assert_eq!(csv_quote("a;b"), "\"a;b\"");
        assert_eq!(csv_quote("a\tb"), "\"a\tb\"");
        assert_eq!(csv_quote(""), "\"\"");
        assert_eq!(csv_quote("a\"b"), "\"a\"\"b\"");
        assert_eq!(csv_quote("plain"), "plain");
        assert!(is_separator_directive("SEP=;"));
        assert!(!is_separator_directive("se"));
    }

    #[test]
    fn flatten_handles_crlf_once() {
        let (s, f) = flatten_for_markup("a\r\nb\rc\nd\u{0}e\u{7f}f\u{2028}g\u{85}h\u{202e}i\u{9b}");
        assert_eq!(s, "a b c d\u{fffd}e\u{fffd}f g h\u{fffd}i\u{fffd}");
        assert!(f.line_breaks && f.control_chars);
    }
}
