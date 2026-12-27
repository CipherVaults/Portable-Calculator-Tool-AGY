//! Bounded exact arithmetic for the S⇔D display and exact special-value evaluation.
//!
//! Represents finite linear combinations of `Fraction * sqrt(rad) * pi^k` (square-free
//! `rad >= 1`, `0 <= k <= 4`, bounded to 12 terms). Never infers fractions from rounded
//! digits; a missing representation leaves the 34-digit evaluator in control.
#![forbid(unsafe_code)]

use calc_num::{AngleUnit, Dec, NumError};
use std::cmp::Ordering;
use std::collections::BTreeMap;

use crate::fraction::{gcd, Fraction};

const MAX_TERMS: usize = 12;
const MAX_PI_POW: u8 = 4;
/// Longest exact answer accepted back for reuse. One term with two 39-digit
/// integers, a radical and pi stays below 160 bytes.
const MAX_REUSE_BYTES: usize = 256;
/// Largest radicand checked for square factors when an answer comes back.
const MAX_REUSE_RADICAND: u64 = 1_000_000_000_000;

/// Key `(pi_pow, rad)` orders pure rationals `(0, 1)` first, then algebraic surds `(0, r)`,
/// then `pi` multiples `(1, 1)`, `(1, r)`, etc.
#[derive(Clone, Default, Debug, PartialEq, Eq)]
pub(super) struct ExactVal(BTreeMap<(u8, i128), Fraction>);

fn quadrant(pi: Fraction) -> Option<u8> {
    match pi.den {
        1 => Some((2 * pi.num.rem_euclid(2)) as u8),
        2 => Some(pi.num.rem_euclid(4) as u8),
        _ => None,
    }
}

/// Result of attempting exact special-angle trigonometric evaluation.
pub(super) enum TrigOutcome {
    Exact { exact: ExactVal, dec: Dec },
    Pole(&'static str),
    Approx,
}

fn exact_nth_root(val: u128, q: u32) -> Option<u128> {
    if val <= 1 || q == 1 {
        return Some(val);
    }
    if q == 0 || q >= 128 {
        return None;
    }
    let bits = 128u32.saturating_sub(val.leading_zeros());
    let hi_bits = bits.div_ceil(q);
    let mut lo = 1u128;
    let mut hi = if hi_bits >= 127 {
        u128::MAX
    } else {
        1u128 << hi_bits
    };
    while lo <= hi {
        let mid = lo + (hi - lo) / 2;
        match mid.checked_pow(q) {
            Some(p) if p == val => return Some(mid),
            Some(p) if p < val => lo = mid.checked_add(1)?,
            _ => {
                if mid == 0 {
                    return None;
                }
                hi = mid - 1;
            }
        }
    }
    None
}

/// No square above 1 divides `n`. The divisor passes the cube root only once
/// at most two prime factors remain, and those can only form one square.
fn is_square_free(mut n: u64) -> bool {
    let mut p = 2;
    while p * p * p <= n {
        if n.is_multiple_of(p) {
            n /= p;
            if n.is_multiple_of(p) {
                return false;
            }
        }
        p += if p == 2 { 1 } else { 2 };
    }
    let root = n.isqrt();
    n == 1 || root * root != n
}

/// One term exactly as [`ExactVal::render`] writes it, without its sign.
fn parse_term(text: &str, negative: bool) -> Option<((u8, i128), Fraction)> {
    let (head, den) = match text.split_once('/') {
        Some((head, den)) => (head, den.parse::<i128>().ok()?),
        None => (text, 1),
    };
    let (mut num, mut rad, mut pi_pow) = (1, 1, 0);
    for factor in head.split('*') {
        if let Some(inner) = factor.strip_prefix("sqrt(") {
            let r = inner.strip_suffix(')')?.parse::<u64>().ok()?;
            if !(2..=MAX_REUSE_RADICAND).contains(&r) || !is_square_free(r) {
                return None;
            }
            rad = i128::from(r);
        } else if factor == "pi" {
            pi_pow = 1;
        } else if let Some(power) = factor.strip_prefix("pi^") {
            pi_pow = power.parse().ok().filter(|p| *p <= MAX_PI_POW)?;
        } else {
            num = factor.parse::<i128>().ok()?;
        }
    }
    if num <= 0 || den <= 0 {
        return None;
    }
    let f = Fraction::new(if negative { -num } else { num }, den)?;
    Some(((pi_pow, rad), f))
}

impl ExactVal {
    /// Read back an answer that [`ExactVal::render`] wrote, next to its decimal.
    /// This is data from a client or a saved file, not an expression. Anything
    /// but the one canonical spelling, or a form that disagrees with the
    /// decimal, yields `None`. The caller then has a rounded decimal only.
    pub(super) fn reuse(text: &str, dec: Dec) -> Option<Self> {
        if text.is_empty() || text.len() > MAX_REUSE_BYTES || !text.is_ascii() {
            return None;
        }
        let mut out = Self::default();
        let mut rest = if text == "0" { "" } else { text };
        while !rest.is_empty() {
            let negative = rest.starts_with('-');
            let body = rest.strip_prefix(['+', '-']).unwrap_or(rest);
            let end = body.find(['+', '-']).unwrap_or(body.len());
            let (key, f) = parse_term(&body[..end], negative)?;
            if out.0.insert(key, f).is_some() || out.0.len() > MAX_TERMS {
                return None;
            }
            rest = &body[end..];
        }
        (out.clone().render() == text && out.agrees_with(dec)).then_some(out)
    }

