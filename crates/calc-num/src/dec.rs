//! 34-significant-digit decimal arithmetic (`Dec`).
//!
//! - 34 significant decimal digits with half-even rounding.
//! - Scientific exponent range `-9999..=9999`.
//! - Explicit [`NumError`] on overflow, underflow, divide-by-zero, domain, or parse errors.
//! - Zero `unsafe`, zero panicking calls, zero floating-point instructions.
#![forbid(unsafe_code)]

use core::cmp::Ordering;
use core::fmt;
use serde::{Deserialize, Deserializer, Serialize, Serializer};

use crate::error::NumError;
use crate::u256::{mul_mod_u128, pow_mod_u128, U256};

/// Maximum significant decimal digits retained by [`Dec`].
pub const PRECISION: u32 = 34;

/// `10^34` — strict upper bound for normalized [`Dec`] coefficients.
pub(crate) const TEN_POW_34: u128 = 10_000_000_000_000_000_000_000_000_000_000_000;

/// Minimum allowed scientific exponent (`1e-9999`).
pub const SCI_EXP_MIN: i32 = -9999;

/// Maximum allowed scientific exponent (`9.999...e+9999`).
pub const SCI_EXP_MAX: i32 = 9999;

/// Powers of 10 from `10^0` through `10^38` (all fit in `u128`).
pub(crate) const POW10_U128: [u128; 39] = [
    1,
    10,
    100,
    1_000,
    10_000,
    100_000,
    1_000_000,
    10_000_000,
    100_000_000,
    1_000_000_000,
    10_000_000_000,
    100_000_000_000,
    1_000_000_000_000,
    10_000_000_000_000,
    100_000_000_000_000,
    1_000_000_000_000_000,
    10_000_000_000_000_000,
    100_000_000_000_000_000,
    1_000_000_000_000_000_000,
    10_000_000_000_000_000_000,
    100_000_000_000_000_000_000,
    1_000_000_000_000_000_000_000,
    10_000_000_000_000_000_000_000,
    100_000_000_000_000_000_000_000,
    1_000_000_000_000_000_000_000_000,
    10_000_000_000_000_000_000_000_000,
    100_000_000_000_000_000_000_000_000,
    1_000_000_000_000_000_000_000_000_000,
    10_000_000_000_000_000_000_000_000_000,
    100_000_000_000_000_000_000_000_000_000,
    1_000_000_000_000_000_000_000_000_000_000,
    10_000_000_000_000_000_000_000_000_000_000,
    100_000_000_000_000_000_000_000_000_000_000,
    1_000_000_000_000_000_000_000_000_000_000_000,
    10_000_000_000_000_000_000_000_000_000_000_000,
    100_000_000_000_000_000_000_000_000_000_000_000,
    1_000_000_000_000_000_000_000_000_000_000_000_000,
    10_000_000_000_000_000_000_000_000_000_000_000_000,
    100_000_000_000_000_000_000_000_000_000_000_000_000,
];

/// Formatting options for human display of [`Dec`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct FormatOptions {
    /// Switch to scientific notation when `sci_exp >= sci_high`.
    pub sci_high: i32,
    /// Switch to scientific notation when `sci_exp < sci_low` (for non-zero numbers).
    pub sci_low: i32,
    /// Optional thousands grouping separator (e.g. `Some(',')`).
    pub group_sep: Option<char>,
}

impl FormatOptions {
    /// Canonical lossless format (plain decimal for `-6 <= sci_exp < 34`, no grouping).
    pub const CANONICAL: FormatOptions = FormatOptions {
        sci_high: 34,
        sci_low: -6,
        group_sep: None,
    };

    /// Compact calculator display format (plain decimal for `-6 <= sci_exp < 16`, comma grouping).
    pub const DISPLAY_GROUPED: FormatOptions = FormatOptions {
        sci_high: 16,
        sci_low: -6,
        group_sep: Some(','),
    };
}

/// 34-digit decimal number `(-1)^neg * coeff * 10^exp`.
///
/// Canonical invariant:
/// - If zero: `neg == false && coeff == 0 && exp == 0`.
/// - If non-zero: `1 <= coeff < 10^34`, `coeff % 10 != 0`, and
///   `SCI_EXP_MIN <= exp + num_digits(coeff) - 1 <= SCI_EXP_MAX`.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct Dec {
    neg: bool,
    coeff: u128,
    exp: i32,
}

impl Dec {
    /// Exact zero (`0`).
    pub const ZERO: Dec = Dec {
        neg: false,
        coeff: 0,
        exp: 0,
    };

