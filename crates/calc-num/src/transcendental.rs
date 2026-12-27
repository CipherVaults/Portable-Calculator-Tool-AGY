//! Transcendental, hyperbolic, root, power, and combinatorial functions
//! computed at 63-digit internal working precision (`WorkDec`) and rounded
//! half-even to 34-digit [`Dec`].
#![forbid(unsafe_code)]

use core::cmp::Ordering;
use serde::{Deserialize, Serialize};

use crate::dec::Dec;
use crate::error::NumError;
use crate::work::{reduce_radians, WorkDec, STIRLING_COEFFS};

/// Angle unit for trigonometric and inverse-trigonometric operations.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum AngleUnit {
    #[default]
    Deg,
    Rad,
    Grad,
}

impl AngleUnit {
    /// Short display suffix/tag.
    pub const fn tag(self) -> &'static str {
        match self {
            AngleUnit::Deg => "deg",
            AngleUnit::Rad => "rad",
            AngleUnit::Grad => "grad",
        }
    }
}

/// Internal `WorkDec` exponential `e^x`.
pub(crate) fn work_exp(x: WorkDec) -> Result<WorkDec, NumError> {
    if x.is_zero() {
        return Ok(WorkDec::ONE);
    }
    // Check wide bounds before reduction: e^23026 > 10^10000
    if x.sci_exp() >= 5 {
        return Err(if x.neg {
            NumError::Underflow
        } else {
            NumError::Overflow
        });
    }
    // Quick check against ±25000 (wide enough for intermediate gamma/pow calculations, safe for i64 k)
    let bound = WorkDec::from_i64(250_000);
    if x.cmp_abs(bound) == Ordering::Greater {
        return Err(if x.neg {
            NumError::Underflow
        } else {
            NumError::Overflow
        });
    }

    // Range reduction: x = k * ln(2) + r, |r| <= ln(2)/2
    let k_work = x.div(WorkDec::LN2)?;
    let k = k_work.to_i64_round_nearest().ok_or(if x.neg {
        NumError::Underflow
    } else {
        NumError::Overflow
    })?;
    let r = x.sub(WorkDec::from_i64(k).mul(WorkDec::LN2)?)?;

    // Halve r 8 times (divide by 256) so |r'| < 0.0014; Taylor series converges in ~22 terms to 63 digits.
    let r_small = r.div_u32(256)?;
    let mut sum = WorkDec::ONE;
    let mut term = WorkDec::ONE;
    let mut n = 1u32;
    while n <= 60 {
        term = term.mul(r_small)?.div_u32(n)?;
        if term.is_zero() || sum.sci_exp().saturating_sub(term.sci_exp()) > 65 {
            break;
        }
        sum = sum.add(term)?;
        n += 1;
    }

    // Square 8 times: exp(r) = exp(r / 256)^256
    let mut sq = 0;
    while sq < 8 {
        sum = sum.mul(sum)?;
        sq += 1;
    }

    // Multiply by 2^k via exact binary exponentiation
    let pow2 = WorkDec::TWO.pow_i64(k)?;
    sum.mul(pow2)
}

/// Internal `WorkDec` natural logarithm `ln(x)` for `x > 0`.
/// `ln(1 + x)` for `x > -1`. Near zero a series keeps every digit of `x`,
/// where `1 + x` would drop the digits of a 34-digit `x` below about 1e-29.
pub(crate) fn work_log1p(x: WorkDec) -> Result<WorkDec, NumError> {
    if x.is_zero() {
        return Ok(WorkDec::ZERO);
    }
    if x.sci_exp() < -6 {
        // x - x^2/2 + x^3/3 - ...; each term is below 1e-6 times the last.
        let (mut sum, mut power) = (x, x);
        for k in 2..40u32 {
            power = power.mul(x)?;
            let term = power.div_u32(k)?;
            if term.is_zero() || sum.sci_exp().saturating_sub(term.sci_exp()) > 65 {
                break;
            }
            sum = if k % 2 == 0 {
                sum.sub(term)?
            } else {
                sum.add(term)?
            };
        }
        return Ok(sum);
    }
    work_ln(WorkDec::ONE.add(x)?)
}

/// `e^z - 1`, by its series near zero so a small `z` keeps its digits.
pub(crate) fn work_expm1(z: WorkDec) -> Result<WorkDec, NumError> {
    if z.is_zero() {
        return Ok(WorkDec::ZERO);
    }
    if z.sci_exp() < -6 {
        let (mut sum, mut term) = (z, z);
        for k in 2..40u32 {
            term = term.mul(z)?.div_u32(k)?;
            if term.is_zero() || sum.sci_exp().saturating_sub(term.sci_exp()) > 65 {
                break;
            }
            sum = sum.add(term)?;
        }
        return Ok(sum);
    }
    work_exp(z)?.sub(WorkDec::ONE)
}

pub(crate) fn work_ln(x: WorkDec) -> Result<WorkDec, NumError> {
    if x.is_zero() || x.neg {
        return Err(NumError::Domain(
            "Logarithm is only defined for positive numbers.".to_string(),
        ));
    }
    if x == WorkDec::ONE {
        return Ok(WorkDec::ZERO);
    }

    // Preserve full precision when x is already close to 1 (in [0.5, 2.0]) without factoring 10^e!
    let mut e10: i32 = 0;
    let mut m = x;
    let lo_near = WorkDec::HALF;
    let hi_near = WorkDec::TWO;
    if m.cmp_val(lo_near) == Ordering::Less || m.cmp_val(hi_near) == Ordering::Greater {
        e10 = m.sci_exp();
        m = m.mul_pow10(-e10)?;
        // m is now in [1, 10)
    }

    // Repeatedly take sqrt while |m - 1| > 0.05 (at most 6 times for m in [1, 10))
    // so that t = (m - 1) / (m + 1) satisfies |t| < 0.025 and converges in ~22 terms.
    let upper = WorkDec::from_dec(Dec::from_parts(false, 105, -2)?); // 1.05
    let lower = WorkDec::from_dec(Dec::from_parts(false, 95, -2)?); // 0.95
    let mut halvings: u32 = 0;
    while halvings < 8
        && (m.cmp_val(upper) == Ordering::Greater || m.cmp_val(lower) == Ordering::Less)
    {
        m = m.sqrt()?;
        halvings += 1;
    }

    // ln(m) = 2 * (t + t^3/3 + t^5/5 + ...), where t = (m - 1) / (m + 1)
    let num = m.sub(WorkDec::ONE)?;
    let den = m.add(WorkDec::ONE)?;
    let t = num.div(den)?;
    let t2 = t.mul(t)?;

    let mut sum = t;
    let mut term = t;
    let mut k = 1u32;
    while k <= 80 {
        term = term.mul(t2)?;
        let add_term = term.div_u32(2 * k + 1)?;
        if add_term.is_zero() || sum.sci_exp().saturating_sub(add_term.sci_exp()) > 65 {
            break;
        }
        sum = sum.add(add_term)?;
        k += 1;
    }
    let scale = 2u32 << halvings; // 2 * 2^halvings
    let ln_m = sum.mul_u32(scale)?;
    if e10 == 0 {
        Ok(ln_m)
    } else {
        ln_m.add(WorkDec::from_i64(e10 as i64).mul(WorkDec::LN10)?)
    }
}

