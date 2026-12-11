// Copyright 2026 Ahmed Emara
// SPDX-License-Identifier: Apache-2.0

//! Lossless import of existing `portable-calculator-bundle` backups (bundleVersion 1 and 2,
//! schemaVersion 1, as written by `web/src/storage-core.js`) into the revisioned store, and
//! export back to the same bundle.
//!
//! "Lossless" here means: exporting the imported revision gives JSON that holds exactly the
//! same values as the source file. Every number keeps its original spelling (so `1.50`,
//! `-0`, `1e400` and integers beyond 2^53 come back character for character), every string
//! keeps its exact UTF-16 code units (lone surrogates included), and arrays keep their order.
//! Object key order and whitespace are NOT preserved (JSON gives them no meaning); export
//! writes the app's own layout: two-space indent and a final newline.
//!
//! The source file itself is never modified. Duplicate object keys are refused rather than
//! silently resolved, because JSON leaves their meaning open.
//!
//! Encoding of values the canonical profile cannot hold directly (store objects must be
//! integer-only canonical JSON):
//! - a number that is not a plain safe integer: `{"$num": "<original token>"}`;
//! - a string with a lone surrogate: `{"$utf16": "<4 hex digits per UTF-16 unit>"}`;
//! - an object with a key starting with `$` or a key holding a lone surrogate:
//!   `{"$pairs": [[key, value], ...]}`, where each key is a string or a `$utf16` form.
//!
//! Any other object is stored as itself, so an unwrapped object never has a `$` key and the
//! three forms are unambiguous.
//!
//! Store layout (all keys start with `legacy:`):
//! - `legacy:bundle`         source digest, size, the top-level fields except `parts`, and
//!   which parts existed;
//! - `legacy:part:<name>`    settings, countdowns, project and any other part, wrapped as
//!   `{"value": ...}`; history and notes keep a header here;
//! - `legacy:history:NNNNN`, `legacy:notes:NNNNN`   pages of at most 256 items or 8 MiB.

use std::collections::BTreeMap;

use crate::canon::{emit_str, scan_number, string_units_at, tagged_sha256_hex, utf16_cmp, Value};
use crate::error::StoreError;
use crate::ids::{IdempotencyKey, ObjectKey, RevisionId};
use crate::store::{Actor, Change, CommitOutcome, CommitRequest, ProjectStore, MAX_OBJECT_BYTES};
use crate::vfs::Vfs;

/// Largest bundle accepted for import: 128 MiB, the same guard as the web importer.
pub const MAX_BUNDLE_BYTES: usize = 128 * 1024 * 1024;
/// Most items in one history or notes page.
pub const PAGE_ITEMS: usize = 256;
/// Target canonical size of one page.
pub const PAGE_BYTES: usize = 8 * 1024 * 1024;
/// Deepest nesting accepted in a legacy bundle.
pub const MAX_LEGACY_DEPTH: usize = 96;

const BUNDLE_FORMAT: &str = "portable-calculator-bundle";
const LEGACY_FORMAT: &str = "agy.legacy-bundle.v1";
const TAG_SOURCE: &str = "agy.legacy-source.v1";
const PREFIX: &str = "legacy:";
const KNOWN_PARTS: [&str; 5] = ["settings", "countdowns", "history", "notes", "project"];

/// Why a legacy bundle was refused.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LegacyError {
    TooLarge,
    InvalidJson,
    DuplicateKey,
    TooDeep,
    UnknownFormat,
    UnsupportedVersion,
    MissingParts,
}

impl LegacyError {
    pub const fn code(self) -> &'static str {
        match self {
            LegacyError::TooLarge => "bundle_too_large",
            LegacyError::InvalidJson => "invalid_json",
            LegacyError::DuplicateKey => "duplicate_key",
            LegacyError::TooDeep => "too_deep",
            LegacyError::UnknownFormat => "unknown_format",
            LegacyError::UnsupportedVersion => "invalid_version",
            LegacyError::MissingParts => "missing_parts",
        }
    }
}

impl From<LegacyError> for StoreError {
    fn from(e: LegacyError) -> Self {
        StoreError::Invalid(e.code())
    }
}

// --------------------------------------------------------------------- lenient parsing

struct Lenient<'a> {
    s: &'a [u8],
    i: usize,
}

fn tag1(k: &str, v: Value) -> Value {
    let mut m = BTreeMap::new();
    m.insert(k.to_string(), v);
    Value::Obj(m)
}