    /// Exact one (`1`).
    pub const ONE: Dec = Dec {
        neg: false,
        coeff: 1,
        exp: 0,
    };

    /// Exact negative one (`-1`).
    pub const NEG_ONE: Dec = Dec {
        neg: true,
        coeff: 1,
        exp: 0,
    };

    /// Exact two (`2`).
    pub const TWO: Dec = Dec {
        neg: false,
        coeff: 2,
        exp: 0,
    };

    /// Exact half (`0.5`).
    pub const HALF: Dec = Dec {
        neg: false,
        coeff: 5,
        exp: -1,
    };

    /// Exact ten (`10`).
    pub const TEN: Dec = Dec {
        neg: false,
        coeff: 1,
        exp: 1,
    };

    /// Exact one hundred (`100`).
    pub const HUNDRED: Dec = Dec {
        neg: false,
        coeff: 1,
        exp: 2,
    };

    /// `pi` rounded half-even to 34 significant digits.
    pub const PI: Dec = Dec {
        neg: false,
        coeff: 3_141_592_653_589_793_238_462_643_383_279_503,
        exp: -33,
    };

    /// Euler's number `e` rounded half-even to 34 significant digits.
    pub const E: Dec = Dec {
        neg: false,
        coeff: 2_718_281_828_459_045_235_360_287_471_352_662,
        exp: -33,
    };

    /// Construct a [`Dec`] from an exact `i64`.
    pub fn from_i64(v: i64) -> Self {
        if v == 0 {
            return Dec::ZERO;
        }
        let neg = v < 0;
        let coeff = v.unsigned_abs() as u128;
        canonicalize_u128(neg, coeff, 0).unwrap_or(Dec::ZERO)
    }

    /// Construct a [`Dec`] from an exact `u64`.
    pub fn from_u64(v: u64) -> Self {
        if v == 0 {
            return Dec::ZERO;
        }
        canonicalize_u128(false, v as u128, 0).unwrap_or(Dec::ZERO)
    }

    /// Construct a [`Dec`] from a signed coefficient and base-10 exponent, rounding if needed.
    pub fn from_parts(neg: bool, coeff: u128, exp: i32) -> Result<Self, NumError> {
        if coeff == 0 {
            return Ok(Dec::ZERO);
        }
        if coeff < TEN_POW_34 {
            canonicalize_u128(neg, coeff, exp)
        } else {
            from_u256_round(neg, U256::from_u128(coeff), exp)
        }
    }

    #[inline]
    pub(crate) const fn is_neg_raw(self) -> bool {
        self.neg
    }

    #[inline]
    pub(crate) const fn coeff_raw(self) -> u128 {
        self.coeff
    }

    #[inline]
    pub(crate) const fn exp_raw(self) -> i32 {
        self.exp
    }

    /// Returns `true` if `self == 0`.
    #[inline]
    pub const fn is_zero(self) -> bool {
        self.coeff == 0
    }

    /// Returns `true` if `self < 0`.
    #[inline]
    pub const fn is_negative(self) -> bool {
        self.neg && self.coeff != 0
    }

    /// Returns `true` if `self > 0`.
    #[inline]
    pub const fn is_positive(self) -> bool {
        !self.neg && self.coeff != 0
    }

    /// Returns `true` if `self` represents an exact mathematical integer.
    #[inline]
    pub const fn is_integer(self) -> bool {
        self.coeff == 0 || self.exp >= 0
    }

    /// Scientific exponent `floor(log10(|self|))`, or `0` for zero.
    #[inline]
    pub fn sci_exp(self) -> i32 {
        if self.coeff == 0 {
            0
        } else {
            self.exp.saturating_add(digits_u128(self.coeff) as i32 - 1)
        }
    }

    /// Convert to exact `i64` if `self` is an integer within `i64::MIN..=i64::MAX`.
    pub fn to_i64_exact(self) -> Option<i64> {
        if self.coeff == 0 {
            return Some(0);
        }
        if self.exp < 0 {
            return None;
        }
        let d = digits_u128(self.coeff) as i32;
        if d.saturating_add(self.exp) > 19 {
            return None;
        }
        let scale = POW10_U128.get(self.exp as usize).copied()?;
        let mag = self.coeff.checked_mul(scale)?;
        if self.neg {
            let max_neg = (i64::MAX as u128) + 1;
            if mag > max_neg {
                return None;
            }
            if mag == max_neg {
                Some(i64::MIN)
            } else {
                Some(-(mag as i64))
            }
        } else if mag <= i64::MAX as u128 {
            Some(mag as i64)
        } else {
            None
        }
    }