/// Taylor series `sin(r)` and `cos(r)` for `|r| <= pi/4` at 63-digit precision.
fn work_sin_cos_small(r: WorkDec) -> Result<(WorkDec, WorkDec), NumError> {
    if r.is_zero() {
        return Ok((WorkDec::ZERO, WorkDec::ONE));
    }
    let r2 = r.mul(r)?;

    // sin(r) = r - r^3/3! + r^5/5! - ...
    let mut sin_sum = r;
    let mut sin_term = r;
    let mut k = 1u32;
    while k <= 60 {
        sin_term = sin_term.mul(r2)?.div_u32((2 * k) * (2 * k + 1))?.neg();
        if sin_term.is_zero() || sin_sum.sci_exp().saturating_sub(sin_term.sci_exp()) > 65 {
            break;
        }
        sin_sum = sin_sum.add(sin_term)?;
        k += 1;
    }

    // cos(r) = 1 - r^2/2! + r^4/4! - ...
    let mut cos_sum = WorkDec::ONE;
    let mut cos_term = WorkDec::ONE;
    let mut j = 1u32;
    while j <= 60 {
        cos_term = cos_term.mul(r2)?.div_u32((2 * j - 1) * (2 * j))?.neg();
        if cos_term.is_zero() || cos_sum.sci_exp().saturating_sub(cos_term.sci_exp()) > 65 {
            break;
        }
        cos_sum = cos_sum.add(cos_term)?;
        j += 1;
    }

    Ok((sin_sum, cos_sum))
}

/// Internal `WorkDec` arctangent `atan(x)` in radians.
fn work_atan(x: WorkDec) -> Result<WorkDec, NumError> {
    if x.is_zero() {
        return Ok(WorkDec::ZERO);
    }
    let neg = x.neg;
    let ax = x.abs();

    let (invert, mut u) = if ax.cmp_val(WorkDec::ONE) == Ordering::Greater {
        (true, ax.recip()?)
    } else {
        (false, ax)
    };

    // Half-angle reduction: atan(u) = 2 * atan(u / (1 + sqrt(1 + u^2)))
    // Apply 6 times so u < 0.016 and Taylor series converges in ~22 terms.
    let mut halvings = 0u32;
    let thresh = WorkDec::from_dec(Dec::from_parts(false, 2, -2)?); // 0.02
    while halvings < 7 && u.cmp_val(thresh) == Ordering::Greater {
        let u2 = u.mul(u)?;
        let denom = WorkDec::ONE.add(WorkDec::ONE.add(u2)?.sqrt()?)?;
        u = u.div(denom)?;
        halvings += 1;
    }

    // atan(u) = u - u^3/3 + u^5/5 - ...
    let u2 = u.mul(u)?;
    let mut sum = u;
    let mut term = u;
    let mut k = 1u32;
    while k <= 80 {
        term = term.mul(u2)?.neg();
        let add_term = term.div_u32(2 * k + 1)?;
        if add_term.is_zero() || sum.sci_exp().saturating_sub(add_term.sci_exp()) > 65 {
            break;
        }
        sum = sum.add(add_term)?;
        k += 1;
    }

    let mut res = sum.mul_u32(1u32 << halvings)?;
    if invert {
        res = WorkDec::HALF_PI.sub(res)?;
    }
    Ok(if neg { res.neg() } else { res })
}

/// Convert radians (`WorkDec`) to the requested [`AngleUnit`].
fn from_radians_work(rad: WorkDec, unit: AngleUnit) -> Result<Dec, NumError> {
    match unit {
        AngleUnit::Rad => rad.to_dec(),
        AngleUnit::Deg => rad.mul_u32(180)?.div(WorkDec::PI)?.to_dec(),
        AngleUnit::Grad => rad.mul_u32(200)?.div(WorkDec::PI)?.to_dec(),
    }
}

/// Exact trigonometric evaluation `(sin, cos)` for `Deg` or `Grad`, preserving exact special values.
enum TrigExact {
    Exact(Dec, Dec),
    Work(WorkDec, WorkDec),
}

fn eval_sin_cos_deg_grad(x: Dec, full_turn: i64) -> Result<TrigExact, NumError> {
    // Adding a full turn to a tiny negative argument can erase every
    // significant digit or round a near-pole onto a pole. Reduce the
    // magnitude instead, then use sin(-x) = -sin(x), cos(-x) = cos(x).
    let pair = sin_cos_turn_magnitude(x.abs(), full_turn)?;
    if x.is_negative() {
        Ok(match pair {
            TrigExact::Exact(s, c) => TrigExact::Exact(s.neg(), c),
            TrigExact::Work(s, c) => TrigExact::Work(s.neg(), c),
        })
    } else {
        Ok(pair)
    }
}

fn sin_cos_turn_magnitude(x: Dec, full_turn: i64) -> Result<TrigExact, NumError> {
    let turn = Dec::from_i64(full_turn);
    let quarter = Dec::from_i64(full_turn / 4);
    let half_q = Dec::from_i64(full_turn / 8); // 45 deg or 50 grad

    // Exact decimal reduction into [0, full_turn)
    let rem = x.rem(turn)?;
    // Determine quadrant q in 0..4 and local angle r in [0, quarter)
    let mut q = 0u8;
    let mut r = rem;
    while r.cmp(&quarter) != Ordering::Less && q < 3 {
        r = r.sub(quarter)?;
        q += 1;
    }

    // Exact cardinal angles: r == 0 (0, 90, 180, 270 deg or 0, 100, 200, 300 grad)
    if r.is_zero() {
        let (s, c) = match q {
            0 => (Dec::ZERO, Dec::ONE),
            1 => (Dec::ONE, Dec::ZERO),
            2 => (Dec::ZERO, Dec::NEG_ONE),
            _ => (Dec::NEG_ONE, Dec::ZERO),
        };
        return Ok(TrigExact::Exact(s, c));
    }

    // Exact 30° / 60° (sin(30°) = 0.5, cos(60°) = 0.5) in degrees
    if full_turn == 360 {
        let deg30 = Dec::from_i64(30);
        let deg60 = Dec::from_i64(60);
        if r == deg30 || r == deg60 {
            // Compute sqrt(3)/2 at 63-digit precision; keep 0.5 exact!
            let half = WorkDec::HALF;
            let sqrt3_2 = WorkDec::from_i64(3).sqrt()?.mul(WorkDec::HALF)?;
            let (s0, c0) = if r == deg30 {
                (half, sqrt3_2)
            } else {
                (sqrt3_2, half)
            };
            let (s, c) = apply_quadrant(q, s0, c0);
            return Ok(TrigExact::Work(s, c));
        }
    }

    // Fold r in (0, quarter) into [0, half_q] using co-function identity
    let (angle_folded, swapped) = if r.cmp(&half_q) == Ordering::Greater {
        (quarter.sub(r)?, true)
    } else {
        (r, false)
    };
    let rad = WorkDec::from_dec(angle_folded)
        .mul(WorkDec::PI)?
        .div_u32((full_turn / 2) as u32)?;
    let (mut s0, mut c0) = work_sin_cos_small(rad)?;
    if swapped {
        core::mem::swap(&mut s0, &mut c0);
    }
    let (s, c) = apply_quadrant(q, s0, c0);
    Ok(TrigExact::Work(s, c))
}

