// Copyright 2026 Ahmed Emara
// SPDX-License-Identifier: Apache-2.0

//! Canonical JSON for hashed payloads: RFC 8785 (JCS) restricted to the AGY profile.
//!
//! Profile rules (DESIGN.md section 2.2):
//! - integers only, with |n| <= 2^53 - 1; no JSON floats (decimals travel as strings);
//! - duplicate object keys and lone UTF-16 surrogates are rejected at parse time;
//! - object keys are ordered by UTF-16 code units (RFC 8785 section 3.2.3);
//! - hash = SHA-256(tag || 0x00 || canonical UTF-8 bytes).

use std::cmp::Ordering;
use std::collections::BTreeMap;
use std::fmt;

use sha2::{Digest, Sha256};

/// Largest integer magnitude allowed in a hashed payload (2^53 - 1).
pub const MAX_SAFE_INT: i64 = 9_007_199_254_740_991;

/// Deepest nesting the strict parser accepts.
pub const MAX_DEPTH: usize = 128;

/// Domain tags used for content addressing.
pub const TAG_OBJECT: &str = "agy.object.v1";
pub const TAG_REVISION: &str = "agy.revision.v1";
pub const TAG_MANIFEST: &str = "agy.manifest.v1";
pub const TAG_RECEIPT: &str = "agy.receipt.v1";

/// A JSON value that can be hashed under the AGY profile.
///
/// `Int` values outside the profile range are representable but refused by
/// [`Value::to_canonical`]; use [`Value::int`] to build checked integers.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Value {
    Null,
    Bool(bool),
    Int(i64),
    Str(String),
    Arr(Vec<Value>),
    Obj(BTreeMap<String, Value>),
}

/// Why a payload cannot be parsed or canonicalized.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CanonError {
    FloatNotAllowed,
    IntegerOutOfProfile,
    DuplicateKey,
    LoneSurrogate,
    TooDeep,
    Syntax,
}

impl CanonError {
    /// Stable machine code (matches `vectors/canonical_json.json`).
    pub const fn code(self) -> &'static str {
        match self {
            CanonError::FloatNotAllowed => "float_not_allowed_in_hashed_payload",
            CanonError::IntegerOutOfProfile => "integer_out_of_profile",
            CanonError::DuplicateKey => "duplicate_key",
            CanonError::LoneSurrogate => "lone_surrogate",
            CanonError::TooDeep => "too_deep",
            CanonError::Syntax => "invalid_json",
        }
    }
}

impl fmt::Display for CanonError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.code())
    }
}

impl std::error::Error for CanonError {}

impl Value {
    /// Checked integer constructor.
    pub fn int(n: i64) -> Result<Value, CanonError> {
        if n.unsigned_abs() > MAX_SAFE_INT as u64 {
            return Err(CanonError::IntegerOutOfProfile);
        }
        Ok(Value::Int(n))
    }

    /// Convenience string constructor.
    pub fn str(s: impl Into<String>) -> Value {
        Value::Str(s.into())
    }

    /// Builds an object from `(key, value)` pairs; a repeated key is refused.
    pub fn object<I, K>(pairs: I) -> Result<Value, CanonError>
    where
        I: IntoIterator<Item = (K, Value)>,
        K: Into<String>,
    {
        let mut map = BTreeMap::new();
        for (k, v) in pairs {
            if map.insert(k.into(), v).is_some() {
                return Err(CanonError::DuplicateKey);
            }
        }
        Ok(Value::Obj(map))
    }

    /// Strict profile parser (see module docs).
    pub fn parse(text: &str) -> Result<Value, CanonError> {
        let mut p = Parser {
            s: text.as_bytes(),
            i: 0,
        };
        p.ws();
        let v = p.value(0)?;
        p.ws();
        if p.i != p.s.len() {
            return Err(CanonError::Syntax);
        }
        Ok(v)
    }

    /// RFC 8785 canonical UTF-8 bytes.
    pub fn to_canonical(&self) -> Result<Vec<u8>, CanonError> {
        let mut out = Vec::new();
        emit(self, &mut out, 0)?;
        Ok(out)
    }

    /// Canonical byte length.
    pub fn canonical_len(&self) -> Result<usize, CanonError> {
        Ok(self.to_canonical()?.len())
    }

    pub fn as_obj(&self) -> Option<&BTreeMap<String, Value>> {
        match self {
            Value::Obj(m) => Some(m),
            _ => None,
        }
    }

    pub fn as_str(&self) -> Option<&str> {
        match self {
            Value::Str(s) => Some(s),
            _ => None,
        }
    }