fn units_hex(units: &[u16]) -> String {
    units.iter().map(|u| format!("{u:04x}")).collect()
}

/// Exact string if the units are valid UTF-16, `None` if any surrogate is unpaired.
fn units_to_string(units: &[u16]) -> Option<String> {
    String::from_utf16(units).ok()
}

impl Lenient<'_> {
    fn ws(&mut self) {
        while matches!(self.s.get(self.i), Some(b' ' | b'\t' | b'\n' | b'\r')) {
            self.i += 1;
        }
    }

    fn lit(&mut self, word: &[u8], v: Value) -> Result<Value, LegacyError> {
        if self.s.get(self.i..self.i + word.len()) == Some(word) {
            self.i += word.len();
            Ok(v)
        } else {
            Err(LegacyError::InvalidJson)
        }
    }

    fn units(&mut self) -> Result<Vec<u16>, LegacyError> {
        let (u, end) = string_units_at(self.s, self.i).map_err(|_| LegacyError::InvalidJson)?;
        self.i = end;
        Ok(u)
    }

    fn value(&mut self, depth: usize) -> Result<Value, LegacyError> {
        if depth > MAX_LEGACY_DEPTH {
            return Err(LegacyError::TooDeep);
        }
        self.ws();
        match self.s.get(self.i) {
            Some(b'n') => self.lit(b"null", Value::Null),
            Some(b't') => self.lit(b"true", Value::Bool(true)),
            Some(b'f') => self.lit(b"false", Value::Bool(false)),
            Some(b'"') => {
                let u = self.units()?;
                Ok(match units_to_string(&u) {
                    Some(s) => Value::Str(s),
                    None => tag1("$utf16", Value::Str(units_hex(&u))),
                })
            }
            Some(b'[') => {
                self.i += 1;
                let mut items = Vec::new();
                self.ws();
                if self.s.get(self.i) == Some(&b']') {
                    self.i += 1;
                    return Ok(Value::Arr(items));
                }
                loop {
                    items.push(self.value(depth + 1)?);
                    self.ws();
                    match self.s.get(self.i) {
                        Some(b',') => self.i += 1,
                        Some(b']') => {
                            self.i += 1;
                            return Ok(Value::Arr(items));
                        }
                        _ => return Err(LegacyError::InvalidJson),
                    }
                }
            }
            Some(b'{') => {
                self.i += 1;
                let mut pairs: Vec<(Vec<u16>, Value)> = Vec::new();
                let mut seen: std::collections::HashSet<Vec<u16>> =
                    std::collections::HashSet::new();
                self.ws();
                if self.s.get(self.i) == Some(&b'}') {
                    self.i += 1;
                    return Ok(Value::Obj(BTreeMap::new()));
                }
                loop {
                    self.ws();
                    let k = self.units()?;
                    self.ws();
                    if self.s.get(self.i) != Some(&b':') {
                        return Err(LegacyError::InvalidJson);
                    }
                    self.i += 1;
                    let v = self.value(depth + 1)?;
                    if !seen.insert(k.clone()) {
                        return Err(LegacyError::DuplicateKey);
                    }
                    pairs.push((k, v));
                    self.ws();
                    match self.s.get(self.i) {
                        Some(b',') => self.i += 1,
                        Some(b'}') => {
                            self.i += 1;
                            return Ok(encode_object(pairs));
                        }
                        _ => return Err(LegacyError::InvalidJson),
                    }
                }
            }
            Some(_) => {
                let tok = scan_number(self.s, self.i).ok_or(LegacyError::InvalidJson)?;
                let text = self
                    .s
                    .get(self.i..self.i + tok.len)
                    .ok_or(LegacyError::InvalidJson)?;
                self.i += tok.len;
                let text = std::str::from_utf8(text).map_err(|_| LegacyError::InvalidJson)?;
                Ok(encode_number(text, tok.has_frac || tok.has_exp))
            }
            None => Err(LegacyError::InvalidJson),
        }
    }
}

fn encode_number(text: &str, non_integer: bool) -> Value {
    if !non_integer && text != "-0" {
        if let Ok(n) = text.parse::<i64>() {
            if let Ok(v) = Value::int(n) {
                return v;
            }
        }
    }
    tag1("$num", Value::Str(text.to_string()))
}