fn apply_quadrant(quad: u8, s: WorkDec, c: WorkDec) -> (WorkDec, WorkDec) {
    match quad & 3 {
        0 => (s, c),
        1 => (c, s.neg()),
        2 => (s.neg(), c.neg()),
        _ => (c.neg(), s),
    }
}

fn work_quarter_offset(q: u8, n: i128, d: i128) -> Result<(WorkDec, WorkDec), NumError> {
    work_quarter_radians(q, WorkDec::from_i128(n).div(WorkDec::from_i128(d))?)
}

/// Keep pi in working precision even when the coefficient is far smaller
/// than the reciprocal of any representable fraction denominator.
fn work_quarter_pi_delta(q: u8, r: Dec, n: i128, d: i128) -> Result<(WorkDec, WorkDec), NumError> {
    let offset = WorkDec::from_dec(r)
        .mul(WorkDec::from_i128(n))?
        .div(WorkDec::from_i128(d))?
        .mul(WorkDec::PI)?;
    work_quarter_radians(q, offset)
}

/// Evaluate q*pi/2 + r without adding the offset to a rounded multiple of pi.
fn work_quarter_radians(q: u8, r: WorkDec) -> Result<(WorkDec, WorkDec), NumError> {
    if r.cmp_abs(WorkDec::HALF) == Ordering::Greater {
        return Err(NumError::Domain(
            "The quarter-turn offset exceeds half a radian.".to_string(),
        ));
    }
    let (s, c) = work_sin_cos_small(r)?;
    Ok(apply_quadrant(q, s, c))
}

fn work_tangent((s, c): (WorkDec, WorkDec)) -> Result<Dec, NumError> {
    if c.is_zero() {
        return Err(NumError::Domain(
            "Tangent is undefined at odd multiples of pi/2.".to_string(),
        ));
    }
    s.div(c)?.to_dec()
}

/// Reduce a known rational coefficient of pi before converting it to radians.
/// Work in unsigned half-turns so even i128::MIN and a large denominator
/// never require negating a signed minimum or doubling the denominator.
fn work_sin_cos_pi_rational(num: i128, den: i128) -> Result<(WorkDec, WorkDec), NumError> {
    if den == 0 {
        return Err(NumError::DivideByZero);
    }
    let n = num.unsigned_abs();
    let d = den.unsigned_abs();
    let odd = (n / d) & 1 != 0;
    let r = n % d;
    // Reflect into [0, pi/2], then choose sine or cosine of the smaller
    // angle in [0, pi/4]. The doubled distance is at most d.
    let twice = 2 * r.min(d - r);
    let complement = d - twice;
    // The folded numerator is at most d/2, so it always fits in i128.
    let folded = twice.min(complement) as i128;
    let angle = WorkDec::HALF_PI
        .mul(WorkDec::from_i128(folded))?
        .div(WorkDec::from_i128(den).abs())?;
    let (mut s, mut c) = work_sin_cos_small(angle)?;
    if twice > complement {
        core::mem::swap(&mut s, &mut c);
    }
    if odd ^ (num < 0) ^ (den < 0) {
        s = s.neg();
    }
    if odd ^ (r > d - r) {
        c = c.neg();
    }
    Ok((s, c))
}

impl Dec {
    /// `ln(1 + self)` for `self > -1`, rounded once.
    pub fn ln_1p(self) -> Result<Self, NumError> {
        if self.cmp(&Dec::NEG_ONE) != Ordering::Greater {
            return Err(NumError::Domain(
                "ln(1 + x) is only defined for x greater than -1.".to_string(),
            ));
        }
        work_log1p(WorkDec::from_dec(self))?.to_dec()
    }

    /// `(1 + self)^(num / den) - 1` for `self > -1`, rounded once: compound
    /// growth over a fractional number of periods, from `expm1` and `log1p`
    /// in 63-digit working precision so a small rate keeps its digits.
    pub fn compound_growth_minus_one(self, num: Dec, den: Dec) -> Result<Self, NumError> {
        if den.is_zero() {
            return Err(NumError::DivideByZero);
        }
        let z = Self::compound_exponent(self, num)?.div(WorkDec::from_dec(den))?;
        Self::expm1_checked(z)?.to_dec()
    }

    /// `((1 + self)^n, ((1 + self)^n - 1) / self)` for `self > -1`, each
    /// rounded once (`(1, n)` at a zero rate): the growth and annuity
    /// factors of a payment schedule, without repeated 34-digit rounding.
    pub fn growth_and_annuity(self, n: Dec) -> Result<(Self, Self), NumError> {
        if self.is_zero() {
            return Ok((Dec::ONE, n));
        }
        let m1 = Self::expm1_checked(Self::compound_exponent(self, n)?)?;
        let growth = WorkDec::ONE.add(m1)?;
        Ok((growth.to_dec()?, m1.div(WorkDec::from_dec(self))?.to_dec()?))
    }

    fn compound_exponent(rate: Dec, n: Dec) -> Result<WorkDec, NumError> {
        if rate.cmp(&Dec::NEG_ONE) != Ordering::Greater {
            return Err(NumError::Domain(
                "The growth factor must be positive.".to_string(),
            ));
        }
        work_log1p(WorkDec::from_dec(rate))?.mul(WorkDec::from_dec(n))
    }

    /// `e^z - 1` with the same range limits as [`Dec::exp`].
    fn expm1_checked(z: WorkDec) -> Result<WorkDec, NumError> {
        let lim = WorkDec::from_i64(23026);
        if z.cmp_val(lim) == Ordering::Greater {
            return Err(NumError::Overflow);
        }
        if z.cmp_val(lim.neg()) == Ordering::Less {
            return Ok(WorkDec::ONE.neg());
        }
        work_expm1(z)
    }

    /// Integer power `self^n` computed at 63-digit working precision, then rounded half-even to 34 digits.
    pub fn pow_int(self, n: i64) -> Result<Self, NumError> {
        if n == 0 {
            return Ok(Dec::ONE);
        }
        if self.is_zero() {
            if n < 0 {
                return Err(NumError::DivideByZero);
            }
            return Ok(Dec::ZERO);
        }
        if self == Dec::ONE {
            return Ok(Dec::ONE);
        }
        if self == Dec::NEG_ONE {
            return Ok(if (n & 1) == 0 { Dec::ONE } else { Dec::NEG_ONE });
        }
        // Exact powers of 10: 10^n
        if self == Dec::TEN {
            if n > crate::dec::SCI_EXP_MAX as i64 {
                return Err(NumError::Overflow);
            }
            if n < crate::dec::SCI_EXP_MIN as i64 {
                return Err(NumError::Underflow);
            }
            return Dec::from_parts(false, 1, n as i32);
        }
        // Quick exponent overflow/underflow pre-check for huge |n|
        let sci = self.sci_exp() as i64;
        if n.unsigned_abs() > 1_000_000 {
            // Any |self| != 1 raised to > 10^6 either overflows or underflows 10^±9999
            // unless self is very close to 1; fall back to ln/exp check via WorkDec::pow_i64
            // which itself checks WORK_SCI_MAX/MIN in O(log n).
            let abs_diff = self.abs().sub(Dec::ONE)?;
            if abs_diff.sci_exp() > -4 && sci == 0 {
                let grows = (self.abs().cmp(&Dec::ONE) == Ordering::Greater) == (n > 0);
                return Err(if grows {
                    NumError::Overflow
                } else {
                    NumError::Underflow
                });
            }
        }
        let w = WorkDec::from_dec(self).pow_i64(n)?;
        w.to_dec()
    }