    /// Decimal value of the whole form, and the size of its largest term.
    fn projection(&self) -> Result<(Dec, Dec), NumError> {
        let (mut sum, mut largest) = (Dec::ZERO, Dec::ZERO);
        for (&(pi_pow, rad), &f) in &self.0 {
            let mut term = Dec::from_parts(f.num < 0, f.num.unsigned_abs(), 0)?;
            if rad != 1 {
                term = term.mul(Dec::from_parts(false, rad.unsigned_abs(), 0)?.sqrt()?)?;
            }
            for _ in 0..pi_pow {
                term = term.mul(Dec::PI)?;
            }
            term = term.div(Dec::from_parts(false, f.den.unsigned_abs(), 0)?)?;
            if term.cmp_abs(largest).is_gt() {
                largest = term.abs();
            }
            sum = sum.add(term)?;
        }
        Ok((sum, largest))
    }

    /// The same number, up to the rounding of decimal34 arithmetic. The bound
    /// is relative to the largest term because terms can cancel.
    pub(super) fn agrees_with(&self, dec: Dec) -> bool {
        let close = || -> Result<bool, NumError> {
            let (value, largest) = self.projection()?;
            let gap = value.sub(dec)?;
            Ok(gap.is_zero()
                || gap
                    .cmp_abs(largest.mul(Dec::from_parts(false, 1, -30)?)?)
                    .is_le())
        };
        close().unwrap_or(false)
    }

    /// Result of an integer function on exact operands, worked out in integers.
    /// `None` when an operand or the result does not fit, or for any other name.
    pub(super) fn integer_function(name: &str, x: &Self, y: Option<&Self>) -> Option<Self> {
        let x = x.rational()?;
        let Some(y) = y else {
            let floor = x.num.div_euclid(x.den);
            let rest = x.num.rem_euclid(x.den);
            return Some(Self::constant(match name {
                "floor" | "intg" => floor,
                "ceil" => floor + i128::from(rest != 0),
                "trunc" | "int" => x.num / x.den,
                // Ties go to the even neighbour, as Dec::round does.
                "round" => match rest.cmp(&(x.den - rest)) {
                    Ordering::Less => floor,
                    Ordering::Greater => floor + 1,
                    Ordering::Equal => floor + floor.rem_euclid(2),
                },
                _ => return None,
            }));
        };
        let y = y.rational()?;
        if x.den != 1 || y.den != 1 {
            return None;
        }
        let (x, y) = (x.num, y.num);
        let shared = || Some(gcd(x.checked_abs()?, y.checked_abs()?));
        Some(Self::constant(match name {
            "gcd" => shared()?,
            "lcm" if x == 0 || y == 0 => 0,
            "lcm" => (x / shared()?).checked_mul(y)?.checked_abs()?,
            "rmdr" => x.checked_rem(y)?,
            "mod" => x.checked_rem_euclid(y)?,
            "intdiv" => x.checked_div(y)?,
            "npr" | "perm" if 0 <= y && y <= x => {
                (0..y).try_fold(1_i128, |all, i| all.checked_mul(x - i))?
            }
            // Every partial product is itself a binomial coefficient.
            "ncr" | "comb" if 0 <= y && y <= x => (1..=y.min(x - y))
                .try_fold(1_i128, |all, i| Some(all.checked_mul(x + 1 - i)? / i))?,
            _ => return None,
        }))
    }