    /// Convert to exact `u64` if `self` is a non-negative integer within `0..=u64::MAX`.
    pub fn to_u64_exact(self) -> Option<u64> {
        if self.coeff == 0 {
            return Some(0);
        }
        if self.neg || self.exp < 0 {
            return None;
        }
        let d = digits_u128(self.coeff) as i32;
        if d.saturating_add(self.exp) > 20 {
            return None;
        }
        let scale = POW10_U128.get(self.exp as usize).copied()?;
        let mag = self.coeff.checked_mul(scale)?;
        u64::try_from(mag).ok()
    }

    /// Negation (exact; `-0 == 0`).
    #[inline]
    pub const fn neg(self) -> Self {
        if self.coeff == 0 {
            Dec::ZERO
        } else {
            Dec {
                neg: !self.neg,
                coeff: self.coeff,
                exp: self.exp,
            }
        }
    }

    /// Absolute value (exact).
    #[inline]
    pub const fn abs(self) -> Self {
        Dec {
            neg: false,
            coeff: self.coeff,
            exp: self.exp,
        }
    }

    /// Compare magnitudes `|self|` vs `|other|`.
    pub fn cmp_abs(self, other: Self) -> Ordering {
        if self.coeff == 0 && other.coeff == 0 {
            return Ordering::Equal;
        }
        if self.coeff == 0 {
            return Ordering::Less;
        }
        if other.coeff == 0 {
            return Ordering::Greater;
        }
        let sa = self.sci_exp();
        let sb = other.sci_exp();
        if sa != sb {
            return sa.cmp(&sb);
        }
        let da = digits_u128(self.coeff);
        let db = digits_u128(other.coeff);
        let a_norm = self.coeff * POW10_U128[(PRECISION - da) as usize];
        let b_norm = other.coeff * POW10_U128[(PRECISION - db) as usize];
        a_norm.cmp(&b_norm)
    }

    /// Exact addition with half-even rounding to 34 significant digits.
    #[allow(clippy::should_implement_trait)]
    pub fn add(self, other: Self) -> Result<Self, NumError> {
        if self.is_zero() {
            return Ok(other);
        }
        if other.is_zero() {
            return Ok(self);
        }
        let (hi, lo) = match self.cmp_abs(other) {
            Ordering::Less => (other, self),
            _ => (self, other),
        };
        let same_sign = hi.neg == lo.neg;
        if !same_sign && hi.cmp_abs(lo) == Ordering::Equal {
            return Ok(Dec::ZERO);
        }
        let sci_diff = hi.sci_exp().saturating_sub(lo.sci_exp());
        if sci_diff >= 37 {
            return Ok(hi);
        }
        let min_exp = hi.exp.min(lo.exp);
        let hi_shift = (hi.exp - min_exp) as u32;
        let lo_shift = (lo.exp - min_exp) as u32;
        let hi_scaled = U256::from_u128(hi.coeff)
            .mul_pow10(hi_shift)
            .ok_or(NumError::Overflow)?;
        let lo_scaled = U256::from_u128(lo.coeff)
            .mul_pow10(lo_shift)
            .ok_or(NumError::Overflow)?;
        let mag = if same_sign {
            let (sum, ovf) = hi_scaled.add(lo_scaled);
            if ovf {
                return Err(NumError::Overflow);
            }
            sum
        } else {
            let (diff, _) = hi_scaled.sub(lo_scaled);
            diff
        };
        from_u256_round(hi.neg, mag, min_exp)
    }

    /// Exact subtraction with half-even rounding to 34 significant digits.
    #[inline]
    #[allow(clippy::should_implement_trait)]
    pub fn sub(self, other: Self) -> Result<Self, NumError> {
        self.add(other.neg())
    }

    /// Exact multiplication with half-even rounding to 34 significant digits.
    #[allow(clippy::should_implement_trait)]
    pub fn mul(self, other: Self) -> Result<Self, NumError> {
        if self.is_zero() || other.is_zero() {
            return Ok(Dec::ZERO);
        }
        let neg = self.neg ^ other.neg;
        let prod = U256::mul_u128(self.coeff, other.coeff);
        let exp = self.exp.checked_add(other.exp).ok_or(if self.exp > 0 {
            NumError::Overflow
        } else {
            NumError::Underflow
        })?;
        from_u256_round(neg, prod, exp)
    }