    /// Cube root `cbrt(self)` (real cube root defined for all real numbers including negatives).
    pub fn cbrt(self) -> Result<Self, NumError> {
        if self.is_zero() {
            return Ok(Dec::ZERO);
        }
        let neg = self.is_negative();
        let a = WorkDec::from_dec(self.abs());
        // Write a = m * 10^(3k) with m in [1, 1000)
        let sci = a.sci_exp();
        let k = sci.div_euclid(3);
        let m_sci = sci.rem_euclid(3);
        let m = a.mul_pow10(-3 * k)?;
        // Simple seed: 10^(m_sci / 3) ~ 1, 2, or 5
        let seed_val = match m_sci {
            0 => 15,
            1 => 30,
            _ => 65,
        };
        let mut x = WorkDec::from_i64(seed_val).mul_pow10(-1)?;
        // Halley / Newton iteration for x^3 = m: x_{n+1} = (2x + m / x^2) / 3
        let mut iter = 0;
        while iter < 14 {
            let x2 = x.mul(x)?;
            let next = x.mul_u32(2)?.add(m.div(x2)?)?.div_u32(3)?;
            let diff = next.sub(x)?;
            x = next;
            if diff.is_zero() || x.sci_exp().saturating_sub(diff.sci_exp()) > 61 {
                break;
            }
            iter += 1;
        }
        let scaled = x.mul_pow10(k)?;
        let res = if neg { scaled.neg() } else { scaled };
        res.to_dec()
    }

    /// Exponential `e^self`.
    pub fn exp(self) -> Result<Self, NumError> {
        if self.is_zero() {
            return Ok(Dec::ONE);
        }
        // e^23026 > 10^10000, e^-23026 < 10^-10000
        let lim = Dec::from_i64(23026);
        if self.cmp(&lim) == Ordering::Greater {
            return Err(NumError::Overflow);
        }
        if self.cmp(&lim.neg()) == Ordering::Less {
            return Err(NumError::Underflow);
        }
        work_exp(WorkDec::from_dec(self))?.to_dec()
    }

    /// Natural logarithm `ln(self)`.
    pub fn ln(self) -> Result<Self, NumError> {
        if self.is_zero() || self.is_negative() {
            return Err(NumError::Domain(
                "Natural logarithm is only defined for positive numbers.".to_string(),
            ));
        }
        if self == Dec::ONE {
            return Ok(Dec::ZERO);
        }
        work_ln(WorkDec::from_dec(self))?.to_dec()
    }

    /// Base-10 logarithm `log10(self)` (exact for integer powers of 10).
    pub fn log10(self) -> Result<Self, NumError> {
        if self.is_zero() || self.is_negative() {
            return Err(NumError::Domain(
                "Base-10 logarithm is only defined for positive numbers.".to_string(),
            ));
        }
        if self.coeff_raw() == 1 {
            return Ok(Dec::from_i64(self.exp_raw() as i64));
        }
        work_ln(WorkDec::from_dec(self))?
            .div(WorkDec::LN10)?
            .to_dec()
    }

    /// Arbitrary-base logarithm. Round once, after taking the ratio of the logs.
    pub fn log_base(self, base: Self) -> Result<Self, NumError> {
        if !self.is_positive() || !base.is_positive() || base == Dec::ONE {
            return Err(NumError::Domain(
                "Logarithm requires a positive argument and a positive base other than one.".into(),
            ));
        }
        if self == Dec::ONE {
            return Ok(Dec::ZERO);
        }
        work_ln(WorkDec::from_dec(self))?
            .div(work_ln(WorkDec::from_dec(base))?)?
            .to_dec()
    }

    /// Base-2 logarithm `log2(self)` (exact for integer powers of 2).
    pub fn log2(self) -> Result<Self, NumError> {
        if self.is_zero() || self.is_negative() {
            return Err(NumError::Domain(
                "Base-2 logarithm is only defined for positive numbers.".to_string(),
            ));
        }
        if self == Dec::ONE {
            return Ok(Dec::ZERO);
        }
        work_ln(WorkDec::from_dec(self))?
            .div(WorkDec::LN2)?
            .to_dec()
    }

    /// Returns `true` if `self` is an odd mathematical integer.
    #[inline]
    fn is_odd_integer(self) -> bool {
        self.coeff_raw() != 0 && self.exp_raw() == 0 && (self.coeff_raw() & 1) == 1
    }

    /// If `self` is a non-integer finite decimal whose reduced rational `p/q` has an odd
    /// denominator `q`, returns `Some(p_is_odd)`. Otherwise returns `None`.
    fn odd_denom_parity(self) -> Option<bool> {
        let exp = self.exp_raw();
        if self.coeff_raw() == 0 || exp >= 0 {
            return None;
        }
        let k = (-exp) as u32;
        if k >= 128 {
            return None;
        }
        let mask = (1u128 << k) - 1;
        let coeff = self.coeff_raw();
        if (coeff & mask) != 0 {
            return None;
        }
        Some(((coeff >> k) & 1) == 1)
    }

    /// Exact rational power `self^(num / den)` at 63-digit working precision, supporting real
    /// odd-denominator roots of negative bases (e.g. `(-8)^(1/3) == -2`) while rejecting
    /// even-denominator roots of negative bases (e.g. `(-1)^(1/2)` -> domain error).
    pub fn pow_rational(self, num: i128, den: i128) -> Result<Self, NumError> {
        if den == 0 {
            return Err(NumError::DivideByZero);
        }
        let (num, den) = if den < 0 {
            (
                num.checked_neg().ok_or(NumError::Overflow)?,
                den.checked_neg().ok_or(NumError::Overflow)?,
            )
        } else {
            (num, den)
        };
        let mut a = num.unsigned_abs();
        let mut b = den.unsigned_abs();
        while b != 0 {
            (a, b) = (b, a % b);
        }
        let g = a as i128;
        let p = num / g;
        let q = den / g;

        if p == 0 {
            return Ok(Dec::ONE);
        }
        if q == 1 {
            if let Ok(n) = i64::try_from(p) {
                return self.pow_int(n);
            }
            let exp_dec = Dec::from_parts(p < 0, p.unsigned_abs(), 0)?;
            return self.pow(exp_dec);
        }
        if self.is_zero() {
            return if p < 0 {
                Err(NumError::DivideByZero)
            } else {
                Ok(Dec::ZERO)
            };
        }
        if self == Dec::ONE {
            return Ok(Dec::ONE);
        }
        if self.is_negative() {
            if (q & 1) == 0 {
                return Err(NumError::Domain(
                    "Negative base raised to an even-denominator rational exponent is undefined in real numbers."
                        .to_string(),
                ));
            }
            let mag = self.abs().pow_rational(p, q)?;
            return Ok(if (p & 1) != 0 { mag.neg() } else { mag });
        }
        // Positive base, q >= 2
        if q == 2 {
            if let Ok(n) = i64::try_from(p) {
                return WorkDec::from_dec(self).sqrt()?.pow_i64(n)?.to_dec();
            }
        }
        if q == 3 && p == 1 {
            return self.cbrt();
        }
        if q == 3 && p == -1 {
            let r = self.cbrt()?;
            return Dec::ONE.div(r);
        }
        let lx = work_ln(WorkDec::from_dec(self))?;
        let prod = lx.mul(WorkDec::from_i128(p))?.div(WorkDec::from_i128(q))?;
        work_exp(prod)?.to_dec()
    }