    pub fn as_int(&self) -> Option<i64> {
        match self {
            Value::Int(n) => Some(*n),
            _ => None,
        }
    }
}

/// Orders keys by UTF-16 code units, as RFC 8785 requires.
pub fn utf16_cmp(a: &str, b: &str) -> Ordering {
    a.encode_utf16().cmp(b.encode_utf16())
}

fn emit(v: &Value, out: &mut Vec<u8>, depth: usize) -> Result<(), CanonError> {
    if depth > MAX_DEPTH {
        return Err(CanonError::TooDeep);
    }
    match v {
        Value::Null => out.extend_from_slice(b"null"),
        Value::Bool(true) => out.extend_from_slice(b"true"),
        Value::Bool(false) => out.extend_from_slice(b"false"),
        Value::Int(n) => {
            if n.unsigned_abs() > MAX_SAFE_INT as u64 {
                return Err(CanonError::IntegerOutOfProfile);
            }
            out.extend_from_slice(n.to_string().as_bytes());
        }
        Value::Str(s) => emit_str(s, out),
        Value::Arr(items) => {
            out.push(b'[');
            for (i, item) in items.iter().enumerate() {
                if i > 0 {
                    out.push(b',');
                }
                emit(item, out, depth + 1)?;
            }
            out.push(b']');
        }
        Value::Obj(map) => {
            let mut keys: Vec<&String> = map.keys().collect();
            keys.sort_by(|a, b| utf16_cmp(a, b));
            out.push(b'{');
            for (i, k) in keys.into_iter().enumerate() {
                if i > 0 {
                    out.push(b',');
                }
                emit_str(k, out);
                out.push(b':');
                if let Some(child) = map.get(k) {
                    emit(child, out, depth + 1)?;
                }
            }
            out.push(b'}');
        }
    }
    Ok(())
}

pub(crate) fn emit_str(s: &str, out: &mut Vec<u8>) {
    out.push(b'"');
    for ch in s.chars() {
        match ch {
            '"' => out.extend_from_slice(b"\\\""),
            '\\' => out.extend_from_slice(b"\\\\"),
            '\u{08}' => out.extend_from_slice(b"\\b"),
            '\u{0C}' => out.extend_from_slice(b"\\f"),
            '\n' => out.extend_from_slice(b"\\n"),
            '\r' => out.extend_from_slice(b"\\r"),
            '\t' => out.extend_from_slice(b"\\t"),
            c if (c as u32) < 0x20 => {
                out.extend_from_slice(format!("\\u{:04x}", c as u32).as_bytes());
            }
            c => {
                let mut buf = [0u8; 4];
                out.extend_from_slice(c.encode_utf8(&mut buf).as_bytes());
            }
        }
    }
    out.push(b'"');
}

/// SHA-256(tag || 0x00 || bytes) as lowercase hex.
pub fn tagged_sha256_hex(tag: &str, bytes: &[u8]) -> String {
    let mut h = Sha256::new();
    h.update(tag.as_bytes());
    h.update([0u8]);
    h.update(bytes);
    hex(&h.finalize())
}

/// Canonicalizes `v` and returns its tagged digest as lowercase hex.
pub fn digest_hex(tag: &str, v: &Value) -> Result<String, CanonError> {
    Ok(tagged_sha256_hex(tag, &v.to_canonical()?))
}

/// Lowercase hex encoding.
pub fn hex(bytes: &[u8]) -> String {
    const DIGITS: &[u8; 16] = b"0123456789abcdef";
    let mut s = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        s.push(DIGITS[(b >> 4) as usize] as char);
        s.push(DIGITS[(b & 0x0f) as usize] as char);
    }
    s
}

struct Parser<'a> {
    s: &'a [u8],
    i: usize,
}