fn encode_object(pairs: Vec<(Vec<u16>, Value)>) -> Value {
    let plain: Option<BTreeMap<String, Value>> = pairs
        .iter()
        .map(|(k, v)| {
            units_to_string(k)
                .filter(|s| !s.starts_with('$'))
                .map(|s| (s, v.clone()))
        })
        .collect();
    if let Some(map) = plain {
        return Value::Obj(map);
    }
    let list = pairs
        .into_iter()
        .map(|(k, v)| {
            let key = match units_to_string(&k) {
                Some(s) => Value::Str(s),
                None => tag1("$utf16", Value::Str(units_hex(&k))),
            };
            Value::Arr(vec![key, v])
        })
        .collect();
    tag1("$pairs", Value::Arr(list))
}

/// Parses legacy JSON text into the lossless encoding described in the module docs.
pub fn parse_legacy(text: &str) -> Result<Value, LegacyError> {
    if text.len() > MAX_BUNDLE_BYTES {
        return Err(LegacyError::TooLarge);
    }
    let mut p = Lenient {
        s: text.as_bytes(),
        i: 0,
    };
    let v = p.value(0)?;
    p.ws();
    if p.i != p.s.len() {
        return Err(LegacyError::InvalidJson);
    }
    Ok(v)
}

// ---------------------------------------------------------------------------- writing

fn tagged(v: &Value) -> Option<(&str, &Value)> {
    match v.as_obj() {
        Some(m) if m.len() == 1 => {
            let (k, inner) = m.iter().next()?;
            matches!(k.as_str(), "$num" | "$utf16" | "$pairs").then_some((k.as_str(), inner))
        }
        _ => None,
    }
}

fn hex_units(h: &str) -> Option<Vec<u16>> {
    if !h.len().is_multiple_of(4) {
        return None;
    }
    (0..h.len())
        .step_by(4)
        .map(|i| {
            h.get(i..i + 4)
                .and_then(|c| u16::from_str_radix(c, 16).ok())
        })
        .collect()
}

fn write_units(units: &[u16], out: &mut Vec<u8>) {
    out.push(b'"');
    for r in char::decode_utf16(units.iter().copied()) {
        match r {
            Ok(c) => {
                let mut tmp = Vec::new();
                emit_str(c.encode_utf8(&mut [0u8; 4]), &mut tmp);
                // strip the quotes emit_str adds around a single character
                if let Some(inner) = tmp.get(1..tmp.len().saturating_sub(1)) {
                    out.extend_from_slice(inner);
                }
            }
            Err(e) => {
                out.extend_from_slice(format!("\\u{:04x}", e.unpaired_surrogate()).as_bytes())
            }
        }
    }
    out.push(b'"');
}

fn write_key(k: &Value, out: &mut Vec<u8>) -> Result<(), StoreError> {
    match (k, tagged(k)) {
        (Value::Str(s), _) => emit_str(s, out),
        (_, Some(("$utf16", Value::Str(h)))) => write_units(
            &hex_units(h).ok_or(StoreError::Corrupt { what: "legacy" })?,
            out,
        ),
        _ => return Err(StoreError::Corrupt { what: "legacy" }),
    }
    Ok(())
}

fn indent(out: &mut Vec<u8>, level: usize) {
    out.push(b'\n');
    out.extend(std::iter::repeat_n(b' ', level * 2));
}