    /// Evaluate exact rational multiple `(num / den) * pi` at 63-digit working precision, rounded once.
    pub fn pi_rational(num: i128, den: i128) -> Result<Self, NumError> {
        if den == 0 {
            return Err(NumError::DivideByZero);
        }
        if num == 0 {
            return Ok(Dec::ZERO);
        }
        WorkDec::PI
            .mul(WorkDec::from_i128(num))?
            .div(WorkDec::from_i128(den))?
            .to_dec()
    }

    /// Sine of an exact rational multiple of pi.
    pub fn sin_pi_rational(num: i128, den: i128) -> Result<Self, NumError> {
        work_sin_cos_pi_rational(num, den)?.0.to_dec()
    }

    /// Cosine of an exact rational multiple of pi.
    pub fn cos_pi_rational(num: i128, den: i128) -> Result<Self, NumError> {
        work_sin_cos_pi_rational(num, den)?.1.to_dec()
    }

    /// Tangent of an exact rational multiple of pi, dividing before rounding.
    pub fn tan_pi_rational(num: i128, den: i128) -> Result<Self, NumError> {
        work_tangent(work_sin_cos_pi_rational(num, den)?)
    }

    /// Sine of q quarter turns plus n/d radians, with |n/d| <= 1/2.
    pub fn sin_quarter_offset(q: u8, n: i128, d: i128) -> Result<Self, NumError> {
        work_quarter_offset(q, n, d)?.0.to_dec()
    }

    /// Cosine of q quarter turns plus n/d radians, with |n/d| <= 1/2.
    pub fn cos_quarter_offset(q: u8, n: i128, d: i128) -> Result<Self, NumError> {
        work_quarter_offset(q, n, d)?.1.to_dec()
    }

    /// Tangent of q quarter turns plus n/d radians, with |n/d| <= 1/2.
    pub fn tan_quarter_offset(q: u8, n: i128, d: i128) -> Result<Self, NumError> {
        work_tangent(work_quarter_offset(q, n, d)?)
    }

    /// Sine and cosine of q quarter turns plus this offset (at most half a radian).
    pub fn sin_cos_quarter_radians(self, q: u8) -> Result<(Self, Self), NumError> {
        let (s, c) = work_quarter_radians(q, WorkDec::from_dec(self))?;
        Ok((s.to_dec()?, c.to_dec()?))
    }

    /// Tangent of q quarter turns plus this offset. Divide before rounding.
    pub fn tan_quarter_radians(self, q: u8) -> Result<Self, NumError> {
        work_tangent(work_quarter_radians(q, WorkDec::from_dec(self))?)
    }

    /// Sine of q*pi/2 + self*n*pi/d, with an offset of at most half a radian.
    pub fn sin_quarter_pi_delta(self, q: u8, n: i128, d: i128) -> Result<Self, NumError> {
        work_quarter_pi_delta(q, self, n, d)?.0.to_dec()
    }

    /// Cosine of q*pi/2 + self*n*pi/d, with an offset of at most half a radian.
    pub fn cos_quarter_pi_delta(self, q: u8, n: i128, d: i128) -> Result<Self, NumError> {
        work_quarter_pi_delta(q, self, n, d)?.1.to_dec()
    }

    /// Tangent of q*pi/2 + self*n*pi/d, with an offset of at most half a radian.
    pub fn tan_quarter_pi_delta(self, q: u8, n: i128, d: i128) -> Result<Self, NumError> {
        work_tangent(work_quarter_pi_delta(q, self, n, d)?)
    }

    /// General power `self^exponent` with exact integer/root handling and 63-digit `exp(y * ln(x))`.
    pub fn pow(self, exponent: Self) -> Result<Self, NumError> {
        if exponent.is_zero() {
            return Ok(Dec::ONE);
        }
        if self.is_zero() {
            return if exponent.is_negative() {
                Err(NumError::DivideByZero)
            } else {
                Ok(Dec::ZERO)
            };
        }
        if self == Dec::ONE || exponent == Dec::ONE {
            return Ok(if self == Dec::ONE { Dec::ONE } else { self });
        }
        if let Some(n) = exponent.to_i64_exact() {
            return self.pow_int(n);
        }
        // Check exact half power (0.5 -> sqrt, -0.5 -> 1/sqrt)
        if exponent == Dec::HALF {
            return self.sqrt();
        }
        if exponent == Dec::HALF.neg() {
            return Dec::ONE.div(self.sqrt()?);
        }
        if self.is_negative() {
            // Large integer exponent outside i64: determine parity from coefficient/exponent
            // and evaluate magnitude through the positive-base path with real range checks.
            if exponent.is_integer() {
                let odd = exponent.is_odd_integer();
                if self == Dec::NEG_ONE {
                    return Ok(if odd { Dec::NEG_ONE } else { Dec::ONE });
                }
                let lx = work_ln(WorkDec::from_dec(self.abs()))?;
                let prod = WorkDec::from_dec(exponent).mul(lx)?;
                let mag = work_exp(prod)?.to_dec()?;
                return Ok(if odd { mag.neg() } else { mag });
            }
            // Finite decimal whose exact reduced rational has an odd denominator (e.g. 0.2 = 1/5).
            if let Some(odd_num) = exponent.odd_denom_parity() {
                let lx = work_ln(WorkDec::from_dec(self.abs()))?;
                let prod = WorkDec::from_dec(exponent).mul(lx)?;
                let mag = work_exp(prod)?.to_dec()?;
                return Ok(if odd_num { mag.neg() } else { mag });
            }
            return Err(NumError::Domain(
                "Negative base raised to a non-integer exponent is undefined in real numbers."
                    .to_string(),
            ));
        }
        let lx = work_ln(WorkDec::from_dec(self))?;
        let prod = WorkDec::from_dec(exponent).mul(lx)?;
        work_exp(prod)?.to_dec()
    }

    /// Sine with exact angle-unit reduction (`Deg`, `Rad`, `Grad`).
    pub fn sin(self, unit: AngleUnit) -> Result<Self, NumError> {
        match unit {
            AngleUnit::Deg => match eval_sin_cos_deg_grad(self, 360)? {
                TrigExact::Exact(s, _) => Ok(s),
                TrigExact::Work(s, _) => s.to_dec(),
            },
            AngleUnit::Grad => match eval_sin_cos_deg_grad(self, 400)? {
                TrigExact::Exact(s, _) => Ok(s),
                TrigExact::Work(s, _) => s.to_dec(),
            },
            AngleUnit::Rad => {
                let (quad, r) = reduce_radians(self)?;
                let (s0, c0) = work_sin_cos_small(r)?;
                let (s, _) = apply_quadrant(quad, s0, c0);
                s.to_dec()
            }
        }
    }

