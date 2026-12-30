//! Tiny normal probabilities, with the power of ten stored separately.
//! A regular f64 result is still returned for clients of the original API.
//! Its spacing is too coarse for a relative error target near 38 sigma.
use super::distribution::{standardized_z, Family, Query};
use super::scaled_probability::{from_decade, Pair, ScaledProbability, HI, LIMIT, LO, LOG_TWO};

const MIN_Z: f64 = 37.0;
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

// For 0 < p < 1e-300 the standard upper quantile lies between 37 and 39,
// even at the smallest positive binary64 input. Compare logarithms before
// rounding the tail itself to one of the last few representable values.
pub(super) fn tiny_quantile(p: f64) -> f64 {
    let target = libm::log(p);
    let (mut lo, mut hi) = (MIN_Z, 39.0);
    for _ in 0..64 {
        let z = (lo + hi) * 0.5;
        if z == lo || z == hi {
            break;
        }
        let ln = -0.5 * z * z - LOG_SQRT_TAU + libm::log(mills(z));
        if ln > target {
            lo = z;
        } else {
            hi = z;
        }
    }
    hi
}

// Keep the requested probability separate from the rounded standard
// coordinate. For a given area we know 1 - 2 Q(z) exactly, and for a
// one-sided inverse we know the smaller tail exactly.
#[derive(Clone, Copy)]
pub(super) enum Target {
    OneSided(f64),
    Center(f64),
}

// sqrt(pi/2) evaluated at 100 digits and split into two binary64 parts.
const HALF_ROOT_TAU: Pair = Pair(1.253_314_137_315_500_3, -9.164_289_990_229_583e-17);

// Near the origin integrate exp(-t²/2) by its Taylor series. At z <= 2
// the first omitted term after k=44 is below 4e-44 times z.
fn central_step(z: f64, square: Pair, area: Pair) -> f64 {
    let mut term = Pair(z, 0.0);
    let mut total = term;
    for k in 1..=44 {
        term = term.times(square).over(Pair(f64::from(-2 * k), 0.0));
        let next = term.over(Pair(f64::from(2 * k + 1), 0.0));
        total = total.add(next);
        if next.0.abs() < 1e-35 * z {
            break;
        }
    }
    let residual = area.times(HALF_ROOT_TAU).add(total.scale(-1.0));
    residual.0 * libm::exp(0.5 * square.0)
}

// The Newton step for Q(z)=p is the Mills ratio minus p/phi(z).
// The positive continued fraction 1/(z + 1/(z + 2/(z + ...))) has
// alternating upper and lower convergents. At this depth their relative
// gap was below 2e-37 on a 0.01 grid from 2 through 39.
fn tail_step(z: f64, square: Pair, p: f64) -> f64 {
    let depth = 21 + (1920.0 / square.0) as i32;
    let mut rest = Pair(0.0, 0.0);
    let arg = Pair(z, 0.0);
    for k in (1..=depth).rev() {
        rest = Pair(f64::from(k), 0.0).over(arg.add(rest));
    }
    let ratio = Pair(1.0, 0.0).over(arg.add(rest));

    // Fold the exponent of p into z²/2 before exponentiation. The
    // exponential alone could overflow. Divide the argument by 16,
    // evaluate exp on [-0.4, 0] and square four times.
    let (fraction, exponent) = libm::frexp(p);
    let t = square
        .scale(0.5)
        .add(LOG_TWO.scale(f64::from(exponent)))
        .scale(0.0625);
    let mut term = Pair(1.0, 0.0);
    let mut value = term;
    for k in 1..=23 {
        term = term.times(t).over(Pair(f64::from(k), 0.0));
        value = value.add(term);
    }
    for _ in 0..4 {
        value = value.times(value);
    }
    ratio
        .add(value.times(HALF_ROOT_TAU).scale(-2.0 * fraction))
        .0
}

// A nearly zero coordinate may have the wrong sign even after one fused
// multiply-add. Recover the standard quantile's low part from the CDF
// residual before applying the location and scale a second time.
pub(super) fn refined_limit(mean: f64, sigma: f64, z: f64, target: Target) -> f64 {
    let x = z.abs();
    let square = Pair(x, 0.0).scale(x);
    let (area, tail) = match target {
        Target::OneSided(p) => {
            let q = p.min(1.0 - p);
            (Pair::sum(1.0, -2.0 * q), q)
        }
        Target::Center(a) => (Pair(a, 0.0), 0.5 * (1.0 - a)),
    };
    let step = if x <= 2.0 {
        central_step(x, square, area)
    } else {
        tail_step(x, square, tail)
    };
    // The quadratic term comes from phi'(x)/phi(x) = -x.
    let delta = libm::fma(0.5 * x * step, step, step);
    let Pair(hi, lo) = Pair::sum(z, if z < 0.0 { -delta } else { delta });
    // Do not round the first product plus mean to subnormal spacing
    // before incorporating the low part. In this cancellation branch
    // |sigma * z| is close to |mean|, and tiny z was already rescaled.
    let shift = if mean.abs() < 1e-250 { 512 } else { 0 };
    let scale = libm::scalbn(sigma, shift);
    let high = libm::fma(scale, hi, libm::scalbn(mean, shift));
    libm::scalbn(libm::fma(scale, lo, high), -shift)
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
fn scaled(z: f64, factor_log: f64) -> ScaledProbability {
    let ln = -0.5 * z * z - LOG_SQRT_TAU + factor_log;
    let exponent = libm::floor(ln * core::f64::consts::LOG10_E) as i32;
    let e = exponent as f64;
    let remainder = libm::fma(-0.5 * z, z, -e * HI) + (factor_log - LOG_SQRT_TAU - e * LO);
    from_decade(exponent, remainder)
}

pub(super) fn tail(z: f64, two_sided: bool) -> Option<ScaledProbability> {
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
) -> Option<(f64, Option<ScaledProbability>)> {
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

// The height of a normal curve also includes 1 / sigma. A fixed z cutoff
// for a cumulative probability would discard representable densities when
// sigma is small, or miss tiny densities with a very large sigma.
fn density(z: f64, sigma: f64) -> Option<ScaledProbability> {
    // Even at the smallest positive binary64 scale, phi(220) / sigma
    // is below 1e-9999. Avoid squaring an unbounded standardized value.
    if z.abs() >= 220.0 {
        return Some(LIMIT);
    }
    let factor_log = -libm::log(sigma);
    let ln = -0.5 * z * z - LOG_SQRT_TAU + factor_log;
    (ln < -690.0).then(|| scaled(z, factor_log))
}

/// An unscaled field may be zero after rounding. Keep an independent
/// exponent for a positive tail and preserve the distinction from zero.
pub(super) fn query(family: Family, q: &Query) -> Option<ScaledProbability> {
    let Family::Normal { mean, sigma } = family else {
        return None;
    };
    let z = |x| standardized_z(x, mean, sigma);
    match *q {
        Query::Density { x } => density(z(x), sigma),
        Query::Cdf { x } => tail(-z(x), false),
        Query::Survival { x } | Query::RightInclusive { x } => tail(z(x), false),
        _ => None,
    }
}