    /// Accumulate products at 63 working digits and round to Decimal34 on return.
    pub fn dot_product(a: &[Self], b: &[Self]) -> Result<Self, NumError> {
        use crate::work::WorkDec;
        if a.len() != b.len() {
            return Err(NumError::Domain(
                "Dot product dimensions must match.".to_owned(),
            ));
        }
        a.iter()
            .zip(b)
            .try_fold(WorkDec::ZERO, |sum, (&x, &y)| {
                sum.add(WorkDec::from_dec(x).mul(WorkDec::from_dec(y))?)
            })?
            .to_dec()
    }

    /// Compute a*b-c*d without rounding nearly equal products before cancellation.
    /// The full 68-digit products fit in U256. When exponents are very different
    /// use the guarded working format to align the terms.
    pub fn difference_of_products(a: Self, b: Self, c: Self, d: Self) -> Result<Self, NumError> {
        let (ea, ec) = (a.exp + b.exp, c.exp + d.exp);
        let common = ea.min(ec);
        let lhs = U256::mul_u128(a.coeff, b.coeff);
        let rhs = U256::mul_u128(c.coeff, d.coeff);
        if lhs.is_zero() {
            return c.mul(d).map(Self::neg);
        }
        if rhs.is_zero() {
            return a.mul(b);
        }
        let signs = (a.neg ^ b.neg, c.neg ^ d.neg);
        if let (Some(x), Some(y)) = (
            lhs.mul_pow10((ea - common) as u32),
            rhs.mul_pow10((ec - common) as u32),
        ) {
            if signs.0 == signs.1 {
                let (mag, negative) = if x.cmp_val(y).is_lt() {
                    (y.sub(x).0, !signs.0)
                } else {
                    (x.sub(y).0, signs.0)
                };
                return from_u256_round(negative, mag, common);
            }
            let (mag, carry) = x.add(y);
            if !carry {
                return from_u256_round(signs.0, mag, common);
            }
        }
        use crate::work::WorkDec;
        let lhs = WorkDec::from_dec(a).mul(WorkDec::from_dec(b))?;
        let rhs = WorkDec::from_dec(c).mul(WorkDec::from_dec(d))?;
        lhs.sub(rhs)?.to_dec()
    }

    /// Exact division with half-even rounding to 34 significant digits.
    #[allow(clippy::should_implement_trait)]
    pub fn div(self, other: Self) -> Result<Self, NumError> {
        if other.is_zero() {
            return Err(NumError::DivideByZero);
        }
        if self.is_zero() {
            return Ok(Dec::ZERO);
        }
        let neg = self.neg ^ other.neg;
        let da = digits_u128(self.coeff);
        let db = digits_u128(other.coeff);
        let a_norm = self.coeff * POW10_U128[(PRECISION - da) as usize];
        let b_norm = other.coeff * POW10_U128[(PRECISION - db) as usize];
        // Choose shift so quotient q has exactly 34 digits: 10^33 <= q < 10^34.
        let shift = if a_norm >= b_norm {
            (PRECISION - 1) + db - da
        } else {
            PRECISION + db - da
        };
        let a_scaled = U256::from_u128(self.coeff)
            .mul_pow10(shift)
            .ok_or(NumError::Overflow)?;
        let (q256, r256) = a_scaled.div_rem(U256::from_u128(other.coeff));
        let mut q = q256.to_u128().ok_or(NumError::Overflow)?;
        let rem = r256.to_u128().ok_or(NumError::Overflow)?;

        // Exact half-even rounding: compare 2*rem with other.coeff.
        let twice_rem = rem.saturating_mul(2);
        let round_up = match twice_rem.cmp(&other.coeff) {
            Ordering::Greater => true,
            Ordering::Equal => (q & 1) == 1,
            Ordering::Less => false,
        };
        let mut exp = self
            .exp
            .checked_sub(other.exp)
            .and_then(|e| e.checked_sub(shift as i32))
            .ok_or(NumError::Overflow)?;
        if round_up {
            q += 1;
            if q == TEN_POW_34 {
                q /= 10;
                exp = exp.checked_add(1).ok_or(NumError::Overflow)?;
            }
        }
        canonicalize_u128(neg, q, exp)
    }

    /// Exact truncated remainder `a - trunc(a / b) * b` (sign matches `self`).
    #[allow(clippy::should_implement_trait)]
    pub fn rem(self, other: Self) -> Result<Self, NumError> {
        if other.is_zero() {
            return Err(NumError::DivideByZero);
        }
        if self.is_zero() {
            return Ok(Dec::ZERO);
        }
        if self.cmp_abs(other) == Ordering::Less {
            return Ok(self);
        }
        let mag_rem = exact_abs_rem(self.coeff, self.exp, other.coeff, other.exp)?;
        if mag_rem.is_zero() {
            Ok(Dec::ZERO)
        } else if self.neg {
            Ok(mag_rem.neg())
        } else {
            Ok(mag_rem)
        }
    }

