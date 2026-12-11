// Copyright 2026 Ahmed Emara
// SPDX-License-Identifier: Apache-2.0

//! Exact decimal strings.
//!
//! A [`Decimal`] is a number exactly as the calculator produced it, kept as text so no digit is
//! ever lost or rounded on the way to a file. Only strings that match a strict grammar are
//! accepted, which is what lets writers emit them raw: a valid decimal can never start a
//! spreadsheet formula or a markup command.
//!
//! Grammar: `-?(0|[1-9][0-9]*)(\.[0-9]+)?([eE][+-]?[0-9]{1,9})?`

use crate::limits::MAX_NUMBER_BYTES;

/// Why a string is not an exact decimal.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DecimalError {
    Empty,
    TooLong,
    Malformed,
}

impl DecimalError {
    pub(crate) fn reason(self) -> &'static str {
        match self {
            DecimalError::Empty => "empty_number",
            DecimalError::TooLong => "number_too_long",
            DecimalError::Malformed => "not_a_decimal_number",
        }
    }
}

/// A validated exact decimal string.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Decimal(String);

impl Decimal {
    /// Validate `s` against the decimal grammar.
    pub fn parse(s: &str) -> Result<Decimal, DecimalError> {
        if s.is_empty() {
            return Err(DecimalError::Empty);
        }
        if s.len() > MAX_NUMBER_BYTES {
            return Err(DecimalError::TooLong);
        }
        if is_valid(s.as_bytes()) {
            Ok(Decimal(s.to_string()))
        } else {
            Err(DecimalError::Malformed)
        }
    }

    /// The decimal exactly as given.
    pub fn as_str(&self) -> &str {
        &self.0
    }

    /// True when the value is zero (of either sign).
    pub fn is_zero(&self) -> bool {
        normalize(&self.0)
            .map(|n| n.digits.is_empty())
            .unwrap_or(false)
    }

    /// Count of significant digits (zero counts as one digit).
    pub fn significant_digits(&self) -> usize {
        normalize(&self.0)
            .map(|n| n.digits.len().max(1))
            .unwrap_or(1)
    }

    /// True when `self` and `other` denote the same number (sign of zero ignored).
    pub fn same_value(&self, other: &Decimal) -> bool {
        normalize(&self.0) == normalize(&other.0)
    }

    /// The decimal with its `.` decimal mark replaced by `mark`.
    pub(crate) fn with_decimal_mark(&self, mark: char) -> String {
        self.0.replace('.', &mark.to_string())
    }
}

fn is_valid(b: &[u8]) -> bool {
    let mut i = 0;
    if b.first() == Some(&b'-') {
        i += 1;
    }
    // integer part
    match b.get(i) {
        Some(b'0') => i += 1,
        Some(c) if c.is_ascii_digit() => {
            while b.get(i).is_some_and(u8::is_ascii_digit) {
                i += 1;
            }
        }
        _ => return false,
    }
    // fraction
    if b.get(i) == Some(&b'.') {
        i += 1;
        let start = i;
        while b.get(i).is_some_and(u8::is_ascii_digit) {
            i += 1;
        }
        if i == start {
            return false;
        }
    }
    // exponent
    if matches!(b.get(i), Some(b'e') | Some(b'E')) {
        i += 1;
        if matches!(b.get(i), Some(b'+') | Some(b'-')) {
            i += 1;
        }
        let start = i;
        while b.get(i).is_some_and(u8::is_ascii_digit) {
            i += 1;
        }
        if i == start || i - start > 9 {
            return false;
        }
    }
    i == b.len()
}

/// Sign, significant digits without leading or trailing zeros, and the decimal exponent of the
/// last digit. Zero normalizes to no digits, exponent 0 and positive sign.
#[derive(Debug, PartialEq, Eq)]
struct Normalized {
    negative: bool,
    digits: Vec<u8>,
    exponent: i64,
}

