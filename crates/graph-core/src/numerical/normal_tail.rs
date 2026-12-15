//! Tiny normal probabilities, with the power of ten stored separately.
//! A regular f64 result is still returned for clients of the original API.
//! Its spacing is too coarse for a relative error target near 38 sigma.
use super::distribution::{standardized_z, Family, Query};
use serde::Serialize;

/// The worksheet accepts decimal exponents down to -9999. A strict upper
/// bound is deliberately distinct from a decimal that could be recalled.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) enum NormalTail {
    Decimal(String),
    UpperBound(&'static str),
}

const MIN_Z: f64 = 37.0;
const LIMIT: NormalTail = NormalTail::UpperBound("1e-9999");
const LOG_SQRT_TAU: f64 = 0.918_938_533_204_672_8;

// Q(z) divided by the standard normal density. For z >= 37, the first
// omitted term relative to 1/z is 2027025/z^16 < 2e-19 (DLMF 7.12.1).
fn mills(z: f64) -> f64 {
    let t = 1.0 / (z * z);
    let mut sum = 1.0;
    let mut term = 1.0;
    for odd in [1, 3, 5, 7, 9, 11, 13] {
        term *= -(odd as f64) * t;
        sum += term;
    }
    sum / z
}

// The interval starts z standard deviations into one tail. Factor out the
// density at z, so that adjacent endpoints do not subtract rounded CDFs.
fn log_interval(z: f64, width: f64, span: f64, sigma: f64) -> f64 {
    if width >= 2.0 {
        // The discarded fraction is at most exp(-2z-2).
        return libm::log(mills(z));
    }
    let a = z * width;
    let b = width * width;
    if a > 0.125 {
        return libm::log(mills(z) - libm::exp(-a - b * 0.5) * mills(z + width));
    }
    // Integrate exp(-a*t-b*t^2/2) on [0,1]. Its power series satisfies
    // n*c[n] = -a*c[n-1] - b*c[n-2]. Width itself may underflow.
    let mut area = 1.0;
    let (mut prev, mut current) = (0.0, 1.0);
    for n in 1..=12 {
        let next = (-a * current - b * prev) / n as f64;
        area += next / (n + 1) as f64;
        (prev, current) = (current, next);
    }
    libm::log(span) - libm::log(sigma) + libm::log(area)
}

// Evaluate the fractional decade before rounding the logarithm of the
// entire tail. Near the worksheet limit a one-ulp change in z decides
// whether the value is storable. HI is an exact multiple of 2^-16, so
// e * HI is exact here. LO is the remainder of ln(10).
fn scaled(z: f64, factor_log: f64) -> NormalTail {
    const HI: f64 = 2.302_581_787_109_375;
    const LO: f64 = 0.000_003_305_884_670_684_018;
    let ln = -0.5 * z * z - LOG_SQRT_TAU + factor_log;
    let mut exponent = libm::floor(ln * core::f64::consts::LOG10_E) as i32;
    let e = exponent as f64;
    let mut remainder = libm::fma(-0.5 * z, z, -e * HI) + (factor_log - LOG_SQRT_TAU - e * LO);
    if remainder < 0.0 {
        exponent -= 1;
        remainder += core::f64::consts::LN_10;
    } else if remainder >= core::f64::consts::LN_10 {
        exponent += 1;
        remainder -= core::f64::consts::LN_10;
    }
    if exponent < -9999 {
        return LIMIT;
    }
    let fraction = libm::exp(remainder);
    let mut digits = format!("{fraction:.12}");
    if digits.starts_with("10.") {
        digits = "1".to_owned();
        exponent += 1;
    }
    let coefficient = digits.trim_end_matches('0').trim_end_matches('.');
    NormalTail::Decimal(format!("{coefficient}e{exponent}"))
}

pub(super) fn tail(z: f64, two_sided: bool) -> Option<NormalTail> {
    if z < MIN_Z || z.is_nan() {
        return None;
    }
    // Even 2 Q(215) < 1e-9999. Check before squaring a huge score.
    if z >= 215.0 {
        return Some(LIMIT);
    }
    let sides = if two_sided { 2.0 } else { 1.0 };
    Some(scaled(z, libm::log(sides * mills(z))))
}

/// Use the local density when endpoint subtraction is ill-conditioned.
/// Reflect intervals in the lower tail. If they straddle zero, start
/// at the endpoint nearest zero and allow a negative starting score.
pub(super) fn interval(
    mean: f64,
    sigma: f64,
    lo: f64,
    hi: f64,
) -> Option<(f64, Option<NormalTail>)> {
    if lo >= hi {
        return None;
    }
    let start = standardized_z(lo, mean, sigma).max(-standardized_z(hi, mean, sigma));
    if start >= 215.0 {
        return Some((0.0, Some(LIMIT)));
    }
    let width = standardized_z(hi, lo, sigma);
    if start < MIN_Z && (width > 0.125 || start.abs() * width > 0.125) {
        return None;
    }
    let factor_log = log_interval(start, width, hi - lo, sigma);
    let ln = -0.5 * start * start - LOG_SQRT_TAU + factor_log;
    // Keep full binary64 precision for ordinary, narrow intervals.
    let extended = (start >= MIN_Z || ln < -690.0).then(|| scaled(start, factor_log));
    Some((libm::exp(ln), extended))
}

/// An unscaled field may be zero after rounding. Keep an independent
/// exponent for a positive tail and preserve the distinction from zero.
pub(super) fn query(family: Family, q: &Query) -> Option<NormalTail> {
    let Family::Normal { mean, sigma } = family else {
        return None;
    };
    let z = |x| standardized_z(x, mean, sigma);
    match *q {
        Query::Cdf { x } => tail(-z(x), false),
        Query::Survival { x } | Query::RightInclusive { x } => tail(z(x), false),
        _ => None,
    }
}