    /// Cosine with exact angle-unit reduction (`Deg`, `Rad`, `Grad`).
    pub fn cos(self, unit: AngleUnit) -> Result<Self, NumError> {
        match unit {
            AngleUnit::Deg => match eval_sin_cos_deg_grad(self, 360)? {
                TrigExact::Exact(_, c) => Ok(c),
                TrigExact::Work(_, c) => c.to_dec(),
            },
            AngleUnit::Grad => match eval_sin_cos_deg_grad(self, 400)? {
                TrigExact::Exact(_, c) => Ok(c),
                TrigExact::Work(_, c) => c.to_dec(),
            },
            AngleUnit::Rad => {
                let (quad, r) = reduce_radians(self)?;
                let (s0, c0) = work_sin_cos_small(r)?;
                let (_, c) = apply_quadrant(quad, s0, c0);
                c.to_dec()
            }
        }
    }

    /// Tangent with exact angle-unit reduction and exact pole detection (`tan(90°)` / `tan(100 grad)` -> domain error).
    pub fn tan(self, unit: AngleUnit) -> Result<Self, NumError> {
        match unit {
            AngleUnit::Deg | AngleUnit::Grad => {
                let (turn, pole) = if unit == AngleUnit::Deg {
                    (360, "Tangent is undefined at odd multiples of 90 degrees.")
                } else {
                    (
                        400,
                        "Tangent is undefined at odd multiples of 100 gradians.",
                    )
                };
                let rem = self.abs().rem(Dec::from_i64(turn / 2))?;
                // Keep exact diagonals without rounding a neighboring input
                // onto 45 degrees or 50 gradians during sign conversion.
                let diagonal = Dec::from_i64(turn / 8);
                let opposite = Dec::from_i64(3 * turn / 8);
                if rem == diagonal || rem == opposite {
                    let t = if rem == diagonal {
                        Dec::ONE
                    } else {
                        Dec::NEG_ONE
                    };
                    return Ok(if self.is_negative() { t.neg() } else { t });
                }
                match eval_sin_cos_deg_grad(self, turn)? {
                    TrigExact::Exact(_, c) if c.is_zero() => {
                        Err(NumError::Domain(pole.to_string()))
                    }
                    TrigExact::Exact(s, c) => s.div(c),
                    TrigExact::Work(s, c) => s.div(c)?.to_dec(),
                }
            }
            AngleUnit::Rad => {
                let (quad, r) = reduce_radians(self)?;
                let (s0, c0) = work_sin_cos_small(r)?;
                let (s, c) = apply_quadrant(quad, s0, c0);
                if c.is_zero() {
                    return Err(NumError::Domain(
                        "Tangent is undefined at odd multiples of pi/2.".to_string(),
                    ));
                }
                s.div(c)?.to_dec()
            }
        }
    }

    /// Inverse sine `asin(self)` in the requested [`AngleUnit`].
    pub fn asin(self, unit: AngleUnit) -> Result<Self, NumError> {
        if self.abs().cmp(&Dec::ONE) == Ordering::Greater {
            return Err(NumError::Domain(
                "asin input must be between -1 and 1.".to_string(),
            ));
        }
        if self.is_zero() {
            return Ok(Dec::ZERO);
        }
        if self == Dec::ONE {
            return match unit {
                AngleUnit::Deg => Ok(Dec::from_i64(90)),
                AngleUnit::Grad => Ok(Dec::from_i64(100)),
                AngleUnit::Rad => WorkDec::HALF_PI.to_dec(),
            };
        }
        if self == Dec::NEG_ONE {
            return match unit {
                AngleUnit::Deg => Ok(Dec::from_i64(-90)),
                AngleUnit::Grad => Ok(Dec::from_i64(-100)),
                AngleUnit::Rad => WorkDec::HALF_PI.neg().to_dec(),
            };
        }
        if unit == AngleUnit::Deg {
            if self == Dec::HALF {
                return Ok(Dec::from_i64(30));
            }
            if self == Dec::HALF.neg() {
                return Ok(Dec::from_i64(-30));
            }
        }
        let wx = WorkDec::from_dec(self);
        // 1 - x^2 = (1 - x) * (1 + x) avoids cancellation near ±1
        let one_minus_x2 = WorkDec::ONE.sub(wx)?.mul(WorkDec::ONE.add(wx)?)?;
        let rad = work_atan(wx.div(one_minus_x2.sqrt()?)?)?;
        from_radians_work(rad, unit)
    }

    /// Inverse cosine `acos(self)` in the requested [`AngleUnit`].
    pub fn acos(self, unit: AngleUnit) -> Result<Self, NumError> {
        if self.abs().cmp(&Dec::ONE) == Ordering::Greater {
            return Err(NumError::Domain(
                "acos input must be between -1 and 1.".to_string(),
            ));
        }
        if self == Dec::ONE {
            return Ok(Dec::ZERO);
        }
        if self.is_zero() {
            return match unit {
                AngleUnit::Deg => Ok(Dec::from_i64(90)),
                AngleUnit::Grad => Ok(Dec::from_i64(100)),
                AngleUnit::Rad => WorkDec::HALF_PI.to_dec(),
            };
        }
        if self == Dec::NEG_ONE {
            return match unit {
                AngleUnit::Deg => Ok(Dec::from_i64(180)),
                AngleUnit::Grad => Ok(Dec::from_i64(200)),
                AngleUnit::Rad => WorkDec::PI.to_dec(),
            };
        }
        if unit == AngleUnit::Deg {
            if self == Dec::HALF {
                return Ok(Dec::from_i64(60));
            }
            if self == Dec::HALF.neg() {
                return Ok(Dec::from_i64(120));
            }
        }
        let wx = WorkDec::from_dec(self);
        let one_minus_x2 = WorkDec::ONE.sub(wx)?.mul(WorkDec::ONE.add(wx)?)?;
        let sq = one_minus_x2.sqrt()?;
        let rad = if !self.is_negative() {
            work_atan(sq.div(wx)?)?
        } else {
            WorkDec::PI.sub(work_atan(sq.div(wx.abs())?)?)?
        };
        from_radians_work(rad, unit)
    }

    /// Compute twice the angle of a nonnegative (x,y) pair, with a single
    /// Decimal34 rounding after the ratio, arctangent and unit conversion.
    pub fn doubled_first_quadrant_angle(
        y: Self,
        x: Self,
        unit: AngleUnit,
    ) -> Result<Self, NumError> {
        if x.is_negative() || y.is_negative() || (x.is_zero() && y.is_zero()) {
            return Err(NumError::Domain(
                "Expected nonnegative components of a nonzero direction.".to_owned(),
            ));
        }
        let radians = if x.is_zero() {
            WorkDec::PI
        } else if x == y {
            WorkDec::HALF_PI
        } else {
            work_atan(WorkDec::from_dec(y).div(WorkDec::from_dec(x))?)?.mul_u32(2)?
        };
        from_radians_work(radians, unit)
    }

    /// Inverse tangent `atan(self)` in the requested [`AngleUnit`].
    pub fn atan(self, unit: AngleUnit) -> Result<Self, NumError> {
        if self.is_zero() {
            return Ok(Dec::ZERO);
        }
        if self == Dec::ONE {
            return match unit {
                AngleUnit::Deg => Ok(Dec::from_i64(45)),
                AngleUnit::Grad => Ok(Dec::from_i64(50)),
                AngleUnit::Rad => WorkDec::HALF_PI.mul(WorkDec::HALF)?.to_dec(),
            };
        }
        if self == Dec::NEG_ONE {
            return match unit {
                AngleUnit::Deg => Ok(Dec::from_i64(-45)),
                AngleUnit::Grad => Ok(Dec::from_i64(-50)),
                AngleUnit::Rad => WorkDec::HALF_PI.mul(WorkDec::HALF)?.neg().to_dec(),
            };
        }
        let rad = work_atan(WorkDec::from_dec(self))?;
        from_radians_work(rad, unit)
    }