    /// Use the exact form's own decimal where cancellation inside the
    /// expression has left the running decimal short of digits.
    pub(super) fn settle(&self, dec: Dec) -> Dec {
        if self.agrees_with(dec) {
            return dec;
        }
        self.projection().map_or(dec, |(value, _)| value)
    }

    fn term(pi_pow: u8, rad: i128, f: Fraction) -> Self {
        if f.num == 0 {
            Self::default()
        } else {
            Self(BTreeMap::from([((pi_pow, rad), f)]))
        }
    }

    pub(super) fn constant(n: i128) -> Self {
        Self::term(0, 1, Fraction { num: n, den: 1 })
    }

    /// Only a normalized empty sum proves zero. The decimal projection
    /// may also round a very small, nonzero component to zero.
    pub(super) fn is_zero(&self) -> bool {
        self.0.is_empty()
    }

    pub(super) fn pi() -> Self {
        Self::term(1, 1, Fraction { num: 1, den: 1 })
    }

    pub(super) fn from_literal(s: &str) -> Option<Self> {
        Some(Self::term(0, 1, Fraction::literal(s)?))
    }

    pub(super) fn rational(&self) -> Option<Fraction> {
        if self.0.is_empty() {
            return Some(Fraction { num: 0, den: 1 });
        }
        if self.0.len() != 1 {
            return None;
        }
        self.0.get(&(0, 1)).copied()
    }

    /// If `self == k * pi` (including `0 = 0 * pi`), returns `Some(k)`.
    pub(super) fn pi_multiple(&self) -> Option<Fraction> {
        if self.0.is_empty() {
            return Some(Fraction { num: 0, den: 1 });
        }
        if self.0.len() != 1 {
            return None;
        }
        self.0.get(&(1, 1)).copied()
    }

    /// Match exactly k*pi + r using the stored rational coefficients only.
    pub(super) fn pi_terms(&self) -> Option<(Fraction, Fraction)> {
        let pi = self.0.get(&(1, 1))?;
        let r = match self.0.len() {
            1 => Fraction { num: 0, den: 1 },
            2 => *self.0.get(&(0, 1))?,
            _ => return None,
        };
        Some((*pi, r))
    }

    /// Pure multiples, larger offsets and non-rational terms use other paths.
    pub(super) fn quarter_turn_offset(&self) -> Option<(u8, Fraction)> {
        let (pi, r) = self.pi_terms()?;
        if r.num == 0 || r.num.unsigned_abs() > r.den.unsigned_abs() / 2 {
            return None;
        }
        Some((quadrant(pi)?, r))
    }

    /// Strip the multiple of pi before adding a separate decimal residual.
    pub(super) fn quarter_radians(&self) -> Option<(u8, Dec)> {
        let q = quadrant(self.pi_terms()?.0)?;
        let mut rest = self.clone();
        rest.0.remove(&(1, 1));
        Some((q, rest.to_dec_exact_single().ok()??))
    }

    fn single_pure_surd(&self) -> Option<(i128, Fraction)> {
        if self.0.is_empty() {
            return Some((1, Fraction { num: 0, den: 1 }));
        }
        if self.0.len() != 1 {
            return None;
        }
        let (&(pi_pow, rad), &f) = self.0.iter().next()?;
        (pi_pow == 0).then_some((rad, f))
    }

    fn add_term(&mut self, key: (u8, i128), f: Fraction) -> Option<()> {
        if key.0 > MAX_PI_POW {
            return None;
        }
        let val = match self.0.get(&key) {
            Some(old) => old.add(f)?,
            None => f,
        };
        if val.num == 0 {
            self.0.remove(&key);
        } else {
            self.0.insert(key, val);
        }
        (self.0.len() <= MAX_TERMS).then_some(())
    }

    pub(super) fn neg(mut self) -> Option<Self> {
        for f in self.0.values_mut() {
            f.num = f.num.checked_neg()?;
        }
        Some(self)
    }

    pub(super) fn abs_exact(&self) -> Option<Self> {
        if self.0.is_empty() {
            return Some(Self::default());
        }
        if self.0.len() == 1 {
            let (&key, &f) = self.0.iter().next()?;
            return Some(Self::term(
                key.0,
                key.1,
                Fraction {
                    num: f.num.checked_abs()?,
                    den: f.den,
                },
            ));
        }
        None
    }