    /// Exact Euclidean remainder in `[0, |other|)`.
    pub fn rem_euclid(self, other: Self) -> Result<Self, NumError> {
        let r = self.rem(other)?;
        if r.is_negative() {
            r.add(other.abs())
        } else {
            Ok(r)
        }
    }

    /// Truncate fractional digits toward zero.
    pub fn trunc(self) -> Self {
        if self.is_zero() || self.exp >= 0 {
            return self;
        }
        let drop = (-self.exp) as u32;
        let d = digits_u128(self.coeff);
        if drop >= d {
            return Dec::ZERO;
        }
        let q = self.coeff / POW10_U128[drop as usize];
        canonicalize_u128(self.neg, q, 0).unwrap_or(Dec::ZERO)
    }

    /// Largest integer `<= self`.
    pub fn floor(self) -> Result<Self, NumError> {
        if self.is_zero() || self.exp >= 0 {
            return Ok(self);
        }
        let t = self.trunc();
        if self.neg && t != self {
            t.sub(Dec::ONE)
        } else {
            Ok(t)
        }
    }

    /// Smallest integer `>= self`.
    pub fn ceil(self) -> Result<Self, NumError> {
        if self.is_zero() || self.exp >= 0 {
            return Ok(self);
        }
        let t = self.trunc();
        if !self.neg && t != self {
            t.add(Dec::ONE)
        } else {
            Ok(t)
        }
    }

    /// Round to nearest integer using half-even (banker's) rounding.
    pub fn round(self) -> Result<Self, NumError> {
        self.round_places(0)
    }

    /// Round half-even to a specified number of digits after the decimal point.
    pub fn round_places(self, places: u32) -> Result<Self, NumError> {
        let drop = self.exp.saturating_neg().max(0) as u32;
        self.round_coefficient(drop.saturating_sub(places))
    }

    /// Round half-even to a positive number of significant digits.
    pub fn round_significant(self, digits: u32) -> Result<Self, NumError> {
        if digits == 0 {
            return Err(NumError::Domain(
                "Use at least one significant digit.".into(),
            ));
        }
        self.round_coefficient(digits_u128(self.coeff).saturating_sub(digits))
    }

    fn round_coefficient(self, drop: u32) -> Result<Self, NumError> {
        if self.is_zero() || drop == 0 {
            return Ok(self);
        }
        let d = digits_u128(self.coeff);
        if drop > d {
            return Ok(Dec::ZERO);
        }
        let scale = POW10_U128[drop as usize];
        let q = self.coeff / scale;
        let rem = self.coeff % scale;
        let half = scale / 2;
        let inc = match rem.cmp(&half) {
            Ordering::Greater => true,
            Ordering::Equal => (q & 1) == 1,
            Ordering::Less => false,
        };
        let rounded = if inc { q + 1 } else { q };
        canonicalize_u128(self.neg, rounded, self.exp + drop as i32)
    }

    /// Exact IEEE-754 half-even 34-digit square root.
    pub fn sqrt(self) -> Result<Self, NumError> {
        if self.is_negative() {
            return Err(NumError::Domain(
                "Square root is undefined for negative numbers.".to_string(),
            ));
        }
        if self.is_zero() {
            return Ok(Dec::ZERO);
        }
        let d = digits_u128(self.coeff);
        // Scale coeff * 10^shift so (self.exp - shift) is even and 10^66 <= scaled < 10^68.
        // Total digits of scaled = d + shift; we want d + shift in {67, 68} and (exp - shift) even.
        let mut shift = (2 * PRECISION - 1).saturating_sub(d);
        if ((self.exp - shift as i32) & 1) != 0 {
            shift += 1;
        }
        let scaled = U256::from_u128(self.coeff)
            .mul_pow10(shift)
            .ok_or(NumError::Overflow)?;
        let (mut root, rem) = scaled.isqrt_rem();
        // Since scaled is an integer, sqrt(scaled) > root + 0.5 iff rem > root.
        let mut out_exp = (self.exp - shift as i32) / 2;
        if rem.cmp_val(U256::from_u128(root)) == Ordering::Greater {
            root += 1;
            if root == TEN_POW_34 {
                root /= 10;
                out_exp += 1;
            }
        }
        canonicalize_u128(false, root, out_exp)
    }