impl Parser<'_> {
    fn ws(&mut self) {
        while let Some(&c) = self.s.get(self.i) {
            if matches!(c, b' ' | b'\t' | b'\n' | b'\r') {
                self.i += 1;
            } else {
                break;
            }
        }
    }

    fn peek(&self) -> Option<u8> {
        self.s.get(self.i).copied()
    }

    fn lit(&mut self, word: &[u8], v: Value) -> Result<Value, CanonError> {
        if self.s.get(self.i..self.i + word.len()) == Some(word) {
            self.i += word.len();
            Ok(v)
        } else {
            Err(CanonError::Syntax)
        }
    }

    fn value(&mut self, depth: usize) -> Result<Value, CanonError> {
        if depth > MAX_DEPTH {
            return Err(CanonError::TooDeep);
        }
        match self.peek() {
            Some(b'{') => self.object(depth),
            Some(b'[') => self.array(depth),
            Some(b'"') => Ok(Value::Str(self.string()?)),
            Some(b't') => self.lit(b"true", Value::Bool(true)),
            Some(b'f') => self.lit(b"false", Value::Bool(false)),
            Some(b'n') => self.lit(b"null", Value::Null),
            Some(c) if c == b'-' || c.is_ascii_digit() => self.number(),
            _ => Err(CanonError::Syntax),
        }
    }

    fn object(&mut self, depth: usize) -> Result<Value, CanonError> {
        self.i += 1;
        let mut map = BTreeMap::new();
        self.ws();
        if self.peek() == Some(b'}') {
            self.i += 1;
            return Ok(Value::Obj(map));
        }
        loop {
            self.ws();
            if self.peek() != Some(b'"') {
                return Err(CanonError::Syntax);
            }
            let key = self.string()?;
            self.ws();
            if self.peek() != Some(b':') {
                return Err(CanonError::Syntax);
            }
            self.i += 1;
            self.ws();
            let v = self.value(depth + 1)?;
            if map.insert(key, v).is_some() {
                return Err(CanonError::DuplicateKey);
            }
            self.ws();
            match self.peek() {
                Some(b',') => self.i += 1,
                Some(b'}') => {
                    self.i += 1;
                    return Ok(Value::Obj(map));
                }
                _ => return Err(CanonError::Syntax),
            }
        }
    }

    fn array(&mut self, depth: usize) -> Result<Value, CanonError> {
        self.i += 1;
        let mut items = Vec::new();
        self.ws();
        if self.peek() == Some(b']') {
            self.i += 1;
            return Ok(Value::Arr(items));
        }
        loop {
            self.ws();
            items.push(self.value(depth + 1)?);
            self.ws();
            match self.peek() {
                Some(b',') => self.i += 1,
                Some(b']') => {
                    self.i += 1;
                    return Ok(Value::Arr(items));
                }
                _ => return Err(CanonError::Syntax),
            }
        }
    }

    fn number(&mut self) -> Result<Value, CanonError> {
        let tok = scan_number(self.s, self.i).ok_or(CanonError::Syntax)?;
        let text = &self.s[self.i..self.i + tok.len];
        self.i += tok.len;
        if tok.has_frac || tok.has_exp {
            return Err(CanonError::FloatNotAllowed);
        }
        let (neg, digits) = match text.split_first() {
            Some((b'-', rest)) => (true, rest),
            _ => (false, text),
        };
        if digits.len() > 16 {
            return Err(CanonError::IntegerOutOfProfile);
        }
        let mut n: i64 = 0;
        for d in digits {
            n = n * 10 + i64::from(d - b'0');
        }
        if n > MAX_SAFE_INT {
            return Err(CanonError::IntegerOutOfProfile);
        }
        Ok(Value::Int(if neg { -n } else { n }))
    }

    fn hex4(&mut self) -> Result<u16, CanonError> {
        let h = self.s.get(self.i..self.i + 4).ok_or(CanonError::Syntax)?;
        let mut v: u16 = 0;
        for &c in h {
            let d = (c as char).to_digit(16).ok_or(CanonError::Syntax)?;
            v = v * 16 + d as u16;
        }
        self.i += 4;
        Ok(v)
    }

    fn string(&mut self) -> Result<String, CanonError> {
        let units = parse_string_units(self)?;
        String::from_utf16(&units).map_err(|_| CanonError::LoneSurrogate)
    }
}

/// Shape of a JSON number token starting at `start`.
pub(crate) struct NumberToken {
    pub len: usize,
    pub has_frac: bool,
    pub has_exp: bool,
}

/// Scans an RFC 8259 number token; `None` if malformed.
pub(crate) fn scan_number(s: &[u8], start: usize) -> Option<NumberToken> {
    let mut i = start;
    if s.get(i) == Some(&b'-') {
        i += 1;
    }
    match s.get(i) {
        Some(b'0') => i += 1,
        Some(c) if c.is_ascii_digit() => {
            while s.get(i).is_some_and(u8::is_ascii_digit) {
                i += 1;
            }
        }
        _ => return None,
    }
    let mut has_frac = false;
    if s.get(i) == Some(&b'.') {
        i += 1;
        let d0 = i;
        while s.get(i).is_some_and(u8::is_ascii_digit) {
            i += 1;
        }
        if i == d0 {
            return None;
        }
        has_frac = true;
    }
    let mut has_exp = false;
    if matches!(s.get(i), Some(b'e' | b'E')) {
        i += 1;
        if matches!(s.get(i), Some(b'+' | b'-')) {
            i += 1;
        }
        let d0 = i;
        while s.get(i).is_some_and(u8::is_ascii_digit) {
            i += 1;
        }
        if i == d0 {
            return None;
        }
        has_exp = true;
    }
    Some(NumberToken {
        len: i - start,
        has_frac,
        has_exp,
    })
}

