// Copyright 2026 Ahmed Emara
// SPDX-License-Identifier: Apache-2.0

//! Exact rational numbers on top of [`BigUint`], with conversion to and from the
//! 34-digit `calc_num::Dec`. Every conversion to `Dec` rounds exactly once,
//! half-even, so a result computed exactly and then rendered carries at most one
//! Decimal34 rounding.

use crate::bigint::BigUint;
use calc_num::{Dec, NumError, PRECISION, SCI_EXP_MAX, SCI_EXP_MIN};
use core::cmp::Ordering;

/// Exact rational. Invariant: `gcd(num, den) == 1`, `den > 0`, zero is `+0/1`.
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub struct Rat {
    neg: bool,
    num: BigUint,
    den: BigUint,
}

/// Rationals whose numerator or denominator grows past this many bits are
/// rounded to [`COMPACT_DIGITS`] significant digits (and marked inexact by the caller).
pub const COMPACT_BITS: u64 = 4096;
/// Largest whole-number exponent accepted by [`Rat::pow_int`]. Generous on purpose: the
/// real bound on work and memory is [`MAX_POW_BITS`]; this one only bounds 0, 1 and -1,
/// whose powers cost a few steps however large the exponent.
pub const MAX_INT_EXPONENT: u64 = 1_000_000_000;
/// Largest exact power result, in bits of numerator or denominator (about 79 000 digits,
/// far past the Decimal34 display range, so it never hides a showable answer).
pub const MAX_POW_BITS: u64 = 1 << 18;
/// Significant decimal digits kept when a rational is compacted (well beyond Decimal34).
pub const COMPACT_DIGITS: u32 = 60;

impl Rat {
    pub fn zero() -> Self {
        Self {
            neg: false,
            num: BigUint::zero(),
            den: BigUint::one(),
        }
    }

    pub fn one() -> Self {
        Self::from_i64(1)
    }

    pub fn from_i64(v: i64) -> Self {
        Self::from_parts(v < 0, BigUint::from_u64(v.unsigned_abs()), BigUint::one())
    }

    /// `n / d` for small integers (`d != 0`).
    pub fn ratio(n: i64, d: i64) -> Option<Self> {
        if d == 0 {
            return None;
        }
        Some(Self::from_parts(
            (n < 0) != (d < 0),
            BigUint::from_u64(n.unsigned_abs()),
            BigUint::from_u64(d.unsigned_abs()),
        ))
    }

    /// Build and normalise. `den` must be non-zero (a zero denominator yields zero).
    pub fn from_parts(neg: bool, num: BigUint, den: BigUint) -> Self {
        if num.is_zero() || den.is_zero() {
            return Self::zero();
        }
        let g = BigUint::gcd(&num, &den);
        if g.is_one() {
            return Self { neg, num, den };
        }
        let n = num.divrem(&g).map(|(q, _)| q).unwrap_or(num);
        let d = den.divrem(&g).map(|(q, _)| q).unwrap_or(den);
        Self {
            neg,
            num: n,
            den: d,
        }
    }

    pub fn is_zero(&self) -> bool {
        self.num.is_zero()
    }

    pub fn is_negative(&self) -> bool {
        self.neg
    }

    pub fn is_integer(&self) -> bool {
        self.den.is_one()
    }

    pub fn numerator(&self) -> &BigUint {
        &self.num
    }

    pub fn denominator(&self) -> &BigUint {
        &self.den
    }

    /// Integer value when it fits an `i64`.
    pub fn to_i64(&self) -> Option<i64> {
        if !self.is_integer() {
            return None;
        }
        let m = self.num.to_u128()?;
        if self.neg {
            if m <= 1u128 << 63 {
                Some((m as i128).wrapping_neg() as i64)
            } else {
                None
            }
        } else {
            i64::try_from(m).ok()
        }
    }

    pub fn neg(&self) -> Self {
        if self.is_zero() {
            return self.clone();
        }
        Self {
            neg: !self.neg,
            num: self.num.clone(),
            den: self.den.clone(),
        }
    }

    pub fn abs(&self) -> Self {
        Self {
            neg: false,
            num: self.num.clone(),
            den: self.den.clone(),
        }
    }

    pub fn add(&self, o: &Self) -> Self {
        let a = self.num.mul(&o.den);
        let b = o.num.mul(&self.den);
        let den = self.den.mul(&o.den);
        if self.neg == o.neg {
            return Self::from_parts(self.neg, a.add(&b), den);
        }
        match a.cmp(&b) {
            Ordering::Equal => Self::zero(),
            Ordering::Greater => {
                Self::from_parts(self.neg, a.checked_sub(&b).unwrap_or_default(), den)
            }
            Ordering::Less => Self::from_parts(o.neg, b.checked_sub(&a).unwrap_or_default(), den),
        }
    }

