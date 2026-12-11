// Copyright 2026 Ahmed Emara
// SPDX-License-Identifier: Apache-2.0

//! The AGY canonical JSON profile (RFC 8785 JCS restricted to integers |n| <= 2^53 - 1, no
//! floats; decimals travel as strings). Used for JSON/JSONL exports and for manifests so their
//! bytes, and therefore their hashes, are stable on every platform.
//!
//! The V4-03 store lane carries its own copy of this profile. Once both lanes are on `dev`,
//! this module should delegate to the store's implementation; the shared `canonical_json.json`
//! vectors keep the two in agreement until then.

use crate::error::ExportError;

/// Largest integer magnitude allowed in the profile.
pub const MAX_SAFE_INTEGER: i64 = 9_007_199_254_740_991;

/// A JSON value inside the profile.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Json {
    Null,
    Bool(bool),
    Int(i64),
    String(String),
    Array(Vec<Json>),
    /// Key order here does not matter; serialization sorts keys by UTF-16 code units.
    Object(Vec<(String, Json)>),
}

impl Json {
    /// A string value.
    pub fn str(s: &str) -> Json {
        Json::String(s.to_string())
    }

    /// An integer value, refused if outside the profile.
    pub fn int<T: TryInto<i64>>(n: T) -> Result<Json, ExportError> {
        let n: i64 = n
            .try_into()
            .map_err(|_| ExportError::internal("integer_out_of_profile"))?;
        if !(-MAX_SAFE_INTEGER..=MAX_SAFE_INTEGER).contains(&n) {
            return Err(ExportError::internal("integer_out_of_profile"));
        }
        Ok(Json::Int(n))
    }

    /// An object from `(key, value)` pairs.
    pub fn object<const N: usize>(pairs: [(&str, Json); N]) -> Json {
        Json::Object(pairs.into_iter().map(|(k, v)| (k.to_string(), v)).collect())
    }

    /// Serialize in the canonical profile.
    pub fn to_canonical_string(&self) -> Result<String, ExportError> {
        let mut out = String::new();
        self.write_canonical(&mut out)?;
        Ok(out)
    }

    /// Append the canonical serialization to `out`.
    pub fn write_canonical(&self, out: &mut String) -> Result<(), ExportError> {
        match self {
            Json::Null => out.push_str("null"),
            Json::Bool(true) => out.push_str("true"),
            Json::Bool(false) => out.push_str("false"),
            Json::Int(n) => {
                if !(-MAX_SAFE_INTEGER..=MAX_SAFE_INTEGER).contains(n) {
                    return Err(ExportError::internal("integer_out_of_profile"));
                }
                out.push_str(&n.to_string());
            }
            Json::String(s) => write_string(s, out),
            Json::Array(items) => {
                out.push('[');
                for (i, item) in items.iter().enumerate() {
                    if i > 0 {
                        out.push(',');
                    }
                    item.write_canonical(out)?;
                }
                out.push(']');
            }
            Json::Object(pairs) => {
                let mut sorted: Vec<&(String, Json)> = pairs.iter().collect();
                sorted.sort_by(|a, b| a.0.encode_utf16().cmp(b.0.encode_utf16()));
                for pair in sorted.windows(2) {
                    if let [a, b] = pair {
                        if a.0 == b.0 {
                            return Err(ExportError::internal("duplicate_key"));
                        }
                    }
                }
                out.push('{');
                for (i, (k, v)) in sorted.into_iter().enumerate() {
                    if i > 0 {
                        out.push(',');
                    }
                    write_string(k, out);
                    out.push(':');
                    v.write_canonical(out)?;
                }
                out.push('}');
            }
        }
        Ok(())
    }
}

/// RFC 8785 string escaping: `"` `\` and the short escapes, other C0 controls as `\u00xx`,
/// everything else (including DEL and non-ASCII) as raw UTF-8.
pub fn write_string(s: &str, out: &mut String) {
    out.push('"');
    for ch in s.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\u{08}' => out.push_str("\\b"),
            '\u{0c}' => out.push_str("\\f"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => {
                let n = c as u32;
                out.push_str("\\u00");
                out.push(hex(n >> 4));
                out.push(hex(n & 0xf));
            }
            c => out.push(c),
        }
    }
    out.push('"');
}

fn hex(n: u32) -> char {
    char::from_digit(n, 16).unwrap_or('0')
}