    /// Parse a canonical or user decimal string (with optional sign, decimal point, and `e`/`E` exponent).
    pub fn parse(input: &str) -> Result<Self, NumError> {
        let s = input.trim();
        if s.is_empty() {
            return Err(NumError::Parse("Empty number string.".to_string()));
        }
        let bytes = s.as_bytes();
        let mut idx = 0usize;
        let mut neg = false;
        if let Some(&b) = bytes.get(idx) {
            if b == b'-' {
                neg = true;
                idx += 1;
            } else if b == b'+' {
                idx += 1;
            }
        }

        // Split optional exponent part
        let mut exp_pos: Option<usize> = None;
        let mut scan = idx;
        while scan < bytes.len() {
            let b = bytes[scan];
            if b == b'e' || b == b'E' {
                exp_pos = Some(scan);
                break;
            }
            scan += 1;
        }

        let mant_end = exp_pos.unwrap_or(bytes.len());
        let mut exp_from_str: i64 = 0;
        if let Some(ep) = exp_pos {
            let mut ei = ep + 1;
            if ei >= bytes.len() {
                return Err(NumError::Parse("Missing exponent digits.".to_string()));
            }
            let mut exp_neg = false;
            if bytes[ei] == b'-' {
                exp_neg = true;
                ei += 1;
            } else if bytes[ei] == b'+' {
                ei += 1;
            }
            if ei >= bytes.len() {
                return Err(NumError::Parse("Missing exponent digits.".to_string()));
            }
            let mut mag: i64 = 0;
            while ei < bytes.len() {
                let b = bytes[ei];
                if !b.is_ascii_digit() {
                    return Err(NumError::Parse(format!("Invalid character in number: {s}")));
                }
                if mag < 1_000_000 {
                    mag = mag * 10 + (b - b'0') as i64;
                }
                ei += 1;
            }
            exp_from_str = if exp_neg { -mag } else { mag };
        }

        let mut seen_dot = false;
        let mut seen_digit = false;
        let mut frac_digits: i64 = 0;

        // Collect significant digits: keep up to 34 digits + 35th guard digit + sticky flag.
        let mut coeff: u128 = 0;
        let mut sig_count: u32 = 0;
        let mut guard: u8 = 0;
        let mut sticky = false;
        let mut extra_digits: i64 = 0;

        let mut mi = idx;
        while mi < mant_end {
            let b = bytes[mi];
            if b == b'.' {
                if seen_dot {
                    return Err(NumError::Parse(format!(
                        "Multiple decimal points in number: {s}"
                    )));
                }
                seen_dot = true;
                mi += 1;
                continue;
            }
            if !b.is_ascii_digit() {
                return Err(NumError::Parse(format!("Invalid character in number: {s}")));
            }
            seen_digit = true;
            if seen_dot {
                frac_digits += 1;
            }
            let d = b - b'0';
            if sig_count == 0 && d == 0 {
                mi += 1;
                continue;
            }
            if sig_count < PRECISION {
                coeff = coeff * 10 + d as u128;
                sig_count += 1;
            } else if extra_digits == 0 {
                guard = d;
                extra_digits = 1;
            } else {
                if d != 0 {
                    sticky = true;
                }
                extra_digits += 1;
            }
            mi += 1;
        }

        if !seen_digit {
            return Err(NumError::Parse(format!("No digits in number: {s}")));
        }
        if coeff == 0 {
            return Ok(Dec::ZERO);
        }

        // Half-even round if > 34 significant digits were supplied.
        let mut total_exp: i64 = exp_from_str - frac_digits + extra_digits;
        if extra_digits > 0 {
            let round_up = guard > 5 || (guard == 5 && (sticky || (coeff & 1) == 1));
            if round_up {
                coeff += 1;
                if coeff == TEN_POW_34 {
                    coeff /= 10;
                    total_exp += 1;
                }
            }
        }

        let sci = total_exp + (digits_u128(coeff) as i64) - 1;
        if sci > SCI_EXP_MAX as i64 {
            return Err(NumError::Overflow);
        }
        if sci < SCI_EXP_MIN as i64 {
            return Err(NumError::Underflow);
        }

        canonicalize_u128(neg, coeff, total_exp as i32)
    }