/// Parses a JSON string at the parser cursor into raw UTF-16 code units
/// (lone surrogates are kept so the caller can decide how to treat them).
fn parse_string_units(p: &mut Parser<'_>) -> Result<Vec<u16>, CanonError> {
    let (units, end) = string_units_at(p.s, p.i)?;
    p.i = end;
    Ok(units)
}

/// Shared string scanner (also used by the legacy importer).
pub(crate) fn string_units_at(s: &[u8], start: usize) -> Result<(Vec<u16>, usize), CanonError> {
    if s.get(start) != Some(&b'"') {
        return Err(CanonError::Syntax);
    }
    let mut p = Parser { s, i: start + 1 };
    let mut units: Vec<u16> = Vec::new();
    loop {
        let c = p.peek().ok_or(CanonError::Syntax)?;
        match c {
            b'"' => {
                p.i += 1;
                return Ok((units, p.i));
            }
            b'\\' => {
                p.i += 1;
                let e = p.peek().ok_or(CanonError::Syntax)?;
                p.i += 1;
                match e {
                    b'"' => units.push(0x22),
                    b'\\' => units.push(0x5c),
                    b'/' => units.push(0x2f),
                    b'b' => units.push(0x08),
                    b'f' => units.push(0x0c),
                    b'n' => units.push(0x0a),
                    b'r' => units.push(0x0d),
                    b't' => units.push(0x09),
                    b'u' => units.push(p.hex4()?),
                    _ => return Err(CanonError::Syntax),
                }
            }
            c if c < 0x20 => return Err(CanonError::Syntax),
            _ => {
                // Copy one UTF-8 scalar (input is &str-derived, so it is valid UTF-8).
                let len = utf8_len(c);
                let chunk = s.get(p.i..p.i + len).ok_or(CanonError::Syntax)?;
                let text = std::str::from_utf8(chunk).map_err(|_| CanonError::Syntax)?;
                units.extend(text.encode_utf16());
                p.i += len;
            }
        }
    }
}

fn utf8_len(first: u8) -> usize {
    match first {
        0x00..=0x7f => 1,
        0xc0..=0xdf => 2,
        0xe0..=0xef => 3,
        _ => 4,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rfc8785_key_order_example() {
        let v = Value::parse(
            r#"{"\u20ac":1,"\r":2,"\ufb33":3,"1":4,"\ud83d\ude00":5,"\u0080":6,"\u00f6":7}"#,
        )
        .unwrap();
        let s = String::from_utf8(v.to_canonical().unwrap()).unwrap();
        assert_eq!(
            s,
            "{\"\\r\":2,\"1\":4,\"\u{80}\":6,\"\u{f6}\":7,\"\u{20ac}\":1,\"\u{1f600}\":5,\"\u{fb33}\":3}"
        );
    }

    #[test]
    fn rejects_profile_violations() {
        assert_eq!(Value::parse("1.0"), Err(CanonError::FloatNotAllowed));
        assert_eq!(Value::parse("1e3"), Err(CanonError::FloatNotAllowed));
        assert_eq!(
            Value::parse("9007199254740992"),
            Err(CanonError::IntegerOutOfProfile)
        );
        assert_eq!(
            Value::parse("-9007199254740991"),
            Ok(Value::Int(-MAX_SAFE_INT))
        );
        assert_eq!(Value::parse("01"), Err(CanonError::Syntax));
        assert_eq!(Value::parse("\"a\u{1}\""), Err(CanonError::Syntax));
        assert_eq!(Value::parse("[1,]"), Err(CanonError::Syntax));
        assert_eq!(Value::parse("{} x"), Err(CanonError::Syntax));
        assert_eq!(
            Value::parse(r#""\udc00\ud800""#),
            Err(CanonError::LoneSurrogate)
        );
        assert_eq!(
            Value::parse(r#""\ud83d\ude00""#),
            Ok(Value::str("\u{1F600}"))
        );
        let deep = "[".repeat(MAX_DEPTH + 2) + &"]".repeat(MAX_DEPTH + 2);
        assert_eq!(Value::parse(&deep), Err(CanonError::TooDeep));
        assert_eq!(
            Value::Int(MAX_SAFE_INT + 1).to_canonical(),
            Err(CanonError::IntegerOutOfProfile)
        );
    }
}