/// Writes a decoded legacy value as pretty JSON (two-space indent, like `JSON.stringify`).
/// `order` gives a preferred key order for this object (other keys follow, sorted).
fn write_value(
    v: &Value,
    out: &mut Vec<u8>,
    level: usize,
    order: &[&str],
) -> Result<(), StoreError> {
    if level > MAX_LEGACY_DEPTH + 4 {
        return Err(StoreError::Corrupt { what: "legacy" });
    }
    let bad = || StoreError::Corrupt { what: "legacy" };
    if let Some((tag, inner)) = tagged(v) {
        match (tag, inner) {
            ("$num", Value::Str(t)) => {
                // Only re-emit something that really is a JSON number token.
                let tok = scan_number(t.as_bytes(), 0).ok_or_else(bad)?;
                if tok.len != t.len() {
                    return Err(bad());
                }
                out.extend_from_slice(t.as_bytes());
            }
            ("$utf16", Value::Str(h)) => write_units(&hex_units(h).ok_or_else(bad)?, out),
            ("$pairs", Value::Arr(list)) => {
                if list.is_empty() {
                    out.extend_from_slice(b"{}");
                    return Ok(());
                }
                out.push(b'{');
                for (i, pair) in list.iter().enumerate() {
                    let Value::Arr(kv) = pair else {
                        return Err(bad());
                    };
                    let [k, val] = kv.as_slice() else {
                        return Err(bad());
                    };
                    if i > 0 {
                        out.push(b',');
                    }
                    indent(out, level + 1);
                    write_key(k, out)?;
                    out.extend_from_slice(b": ");
                    write_value(val, out, level + 1, &[])?;
                }
                indent(out, level);
                out.push(b'}');
            }
            _ => return Err(bad()),
        }
        return Ok(());
    }
    match v {
        Value::Null => out.extend_from_slice(b"null"),
        Value::Bool(b) => out.extend_from_slice(if *b { b"true" } else { b"false" }),
        Value::Int(n) => out.extend_from_slice(n.to_string().as_bytes()),
        Value::Str(s) => emit_str(s, out),
        Value::Arr(items) => {
            if items.is_empty() {
                out.extend_from_slice(b"[]");
                return Ok(());
            }
            out.push(b'[');
            for (i, item) in items.iter().enumerate() {
                if i > 0 {
                    out.push(b',');
                }
                indent(out, level + 1);
                write_value(item, out, level + 1, &[])?;
            }
            indent(out, level);
            out.push(b']');
        }
        Value::Obj(map) => {
            if map.is_empty() {
                out.extend_from_slice(b"{}");
                return Ok(());
            }
            let mut keys: Vec<&String> = order
                .iter()
                .filter_map(|k| map.get_key_value(*k).map(|(kk, _)| kk))
                .collect();
            let mut rest: Vec<&String> = map
                .keys()
                .filter(|k| !order.contains(&k.as_str()))
                .collect();
            rest.sort_by(|a, b| utf16_cmp(a, b));
            keys.extend(rest);
            out.push(b'{');
            for (i, k) in keys.into_iter().enumerate() {
                if i > 0 {
                    out.push(b',');
                }
                indent(out, level + 1);
                emit_str(k, out);
                out.extend_from_slice(b": ");
                let child = map.get(k).ok_or_else(bad)?;
                write_value(child, out, level + 1, &[])?;
            }
            indent(out, level);
            out.push(b'}');
        }
    }
    Ok(())
}

// -------------------------------------------------------------------------- import

fn key(s: String) -> Result<ObjectKey, StoreError> {
    ObjectKey::new(s)
}

fn wrap_value(v: Value) -> Value {
    tag1("value", v)
}

/// Splits items into pages of at most `PAGE_ITEMS` items and about `PAGE_BYTES` bytes.
fn pages(items: Vec<Value>) -> Result<Vec<Value>, StoreError> {
    let mut out = Vec::new();
    let mut cur: Vec<Value> = Vec::new();
    let mut cur_bytes = 0usize;
    for item in items {
        let n = item.canonical_len()?;
        if n + 64 > MAX_OBJECT_BYTES {
            return Err(StoreError::TooLarge {
                limit: "object_bytes",
            });
        }
        if !cur.is_empty() && (cur.len() >= PAGE_ITEMS || cur_bytes + n > PAGE_BYTES) {
            out.push(tag1("items", Value::Arr(std::mem::take(&mut cur))));
            cur_bytes = 0;
        }
        cur_bytes += n + 1;
        cur.push(item);
    }
    if !cur.is_empty() {
        out.push(tag1("items", Value::Arr(cur)));
    }
    Ok(out)
}