    /// Format with custom thresholds and optional thousands grouping.
    pub fn format_with_options(self, opts: FormatOptions) -> String {
        if self.is_zero() {
            return "0".to_string();
        }
        let raw_digits = self.coeff.to_string();
        let num_digits = raw_digits.len() as i32;
        let sci = self.exp + num_digits - 1;

        let plain = if sci >= opts.sci_high || sci < opts.sci_low {
            // Normalized scientific notation: d[.ddd]e+exp or e-exp
            let mut out = String::with_capacity(raw_digits.len() + 10);
            if self.neg {
                out.push('-');
            }
            let mut chars = raw_digits.chars();
            if let Some(first) = chars.next() {
                out.push(first);
            }
            let rest: &str = raw_digits.get(1..).unwrap_or("");
            if !rest.is_empty() {
                out.push('.');
                out.push_str(rest);
            }
            out.push('e');
            if sci >= 0 {
                out.push('+');
                out.push_str(&sci.to_string());
            } else {
                out.push_str(&sci.to_string());
            }
            out
        } else if self.exp >= 0 {
            let mut out = String::with_capacity(raw_digits.len() + self.exp as usize + 1);
            if self.neg {
                out.push('-');
            }
            out.push_str(&raw_digits);
            let mut z = 0;
            while z < self.exp {
                out.push('0');
                z += 1;
            }
            out
        } else {
            let frac_len = (-self.exp) as usize;
            let mut out = String::with_capacity(raw_digits.len() + frac_len + 4);
            if self.neg {
                out.push('-');
            }
            if raw_digits.len() > frac_len {
                let split = raw_digits.len() - frac_len;
                out.push_str(raw_digits.get(..split).unwrap_or(""));
                out.push('.');
                out.push_str(raw_digits.get(split..).unwrap_or(""));
            } else {
                out.push_str("0.");
                let leading_zeros = frac_len - raw_digits.len();
                let mut z = 0;
                while z < leading_zeros {
                    out.push('0');
                    z += 1;
                }
                out.push_str(&raw_digits);
            }
            out
        };

        match opts.group_sep {
            Some(sep) => group_decimal_str(&plain, sep),
            None => plain,
        }
    }

    /// Canonical lossless decimal string (plain for `-6 <= sci_exp < 34`, scientific otherwise).
    pub fn to_canonical_string(self) -> String {
        self.format_with_options(FormatOptions::CANONICAL)
    }

    /// Human display string with comma thousands grouping and compact scientific threshold (`10^16`).
    pub fn to_display_string(self) -> String {
        self.format_with_options(FormatOptions::DISPLAY_GROUPED)
    }
}

/// Insert a thousands grouping separator (e.g. `,`) into the integer part of a decimal string.
///
/// Preserves leading sign, fractional digits, and any scientific `e`/`E` exponent suffix untouched.
pub fn group_decimal_str(s: &str, sep: char) -> String {
    let (sign, rest) = if let Some(stripped) = s.strip_prefix('-') {
        ("-", stripped)
    } else if let Some(stripped) = s.strip_prefix('+') {
        ("+", stripped)
    } else {
        ("", s)
    };
    let (mant, exp_part) = match rest.find(['e', 'E']) {
        Some(pos) => (
            rest.get(..pos).unwrap_or(rest),
            rest.get(pos..).unwrap_or(""),
        ),
        None => (rest, ""),
    };
    let (int_part, frac_part) = match mant.find('.') {
        Some(pos) => (
            mant.get(..pos).unwrap_or(mant),
            mant.get(pos..).unwrap_or(""),
        ),
        None => (mant, ""),
    };
    if int_part.len() <= 3 || !int_part.bytes().all(|b| b.is_ascii_digit()) {
        return s.to_string();
    }
    let mut out = String::with_capacity(s.len() + int_part.len() / 3);
    out.push_str(sign);
    let len = int_part.len();
    for (i, ch) in int_part.chars().enumerate() {
        if i > 0 && (len - i) % 3 == 0 {
            out.push(sep);
        }
        out.push(ch);
    }
    out.push_str(frac_part);
    out.push_str(exp_part);
    out
}

impl PartialOrd for Dec {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

impl Ord for Dec {
    fn cmp(&self, other: &Self) -> Ordering {
        if self.is_zero() && other.is_zero() {
            return Ordering::Equal;
        }
        match (self.neg, other.neg) {
            (true, false) => Ordering::Less,
            (false, true) => Ordering::Greater,
            (false, false) => self.cmp_abs(*other),
            (true, true) => other.cmp_abs(*self),
        }
    }
}

impl fmt::Display for Dec {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.to_canonical_string())
    }
}

impl core::str::FromStr for Dec {
    type Err = NumError;
    fn from_str(s: &str) -> Result<Self, Self::Err> {
        Dec::parse(s)
    }
}

impl Serialize for Dec {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_str(&self.to_canonical_string())
    }
}

impl<'de> Deserialize<'de> for Dec {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let s = String::deserialize(deserializer)?;
        Dec::parse(&s).map_err(serde::de::Error::custom)
    }
}

