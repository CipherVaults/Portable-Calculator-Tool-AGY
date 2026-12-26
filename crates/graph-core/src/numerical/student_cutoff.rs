//! Resolve the worksheet boundary where one ulp in x can change whether
//! a Student t probability is storable. Rounding the full logarithm first
//! can lose that distinction. Keep two limbs until subtracting the cutoff.
//! This path runs only within 1e-6 of -9999 ln(10), with a = df/2 >= 16.
use super::scaled_probability::{Pair, LOG_TEN, LOG_TWO};

const LOG_TWO_SQRT_PI: Pair = Pair(1.265_512_123_484_645_4, 2.832_344_371_981_691e-17);

// ln(Gamma(a+1/2) / (Gamma(a) sqrt(a))) from DLMF 5.11.8.
// The next term at a=16 is about 5.1e-20.
fn gamma_adjustment(a: f64) -> f64 {
    let t = 1.0 / (a * a);
    let mut p = -5461.0 / 425984.0;
    for c in [
        691.0 / 180224.0,
        -31.0 / 18432.0,
        17.0 / 14336.0,
        -1.0 / 640.0,
        1.0 / 192.0,
        -0.125,
    ] {
        p = libm::fma(p, t, c);
    }
    p / a
}

fn log_shape(df: f64, x: f64) -> Pair {
    let value = Pair(x, 0.0);
    let nu = Pair(df, 0.0);
    if x > 1e100 {
        value.log_pair().scale(2.0).add(nu.log_pair().scale(-1.0))
    } else {
        value.scale(x).over(nu).add(Pair(1.0, 0.0)).log_pair()
    }
}

// Both functions return ln(probability / 1e-9999).
pub(super) fn tail(df: f64, x: f64, both: bool) -> f64 {
    let a = 0.5 * df;
    let inv = (df / x) / x;
    // Expand (1 + inv * (1-t))^-1/2 in the integral for I_z, where
    // z = df/(df+x²) and the weight on [0,1] is a*t^(a-1).
    // Near the cutoff inv/(a+1) < 0.00005, including at the largest df.
    let mut term = 1.0;
    let mut correction = 0.0;
    for i in 1..=6 {
        let k = f64::from(i);
        term *= (0.5 - k) * inv / (a + k);
        correction += term;
    }
    let log = LOG_TEN
        .scale(9999.0)
        .add(log_shape(df, x).scale(-a))
        .add(LOG_TWO_SQRT_PI.scale(-1.0))
        .add(Pair(a, 0.0).log_pair().scale(-0.5))
        .add(Pair::sum(1.0, inv).log_pair().scale(0.5))
        .add(Pair::sum(gamma_adjustment(a), libm::log1p(correction)));
    if both {
        log.add(LOG_TWO).0
    } else {
        log.0
    }
}

pub(super) fn short_interval(df: f64, x: f64, width: f64, log_average: f64) -> f64 {
    let a = 0.5 * df;
    let shape = log_shape(df, x);
    LOG_TEN
        .scale(9999.0)
        .add(shape.scale(-a))
        .add(shape.scale(-0.5))
        .add(LOG_TWO_SQRT_PI.scale(-1.0))
        .add(LOG_TWO.scale(0.5))
        .add(Pair(width, 0.0).log_pair())
        .add(Pair::sum(gamma_adjustment(a), log_average))
        .0
}