/// The store objects that represent one legacy bundle.
pub fn legacy_objects(text: &str) -> Result<BTreeMap<ObjectKey, Value>, StoreError> {
    let root = parse_legacy(text)?;
    let Value::Obj(mut top) = root else {
        return Err(LegacyError::UnknownFormat.into());
    };
    if top.get("bundleFormat").and_then(Value::as_str) != Some(BUNDLE_FORMAT) {
        return Err(LegacyError::UnknownFormat.into());
    }
    if !matches!(
        top.get("bundleVersion").and_then(Value::as_int),
        Some(1 | 2)
    ) || top.get("schemaVersion").and_then(Value::as_int) != Some(1)
    {
        return Err(LegacyError::UnsupportedVersion.into());
    }
    let Some(Value::Obj(mut parts)) = top.remove("parts") else {
        return Err(LegacyError::MissingParts.into());
    };

    let mut objects = BTreeMap::new();
    let part_names: Vec<Value> = parts.keys().map(|k| Value::str(k.clone())).collect();

    for name in ["history", "notes"] {
        let Some(part) = parts.remove(name) else {
            continue;
        };
        let header = match (name, part) {
            ("history", Value::Obj(mut h)) if matches!(h.get("entries"), Some(Value::Arr(_))) => {
                let Some(Value::Arr(entries)) = h.remove("entries") else {
                    return Err(StoreError::Corrupt { what: "legacy" });
                };
                let count = entries.len();
                let pgs = pages(entries)?;
                let n_pages = pgs.len();
                for (i, page) in pgs.into_iter().enumerate() {
                    objects.insert(key(format!("{PREFIX}history:{i:05}"))?, page);
                }
                Value::object([
                    ("value", Value::Obj(h)),
                    ("itemCount", Value::int(count as i64)?),
                    ("pageCount", Value::int(n_pages as i64)?),
                    ("itemsField", Value::str("entries")),
                ])?
            }
            ("notes", Value::Arr(notes)) => {
                let count = notes.len();
                let pgs = pages(notes)?;
                let n_pages = pgs.len();
                for (i, page) in pgs.into_iter().enumerate() {
                    objects.insert(key(format!("{PREFIX}notes:{i:05}"))?, page);
                }
                Value::object([
                    ("itemCount", Value::int(count as i64)?),
                    ("pageCount", Value::int(n_pages as i64)?),
                ])?
            }
            (_, other) => wrap_value(other),
        };
        objects.insert(key(format!("{PREFIX}part:{name}"))?, header);
    }
    for name in ["settings", "countdowns", "project"] {
        if let Some(part) = parts.remove(name) {
            objects.insert(key(format!("{PREFIX}part:{name}"))?, wrap_value(part));
        }
    }
    if !parts.is_empty() {
        objects.insert(
            key(format!("{PREFIX}part:other"))?,
            wrap_value(Value::Obj(parts)),
        );
    }
    objects.insert(
        key(format!("{PREFIX}bundle"))?,
        Value::object([
            ("format", Value::str(LEGACY_FORMAT)),
            (
                "sourceSha256",
                Value::str(tagged_sha256_hex(TAG_SOURCE, text.as_bytes())),
            ),
            ("sourceBytes", Value::int(text.len() as i64)?),
            ("top", Value::Obj(top)),
            ("parts", Value::Arr(part_names)),
        ])?,
    );
    for v in objects.values() {
        if v.canonical_len()? > MAX_OBJECT_BYTES {
            return Err(StoreError::TooLarge {
                limit: "object_bytes",
            });
        }
    }
    Ok(objects)
}

impl<F: Vfs> ProjectStore<F> {
    /// Imports a legacy bundle as one new revision (actor `import`). Earlier `legacy:` objects
    /// are replaced; other objects are kept. Importing the same file again on the same project
    /// replays the first import instead of adding a revision.
    pub fn import_legacy_bundle(
        &self,
        text: &str,
        expected_head: Option<&RevisionId>,
    ) -> Result<CommitOutcome, StoreError> {
        let objects = legacy_objects(text)?;
        let mut changes: Vec<Change> = Vec::new();
        if let Some(h) = expected_head {
            for k in self.read_revision(h)?.objects.keys() {
                if k.as_str().starts_with(PREFIX) && !objects.contains_key(k) {
                    changes.push(Change::Delete { key: k.clone() });
                }
            }
        }
        for (k, body) in objects {
            changes.push(Change::Put { key: k, body });
        }
        // Same file onto the same starting revision = same request, so a retry replays;
        // the same file imported again later (onto another revision) is a new import.
        let mut basis = tagged_sha256_hex(TAG_SOURCE, text.as_bytes()).into_bytes();
        basis.push(b'\n');
        if let Some(h) = expected_head {
            basis.extend_from_slice(h.as_str().as_bytes());
        }
        let digest = tagged_sha256_hex(TAG_SOURCE, &basis);
        let idem = IdempotencyKey::new(format!(
            "legacy-import-{}",
            digest.get(..32).unwrap_or(&digest)
        ))?;
        self.commit(CommitRequest {
            scope: self.project_id().clone(),
            idempotency_key: Some(idem),
            expected_head: expected_head.cloned(),
            changes,
            actor: Actor::Import,
            session: None,
        })
    }