    pub fn sub(&self, o: &Self) -> Self {
        self.add(&o.neg())
    }

    pub fn mul(&self, o: &Self) -> Self {
        Self::from_parts(
            self.neg != o.neg,
            self.num.mul(&o.num),
            self.den.mul(&o.den),
        )
    }

    /// Exact division, `None` when dividing by zero.
    pub fn div(&self, o: &Self) -> Option<Self> {
        if o.is_zero() {
            return None;
        }
        Some(Self::from_parts(
            self.neg != o.neg,
            self.num.mul(&o.den),
            self.den.mul(&o.num),
        ))
    }

    pub fn recip(&self) -> Option<Self> {
        Self::one().div(self)
    }

    /// Integer power. `DivideByZero` for `0^negative`; `Overflow` when the exponent is
    /// beyond [`MAX_INT_EXPONENT`] or the exact result would exceed [`MAX_POW_BITS`] bits,
    /// so a request cannot make the engine run for minutes or exhaust memory.
    pub fn pow_int(&self, e: i64) -> Result<Self, NumError> {
        let mag = e.unsigned_abs();
        if mag > MAX_INT_EXPONENT {
            return Err(NumError::Overflow);
        }
        let grows = !(self.num.bits() <= 1 && self.den.bits() <= 1);
        if grows && self.size_bits().saturating_mul(mag) > MAX_POW_BITS {
            return Err(NumError::Overflow);
        }
        let num = self.num.pow(mag);
        let den = self.den.pow(mag);
        let neg = self.neg && mag % 2 == 1;
        let r = Self::from_parts(neg, num, den);
        if e < 0 {
            r.recip().ok_or(NumError::DivideByZero)
        } else {
            Ok(r)
        }
    }

    pub fn signum(&self) -> i32 {
        if self.is_zero() {
            0
        } else if self.neg {
            -1
        } else {
            1
        }
    }

    /// Size in bits of the larger of numerator and denominator.
    pub fn size_bits(&self) -> u64 {
        self.num.bits().max(self.den.bits())
    }

    /// Exact value of a `Dec` (every `Dec` is a terminating decimal).
    pub fn from_dec(d: Dec) -> Self {
        // `Dec::to_canonical_string` is always a finite decimal, optionally with an exponent.
        Self::parse_decimal(&d.to_canonical_string()).unwrap_or_else(Self::zero)
    }

    /// Exact value of a decimal literal `[-+]digits[.digits][e[+-]digits]`.
    pub fn parse_decimal(s: &str) -> Option<Self> {
        let s = s.trim();
        let (neg, body) = match s.as_bytes().first() {
            Some(b'-') => (true, s.get(1..)?),
            Some(b'+') => (false, s.get(1..)?),
            _ => (false, s),
        };
        let (mant, exp) = match body.find(['e', 'E']) {
            Some(i) => (body.get(..i)?, body.get(i + 1..)?.parse::<i64>().ok()?),
            None => (body, 0i64),
        };
        let (int_part, frac_part) = match mant.find('.') {
            Some(i) => (mant.get(..i)?, mant.get(i + 1..)?),
            None => (mant, ""),
        };
        if int_part.is_empty() && frac_part.is_empty() {
            return None;
        }
        let digits = format!("{int_part}{frac_part}");
        let num = BigUint::from_decimal_str(&digits)?;
        let scale = exp.checked_sub(frac_part.len() as i64)?;
        if scale.unsigned_abs() > 40_000 {
            return None;
        }
        let p = BigUint::pow10(scale.unsigned_abs() as u32);
        Some(if scale >= 0 {
            Self::from_parts(neg, num.mul(&p), BigUint::one())
        } else {
            Self::from_parts(neg, num, p)
        })
    }