    /// Hyperbolic sine `sinh(self)`.
    pub fn sinh(self) -> Result<Self, NumError> {
        if self.is_zero() {
            return Ok(Dec::ZERO);
        }
        let lim = Dec::from_i64(23027);
        if self.abs().cmp(&lim) == Ordering::Greater {
            return Err(NumError::Overflow);
        }
        let wx = WorkDec::from_dec(self);
        // For |x| < 0.1, use direct odd Taylor series to avoid cancellation in (e^x - e^-x)/2.
        if self.sci_exp() < -1 {
            let x2 = wx.mul(wx)?;
            let mut sum = wx;
            let mut term = wx;
            let mut k = 1u32;
            while k <= 60 {
                term = term.mul(x2)?.div_u32((2 * k) * (2 * k + 1))?;
                if term.is_zero() || sum.sci_exp().saturating_sub(term.sci_exp()) > 65 {
                    break;
                }
                sum = sum.add(term)?;
                k += 1;
            }
            return sum.to_dec();
        }
        let ep = work_exp(wx)?;
        let em = ep.recip()?;
        ep.sub(em)?.mul(WorkDec::HALF)?.to_dec()
    }

    /// Hyperbolic cosine `cosh(self)`.
    pub fn cosh(self) -> Result<Self, NumError> {
        if self.is_zero() {
            return Ok(Dec::ONE);
        }
        let lim = Dec::from_i64(23027);
        if self.abs().cmp(&lim) == Ordering::Greater {
            return Err(NumError::Overflow);
        }
        let wx = WorkDec::from_dec(self.abs());
        let ep = work_exp(wx)?;
        let em = ep.recip()?;
        ep.add(em)?.mul(WorkDec::HALF)?.to_dec()
    }

    /// Hyperbolic tangent `tanh(self)`.
    pub fn tanh(self) -> Result<Self, NumError> {
        if self.is_zero() {
            return Ok(Dec::ZERO);
        }
        // For |x| >= 100, tanh(x) rounds to ±1 to far more than 34 digits.
        if self.abs().cmp(&Dec::HUNDRED) != Ordering::Less {
            return Ok(if self.is_negative() {
                Dec::NEG_ONE
            } else {
                Dec::ONE
            });
        }
        let wx = WorkDec::from_dec(self);
        // Use sinh/cosh at 63-digit precision (with small-x series for sinh)
        let s = if self.sci_exp() < -1 {
            let x2 = wx.mul(wx)?;
            let mut sum = wx;
            let mut term = wx;
            let mut k = 1u32;
            while k <= 60 {
                term = term.mul(x2)?.div_u32((2 * k) * (2 * k + 1))?;
                if term.is_zero() || sum.sci_exp().saturating_sub(term.sci_exp()) > 65 {
                    break;
                }
                sum = sum.add(term)?;
                k += 1;
            }
            sum
        } else {
            let ep = work_exp(wx)?;
            let em = ep.recip()?;
            ep.sub(em)?.mul(WorkDec::HALF)?
        };
        let ep = work_exp(wx.abs())?;
        let c = ep.add(ep.recip()?)?.mul(WorkDec::HALF)?;
        s.div(c)?.to_dec()
    }

    /// Inverse hyperbolic sine `asinh(self)`.
    pub fn asinh(self) -> Result<Self, NumError> {
        if self.is_zero() {
            return Ok(Dec::ZERO);
        }
        let neg = self.is_negative();
        let ax = WorkDec::from_dec(self.abs());
        // For |x| < 0.1, use the direct odd Maclaurin series to avoid catastrophic cancellation
        // in ln(|x| + sqrt(x^2 + 1)):
        // asinh(x) = sum_{k>=0} (-1)^k * ((2k-1)!! / (2k)!!) * x^(2k+1) / (2k+1).
        if self.sci_exp() < -1 {
            if self.sci_exp() < -35 {
                // Cubic term |x^3 / 6| < 10^-70 * |x|, well below 63-digit working precision.
                return Ok(self);
            }
            let x2 = ax.mul(ax)?;
            let mut sum = ax;
            let mut coeff = ax;
            let mut k = 1u32;
            while k <= 80 {
                coeff = coeff.mul(x2)?.mul_u32(2 * k - 1)?.div_u32(2 * k)?.neg();
                let add_term = coeff.div_u32(2 * k + 1)?;
                if add_term.is_zero() || sum.sci_exp().saturating_sub(add_term.sci_exp()) > 65 {
                    break;
                }
                sum = sum.add(add_term)?;
                k += 1;
            }
            return (if neg { sum.neg() } else { sum }).to_dec();
        }
        let res = if self.sci_exp() > 35 {
            // For |x| > 10^35, sqrt(x^2 + 1) == |x| to > 70 digits -> asinh(x) = ln(2|x|)
            work_ln(ax)?.add(WorkDec::LN2)?
        } else {
            let root = ax.mul(ax)?.add(WorkDec::ONE)?.sqrt()?;
            work_ln(ax.add(root)?)?
        };
        (if neg { res.neg() } else { res }).to_dec()
    }

    /// Inverse hyperbolic cosine `acosh(self)`.
    pub fn acosh(self) -> Result<Self, NumError> {
        if self.cmp(&Dec::ONE) == Ordering::Less {
            return Err(NumError::Domain(
                "acosh input must be greater than or equal to 1.".to_string(),
            ));
        }
        if self == Dec::ONE {
            return Ok(Dec::ZERO);
        }
        let wx = WorkDec::from_dec(self);
        let res = if self.sci_exp() > 35 {
            work_ln(wx)?.add(WorkDec::LN2)?
        } else {
            // x^2 - 1 = (x - 1) * (x + 1) avoids cancellation near 1
            let root = wx.sub(WorkDec::ONE)?.mul(wx.add(WorkDec::ONE)?)?.sqrt()?;
            work_ln(wx.add(root)?)?
        };
        res.to_dec()
    }

    /// Inverse hyperbolic tangent `atanh(self)`.
    pub fn atanh(self) -> Result<Self, NumError> {
        if self.abs().cmp(&Dec::ONE) != Ordering::Less {
            return Err(NumError::Domain(
                "atanh input must be strictly between -1 and 1.".to_string(),
            ));
        }
        if self.is_zero() {
            return Ok(Dec::ZERO);
        }
        let wx = WorkDec::from_dec(self);
        // For small |x| < 0.05, direct series x + x^3/3 + x^5/5 + ... has zero cancellation!
        if self.sci_exp() < -1 {
            let x2 = wx.mul(wx)?;
            let mut sum = wx;
            let mut term = wx;
            let mut k = 1u32;
            while k <= 80 {
                term = term.mul(x2)?;
                let add_term = term.div_u32(2 * k + 1)?;
                if add_term.is_zero() || sum.sci_exp().saturating_sub(add_term.sci_exp()) > 65 {
                    break;
                }
                sum = sum.add(add_term)?;
                k += 1;
            }
            return sum.to_dec();
        }
        let ratio = WorkDec::ONE.add(wx)?.div(WorkDec::ONE.sub(wx)?)?;
        work_ln(ratio)?.mul(WorkDec::HALF)?.to_dec()
    }