    /// Rebuilds the legacy bundle stored in revision `rev` as JSON text.
    pub fn export_legacy_bundle(&self, rev: &RevisionId) -> Result<String, StoreError> {
        let snap = self.snapshot(rev)?;
        let bad = || StoreError::Corrupt { what: "legacy" };
        let get = |k: String| -> Result<Option<&Value>, StoreError> { Ok(snap.get(&key(k)?)) };
        let meta = get(format!("{PREFIX}bundle"))?.ok_or(StoreError::NotFound {
            what: "legacy_bundle",
        })?;
        let meta = meta.as_obj().ok_or_else(bad)?;
        if meta.get("format").and_then(Value::as_str) != Some(LEGACY_FORMAT) {
            return Err(bad());
        }
        let Some(Value::Obj(top)) = meta.get("top") else {
            return Err(bad());
        };
        let Some(Value::Arr(names)) = meta.get("parts") else {
            return Err(bad());
        };
        let other = match get(format!("{PREFIX}part:other"))? {
            Some(v) => match v.as_obj().and_then(|m| m.get("value")) {
                Some(Value::Obj(m)) => Some(m),
                _ => return Err(bad()),
            },
            None => None,
        };

        let mut parts = BTreeMap::new();
        for n in names {
            let name = n.as_str().ok_or_else(bad)?;
            let value = if KNOWN_PARTS.contains(&name) {
                let hdr = get(format!("{PREFIX}part:{name}"))?.ok_or_else(bad)?;
                let hdr = hdr.as_obj().ok_or_else(bad)?;
                match hdr.get("pageCount").and_then(Value::as_int) {
                    None => hdr.get("value").ok_or_else(bad)?.clone(),
                    Some(n_pages) => {
                        let section = if name == "history" {
                            "history"
                        } else {
                            "notes"
                        };
                        let mut items = Vec::new();
                        for i in 0..n_pages {
                            let page = get(format!("{PREFIX}{section}:{i:05}"))?.ok_or_else(bad)?;
                            match page.as_obj().and_then(|m| m.get("items")) {
                                Some(Value::Arr(a)) => items.extend(a.iter().cloned()),
                                _ => return Err(bad()),
                            }
                        }
                        if hdr.get("itemCount").and_then(Value::as_int) != Some(items.len() as i64)
                        {
                            return Err(bad());
                        }
                        match hdr.get("value") {
                            Some(Value::Obj(h)) => {
                                let mut h = h.clone();
                                h.insert("entries".into(), Value::Arr(items));
                                Value::Obj(h)
                            }
                            None => Value::Arr(items),
                            _ => return Err(bad()),
                        }
                    }
                }
            } else {
                other.and_then(|m| m.get(name)).ok_or_else(bad)?.clone()
            };
            parts.insert(name.to_string(), value);
        }

        let mut bundle = top.clone();
        bundle.insert("parts".into(), Value::Obj(parts));
        let mut out = Vec::new();
        // The app's own field order (storage-core.js buildExportBundle), then the rest.
        write_bundle(&Value::Obj(bundle), &mut out)?;
        out.push(b'\n');
        String::from_utf8(out).map_err(|_| bad())
    }
}

fn write_bundle(v: &Value, out: &mut Vec<u8>) -> Result<(), StoreError> {
    let bad = || StoreError::Corrupt { what: "legacy" };
    let map = v.as_obj().ok_or_else(bad)?;
    const TOP: [&str; 7] = [
        "bundleFormat",
        "bundleVersion",
        "schemaVersion",
        "appVersion",
        "exportedAt",
        "counts",
        "parts",
    ];
    out.push(b'{');
    let mut keys: Vec<&String> = TOP
        .iter()
        .filter_map(|k| map.get_key_value(*k).map(|(kk, _)| kk))
        .collect();
    let mut rest: Vec<&String> = map.keys().filter(|k| !TOP.contains(&k.as_str())).collect();
    rest.sort_by(|a, b| utf16_cmp(a, b));
    keys.extend(rest);
    for (i, k) in keys.into_iter().enumerate() {
        if i > 0 {
            out.push(b',');
        }
        indent(out, 1);
        emit_str(k, out);
        out.extend_from_slice(b": ");
        let child = map.get(k).ok_or_else(bad)?;
        let order: &[&str] = match k.as_str() {
            "parts" => &KNOWN_PARTS,
            "counts" => &[
                "history",
                "countdowns",
                "notes",
                "memorySlots",
                "listFiles",
                "geometryFigures",
            ],
            _ => &[],
        };
        write_value(child, out, 1, order)?;
    }
    indent(out, 0);
    out.push(b'}');
    Ok(())
}