/// Normalize a string in the decimal grammar, or in Rust's `{:e}` float output
/// (`-?d(.d+)?e-?d+`), which is a subset of it.
fn normalize(s: &str) -> Option<Normalized> {
    let (negative, rest) = match s.strip_prefix('-') {
        Some(r) => (true, r),
        None => (false, s),
    };
    let (mantissa, exp) = match rest.find(['e', 'E']) {
        Some(pos) => {
            let (m, e) = rest.split_at(pos);
            let e = e.get(1..)?;
            (m, e.parse::<i64>().ok()?)
        }
        None => (rest, 0),
    };
    let (int_part, frac_part) = match mantissa.split_once('.') {
        Some((a, b)) => (a, b),
        None => (mantissa, ""),
    };
    let mut digits: Vec<u8> = int_part
        .bytes()
        .chain(frac_part.bytes())
        .map(|c| c.wrapping_sub(b'0'))
        .collect();
    if digits.iter().any(|d| *d > 9) {
        return None;
    }
    let frac_len = i64::try_from(frac_part.len()).ok()?;
    let mut exponent = exp.checked_sub(frac_len)?;
    while digits.last() == Some(&0) {
        digits.pop();
        exponent = exponent.checked_add(1)?;
    }
    let lead = digits.iter().take_while(|d| **d == 0).count();
    digits.drain(..lead);
    if digits.is_empty() {
        return Some(Normalized {
            negative: false,
            digits,
            exponent: 0,
        });
    }
    Some(Normalized {
        negative,
        digits,
        exponent,
    })
}

/// Result of checking whether a decimal fits a binary64 spreadsheet number exactly.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Binary64Check {
    /// The nearest binary64 value, or `None` when it overflows to infinity.
    pub nearest: Option<f64>,
    /// True when the shortest round-trip form of `nearest` is exactly this decimal.
    pub round_trips_exactly: bool,
}

/// Check how a decimal maps onto IEEE-754 binary64.
pub fn binary64_check(d: &Decimal) -> Binary64Check {
    let parsed = d.as_str().parse::<f64>().ok();
    let nearest = parsed.filter(|f| f.is_finite());
    let round_trips_exactly = match nearest {
        Some(f) => {
            if f == 0.0 && !d.is_zero() {
                false
            } else {
                let shortest = format!("{f:e}");
                normalize(&shortest) == normalize(d.as_str())
            }
        }
        None => false,
    };
    Binary64Check {
        nearest,
        round_trips_exactly,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn grammar_accepts_canonical_forms() {
        for ok in [
            "0",
            "-0",
            "5",
            "-5",
            "0.1",
            "-0.000001",
            "1e400",
            "-2.5e-300",
            "1E+5",
            "10.50",
        ] {
            assert!(Decimal::parse(ok).is_ok(), "{ok}");
        }
    }

    #[test]
    fn grammar_refuses_everything_else() {
        for bad in [
            "",
            "+5",
            "05",
            ".5",
            "5.",
            "1e",
            "1e+",
            "--5",
            "5-",
            "=1",
            "1,5",
            " 5",
            "5 ",
            "NaN",
            "inf",
            "-inf",
            "0x10",
            "1e1234567890",
            "1_000",
            "\u{ff15}",
        ] {
            assert!(Decimal::parse(bad).is_err(), "{bad:?}");
        }
    }

    #[test]
    fn length_cap_refuses() {
        let long = "1".repeat(MAX_NUMBER_BYTES + 1);
        assert_eq!(Decimal::parse(&long), Err(DecimalError::TooLong));
    }

    #[test]
    fn same_value_ignores_notation() {
        let a = Decimal::parse("1.50e2").unwrap();
        let b = Decimal::parse("150").unwrap();
        assert!(a.same_value(&b));
        let z1 = Decimal::parse("-0").unwrap();
        let z2 = Decimal::parse("0.000e9").unwrap();
        assert!(z1.same_value(&z2));
        assert!(!Decimal::parse("0.1")
            .unwrap()
            .same_value(&Decimal::parse("0.10000000000000001").unwrap()));
    }
}