    pub(super) fn add(mut self, b: Self, sign: i128) -> Option<Self> {
        for (key, c) in b.0 {
            self.add_term(
                key,
                Fraction {
                    num: c.num.checked_mul(sign)?,
                    den: c.den,
                },
            )?;
        }
        Some(self)
    }

    pub(super) fn mul(&self, b: &Self) -> Option<Self> {
        let mut out = Self::default();
        for (&(p1, r1), &a) in &self.0 {
            for (&(p2, r2), &c) in &b.0 {
                let p = p1.checked_add(p2)?;
                if p > MAX_PI_POW {
                    return None;
                }
                let g = gcd(r1, r2);
                let rad = (r1 / g).checked_mul(r2 / g)?;
                let coeff = a.mul(c)?.mul(Fraction { num: g, den: 1 })?;
                out.add_term((p, rad), coeff)?;
            }
        }
        Some(out)
    }

    pub(super) fn div_const(&self, divisor: i128) -> Option<Self> {
        self.mul(&Self::term(0, 1, Fraction::new(1, divisor)?))
    }

    fn reciprocal(&self) -> Option<Self> {
        let (&(pi_pow, rad), &f) = self.0.last_key_value()?;
        if pi_pow != 0 {
            return None;
        }
        if self.0.len() == 1 {
            return Some(Self::term(
                0,
                rad,
                Fraction::new(f.den, rad.checked_mul(f.num)?)?,
            ));
        }
        // (a + b√r)⁻¹ = (a − b√r)/(a² − b²r).
        if self.0.len() == 2 && self.0.contains_key(&(0, 1)) {
            let mut conj = self.clone();
            conj.0.insert(
                (0, rad),
                Fraction {
                    num: f.num.checked_neg()?,
                    den: f.den,
                },
            );
            let denom = self.mul(&conj)?.rational()?;
            return conj.mul(&Self::term(0, 1, Fraction::new(denom.den, denom.num)?));
        }
        None
    }

    pub(super) fn div(&self, rhs: &Self) -> Option<Self> {
        // Cancel common powers of pi when rhs is a single pi^p term (e.g. (2*pi)/(3*pi) = 2/3).
        if rhs.0.len() == 1 {
            let (&(p_rhs, r_rhs), &f_rhs) = rhs.0.iter().next()?;
            if p_rhs > 0 {
                if self.0.keys().all(|&(p, _)| p >= p_rhs) {
                    let mut shifted = Self::default();
                    for (&(p, r), &c) in &self.0 {
                        shifted.add_term((p - p_rhs, r), c)?;
                    }
                    let inv = Self::term(
                        0,
                        r_rhs,
                        Fraction::new(f_rhs.den, r_rhs.checked_mul(f_rhs.num)?)?,
                    );
                    return shifted.mul(&inv);
                }
                return None;
            }
        }
        self.mul(&rhs.reciprocal()?)
    }

    pub(super) fn sqrt(&self) -> Option<Self> {
        if self.0.is_empty() {
            return Some(Self::default());
        }
        if self.0.len() != 1 {
            return None;
        }
        let (&(pi_pow, rad), &f) = self.0.iter().next()?;
        if rad != 1 || pi_pow % 2 != 0 || f.num < 0 {
            return None;
        }
        let out_pi = pi_pow / 2;
        let mut remaining = f.num.checked_mul(f.den)?;
        // Fast path for arbitrarily large exact squares within the i128 envelope.
        let whole = remaining.isqrt();
        if whole * whole == remaining {
            return Some(Self::term(out_pi, 1, Fraction::new(whole, f.den)?));
        }
        if remaining > 100_000_000 {
            return None;
        }
        let mut factor = 1;
        let mut i = 2;
        while i * i <= remaining {
            let square = i * i;
            while remaining % square == 0 {
                remaining /= square;
                factor *= i;
            }
            i += if i == 2 { 1 } else { 2 };
        }
        Some(Self::term(out_pi, remaining, Fraction::new(factor, f.den)?))
    }

    pub(super) fn cbrt(&self) -> Option<Self> {
        self.pow_rat(Fraction { num: 1, den: 3 })
    }

    pub(super) fn pow_int(&self, n: i128) -> Option<Self> {
        if !(-128..=128).contains(&n) {
            return None;
        }
        let mut base = if n < 0 {
            self.reciprocal()?
        } else {
            self.clone()
        };
        let mut power = n.unsigned_abs();
        let mut out = Self::constant(1);
        while power > 0 {
            if power % 2 == 1 {
                out = out.mul(&base)?;
            }
            power /= 2;
            if power > 0 {
                base = base.mul(&base)?;
            }
        }
        Some(out)
    }