    /// Strict JSON-schema decimal `-?(0|[1-9][0-9]*)(\.[0-9]+)?([eE][+-]?[0-9]+)?`,
    /// at most 128 characters; a leading `-` only when `allow_negative`.
    pub fn parse_strict(s: &str, allow_negative: bool) -> Option<Self> {
        if s.is_empty() || s.len() > 128 {
            return None;
        }
        let b = s.as_bytes();
        let mut i = 0;
        if b.first() == Some(&b'-') {
            if !allow_negative {
                return None;
            }
            i = 1;
        }
        let int_start = i;
        while b.get(i).is_some_and(u8::is_ascii_digit) {
            i += 1;
        }
        let int_len = i - int_start;
        if int_len == 0 || (int_len > 1 && b.get(int_start) == Some(&b'0')) {
            return None;
        }
        if b.get(i) == Some(&b'.') {
            i += 1;
            let f = i;
            while b.get(i).is_some_and(u8::is_ascii_digit) {
                i += 1;
            }
            if i == f {
                return None;
            }
        }
        if matches!(b.get(i), Some(b'e' | b'E')) {
            i += 1;
            if matches!(b.get(i), Some(b'+' | b'-')) {
                i += 1;
            }
            let e = i;
            while b.get(i).is_some_and(u8::is_ascii_digit) {
                i += 1;
            }
            if i == e || i - e > 6 {
                return None;
            }
        }
        if i != b.len() {
            return None;
        }
        Self::parse_decimal(s)
    }

    /// Compare `|self|` with `10^e`.
    fn cmp_abs_pow10(&self, e: i64) -> Ordering {
        let p = BigUint::pow10(e.unsigned_abs() as u32);
        if e >= 0 {
            self.num.cmp(&self.den.mul(&p))
        } else {
            self.num.mul(&p).cmp(&self.den)
        }
    }

    /// `floor(log10 |self|)` for non-zero values, `None` if far outside the Decimal34 range.
    pub fn floor_log10(&self) -> Option<i64> {
        if self.is_zero() {
            return None;
        }
        let diff = self.num.bits() as i64 - self.den.bits() as i64;
        // 0.30103 approximates log10(2); refined exactly below.
        let mut e = diff * 30103 / 100_000;
        if e.abs() > 20_000 {
            return None;
        }
        while self.cmp_abs_pow10(e) == Ordering::Less {
            e -= 1;
        }
        while self.cmp_abs_pow10(e + 1) != Ordering::Less {
            e += 1;
        }
        Some(e)
    }

    /// Integer part and remainder of `|self| * 10^shift`.
    fn scaled_divrem(&self, shift: i64) -> Option<(BigUint, BigUint, BigUint)> {
        let p = BigUint::pow10(shift.unsigned_abs() as u32);
        let (n, d) = if shift >= 0 {
            (self.num.mul(&p), self.den.clone())
        } else {
            (self.num.clone(), self.den.mul(&p))
        };
        let (q, r) = n.divrem(&d)?;
        Some((q, r, d))
    }

    /// Round once, half-even, to `digits` significant digits; returns (neg, coefficient digits, exponent of first digit).
    fn round_sig(&self, digits: u32) -> Option<(bool, BigUint, i64)> {
        let mut e = self.floor_log10()?;
        let shift = i64::from(digits) - 1 - e;
        let (mut q, r, d) = self.scaled_divrem(shift)?;
        let twice = r.shl(1);
        let up = match twice.cmp(&d) {
            Ordering::Greater => true,
            Ordering::Equal => !q.is_even(),
            Ordering::Less => false,
        };
        if up {
            q = q.add_small(1);
            if q == BigUint::pow10(digits) {
                q = BigUint::pow10(digits - 1);
                e += 1;
            }
        }
        Some((self.neg, q, e))
    }

    /// Round to [`COMPACT_DIGITS`] significant digits. Returns `(value, changed)`.
    pub fn compact(&self) -> (Self, bool) {
        if self.size_bits() <= COMPACT_BITS {
            return (self.clone(), false);
        }
        match self.round_sig(COMPACT_DIGITS) {
            Some((neg, q, e)) => {
                let s = format!(
                    "{}{}e{}",
                    if neg { "-" } else { "" },
                    q.to_decimal_string(),
                    e - i64::from(COMPACT_DIGITS) + 1
                );
                match Self::parse_decimal(&s) {
                    Some(v) => {
                        let changed = v != *self;
                        (v, changed)
                    }
                    None => (self.clone(), false),
                }
            }
            None => (self.clone(), false),
        }
    }

    /// Round once, half-even, to a 34-digit `Dec`.
    pub fn to_dec(&self) -> Result<Dec, NumError> {
        if self.is_zero() {
            return Ok(Dec::ZERO);
        }
        let (neg, q, e) =
            self.round_sig(PRECISION)
                .ok_or(if self.num.bits() > self.den.bits() {
                    NumError::Overflow
                } else {
                    NumError::Underflow
                })?;
        build_dec(neg, &q, e)
    }

