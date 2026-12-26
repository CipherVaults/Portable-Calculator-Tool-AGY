//! Extra precision for discrete probabilities close to binary64 underflow.
//! Intersect the event with integer support before taking logs. An empty
//! event or a point mass outside its support is an exact zero, never a bound.
use super::{hyper_terms, log_beta, stirling_delta, Family, Query, LOG_BETA_STIRLING_MIN};
use crate::numerical::scaled_probability::{from_log, Pair, ScaledProbability, LIMIT};

fn bounds(query: Query, min: f64, max: f64) -> Option<(f64, f64)> {
    let (lo, hi) = match query {
        Query::Density { x } if libm::floor(x) == x => (x, x),
        Query::Cdf { x } => (min, libm::floor(x)),
        Query::Survival { x } => (libm::floor(x) + 1.0, max),
        Query::RightInclusive { x } => (libm::ceil(x), max),
        Query::Interval { lo, hi } => (libm::ceil(lo), libm::floor(hi)),
        _ => return None,
    };
    let (lo, hi) = (lo.max(min), hi.min(max));
    (lo <= hi).then_some((lo, hi))
}

// P(lo <= X <= hi) = (1-p)^(lo-1) * [1-(1-p)^(hi-lo+1)].
// Keep the width separate: at a large lo, lo-1 can round back to lo.
fn geometric_terms(p: f64, lo: f64, hi: f64) -> (f64, f64) {
    let log_q = libm::log1p(-p);
    ((lo - 1.0) * log_q, -libm::expm1((hi - lo + 1.0) * log_q))
}

pub(super) fn geometric_interval(p: f64, lo: f64, hi: f64) -> f64 {
    let Some((lo, hi)) = bounds(Query::Interval { lo, hi }, 1.0, f64::INFINITY) else {
        return 0.0;
    };
    if p == 1.0 {
        return f64::from(lo == 1.0);
    }
    let (log_s, fraction) = geometric_terms(p, lo, hi);
    libm::exp(log_s) * fraction
}

// Cancel k*ln(k) analytically, including on the ordinary PMF path. Using
// log1p near the mode keeps the residual accurate even for large rates.
pub(super) fn poisson_log_mass(lambda: f64, k: f64) -> f64 {
    if k < LOG_BETA_STIRLING_MIN {
        return k * libm::log(lambda) - lambda - libm::lgamma(k + 1.0);
    }
    let d = (lambda - k) / k;
    let exponent = if d.abs() < 0.5 {
        k * (libm::log1p(d) - d)
    } else if lambda < k * f64::MIN_POSITIVE {
        k * (libm::log(lambda) - libm::log(k)) + (k - lambda)
    } else {
        k * libm::log(lambda / k) + (k - lambda)
    };
    exponent - 0.5 * libm::log(core::f64::consts::TAU * k) - stirling_delta(k)
}

// A small error in ln(lambda / k) is amplified by k. Keep two limbs
// through this product and the final comparison with 10^-9999.
fn rare_poisson_mass(lambda: f64, k: f64) -> Pair {
    if k == 0.0 {
        return Pair(-lambda, 0.0);
    }
    let rate = Pair(lambda, 0.0).log_pair();
    if k < LOG_BETA_STIRLING_MIN {
        // k! is exactly representable for k <= 19.
        let fact = (2..=k as u32).fold(1.0, |v, n| v * f64::from(n));
        return rate
            .scale(k)
            .add(Pair(-lambda, 0.0))
            .add(Pair(fact, 0.0).log_pair().scale(-1.0));
    }
    // Split ln(sqrt(2*pi)) to keep the last writable exponent distinguishable.
    const LOG_ROOT_TAU: Pair = Pair(0.918_938_533_204_672_8, -3.878_294_158_067_241_6e-17);
    let log_k = Pair(k, 0.0).log_pair();
    rate.add(log_k.scale(-1.0))
        .scale(k)
        .add(Pair::sum(k, -lambda))
        .add(log_k.scale(-0.5))
        .add(LOG_ROOT_TAU.scale(-1.0))
        .add(Pair(-stirling_delta(k), 0.0))
}

fn poisson(lambda: f64, lo: f64, hi: f64) -> ScaledProbability {
    // For lambda <= 100,000 the Chernoff bound at k = 200,000 has
    // ln P(X >= k) <= 100000 - 200000 ln(2) < -38629. This also
    // bounds all omitted terms and avoids casting huge inputs to integers.
    const END: f64 = 200_000.0;
    if lo >= END {
        return LIMIT;
    }
    let (lo, hi) = (lo as u32, hi.min(END) as u32);
    let peak = (lambda as u32).clamp(lo, hi);
    // Start with the largest included mass. All ratios are <= 1.
    let (mut sum, mut term) = (1.0, 1.0);
    for i in (lo + 1..=peak).rev() {
        term *= f64::from(i) / lambda;
        sum += term;
        if term < 1e-19 {
            break;
        }
    }
    term = 1.0;
    for i in peak..hi {
        term *= lambda / f64::from(i + 1);
        sum += term;
        if term < 1e-19 {
            break;
        }
    }
    rare_poisson_mass(lambda, f64::from(peak))
        .add(Pair(libm::log(sum), 0.0))
        .scaled()
}

fn log_choose(n: u32, k: u32) -> f64 {
    if k == 0 || k == n {
        return 0.0;
    }
    // C(n,k) = 1 / ((n+1) Beta(k+1, n-k+1)).
    -libm::log(f64::from(n + 1)) - log_beta(f64::from(k + 1), f64::from(n - k + 1))
}

pub(super) fn tail(family: Family, query: Query) -> Option<ScaledProbability> {
    match family {
        Family::Geometric { p } if p < 1.0 => {
            let (lo, hi) = bounds(query, 1.0, f64::INFINITY)?;
            let (log_s, fraction) = geometric_terms(p, lo, hi);
            if log_s < -24_000.0 {
                return Some(LIMIT);
            }
            // For a strict cutoff count the failures directly, even when
            // floor(x)+1 would be indistinguishable from floor(x).
            let failures = match query {
                Query::Survival { x } => Pair(libm::floor(x), 0.0),
                _ => Pair::sum(lo, -1.0),
            };
            let log_q = if p < f64::EPSILON {
                Pair(-p, -0.5 * p * p)
            } else {
                Pair::sum(1.0, -p).log_pair()
            };
            Some(
                log_q
                    .times(failures)
                    .add(Pair(libm::log(fraction), 0.0))
                    .scaled(),
            )
        }
        Family::Poisson { lambda } if lambda > 0.0 => {
            let (lo, hi) = bounds(query, 0.0, f64::INFINITY)?;
            Some(poisson(lambda, lo, hi))
        }
        Family::Hypergeometric {
            population,
            successes,
            draws,
        } => {
            let min = draws.saturating_sub(population - successes);
            let max = draws.min(successes);
            let (lo, hi) = bounds(query, f64::from(min), f64::from(max))?;
            let mut sum = 0.0;
            let peak = hyper_terms(
                population,
                successes,
                draws,
                lo as u32,
                hi as u32,
                |_, term| sum += term,
            );
            let mass = log_choose(successes, peak)
                + log_choose(population - successes, draws - peak)
                - log_choose(population, draws);
            Some(from_log(mass + libm::log(sum)))
        }
        _ => None,
    }
}