    pub(super) fn pow_rat(&self, exp: Fraction) -> Option<Self> {
        if exp.den == 1 {
            return self.pow_int(exp.num);
        }
        if exp.den == 2 {
            return self.sqrt()?.pow_int(exp.num);
        }
        let base = self.rational()?;
        let q = u32::try_from(exp.den).ok()?;
        if base.num == 0 {
            return (exp.num > 0).then(Self::default);
        }
        if base.num < 0 && q.is_multiple_of(2) {
            return None;
        }
        let root_num = exact_nth_root(base.num.unsigned_abs(), q)?;
        let root_den = exact_nth_root(base.den.unsigned_abs(), q)?;
        let signed_num = i128::try_from(root_num).ok()?;
        let signed_num = if base.num < 0 {
            signed_num.checked_neg()?
        } else {
            signed_num
        };
        let root_den = i128::try_from(root_den).ok()?;
        let root = Self::term(0, 1, Fraction::new(signed_num, root_den)?);
        root.pow_int(exp.num)
    }

    pub(super) fn factorial(&self) -> Option<Self> {
        let f = self.rational()?;
        if f.den != 1 || !(0..=33).contains(&f.num) {
            return None;
        }
        Some(Self::constant((1..=f.num).product()))
    }

    /// Evaluate a single rational or `rational * pi` term directly to `Dec` with minimal rounding.
    pub(super) fn to_dec_exact_single(&self) -> Result<Option<Dec>, NumError> {
        if self.0.is_empty() {
            return Ok(Some(Dec::ZERO));
        }
        if self.0.len() != 1 {
            return Ok(None);
        }
        let Some((&(pi_pow, rad), &f)) = self.0.iter().next() else {
            return Ok(None);
        };
        match (pi_pow, rad) {
            (0, 1) => {
                let n = Dec::from_parts(f.num < 0, f.num.unsigned_abs(), 0)?;
                let d = Dec::from_parts(false, f.den.unsigned_abs(), 0)?;
                Ok(Some(n.div(d)?))
            }
            (1, 1) => Ok(Some(Dec::pi_rational(f.num, f.den)?)),
            _ => Ok(None),
        }
    }