    /// Correctly rounded (half-even, 34 digits) square root of a non-negative rational.
    pub fn sqrt_to_dec(&self) -> Result<Dec, NumError> {
        if self.neg {
            return Err(NumError::Domain(
                "Square root is undefined for negative numbers.".to_string(),
            ));
        }
        if self.is_zero() {
            return Ok(Dec::ZERO);
        }
        let e = self.floor_log10().ok_or(NumError::Overflow)?;
        // Choose k so that y = x * 10^(2k) lies in [10^66, 10^68): its integer square root has 34 digits.
        let target = 2 * i64::from(PRECISION) - 2; // 66
        let k = (target - e + 1).div_euclid(2);
        let (n, _rem, _den) = self.scaled_divrem(2 * k).ok_or(NumError::Overflow)?;
        let mut s = n.isqrt();
        // Compare y with (s + 1/2)^2 exactly: 4 * y vs (2s+1)^2, where y = num*10^(2k)/den.
        let p = BigUint::pow10((2 * k).unsigned_abs() as u32);
        let (yn, yd) = if k >= 0 {
            (self.num.mul(&p), self.den.clone())
        } else {
            (self.num.clone(), self.den.mul(&p))
        };
        let two_s1 = s.shl(1).add_small(1);
        let up = match yn.shl(2).cmp(&two_s1.mul(&two_s1).mul(&yd)) {
            Ordering::Greater => true,
            Ordering::Equal => !s.is_even(),
            Ordering::Less => false,
        };
        // s has 34 digits and represents sqrt(x) * 10^k.
        let digits = s.to_decimal_string().len() as i64;
        let mut exp_first = digits - 1 - k;
        if up {
            s = s.add_small(1);
            if s == BigUint::pow10(PRECISION) {
                s = BigUint::pow10(PRECISION - 1);
                exp_first += 1;
            }
        }
        build_dec(false, &s, exp_first)
    }

    /// Exact canonical decimal string when the value terminates, otherwise `None`.
    pub fn to_exact_decimal_string(&self) -> Option<String> {
        let mut d = self.den.clone();
        let tz = d.trailing_zeros();
        d = d.shr(tz);
        let mut fives = 0u64;
        while let Some((q, 0)) = d.divrem_small(5) {
            d = q;
            fives += 1;
        }
        if !d.is_one() {
            return None;
        }
        let scale = tz.max(fives);
        let n = self
            .num
            .mul(&BigUint::pow10(scale as u32))
            .divrem(&self.den)?
            .0;
        let mut digits = n.to_decimal_string();
        let scale = scale as usize;
        if digits.len() <= scale {
            digits = format!("{}{}", "0".repeat(scale + 1 - digits.len()), digits);
        }
        let split = digits.len() - scale;
        let (ip, fp) = digits.split_at(split);
        let fp = fp.trim_end_matches('0');
        let mut out = String::new();
        if self.neg {
            out.push('-');
        }
        out.push_str(ip);
        if !fp.is_empty() {
            out.push('.');
            out.push_str(fp);
        }
        Some(out)
    }
}

impl Ord for Rat {
    fn cmp(&self, o: &Self) -> Ordering {
        match (self.signum(), o.signum()) {
            (a, b) if a != b => a.cmp(&b),
            (0, _) => Ordering::Equal,
            (s, _) => {
                let a = self.num.mul(&o.den);
                let b = o.num.mul(&self.den);
                if s > 0 {
                    a.cmp(&b)
                } else {
                    b.cmp(&a)
                }
            }
        }
    }
}