    /// Factorial with decimal34 rounding. Non-integers use Gamma(x + 1).
    pub fn factorial(self) -> Result<Self, NumError> {
        // Negative integers are poles of Gamma(x + 1)
        if self.is_negative() && self.is_integer() {
            return Err(NumError::Domain(
                "Factorial is undefined for negative integers.".to_string(),
            ));
        }
        if let Some(n) = self.to_u64_exact() {
            if n <= 1 {
                return Ok(Dec::ONE);
            }
            // 3248! is about 1.97e9997. 3249! exceeds 1e10000.
            if n > 3248 {
                return Err(NumError::Overflow);
            }
            let mut acc = WorkDec::ONE;
            let mut i = 2u32;
            while i <= n as u32 {
                acc = acc.mul_u32(i)?;
                i += 1;
            }
            return acc.to_dec();
        }
        if self > Dec::from_i64(3249) {
            return Err(NumError::Overflow);
        }
        // A decimal34 non-integer this large is at least 1e-30 from a
        // pole. Even after reflection, Gamma(3260) > 1e10035 forces
        // underflow. Closer to the origin, check the final result instead.
        if self < Dec::from_i64(-3260) {
            return Err(NumError::Underflow);
        }
        if self < Dec::HALF.neg() {
            // For a = -x, Gamma(1 - a) = pi / (sin(pi*a) * Gamma(a)).
            let a = self.abs();
            let sine = work_sin_pi_positive(a)?;
            let denom = sine.mul(work_gamma_pos(WorkDec::from_dec(a))?)?;
            return WorkDec::PI.div(denom)?.to_dec();
        }
        // Adding 1 can require another significant digit, e.g. just above 9.
        work_gamma_pos(WorkDec::from_dec(self).add(WorkDec::ONE)?)?.to_dec()
    }

    /// Permutations `nPr = n! / (n - r)!` for non-negative integers `0 <= r <= n`.
    pub fn npr(n: Self, r: Self) -> Result<Self, NumError> {
        if !n.is_integer() || !r.is_integer() || n.is_negative() || r.is_negative() {
            return Err(NumError::Domain(
                "nPr requires non-negative integer arguments.".to_string(),
            ));
        }
        if r.cmp(&n) == Ordering::Greater {
            return Err(NumError::Domain("nPr requires r <= n.".to_string()));
        }
        if r.is_zero() {
            return Ok(Dec::ONE);
        }
        if r == Dec::ONE {
            return Ok(n);
        }
        // Since r >= 2 and n >= r: if r > 3249 then nPr >= r! > 10^9999 => guaranteed Overflow!
        let r_u64 = r.to_u64_exact().ok_or(NumError::Overflow)?;
        if r_u64 > 3249 {
            return Err(NumError::Overflow);
        }
        let mut acc = WorkDec::ONE;
        let wn = WorkDec::from_dec(n);
        let mut i = 0u64;
        while i < r_u64 {
            let factor = wn.sub(WorkDec::from_u64(i))?;
            acc = acc.mul(factor)?;
            if acc.sci_exp() > crate::dec::SCI_EXP_MAX {
                return Err(NumError::Overflow);
            }
            i += 1;
        }
        acc.to_dec()
    }

    /// Combinations `nCr = n! / (r! * (n - r)!)` for non-negative integers `0 <= r <= n`.
    pub fn ncr(n: Self, r: Self) -> Result<Self, NumError> {
        if !n.is_integer() || !r.is_integer() || n.is_negative() || r.is_negative() {
            return Err(NumError::Domain(
                "nCr requires non-negative integer arguments.".to_string(),
            ));
        }
        if r.cmp(&n) == Ordering::Greater {
            return Err(NumError::Domain("nCr requires r <= n.".to_string()));
        }
        let n_minus_r = n.sub(r)?;
        let k = if r.cmp(&n_minus_r) == Ordering::Less {
            r
        } else {
            n_minus_r
        };
        if k.is_zero() {
            return Ok(Dec::ONE);
        }
        if k == Dec::ONE {
            return Ok(n);
        }
        // C(n, k) >= C(2k, k) > 10^9999 for k > 16620 => bounded O(1) overflow cutoff!
        let k_u64 = k.to_u64_exact().ok_or(NumError::Overflow)?;
        if k_u64 > 16_620 {
            return Err(NumError::Overflow);
        }
        let mut acc = WorkDec::ONE;
        let wn = WorkDec::from_dec(n);
        let mut i = 1u64;
        while i <= k_u64 {
            let num = wn.sub(WorkDec::from_u64(k_u64 - i))?;
            acc = acc.mul(num)?.div_u32(i as u32)?;
            if acc.sci_exp() > crate::dec::SCI_EXP_MAX + 5 {
                return Err(NumError::Overflow);
            }
            i += 1;
        }
        // Since C(n, k) is an exact integer when <= 10^34, round_to_dec gives exact integer!
        acc.to_dec()
    }
}

/// Reflect around the nearest integer before introducing pi. Rounding a
/// degree angle near 180 or 360 would lose its tiny distance from the pole.
fn work_sin_pi_positive(a: Dec) -> Result<WorkDec, NumError> {
    let fraction = a.rem(Dec::ONE)?;
    let distance = fraction.min(Dec::ONE.sub(fraction)?);
    let complement = Dec::HALF.sub(distance)?;
    let angle = WorkDec::from_dec(distance.min(complement)).mul(WorkDec::PI)?;
    let (s, c) = work_sin_cos_small(angle)?;
    let magnitude = if distance <= complement { s } else { c };
    Ok(if a.trunc().is_odd_integer() {
        magnitude.neg()
    } else {
        magnitude
    })
}

/// 63-digit Gamma via argument shifting and a 25-term Stirling series.
fn work_gamma_pos(mut z: WorkDec) -> Result<WorkDec, NumError> {
    // Shift z upward until z >= 35 so Stirling series error < 10^-55.
    let target = WorkDec::from_i64(35);
    let mut denom = WorkDec::ONE;
    let mut shifts = 0u32;
    while z.cmp_val(target) == Ordering::Less && shifts < 40 {
        denom = denom.mul(z)?;
        z = z.add(WorkDec::ONE)?;
        shifts += 1;
    }

    // ln Gamma(z) = (z - 0.5) * ln(z) - z + 0.5 * ln(2*pi) + sum_{k=1..25} c_k / z^(2k - 1)
    let ln_z = work_ln(z)?;
    let ln_2pi = work_ln(WorkDec::TWO_PI)?;
    let mut ln_g = z
        .sub(WorkDec::HALF)?
        .mul(ln_z)?
        .sub(z)?
        .add(ln_2pi.mul(WorkDec::HALF)?)?;

    let inv_z = z.recip()?;
    let inv_z2 = inv_z.mul(inv_z)?;
    let mut p = inv_z;
    for &(neg, limbs, exp) in &STIRLING_COEFFS {
        let c = WorkDec { neg, limbs, exp };
        let term = c.mul(p)?;
        ln_g = ln_g.add(term)?;
        p = p.mul(inv_z2)?;
    }

    let g_shifted = work_exp(ln_g)?;
    g_shifted.div(denom)
}