    pub(super) fn render(self) -> String {
        let mut text = String::new();
        for ((pi_pow, rad), c) in self.0 {
            if !text.is_empty() {
                text.push(if c.num < 0 { '-' } else { '+' });
            } else if c.num < 0 {
                text.push('-');
            }
            let n = c.num.unsigned_abs();
            if rad == 1 && pi_pow == 0 {
                text.push_str(&n.to_string());
            } else {
                let mut wrote = false;
                if n != 1 {
                    text.push_str(&n.to_string());
                    wrote = true;
                }
                if rad != 1 {
                    if wrote {
                        text.push('*');
                    }
                    text.push_str(&format!("sqrt({rad})"));
                    wrote = true;
                }
                if pi_pow == 1 {
                    if wrote {
                        text.push('*');
                    }
                    text.push_str("pi");
                } else if pi_pow > 1 {
                    if wrote {
                        text.push('*');
                    }
                    text.push_str(&format!("pi^{pi_pow}"));
                }
            }
            if c.den != 1 {
                text.push_str(&format!("/{}", c.den));
            }
        }
        if text.is_empty() {
            "0".to_owned()
        } else {
            text
        }
    }
}

fn exact_sin_deg(angle: i128) -> Option<ExactVal> {
    let reflected = angle % 180;
    let acute = reflected.min(180 - reflected);
    let sign = if angle >= 180 { -1 } else { 1 };
    let (rad, den) = match acute {
        0 => return Some(ExactVal::default()),
        30 => (1, 2),
        45 => (2, 2),
        60 => (3, 2),
        90 => (1, 1),
        _ => return None,
    };
    Some(ExactVal::term(0, rad, Fraction::new(sign, den)?))
}

/// Evaluate `sin`, `cos`, `tan` at exact special angles across `Deg`, `Grad`, and `Rad` (rational multiples of `pi`).
pub(super) fn special_trig(
    name: &str,
    arg: Option<&ExactVal>,
    angle_unit: AngleUnit,
) -> TrigOutcome {
    let Some(arg) = arg else {
        return TrigOutcome::Approx;
    };
    let deg_opt = match angle_unit {
        AngleUnit::Deg => arg.rational(),
        AngleUnit::Grad => arg
            .rational()
            .and_then(|f| f.mul(Fraction { num: 9, den: 10 })),
        AngleUnit::Rad => arg.pi_multiple().and_then(|k| {
            // A reduced coefficient gives an integer degree only when its
            // denominator divides 180. Remove full turns before conversion.
            if !(1..=180).contains(&k.den) || 180 % k.den != 0 {
                return None;
            }
            let remainder = k.num.rem_euclid(2 * k.den);
            Fraction::new(remainder * (180 / k.den), 1)
        }),
    };
    let Some(deg) = deg_opt else {
        return TrigOutcome::Approx;
    };
    if deg.den != 1 {
        return TrigOutcome::Approx;
    }
    let angle = deg.num.rem_euclid(360);
    if name == "tan" && (angle == 90 || angle == 270) {
        let msg = match angle_unit {
            AngleUnit::Deg => "Tangent is undefined at odd multiples of 90 degrees.",
            AngleUnit::Grad => "Tangent is undefined at odd multiples of 100 gradians.",
            AngleUnit::Rad => "Tangent is undefined at odd multiples of pi/2.",
        };
        return TrigOutcome::Pole(msg);
    }
    let exact_opt = match name {
        "sin" => exact_sin_deg(angle),
        "cos" => exact_sin_deg((angle + 90) % 360),
        "tan" => exact_sin_deg(angle).and_then(|s| {
            let c = exact_sin_deg((angle + 90) % 360)?;
            s.div(&c)
        }),
        _ => None,
    };
    let Some(exact) = exact_opt else {
        return TrigOutcome::Approx;
    };
    let deg_dec = Dec::from_i64(angle as i64);
    let dec_res = match name {
        "sin" => deg_dec.sin(AngleUnit::Deg),
        "cos" => deg_dec.cos(AngleUnit::Deg),
        "tan" => deg_dec.tan(AngleUnit::Deg),
        _ => return TrigOutcome::Approx,
    };
    match dec_res {
        Ok(dec) => TrigOutcome::Exact { exact, dec },
        Err(_) => TrigOutcome::Approx,
    }
}

/// Evaluate `asin`, `acos`, `atan` at exact special arguments across `Deg`, `Grad`, and `Rad`.
pub(super) fn special_inv_trig(
    name: &str,
    arg: Option<&ExactVal>,
    angle_unit: AngleUnit,
) -> Option<(ExactVal, Dec)> {
    let (rad, f) = arg?.single_pure_surd()?;
    let deg: i128 = match name {
        "asin" | "arcsin" => match (rad, f.num, f.den) {
            (1, 0, 1) => 0,
            (1, 1, 2) => 30,
            (1, -1, 2) => -30,
            (2, 1, 2) => 45,
            (2, -1, 2) => -45,
            (3, 1, 2) => 60,
            (3, -1, 2) => -60,
            (1, 1, 1) => 90,
            (1, -1, 1) => -90,
            _ => return None,
        },
        "acos" | "arccos" => match (rad, f.num, f.den) {
            (1, 1, 1) => 0,
            (3, 1, 2) => 30,
            (2, 1, 2) => 45,
            (1, 1, 2) => 60,
            (1, 0, 1) => 90,
            (1, -1, 2) => 120,
            (2, -1, 2) => 135,
            (3, -1, 2) => 150,
            (1, -1, 1) => 180,
            _ => return None,
        },
        "atan" | "arctan" => match (rad, f.num, f.den) {
            (1, 0, 1) => 0,
            (3, 1, 3) => 30,
            (3, -1, 3) => -30,
            (1, 1, 1) => 45,
            (1, -1, 1) => -45,
            (3, 1, 1) => 60,
            (3, -1, 1) => -60,
            _ => return None,
        },
        _ => return None,
    };
    let exact = match angle_unit {
        AngleUnit::Deg => ExactVal::constant(deg),
        AngleUnit::Grad => ExactVal::term(0, 1, Fraction::new(deg.checked_mul(10)?, 9)?),
        AngleUnit::Rad => ExactVal::term(1, 1, Fraction::new(deg, 180)?),
    };
    let dec = match angle_unit {
        AngleUnit::Deg => Dec::from_i64(deg as i64),
        AngleUnit::Grad => Dec::from_i64((deg * 10) as i64)
            .div(Dec::from_i64(9))
            .ok()?,
        AngleUnit::Rad => Dec::pi_rational(deg, 180).ok()?,
    };
    Some((exact, dec))
}