/// Number of decimal digits of a positive `u128` (`0` returns `1`).
pub(crate) fn digits_u128(v: u128) -> u32 {
    if v == 0 {
        return 1;
    }
    // Binary search in POW10_U128
    let mut lo = 1usize;
    let mut hi = POW10_U128.len();
    while lo < hi {
        let mid = lo + (hi - lo) / 2;
        if v >= POW10_U128[mid] {
            lo = mid + 1;
        } else {
            hi = mid;
        }
    }
    lo as u32
}

/// Number of decimal digits of a positive `U256` (`0` returns `1`).
fn digits_u256(mut v: U256) -> u32 {
    if v.is_zero() {
        return 1;
    }
    let mut d = 0u32;
    while v.to_u128().is_none() {
        let (q, _) = v.div_rem_u64(1_000_000_000_000_000_000);
        v = q;
        d += 18;
    }
    if let Some(rem128) = v.to_u128() {
        d += digits_u128(rem128);
    }
    d
}

/// Strip trailing zeros from a `< 10^34` coefficient and verify scientific exponent bounds.
pub(crate) fn canonicalize_u128(neg: bool, mut coeff: u128, mut exp: i32) -> Result<Dec, NumError> {
    if coeff == 0 {
        return Ok(Dec::ZERO);
    }
    while coeff.is_multiple_of(1_000_000_000) {
        coeff /= 1_000_000_000;
        exp = exp.checked_add(9).ok_or(NumError::Overflow)?;
    }
    while coeff.is_multiple_of(10) {
        coeff /= 10;
        exp = exp.checked_add(1).ok_or(NumError::Overflow)?;
    }
    let d = digits_u128(coeff) as i32;
    let sci = exp.checked_add(d - 1).ok_or(if exp > 0 {
        NumError::Overflow
    } else {
        NumError::Underflow
    })?;
    if sci > SCI_EXP_MAX {
        return Err(NumError::Overflow);
    }
    if sci < SCI_EXP_MIN {
        return Err(NumError::Underflow);
    }
    Ok(Dec { neg, coeff, exp })
}

/// Round an exact `U256 * 10^exp` to 34 significant digits using exact half-even rounding.
pub(crate) fn from_u256_round(neg: bool, val: U256, exp: i32) -> Result<Dec, NumError> {
    if val.is_zero() {
        return Ok(Dec::ZERO);
    }
    if let Some(v128) = val.to_u128() {
        if v128 < TEN_POW_34 {
            return canonicalize_u128(neg, v128, exp);
        }
    }
    let d = digits_u256(val);
    let drop = d.saturating_sub(PRECISION);
    let divisor = U256::ONE.mul_pow10(drop).ok_or(NumError::Overflow)?;
    let (q256, rem) = val.div_rem(divisor);
    let mut q = q256.to_u128().ok_or(NumError::Overflow)?;
    let half = U256::from_u128(5)
        .mul_pow10(drop.saturating_sub(1))
        .ok_or(NumError::Overflow)?;
    let round_up = match rem.cmp_val(half) {
        Ordering::Greater => true,
        Ordering::Equal => (q & 1) == 1,
        Ordering::Less => false,
    };
    let mut out_exp = exp.checked_add(drop as i32).ok_or(NumError::Overflow)?;
    if round_up {
        q += 1;
        if q == TEN_POW_34 {
            q /= 10;
            out_exp = out_exp.checked_add(1).ok_or(NumError::Overflow)?;
        }
    }
    canonicalize_u128(neg, q, out_exp)
}

/// Exact remainder `|a| mod |b|` for non-zero `a = ca * 10^ea`, `b = cb * 10^eb`.
fn exact_abs_rem(ca: u128, ea: i32, cb: u128, eb: i32) -> Result<Dec, NumError> {
    if ea >= eb {
        // a = ca * 10^k * 10^eb, b = cb * 10^eb => rem = ((ca * 10^k) mod cb) * 10^eb
        let k = (ea - eb) as u32;
        let p10 = pow_mod_u128(10, k.into(), cb)?;
        let r = mul_mod_u128(ca % cb, p10, cb);
        canonicalize_u128(false, r, eb)
    } else {
        // eb > ea: b = cb * 10^(eb - ea) * 10^ea
        let diff = (eb - ea) as u32;
        if diff >= 35 {
            // |a| < 10^34 * 10^ea < 10^35 * 10^ea <= |b|
            return canonicalize_u128(false, ca, ea);
        }
        let b_scaled = U256::from_u128(cb)
            .mul_pow10(diff)
            .ok_or(NumError::Overflow)?;
        let (_, r256) = U256::from_u128(ca).div_rem(b_scaled);
        from_u256_round(false, r256, ea)
    }
}