impl PartialOrd for Rat {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

fn build_dec(neg: bool, coeff: &BigUint, exp_first: i64) -> Result<Dec, NumError> {
    if exp_first > i64::from(SCI_EXP_MAX) {
        return Err(NumError::Overflow);
    }
    if exp_first < i64::from(SCI_EXP_MIN) {
        return Err(NumError::Underflow);
    }
    let digits = coeff.to_decimal_string();
    let (first, rest) = digits.split_at(1.min(digits.len()));
    let s = format!(
        "{}{}.{}e{}",
        if neg { "-" } else { "" },
        first,
        if rest.is_empty() { "0" } else { rest },
        exp_first
    );
    Dec::parse(&s)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn r(s: &str) -> Rat {
        Rat::parse_decimal(s).unwrap()
    }

    #[test]
    fn round_trip_and_rounding() {
        assert_eq!(
            Rat::ratio(1, 3)
                .unwrap()
                .to_dec()
                .unwrap()
                .to_canonical_string(),
            "0.3333333333333333333333333333333333"
        );
        assert_eq!(
            Rat::ratio(2, 3)
                .unwrap()
                .to_dec()
                .unwrap()
                .to_canonical_string(),
            "0.6666666666666666666666666666666667"
        );
        assert_eq!(
            Rat::ratio(50, 9)
                .unwrap()
                .to_dec()
                .unwrap()
                .to_canonical_string(),
            "5.555555555555555555555555555555556"
        );
        assert_eq!(r("-6.85").to_dec().unwrap().to_canonical_string(), "-6.85");
        assert_eq!(r("1e+34").to_dec().unwrap().to_canonical_string(), "1e+34");
        // half-even ties at the 35th digit
        assert_eq!(
            r("10000000000000000000000000000000005")
                .to_dec()
                .unwrap()
                .to_canonical_string(),
            "1e+34"
        );
        assert_eq!(
            r("10000000000000000000000000000000015")
                .to_dec()
                .unwrap()
                .to_canonical_string(),
            "1.000000000000000000000000000000002e+34"
        );
        assert_eq!(
            r("9.99999999999999999999999999999999995")
                .to_dec()
                .unwrap()
                .to_canonical_string(),
            "10"
        );
        assert_eq!(
            Rat::from_dec(Dec::parse("1.5e-10").unwrap()),
            r("0.00000000015")
        );
        assert_eq!(r("0.0037").to_exact_decimal_string().unwrap(), "0.0037");
        assert_eq!(Rat::ratio(1, 3).unwrap().to_exact_decimal_string(), None);
    }

    #[test]
    fn sqrt_correctly_rounded() {
        assert_eq!(
            r("0.0025").sqrt_to_dec().unwrap().to_canonical_string(),
            "0.05"
        );
        assert_eq!(
            r("0.0049").sqrt_to_dec().unwrap().to_canonical_string(),
            "0.07"
        );
        assert_eq!(
            r("0.0037").sqrt_to_dec().unwrap().to_canonical_string(),
            "0.06082762530298219688999684245202067"
        );
        assert_eq!(
            r("0.0052").sqrt_to_dec().unwrap().to_canonical_string(),
            "0.07211102550927978586238442534940992"
        );
        assert_eq!(
            r("0.1548").sqrt_to_dec().unwrap().to_canonical_string(),
            "0.3934463114581200391406465998581601"
        );
        assert_eq!(
            r("2").sqrt_to_dec().unwrap(),
            Dec::parse("2").unwrap().sqrt().unwrap()
        );
        assert_eq!(
            r("123456789e40").sqrt_to_dec().unwrap(),
            Dec::parse("123456789e40").unwrap().sqrt().unwrap()
        );
        assert_eq!(
            r("4e-41").sqrt_to_dec().unwrap().to_canonical_string(),
            Dec::parse("4e-41")
                .unwrap()
                .sqrt()
                .unwrap()
                .to_canonical_string()
        );
    }

    #[test]
    fn arithmetic_is_exact() {
        let a = Rat::ratio(1, 3).unwrap();
        let b = Rat::ratio(1, 6).unwrap();
        assert_eq!(a.add(&b), Rat::ratio(1, 2).unwrap());
        assert_eq!(a.sub(&a), Rat::zero());
        assert_eq!(a.mul(&b).div(&b).unwrap(), a);
        assert!(Rat::ratio(-1, 2).unwrap() < Rat::ratio(1, 3).unwrap());
        assert_eq!(r("1.1").pow_int(-2).unwrap(), Rat::ratio(100, 121).unwrap());
        assert_eq!(Rat::zero().pow_int(-1), Err(NumError::DivideByZero));
        // 2^20000 has 20001 bits: allowed. 2^300000 needs 300001 bits: refused.
        assert_eq!(r("2").pow_int(20_000).map(|x| x.size_bits()), Ok(20_001));
        assert_eq!(r("2").pow_int(300_000), Err(NumError::Overflow));
        assert_eq!(r("1").pow_int(1_000_000_000), Ok(r("1")));
        assert_eq!(r("1").pow_int(1_000_000_001), Err(NumError::Overflow));
        assert_eq!(
            r("1.000000000000000000000000000000001").pow_int(4000),
            Err(NumError::Overflow)
        );
        assert_eq!(r("-1").pow_int(999_999_999), Ok(r("-1")));
        assert_eq!(r("-7").to_i64(), Some(-7));
    }
}
