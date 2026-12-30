//! Bounded probability kernels. Compute the smaller tail directly to preserve
//! tiny probabilities; inversion uses the same monotone tail on a finite bracket.
use super::normal_tail::{refined_limit, Target};
use super::{
    discrete_quantile, domain, finite, scaled_probability::ScaledProbability, student_tail, Result,
};
use serde::{Deserialize, Serialize};

mod discrete;

#[derive(Clone, Copy, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub enum Family {
    Normal {
        mean: f64,
        sigma: f64,
    },
    Geometric {
        p: f64,
    },
    Hypergeometric {
        population: u32,
        successes: u32,
        draws: u32,
    },
    Binomial {
        n: u32,
        p: f64,
    },
    Poisson {
        lambda: f64,
    },
    StudentT {
        df: f64,
    },
    ChiSquare {
        df: f64,
    },
    F {
        df1: f64,
        df2: f64,
    },
}
#[derive(Clone, Copy, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub enum Query {
    Density {
        x: f64,
    },
    Cdf {
        x: f64,
    },
    Survival {
        x: f64,
    },
    /// Right-inclusive tail `P[X >= x]` (matches discrete right tail; equals `P[X > x]` for continuous).
    RightInclusive {
        x: f64,
    },
    Interval {
        lo: f64,
        hi: f64,
    },
    /// Lower-tail quantile `q` with `P[X <= q] = p`.
    Inverse {
        p: f64,
    },
    /// Upper-tail quantile `q` with `P[X > q] = p` (continuous) or largest `k` with `P[X >= k] >= p` (discrete).
    #[serde(
        alias = "invTCD",
        alias = "invChiCD",
        alias = "invFCD",
        alias = "invNormRight",
        alias = "upperInverse"
    )]
    InverseSurvival {
        p: f64,
    },
    /// Symmetric central interval `[lower, upper]` with `P[lower <= X <= upper] = p` (Normal / Student-t).
    #[serde(alias = "centerInverse")]
    InverseCenter {
        p: f64,
    },
    InvNormCenter {
        area: f64,
    },
    // Keep the original p-based alias, including its Student-t and zero cases.
    #[serde(untagged)]
    LegacyCenter {
        kind: LegacyCenterName,
        p: f64,
    },
}
#[derive(Clone, Copy, Deserialize)]
pub enum LegacyCenterName {
    #[serde(rename = "invNormCenter")]
    InvNormCenter,
}
#[derive(Serialize)]
#[serde(untagged)]
pub enum Probability {
    Finite {
        value: f64,
    },
    Infinite {
        endpoint: &'static str,
    },
    CenterInterval {
        lower: f64,
        upper: f64,
    },
    #[serde(rename_all = "camelCase")]
    NormalCenter {
        value: f64,
        low: f64,
        high: f64,
        z_low: f64,
        z_up: f64,
        tail: &'static str,
    },
}
const ITER: usize = 2048;
const BETA_ITER: usize = 8192;
const EPS: f64 = 1e-15;
/// Larger shape from which `log_beta` uses the Stirling difference. At 20 the series
/// remainder after the `z^-9` term is below 1e-17, and an mpmath sweep showed the Stirling
/// form at or below the direct form's error from here up to `1e8`.
const LOG_BETA_STIRLING_MIN: f64 = 20.0;
/// Smallest large shape for the BGRAT expansion (TOMS 708 uses it from 15; 20 keeps it inside
/// the range where `log_gamma_ratio` was checked against mpmath).
const BGRAT_MIN_SHAPE: f64 = 20.0;
const INV_SQRT_TAU: f64 = 0.398_942_280_401_432_7;
const ZETA_3: f64 = 1.202_056_903_159_594_2;

/// Scale-safe Normal standardization `(x - mean) / sigma` that avoids intermediate
/// `x - mean` overflow when `x` and `mean` have opposite signs near `f64::MAX`.
pub(crate) fn standardized_z(x: f64, mean: f64, sigma: f64) -> f64 {
    let diff = x - mean;
    if diff.is_finite() {
        diff / sigma
    } else {
        x / sigma - mean / sigma
    }
}

/// Scale-safe Normal probability density function preserving representable subnormal values.
pub(crate) fn normal_density(x: f64, mean: f64, sigma: f64) -> f64 {
    let z = standardized_z(x, mean, sigma);
    if !z.is_finite() {
        return 0.0;
    }
    if sigma >= 1.0 && z.abs() < 26.0 {
        (libm::exp(-0.5 * z * z) * INV_SQRT_TAU) / sigma
    } else {
        libm::exp(-0.5 * z * z - 0.5 * libm::log(core::f64::consts::TAU) - libm::log(sigma))
    }
}

fn bounded(p: f64) -> Result<f64> {
    if p.is_finite() && (-1e-12..=1.0 + 1e-12).contains(&p) {
        Ok(p.clamp(0.0, 1.0))
    } else {
        Err(domain("Probability failed to converge."))
    }
}
fn guard(x: f64) -> f64 {
    if x.abs() < 1e-300 {
        1e-300_f64.copysign(x)
    } else {
        x
    }
}

/// Temme uniform asymptotic expansion for regularized incomplete gamma `(P(a, x), Q(a, x))`
/// when `a >= 200` and `|(x - a) / a| <= 0.25`. Evaluates in O(1) to full binary64 precision.
fn gamma_temme(a: f64, x: f64) -> Result<(f64, f64)> {
    let sigma = (x - a) / a;
    let eta = if sigma.abs() < 1e-4 {
        let poly = 1.0
            + sigma
                * (-2.0 / 3.0
                    + sigma
                        * (0.5
                            + sigma
                                * (-0.4
                                    + sigma * (1.0 / 3.0 + sigma * (-2.0 / 7.0 + sigma * 0.25)))));
        sigma * libm::sqrt(poly)
    } else {
        let val = 2.0 * (sigma - libm::log1p(sigma));
        libm::copysign(libm::sqrt(val.max(0.0)), sigma)
    };

    let exponent = -0.5 * a * eta * eta;
    if exponent < -760.0 {
        return Ok(if sigma >= 0.0 { (1.0, 0.0) } else { (0.0, 1.0) });
    }

    // Power series lambda(eta) = 1 + sum_{k=1..=30} a_k * eta^k solving lambda'*(lambda - 1) = eta*lambda
    const M: usize = 30;
    let mut a_coef = [0.0_f64; M + 1];
    a_coef[1] = 1.0;
    for m in 2..=M {
        let mut s = 0.0;
        for j in 2..m {
            s += (j as f64) * a_coef[j] * a_coef[m + 1 - j];
        }
        a_coef[m] = (a_coef[m - 1] - s) / ((m + 1) as f64);
    }

    // Reciprocal series q(eta) = 1 / (1 + sum_{j=1..} a_{j+1} * eta^j)
    let mut q_coef = [0.0_f64; M];
    q_coef[0] = 1.0;
    for k in 1..M {
        let mut s = 0.0;
        for j in 1..=k {
            s += a_coef[j + 1] * q_coef[k - j];
        }
        q_coef[k] = -s;
    }

    // c_0(eta) = sum_{k=0..=28} q_{k+1} * eta^k; c_n(eta) = (c_{n-1}'(eta) - c_{n-1}'(0)) / eta
    let mut d = [0.0_f64; M - 1];
    d[..(M - 1)].copy_from_slice(&q_coef[1..M]);

    let mut deg = M - 2;
    let mut s_a = 0.0;
    let mut inv_a_pow = 1.0;
    let inv_a = 1.0 / a;
    for _ in 0..=8 {
        let mut poly = 0.0;
        for k in (0..=deg).rev() {
            poly = poly * eta + d[k];
        }
        s_a += poly * inv_a_pow;
        inv_a_pow *= inv_a;
        if deg < 2 {
            break;
        }
        for k in 0..=(deg - 2) {
            d[k] = ((k + 2) as f64) * d[k + 2];
        }
        deg -= 2;
    }

    let gamma_star = 1.0
        + inv_a
            * (1.0 / 12.0
                + inv_a
                    * (1.0 / 288.0
                        + inv_a
                            * (-139.0 / 51840.0
                                + inv_a
                                    * (-571.0 / 2488320.0 + inv_a * (163879.0 / 209018880.0)))));
    let prefix = libm::exp(exponent) / (libm::sqrt(core::f64::consts::TAU * a) * gamma_star);
    let w = eta * libm::sqrt(0.5 * a);
    if sigma >= 0.0 {
        let q = bounded(0.5 * libm::erfc(w) + prefix * s_a)?;
        Ok((1.0 - q, q))
    } else {
        let p = bounded(0.5 * libm::erfc(-w) - prefix * s_a)?;
        Ok((p, 1.0 - p))
    }
}

/// `sum_{k>=0} (-1)^k zeta(k + 2) a^k / (k + 2)`, the tail of the Maclaurin series of
/// `ln Gamma(1 + a)` divided by `a^2`. Sixteen terms give full binary64 precision for
/// `|a| < 0.1` (the next term is below 1e-18 of the sum). Zeta values from mpmath 1.4.1.
pub(super) fn zeta_series(a: f64) -> f64 {
    const ZETA: [f64; 16] = [
        1.644_934_066_848_226_4,
        1.202_056_903_159_594_2,
        1.082_323_233_711_138_1,
        1.036_927_755_143_37,
        1.017_343_061_984_449_2,
        1.008_349_277_381_923,
        1.004_077_356_197_944_4,
        1.002_008_392_826_082_1,
        1.000_994_575_127_818,
        1.000_494_188_604_119_4,
        1.000_246_086_553_308,
        1.000_122_713_347_578_5,
        1.000_061_248_135_058_8,
        1.000_030_588_236_307,
        1.000_015_282_259_408_6,
        1.000_007_637_197_637_9,
    ];
    let mut series = 0.0;
    for (k, zeta) in ZETA.iter().enumerate().rev() {
        let sign = if k % 2 == 0 { 1.0 } else { -1.0 };
        series = series * a + sign * zeta / (k as f64 + 2.0);
    }
    series
}

// Regularized lower/upper incomplete gamma, using Temme asymptotic expansion for large `a`
// near `x ~= a`, a series on the left, and the modified Lentz continued fraction on the right.
fn gamma(a: f64, x: f64) -> Result<(f64, f64)> {
    if x <= 0.0 {
        return Ok((0.0, 1.0));
    }
    if x == f64::INFINITY {
        return Ok((1.0, 0.0));
    }
    if a >= 200.0 {
        let sigma = (x - a) / a;
        if sigma.abs() <= 0.25 {
            return gamma_temme(a, x);
        }
        let half_eta_sq = sigma - libm::log1p(sigma);
        if a * half_eta_sq > 760.0 {
            return Ok(if sigma >= 0.0 { (1.0, 0.0) } else { (0.0, 1.0) });
        }
    }
    if a < 0.1 && x <= 1.0 {
        // P = x^a / Gamma(1+a) * (1 + sum((-x)^n*a / (n!*(a+n)))).
        // Keep the leading 1 separate so Q remains accurate even when P rounds to one.
        // ln Gamma(1 + a) = -gamma a + sum_{k>=2} (-1)^k zeta(k) a^k / k. Summing the series
        // avoids rounding 1 + a, which would leave about 6e-17 absolute error in the log and
        // swamp a tiny Q (Q is about a E1(x) when a is small).
        let log_gamma_one = a * (-core::f64::consts::EULER_GAMMA + a * zeta_series(a));
        let log_prefix = a * libm::log(x) - log_gamma_one;
        let mut factorial_term = 1.0;
        let mut correction = 0.0;
        for n in 1..=ITER {
            factorial_term *= -x / n as f64;
            let term = factorial_term * (a / (a + n as f64));
            correction += term;
            if term.abs() <= EPS * correction.abs() {
                let q = bounded(-libm::expm1(log_prefix) - libm::exp(log_prefix) * correction)?;
                return Ok((bounded(libm::exp(log_prefix) * (1.0 + correction))?, q));
            }
        }
        return Err(domain("Incomplete gamma expansion did not converge."));
    }
    let log_scale = a * libm::log(x) - x - libm::lgamma(a);
    if x < a + 1.0 {
        let (mut term, mut sum) = (1.0 / a, 1.0 / a);
        for i in 1..=ITER {
            term *= x / (a + i as f64);
            sum += term;
            if term.abs() <= sum.abs() * EPS {
                let p = bounded(libm::exp(log_scale + libm::log(sum)))?;
                return Ok((p, 1.0 - p));
            }
        }
    } else {
        let h = gamma_upper_fraction(a, x)?;
        let q = bounded(libm::exp(log_scale + libm::log(h)))?;
        return Ok((1.0 - q, q));
    }
    Err(domain("Gamma iteration limit exceeded."))
}

/// Modified Lentz continued fraction for `Q(a, x) / (x^a e^-x / Gamma(a))`, used for `x >= a + 1`.
fn gamma_upper_fraction(a: f64, x: f64) -> Result<f64> {
    let mut b = x + 1.0 - a;
    let mut c = 1e300;
    let mut d = 1.0 / guard(b);
    let mut h = d;
    for i in 1..=ITER {
        let i = i as f64;
        let an = -i * (i - a);
        b += 2.0;
        d = 1.0 / guard(an * d + b);
        c = guard(b + an / c);
        let delta = c * d;
        h *= delta;
        if (delta - 1.0).abs() < EPS {
            return Ok(h);
        }
    }
    Err(domain("Gamma iteration limit exceeded."))
}

pub(super) fn beta_fraction(a: f64, b: f64, x: f64) -> Result<f64> {
    let mut c = 1.0;
    let mut d = 1.0 / guard(1.0 - (a + b) * x / (a + 1.0));
    let mut h = d;
    for m in 1..=BETA_ITER {
        let m = m as f64;
        let m2 = 2.0 * m;
        let first = m * (b - m) * x / ((a + m2 - 1.0) * (a + m2));
        let second = -(a + m) * (a + b + m) * x / ((a + m2) * (a + m2 + 1.0));
        for (coef, last) in [(first, false), (second, true)] {
            d = 1.0 / guard(1.0 + coef * d);
            c = guard(1.0 + coef / c);
            let delta = d * c;
            h *= delta;
            if last && (delta - 1.0).abs() < EPS {
                return Ok(h);
            }
        }
    }
    Err(domain("Beta iteration limit exceeded."))
}
/// `ln B(a, b)`. For a large shape the direct `lgamma(a) + lgamma(b) - lgamma(a + b)`
/// subtracts two nearly equal values of size `a ln a`, losing about `log10(a ln a)` digits
/// (absolute error 1e-9 at `a = 1e6`, which became 2.5e-10 relative in Student t and F tails).
/// Above `LOG_BETA_STIRLING_MIN` the difference `lgamma(l) - lgamma(l + s)` is formed from
/// Stirling's series, where the large terms cancel analytically:
/// `-(l - 1/2) ln(1 + s/l) - s ln(l + s) + s + delta(l) - delta(l + s)`.
pub(super) fn log_beta(a: f64, b: f64) -> f64 {
    let (small, large) = if a <= b { (a, b) } else { (b, a) };
    if large < LOG_BETA_STIRLING_MIN {
        return libm::lgamma(a) + libm::lgamma(b) - libm::lgamma(a + b);
    }
    libm::lgamma(small) + log_gamma_ratio(large, small)
}

/// `ln(Gamma(large) / Gamma(large + small))` for `large >= LOG_BETA_STIRLING_MIN`, from the
/// difference of Stirling's series so the `large ln large` terms never meet in floating point.
fn log_gamma_ratio(large: f64, small: f64) -> f64 {
    let sum = large + small;
    -(large - 0.5) * libm::log1p(small / large) - small * libm::log(sum)
        + small
        + stirling_delta(large)
        - stirling_delta(sum)
}

/// `lambda^k e^-lambda / Gamma(k + 1)` for real `k >= 0` without forming
/// `k ln lambda` or `ln Gamma(k + 1)` (C. Loader, "Fast and accurate
/// computation of binomial probabilities", 2000): `exp(-stirlerr(k) -
/// bd0(k, lambda)) / sqrt(2 pi k)`.
fn poisson_raw(k: f64, lambda: f64) -> f64 {
    if lambda <= 0.0 {
        return f64::from(k == 0.0);
    }
    if k == 0.0 {
        return libm::exp(-lambda);
    }
    if !lambda.is_finite() {
        return 0.0;
    }
    libm::exp(-stirling_error(k) - deviance_term(k, lambda)) * (INV_SQRT_TAU / libm::sqrt(k))
}

/// `Gamma(n+1) / (Gamma(x+1) Gamma(n-x+1)) p^x q^(n-x)` for real `0 <= x <= n`
/// with `p + q = 1`, in Loader's saddle-point form (as R's dbinom_raw).
fn binomial_raw(x: f64, n: f64, p: f64, q: f64) -> f64 {
    if p == 0.0 {
        return f64::from(x == 0.0);
    }
    if q == 0.0 {
        return f64::from(x == n);
    }
    if x == 0.0 {
        if n == 0.0 {
            return 1.0;
        }
        return libm::exp(if p < 0.1 {
            -deviance_term(n, n * q) - n * p
        } else {
            n * libm::log(q)
        });
    }
    if x == n {
        return libm::exp(if q < 0.1 {
            -deviance_term(n, n * p) - n * q
        } else {
            n * libm::log(p)
        });
    }
    if x < 0.0 || x > n {
        return 0.0;
    }
    let lc = stirling_error(n)
        - stirling_error(x)
        - stirling_error(n - x)
        - deviance_term(x, n * p)
        - deviance_term(n - x, n * q);
    // ln(n - x) rather than log1p(-x / n): n - x is exact here, while 1 - x/n
    // loses digits when x is close to n.
    let lf = libm::log(core::f64::consts::TAU) + libm::log(x) + libm::log(n - x) - libm::log(n);
    libm::exp(lc - 0.5 * lf)
}

/// `ln Gamma(k + 1) - (k + 1/2) ln k + k - ln sqrt(2 pi)` for `k > 0`.
fn stirling_error(k: f64) -> f64 {
    if k >= 12.0 {
        return stirling_delta(k);
    }
    libm::lgamma(k + 1.0) - (k + 0.5) * libm::log(k) + k - 0.5 * libm::log(core::f64::consts::TAU)
}

/// `k ln(k / m) + m - k` for `k, m > 0`, summed as a series when `k` is
/// close to `m` so the cancelling terms never meet.
fn deviance_term(k: f64, m: f64) -> f64 {
    let d = k - m;
    if libm::fabs(d) < 0.1 * (k + m) {
        let mut v = d / (k + m);
        let mut sum = d * v;
        let mut term = 2.0 * k * v;
        v *= v;
        for j in 1..1000 {
            term *= v;
            let next = sum + term / f64::from(2 * j + 1);
            if next == sum {
                return next;
            }
            sum = next;
        }
        return sum;
    }
    k * libm::log(k / m) + m - k
}

fn stirling_delta(z: f64) -> f64 {
    let inv = 1.0 / z;
    let inv2 = inv * inv;
    inv * (1.0 / 12.0
        + inv2 * (-1.0 / 360.0 + inv2 * (1.0 / 1260.0 + inv2 * (-1.0 / 1680.0 + inv2 / 1188.0))))
}

/// Polygamma `(psi(z), psi_1(z), psi_2(z))` for `z > 0` via recurrence shift + Stirling asymptotics.
fn polygamma_012(mut z: f64) -> (f64, f64, f64) {
    let mut p0 = 0.0;
    let mut p1 = 0.0;
    let mut p2 = 0.0;
    while z < 12.0 {
        let inv = 1.0 / z;
        let inv2 = inv * inv;
        p0 -= inv;
        p1 += inv2;
        p2 -= 2.0 * inv2 * inv;
        z += 1.0;
    }
    let inv = 1.0 / z;
    let inv2 = inv * inv;
    p0 += libm::log(z)
        - 0.5 * inv
        - inv2
            * (1.0 / 12.0
                + inv2
                    * (-1.0 / 120.0 + inv2 * (1.0 / 252.0 + inv2 * (-1.0 / 240.0 + inv2 / 132.0))));
    p1 += inv
        + 0.5 * inv2
        + inv2
            * inv
            * (1.0 / 6.0
                + inv2
                    * (-1.0 / 30.0
                        + inv2 * (1.0 / 42.0 + inv2 * (-1.0 / 30.0 + inv2 * (5.0 / 66.0)))));
    p2 += -inv2
        - inv2 * inv
        - inv2 * inv2 * (0.5 + inv2 * (-1.0 / 6.0 + inv2 * (1.0 / 6.0 + inv2 * (-3.0 / 10.0))));
    (p0, p1, p2)
}

/// Cancellation-free `ln(a * B(a, b)) = ln(Gamma(1 + a)) + ln(Gamma(b)) - ln(Gamma(a + b))`.
pub(super) fn log_a_beta(a: f64, b: f64) -> f64 {
    if a <= 1e-4 * b.min(1.0) {
        let (psi0, psi1, psi2) = polygamma_012(b);
        let z2 = core::f64::consts::PI * core::f64::consts::PI / 6.0;
        let a2 = a * a;
        -a * (psi0 + core::f64::consts::EULER_GAMMA) + 0.5 * a2 * (z2 - psi1)
            - (a2 * a / 3.0) * (ZETA_3 + 0.5 * psi2)
    } else if b >= LOG_BETA_STIRLING_MIN {
        libm::lgamma(1.0 + a) + log_gamma_ratio(b, a)
    } else {
        libm::lgamma(1.0 + a) + libm::lgamma(b) - libm::lgamma(a + b)
    }
}

/// Direct small-shape beta evaluation preserving representable `q = 1 - I_x(a, b)` even
/// when `I_x(a, b)` rounds to `1.0` in binary64 (e.g. `F(df1 = 2e-20, df2 = 4).survival(1)`).
fn beta_small_a(a: f64, b: f64, x: f64, log_x: f64) -> Result<(f64, f64)> {
    let log_p0 = a * log_x - log_a_beta(a, b);
    let mut binom_term = 1.0;
    let mut correction = 0.0;
    for k in 1..=ITER {
        let kf = k as f64;
        binom_term *= ((kf - b) / kf) * x;
        if binom_term == 0.0 {
            break;
        }
        let term = binom_term * (a / (a + kf));
        correction += term;
        if term.abs() <= EPS * (1.0 + correction.abs()) {
            break;
        }
    }
    let p0 = libm::exp(log_p0);
    let p = bounded(p0 * (1.0 + correction))?;
    let q = bounded(-libm::expm1(log_p0) - p0 * correction)?;
    Ok((p, q))
}

fn beta(a: f64, b: f64, x: f64, xc: f64) -> Result<(f64, f64)> {
    if x <= 0.0 {
        return Ok((0.0, 1.0));
    }
    if xc <= 0.0 {
        return Ok((1.0, 0.0));
    }
    let log_x = if x > 0.5 {
        libm::log1p(-xc)
    } else {
        libm::log(x)
    };
    let log_xc = if xc > 0.5 {
        libm::log1p(-x)
    } else {
        libm::log(xc)
    };
    if b == 1.0 {
        return Ok((libm::exp(a * log_x), -libm::expm1(a * log_x)));
    }
    if a == 1.0 {
        return Ok((-libm::expm1(b * log_xc), libm::exp(b * log_xc)));
    }
    // A large shape with an argument near one: the continued fraction would amplify the
    // rounding of that argument, so use the expansion in `1 - x` (TOMS 708 region for BGRAT;
    // the small-complement corner and shapes below machine epsilon keep the series below).
    let (large, small, x_large, y_large) = if a >= b { (a, b, x, xc) } else { (b, a, xc, x) };
    if (f64::EPSILON..=1.0).contains(&small)
        && large >= BGRAT_MIN_SHAPE
        && y_large < 0.29
        && !(y_large < 0.1 && libm::pow(y_large * large, small) <= 0.7)
    {
        if let Some(w) = beta_large_a_small_b(large, small, x_large, y_large) {
            let w = bounded(w)?;
            return Ok(if a >= b { (w, 1.0 - w) } else { (1.0 - w, w) });
        }
    }
    if a < 0.05 && x < (a + 1.0) / (a + b + 2.0) {
        return beta_small_a(a, b, x, log_x);
    }
    if b < 0.05 && xc < (b + 1.0) / (a + b + 2.0) {
        let (q, p) = beta_small_a(b, a, xc, log_xc)?;
        return Ok((p, q));
    }
    let l = log_beta_weight(a, b, x, xc, log_x, log_xc);
    if x < (a + 1.0) / (a + b + 2.0) {
        let p = bounded(libm::exp(l + libm::log(beta_fraction(a, b, x)? / a)))?;
        Ok((p, 1.0 - p))
    } else {
        let q = bounded(libm::exp(l + libm::log(beta_fraction(b, a, xc)? / b)))?;
        Ok((1.0 - q, q))
    }
}

/// Asymptotic expansion of `I_x(a, b)` for a large `a` and `b <= 1` (BGRAT, DiDonato and
/// Morris 1992, ACM TOMS 18(3), section 9; the same expansion R and SciPy use).
///
/// It works from `y = 1 - x`, so an argument just below one keeps its full relative accuracy.
/// The continued fraction instead needs `x` itself, and there a one-ulp rounding of `x` is
/// amplified about `a * y` times (4e-11 relative in the Student t tail at df = 1e6).
/// Returns `None` when the expansion cannot be formed or has not converged; the caller then
/// keeps the continued fraction.
fn beta_large_a_small_b(a: f64, b: f64, x: f64, y: f64) -> Option<f64> {
    const TERMS: usize = 30;
    let bm1 = b - 1.0;
    let nu = a + 0.5 * bm1;
    let lnx = if y > 0.375 {
        libm::log(x)
    } else {
        libm::log1p(-y)
    };
    let z = -nu * lnx;
    if !(b * z > 0.0 && z.is_finite()) {
        return None;
    }
    // r = z^b e^-z / Gamma(b); u = r * Gamma(a + b) / (Gamma(a) nu^b).
    let log_r = b * libm::log(z) - z - libm::lgamma(b);
    let log_u = log_r - (log_gamma_ratio(a, b) + b * libm::log(nu));
    // j_0 = Q(b, z) / r.
    // From z = 1 the continued fraction converges quickly (under 100 steps); below it the
    // series form of gamma() is used. Taking the series for 1 < z < 1 + b would compute
    // Q = 1 - P with heavy cancellation when b is tiny.
    let q_over_r = if z >= 1.0 {
        gamma_upper_fraction(b, z).ok()?
    } else {
        gamma(b, z).ok()?.1 / libm::exp(log_r)
    };
    if !q_over_r.is_finite() {
        return None;
    }
    let v = 0.25 / (nu * nu);
    let t2 = 0.25 * lnx * lnx;
    let mut c = [0.0; TERMS];
    let mut d = [0.0; TERMS];
    let (mut j, mut sum, mut t, mut cn, mut n2) = (q_over_r, q_over_r, 1.0, 1.0, 0.0);
    for n in 1..=TERMS {
        let bp2n = b + n2;
        j = (bp2n * (bp2n + 1.0) * j + (z + bp2n + 1.0) * t) * v;
        n2 += 2.0;
        t *= t2;
        cn /= n2 * (n2 + 1.0);
        c[n - 1] = cn;
        let mut s = 0.0;
        let mut coef = b - n as f64;
        for i in 1..n {
            s += coef * c[i - 1] * d[n - 1 - i];
            coef += b;
        }
        d[n - 1] = bm1 * cn + s / n as f64;
        let dj = d[n - 1] * j;
        sum += dj;
        if sum.is_nan() || sum <= 0.0 {
            return None;
        }
        if dj.abs() <= 0.5 * f64::EPSILON * sum {
            let w = libm::exp(log_u + libm::log(sum));
            return w.is_finite().then_some(w);
        }
    }
    None
}

// Normalize the mass recurrence at its mode. Starting there keeps weights
// finite even when the probability at either support endpoint underflows.
fn hyper_mass(population: u32, successes: u32, draws: u32, x: f64) -> (f64, f64, f64) {
    let lo = draws.saturating_sub(population - successes);
    let hi = draws.min(successes);
    let mut below = 0.0;
    let mut above = 0.0;
    let mut point = 0.0;
    let add = |k: u32, weight: f64| {
        if f64::from(k) <= x {
            below += weight;
        } else {
            above += weight;
        }
        if f64::from(k) == x {
            point = weight;
        }
    };
    hyper_terms(population, successes, draws, lo, hi, add);
    let sum = below + above;
    (point / sum, below / sum, above / sum)
}

// Recenter the same recurrence on any nonempty part of the support.
// The maximum weight in that part is 1, even for a very rare event.
fn hyper_terms(
    population: u32,
    successes: u32,
    draws: u32,
    lo: u32,
    hi: u32,
    mut add: impl FnMut(u32, f64),
) -> u32 {
    let mode = (((draws + 1) as u64 * (successes + 1) as u64) / (population + 2) as u64) as u32;
    let mode = mode.clamp(lo, hi);
    add(mode, 1.0);
    let mut weight = 1.0;
    for k in (lo + 1..=mode).rev() {
        weight *= f64::from(k) * f64::from(population - successes - (draws - k))
            / (f64::from(successes - k + 1) * f64::from(draws - k + 1));
        add(k - 1, weight);
    }
    weight = 1.0;
    for k in mode..hi {
        weight *= f64::from(successes - k) * f64::from(draws - k)
            / (f64::from(k + 1) * f64::from(population - successes - (draws - k) + 1));
        add(k + 1, weight);
    }
    mode
}

/// For p = s / 2^d, every n-trial mass has denominator 2^(nd).
/// Compute exact prefix counts when the entire experiment fits in u128.
struct DyadicBinomial {
    prefix: Vec<u128>,
    bits: u32,
}

impl DyadicBinomial {
    fn parameters(n: u32, p: f64) -> Option<(u128, u128, u32)> {
        if n == 0 || p <= 0. || p >= 1. {
            return None;
        }
        let bits = p.to_bits();
        let exponent = (bits >> 52) as u32;
        if exponent == 0 {
            return None;
        } // Subnormal denominators exceed 2^127.
        let significand = (1 << 52) | (bits & ((1 << 52) - 1));
        let twos = significand.trailing_zeros();
        let denominator_bits = 1075 - exponent - twos;
        let total_bits = denominator_bits.checked_mul(n)?;
        if total_bits > 127 {
            return None;
        }
        let successes = u128::from(significand >> twos);
        let failures = (1_u128 << denominator_bits) - successes;
        Some((successes, failures, total_bits))
    }

    fn new(n: u32, p: f64) -> Option<Self> {
        let (successes, failures, total_bits) = Self::parameters(n, p)?;
        let mut counts = vec![0_u128; n as usize + 1];
        counts[0] = 1;
        for i in 1..=n as usize {
            // In descending order both terms still refer to the preceding trial.
            for k in (1..=i).rev() {
                counts[k] = counts[k - 1] * successes + counts[k] * failures;
            }
            counts[0] *= failures;
        }
        let mut prefix = 0;
        for count in &mut counts {
            prefix += *count;
            *count = prefix;
        }
        Some(Self {
            prefix: counts,
            bits: total_bits,
        })
    }

    fn total(&self) -> u128 {
        1_u128 << self.bits
    }

    fn count_leq(&self, x: f64) -> u128 {
        if x < 0. {
            0
        } else {
            self.prefix.get(x as usize).copied().unwrap_or(self.total())
        }
    }

    fn probability(&self, count: u128) -> f64 {
        libm::scalbn(count as f64, -(self.bits as i32))
    }

    fn quantile(&self, p: f64, upper: bool) -> Result<f64> {
        if !(0.0..=1.0).contains(&p) {
            return Err(domain("Quantile probability must be between zero and one."));
        }
        // Scaling a binary64 by this power of two is exact. Comparing integers
        // distinguishes an exact jump from its immediate floating-point neighbor.
        let threshold = libm::ceil(libm::scalbn(p, self.bits as i32)) as u128;
        let index = if upper {
            self.prefix
                .partition_point(|&c| c <= self.total() - threshold)
                .min(self.prefix.len() - 1)
        } else {
            self.prefix.partition_point(|&c| c < threshold)
        };
        Ok(index as f64)
    }

    fn evaluate(&self, q: &Query) -> Result<Option<f64>> {
        let counts = match *q {
            Query::Density { x } if libm::floor(x) == x => {
                self.count_leq(x) - self.count_leq(x - 1.)
            }
            Query::Density { .. } => 0,
            Query::Cdf { x } => self.count_leq(x),
            Query::Survival { x } => self.total() - self.count_leq(x),
            Query::RightInclusive { x } => self.total() - self.count_leq(libm::ceil(x) - 1.),
            Query::Interval { lo, hi } => {
                if lo > hi {
                    return Err(domain("Interval endpoints must be ordered."));
                }
                self.count_leq(hi) - self.count_leq(libm::ceil(lo) - 1.)
            }
            Query::Inverse { p } => return self.quantile(p, false).map(Some),
            Query::InverseSurvival { p } => return self.quantile(p, true).map(Some),
            _ => return Ok(None),
        };
        Ok(Some(self.probability(counts)))
    }
}

impl Family {
    pub(super) fn has_exact_binomial_counts(self) -> bool {
        matches!(self, Self::Binomial { n, p } if DyadicBinomial::parameters(n, p).is_some())
    }

    fn valid(self) -> bool {
        match self {
            Self::Normal { mean, sigma } => mean.is_finite() && sigma.is_finite() && sigma > 0.0,
            Self::Geometric { p } => p > 0.0 && p <= 1.0,
            Self::Hypergeometric {
                population,
                successes,
                draws,
            } => {
                population <= 100_000
                    && successes <= population
                    && draws <= population
                    && draws <= 200
            }
            Self::Binomial { n, p } => n <= 100_000 && (0.0..=1.0).contains(&p),
            Self::Poisson { lambda } => (0.0..=100_000.0).contains(&lambda),
            Self::StudentT { df } => df.is_finite() && df * 0.5 > 0.0 && df <= 2_000_000.0,
            Self::ChiSquare { df } => df.is_finite() && df * 0.5 > 0.0 && df < 1e16,
            Self::F { df1, df2 } => {
                df1.is_finite()
                    && df2.is_finite()
                    && df1 * 0.5 > 0.0
                    && df2 * 0.5 > 0.0
                    && df1 <= 2_000_000.0
                    && df2 <= 2_000_000.0
            }
        }
    }
    pub(super) fn discrete(self) -> bool {
        matches!(
            self,
            Self::Binomial { .. }
                | Self::Poisson { .. }
                | Self::Geometric { .. }
                | Self::Hypergeometric { .. }
        )
    }
    fn tails(self, x: f64) -> Result<(f64, f64)> {
        match self {
            Self::Geometric { p } => {
                if x < 1.0 {
                    return Ok((0.0, 1.0));
                }
                let log_tail = libm::floor(x) * libm::log1p(-p);
                Ok((-libm::expm1(log_tail), libm::exp(log_tail)))
            }
            Self::Hypergeometric {
                population,
                successes,
                draws,
            } => {
                let (_, cdf, sf) = hyper_mass(population, successes, draws, x);
                Ok((cdf, sf))
            }
            Self::Normal { mean, sigma } => {
                let z = standardized_z(x, mean, sigma) * core::f64::consts::FRAC_1_SQRT_2;
                Ok((0.5 * libm::erfc(-z), 0.5 * libm::erfc(z)))
            }
            Self::Poisson { lambda } => {
                if x < 0.0 {
                    return Ok((0.0, 1.0));
                }
                if lambda == 0.0 || x >= 1e9 {
                    return Ok((1.0, 0.0));
                }
                let (q, p) = gamma(libm::floor(x) + 1.0, lambda)?;
                Ok((p, q))
            }
            Self::Binomial { n, p } => {
                let k = libm::floor(x);
                if k < 0.0 {
                    return Ok((0.0, 1.0));
                }
                if k >= f64::from(n) || p == 0.0 {
                    return Ok((1.0, 0.0));
                }
                if p == 1.0 {
                    return Ok((0.0, 1.0));
                }
                if k == 0.0 {
                    let log_mass = f64::from(n) * libm::log1p(-p);
                    return Ok((libm::exp(log_mass), -libm::expm1(log_mass)));
                }
                if k == f64::from(n - 1) {
                    let log_mass = f64::from(n) * libm::log(p);
                    return Ok((-libm::expm1(log_mass), libm::exp(log_mass)));
                }
                beta(f64::from(n) - k, k + 1.0, 1.0 - p, p)
            }
            Self::ChiSquare { df } => gamma(df * 0.5, x * 0.5),
            Self::StudentT { df } => {
                if x == 0.0 {
                    return Ok((0.5, 0.5));
                }
                let ax = x.abs();
                let tail = if df == 1.0 {
                    // Exact Cauchy tail: avoids squaring overflow for large |x| (e.g. x = 1e155).
                    if ax <= 1.0 {
                        0.5 - libm::atan(ax) / core::f64::consts::PI
                    } else {
                        libm::atan(1.0 / ax) / core::f64::consts::PI
                    }
                } else {
                    let u = ax / libm::sqrt(df);
                    if u > 1e100 {
                        libm::exp(student_tail::asymptote(df, ax)).clamp(0.0, 0.5)
                    } else {
                        let ratio = u * u;
                        let t = 1.0 / (1.0 + ratio);
                        let complement = ratio / (1.0 + ratio);
                        0.5 * beta(df * 0.5, 0.5, t, complement)?.0
                    }
                };
                Ok(if x >= 0.0 {
                    (1.0 - tail, tail)
                } else {
                    (tail, 1.0 - tail)
                })
            }
            Self::F { df1, df2 } => {
                if x <= 0.0 {
                    return Ok((0.0, 1.0));
                }
                let r = (df1 / df2) * x;
                let (u, uc) = if r <= 1.0 {
                    (r / (1.0 + r), 1.0 / (1.0 + r))
                } else {
                    (1.0 / (1.0 + 1.0 / r), 1.0 / (1.0 + r))
                };
                beta(df1 * 0.5, df2 * 0.5, u, uc)
            }
        }
    }
    fn density(self, x: f64) -> Result<f64> {
        let log = match self {
            Self::Geometric { p } => {
                if x < 1.0 || libm::floor(x) != x {
                    return Ok(0.0);
                }
                if x == 1.0 {
                    return Ok(p);
                }
                libm::log(p) + (x - 1.0) * libm::log1p(-p)
            }
            Self::Hypergeometric {
                population,
                successes,
                draws,
            } => {
                return Ok(hyper_mass(population, successes, draws, x).0);
            }
            Self::Normal { mean, sigma } => {
                return Ok(normal_density(x, mean, sigma));
            }
            Self::Poisson { lambda } => {
                if x < 0.0 || libm::floor(x) != x {
                    return Ok(0.0);
                }
                if lambda == 0.0 {
                    return Ok(f64::from(x == 0.0));
                }
                if x > 1e9 {
                    return Ok(0.0);
                }
                // Keep the support guard and the independent extended-tail
                // calculation. Use the saddle-point form near the mode.
                return Ok(poisson_raw(x, lambda));
            }
            Self::Binomial { n, p } => {
                let n = f64::from(n);
                if x < 0.0 || x > n || libm::floor(x) != x {
                    return Ok(0.0);
                }
                if p == 0.0 {
                    return Ok(f64::from(x == 0.0));
                }
                if p == 1.0 {
                    return Ok(f64::from(x == n));
                }
                return Ok(binomial_raw(x, n, p, 1.0 - p));
            }
            Self::StudentT { df } => student_tail::log_density(df, x),
            Self::ChiSquare { df } => {
                if x < 0.0 {
                    return Ok(0.0);
                }
                if x == 0.0 {
                    return Ok(if df < 2.0 {
                        f64::INFINITY
                    } else if df == 2.0 {
                        0.5
                    } else {
                        0.0
                    });
                }
                let a = df * 0.5;
                if a >= 1.0 {
                    // Loader's saddle-point form f = dpois(a - 1, x/2) / 2. The
                    // direct log form subtracts terms near a ln a, which loses
                    // every digit at df = 1e15 (S-03).
                    return Ok(0.5 * poisson_raw(a - 1.0, 0.5 * x));
                }
                (a - 1.0) * libm::log(x) - 0.5 * x - a * core::f64::consts::LN_2 - libm::lgamma(a)
            }
            Self::F { df1, df2 } => {
                if x < 0.0 {
                    return Ok(0.0);
                }
                if x == 0.0 {
                    return Ok(if df1 < 2.0 {
                        f64::INFINITY
                    } else if df1 == 2.0 {
                        1.0
                    } else {
                        0.0
                    });
                }
                // Loader's form through a binomial mass, as R's df does: the
                // log form cancels terms of size df ln df (S-03).
                let (m, n) = (df1, df2);
                let f = 1.0 / (n + x * m);
                let (q, p) = (n * f, x * m * f);
                return Ok(if m >= 2.0 {
                    m * q * 0.5 * binomial_raw((m - 2.0) * 0.5, (m + n - 2.0) * 0.5, p, q)
                } else {
                    m * m * q / (2.0 * p * (m + n)) * binomial_raw(m * 0.5, (m + n) * 0.5, p, q)
                });
            }
        };
        Ok(libm::exp(log))
    }
    fn inverse(self, p: f64) -> Result<f64> {
        if !(0.0..=1.0).contains(&p) {
            return Err(domain("Quantile probability must be between zero and one."));
        }
        if let Self::Geometric { p: chance } = self {
            if p == 0.0 || chance == 1.0 {
                return Ok(1.0);
            }
        }
        if let Self::Hypergeometric {
            population,
            successes,
            draws,
        } = self
        {
            let lo = draws.saturating_sub(population - successes);
            let hi = draws.min(successes);
            if p == 0.0 || lo == hi {
                return Ok(f64::from(lo));
            }
            if p == 1.0 {
                return Ok(f64::from(hi));
            }
        }
        if let Self::Binomial { n, p: chance } = self {
            if n == 0 || chance == 0.0 {
                return Ok(0.0);
            }
            if chance == 1.0 {
                return Ok(f64::from(n));
            }
        }
        if matches!(self, Self::Poisson { lambda: 0.0 }) {
            return Ok(0.0);
        }
        if let Self::StudentT { df } = self {
            if p == 0.5 {
                return Ok(0.0);
            }
            if p > 0.25 && p < 0.75 {
                let offset = 2.0 * p - 1.0;
                return Ok(student_tail::center_limit(df, offset.abs())?.copysign(offset));
            }
        }
        let signed = matches!(self, Self::Normal { .. } | Self::StudentT { .. });
        if p == 0.0 {
            return Ok(if signed { f64::NEG_INFINITY } else { 0.0 });
        }
        if p == 1.0 {
            return Ok(if let Self::Binomial { n, .. } = self {
                f64::from(n)
            } else {
                f64::INFINITY
            });
        }
        let below = |x| -> Result<bool> {
            let (cdf, sf) = self.tails(x)?;
            Ok(if p <= 0.5 { cdf < p } else { sf > 1.0 - p })
        };
        let (mut lo, mut hi) = if let Self::Normal { mean, sigma } = self {
            if p == 0.5 {
                return Ok(mean);
            }
            // Around the median, comparing rounded CDFs near 0.5 can lose
            // most of the distance from it. Invert the center area instead.
            if p > 0.25 && p < 0.75 {
                let offset = 2.0 * p - 1.0;
                let z = normal_center_z(offset.abs())?.copysign(offset);
                return normal_limit(mean, sigma, z, Target::Center(offset.abs()));
            }
            // Bracket in standard units, even when the location dwarfs the scale.
            let z = Self::Normal {
                mean: 0.0,
                sigma: 1.0,
            };
            if mean != 0.0 || sigma != 1.0 {
                return normal_limit(mean, sigma, z.inverse(p)?, Target::OneSided(p));
            }
            if p < 1e-300 {
                return Ok(-super::normal_tail::tiny_quantile(p));
            }
            (-1.0, 1.0)
        } else if signed {
            (-1.0, 1.0)
        } else {
            (0.0, 1.0)
        };
        if !below(lo)? && !signed {
            return Ok(discrete_quantile::refine_lower(self, 0.0, p));
        }
        while !below(lo)? {
            lo *= 2.0;
            if !lo.is_finite() {
                return Err(domain("Quantile exceeds the finite range."));
            }
        }
        while below(hi)? {
            hi *= 2.0;
            if !hi.is_finite() {
                return Err(domain("Quantile exceeds the finite range."));
            }
        }
        for _ in 0..1100 {
            let mid = lo * 0.5 + hi * 0.5;
            let mid = if self.discrete() {
                libm::floor(mid)
            } else {
                mid
            };
            if mid <= lo || mid >= hi {
                break;
            }
            if below(mid)? {
                lo = mid;
            } else {
                hi = mid;
            }
        }
        // The bisection decides on rounded tails; re-decide the jump exactly.
        Ok(if self.discrete() {
            discrete_quantile::refine_lower(self, hi, p)
        } else {
            hi
        })
    }

    /// Direct upper-tail inverse (`P[X > q] = p` for continuous, largest `k` with `P[X >= k] >= p` for discrete)
    /// without forming `1 - p`, matching `InvTCD`, `InvChiCD`, `InvFCD`, and right-tail `InvNormCD`.
    fn inverse_survival(self, p: f64) -> Result<f64> {
        if !(0.0..=1.0).contains(&p) {
            return Err(domain("Quantile probability must be between zero and one."));
        }
        match self {
            Self::Normal { mean, sigma } => {
                if p == 0.0 {
                    return Ok(f64::INFINITY);
                }
                if p == 1.0 {
                    return Ok(f64::NEG_INFINITY);
                }
                if p == 0.5 {
                    return Ok(mean);
                }
                let z = Self::Normal {
                    mean: 0.0,
                    sigma: 1.0,
                }
                .inverse(p)?;
                return normal_limit(mean, sigma, -z, Target::OneSided(p));
            }
            Self::StudentT { .. } => {
                if p == 0.0 {
                    return Ok(f64::INFINITY);
                }
                if p == 1.0 {
                    return Ok(f64::NEG_INFINITY);
                }
                if p == 0.5 {
                    return Ok(0.0);
                }
                return Ok(-self.inverse(p)?);
            }
            _ => {}
        }

        if let Self::Geometric { p: chance } = self {
            if p == 1.0 || chance == 1.0 {
                return Ok(1.0);
            }
            if p == 0.0 {
                return Ok(f64::INFINITY);
            }
        }
        if let Self::Hypergeometric {
            population,
            successes,
            draws,
        } = self
        {
            let lo = draws.saturating_sub(population - successes);
            let hi = draws.min(successes);
            if p == 1.0 || lo == hi {
                return Ok(f64::from(lo));
            }
            if p == 0.0 {
                return Ok(f64::from(hi));
            }
        }
        if let Self::Binomial { n, p: chance } = self {
            if n == 0 || chance == 0.0 {
                return Ok(0.0);
            }
            if chance == 1.0 {
                return Ok(f64::from(n));
            }
            if p == 0.0 {
                return Ok(f64::from(n));
            }
            if p == 1.0 {
                return Ok(0.0);
            }
        }
        if matches!(self, Self::Poisson { lambda: 0.0 }) {
            return Ok(0.0);
        }
        if p == 0.0 {
            return Ok(f64::INFINITY);
        }
        if p == 1.0 {
            return Ok(0.0);
        }

        // For continuous distributions find `q` with `sf(q) = p`: `sf(x) > p` means `x < q`.
        // For discrete distributions find largest integer `k` with `P[X >= k] >= p`, i.e., `sf(k - 1) >= p` and `sf(k) < p`:
        // `sf(x) >= p` means `x < k`.
        let discrete = self.discrete();
        let need_larger = |x: f64| -> Result<bool> {
            let (cdf, sf) = self.tails(x)?;
            Ok(if discrete {
                if p <= 0.5 {
                    sf >= p
                } else {
                    cdf <= 1.0 - p
                }
            } else if p <= 0.5 {
                sf > p
            } else {
                cdf < 1.0 - p
            })
        };

        let (mut lo, mut hi) = if discrete { (-1.0, 1.0) } else { (0.0, 1.0) };
        if !discrete && !need_larger(lo)? {
            return Ok(0.0);
        }
        while need_larger(hi)? {
            hi *= 2.0;
            if !hi.is_finite() {
                return Err(domain("Quantile exceeds the finite range."));
            }
        }
        for _ in 0..1100 {
            let mid = lo * 0.5 + hi * 0.5;
            let mid = if discrete { libm::floor(mid) } else { mid };
            if mid <= lo || mid >= hi {
                break;
            }
            if need_larger(mid)? {
                lo = mid;
            } else {
                hi = mid;
            }
        }
        Ok(if discrete {
            discrete_quantile::refine_upper(self, hi.max(0.0), p)
        } else {
            hi
        })
    }

    fn inverse_center(self, p: f64) -> Result<(f64, f64)> {
        if !(0.0..1.0).contains(&p) {
            return Err(domain("Central interval probability must lie in [0, 1)."));
        }
        match self {
            Self::Normal { mean, sigma } => {
                if p == 0.0 {
                    return Ok((mean, mean));
                }
                let (_, low, high) = normal_center(mean, sigma, p)?;
                Ok((low, high))
            }
            Self::StudentT { df } => {
                if p == 0.0 {
                    return Ok((0.0, 0.0));
                }
                let t = if p < 0.5 {
                    student_tail::center_limit(df, p)?
                } else {
                    -self.inverse(0.5 * (1.0 - p))?
                };
                Ok((finite(-t)?, finite(t)?))
            }
            _ => Err(domain(
                "Central symmetric inverse is defined for Normal and Student-t distributions.",
            )),
        }
    }
}

fn quantile_resolution_error() -> crate::GraphError {
    crate::GraphError::new(
        "precision_loss",
        None,
        "The requested quantile is indistinguishable from the center. Subtract the center or change units.",
        None,
    )
}

// Medians and explicit zero areas take their own exact paths. Every other
// Normal limit is strictly on one side of the mean. Even a fused operation
// can round back to it, for example 10^20 ± 1.96 with unit deviation.
fn normal_limit(mean: f64, sigma: f64, z: f64, target: Target) -> Result<f64> {
    let mut x = finite(libm::fma(sigma, z, mean))?;
    if mean != 0.0 && x.abs() <= 0.01 * mean.abs() {
        x = finite(refined_limit(mean, sigma, z, target))?;
        if sign_unresolved(mean, x) {
            return Err(crate::GraphError::new(
                "precision_loss",
                None,
                "The sign of this quantile cannot be resolved near zero. Change the location or units.",
                None,
            ));
        }
    }
    if x == mean {
        return Err(quantile_resolution_error());
    }
    Ok(x)
}

// The two-limb correction works at roughly epsilon squared. Leave
// more than 200 times that scale for accumulated rounding. This is a
// conservative sign check, not a guarantee on the remaining digits.
fn sign_unresolved(mean: f64, x: f64) -> bool {
    x.abs() <= 1e-29 * mean.abs()
}

// A subnormal area may have only one significant bit. The standard
// quantile must round back to binary64, but a large sigma can restore
// the full precision of the limits if we rescale before inversion.
fn normal_center(mean: f64, sigma: f64, area: f64) -> Result<(f64, f64, f64)> {
    // Keep the low part used for cancellation well above underflow too.
    // Here the nonlinear correction after scaling is below 1e-190 relative.
    let shift = if area < 1e-250 { 512 } else { 0 };
    let scale = libm::scalbn(sigma, -shift);
    let scaled_area = libm::scalbn(area, shift);
    let z = normal_center_z(scaled_area)?;
    let target = Target::Center(scaled_area);
    let low = normal_limit(mean, scale, -z, target)?;
    let high = normal_limit(mean, scale, z, target)?;
    Ok((libm::scalbn(z, -shift), low, high))
}

// The area-based command and both p-based aliases use the same standard
// quantile. For small areas, avoid losing them in (1 - area) / 2. For
// areas at least 0.5, the tail probability is at most 0.25, outside the
// median branch of inverse().
fn normal_center_z(area: f64) -> Result<f64> {
    if area >= 0.5 {
        return Ok(-Family::Normal {
            mean: 0.0,
            sigma: 1.0,
        }
        .inverse((1.0 - area) / 2.0)?);
    }
    let (mut lo, mut hi) = (0.0, 2.0 * area);
    for _ in 0..64 {
        let mid = lo + (hi - lo) * 0.5;
        if mid == lo || mid == hi {
            break;
        }
        if libm::erf(mid * core::f64::consts::FRAC_1_SQRT_2) < area {
            lo = mid;
        } else {
            hi = mid;
        }
    }
    Ok(hi)
}

pub fn evaluate(f: Family, q: Query) -> Result<Probability> {
    evaluate_measured(f, q).map(|(probability, _)| probability)
}

fn log_beta_weight(a: f64, b: f64, x: f64, xc: f64, log_x: f64, log_xc: f64) -> f64 {
    if a >= 10.0 && b >= 10.0 {
        let ab = a + b;
        let da = (x * b - xc * a) / a;
        let db = (xc * a - x * b) / b;
        let t1 = if da.abs() < 0.5 {
            a * libm::log1p(da)
        } else {
            a * (log_x + libm::log(ab / a))
        };
        let t2 = if db.abs() < 0.5 {
            b * libm::log1p(db)
        } else {
            b * (log_xc + libm::log(ab / b))
        };
        t1 + t2 + 0.5 * libm::log((a * b) / (core::f64::consts::TAU * ab)) + stirling_delta(ab)
            - stirling_delta(a)
            - stirling_delta(b)
    } else {
        a * log_x + b * log_xc - log_beta(a, b)
    }
}

// log Bin(n,p)[k] = log(p^k (1-p)^(n-k) / B(k,n-k)) + log(n / (k(n-k))).
// Factoring the beta weight avoids subtracting three large log factorials.
fn log_binomial_mass(n: f64, k: f64, p: f64) -> f64 {
    if k == 0.0 {
        return n * libm::log1p(-p);
    }
    if k == n {
        return n * libm::log(p);
    }
    let r = n - k;
    log_beta_weight(k, r, p, 1.0 - p, libm::log(p), libm::log1p(-p)) + libm::log(n / (k * r))
}

// Only for a positive mass that approaches the limits of binary64. Clamp the
// support in floating point before converting, so negative k never becomes 0.
// Start at the largest included term and sum smaller terms relative to it.
fn binomial_tail(n: u32, p: f64, query: &Query) -> Option<ScaledProbability> {
    if n == 0 || p == 0.0 || p == 1.0 {
        return None;
    }
    let end = f64::from(n);
    let (left, right) = match *query {
        Query::Density { x } if libm::floor(x) == x => (x, x),
        Query::Cdf { x } => (0.0, libm::floor(x)),
        Query::Survival { x } => (libm::floor(x) + 1.0, end),
        Query::RightInclusive { x } => (libm::ceil(x), end),
        Query::Interval { lo, hi } => (libm::ceil(lo), libm::floor(hi)),
        _ => return None,
    };
    let (left, right) = (left.max(0.0), right.min(end));
    if left > right {
        return None;
    }
    let (lo, hi) = (left as u32, right as u32);
    let peak = (libm::floor((end + 1.0) * p) as u32).clamp(lo, hi);
    let mut total = 1.0;
    let mut term = 1.0;
    for i in (lo + 1..=peak).rev() {
        term *= (f64::from(i) * (1.0 - p)) / (f64::from(n - i + 1) * p);
        total += term;
        if term < 1e-19 {
            break;
        }
    }
    term = 1.0;
    for i in peak..hi {
        term *= (f64::from(n - i) * p) / (f64::from(i + 1) * (1.0 - p));
        total += term;
        if term < 1e-19 {
            break;
        }
    }
    let ln = log_binomial_mass(end, f64::from(peak), p) + libm::log(total);
    Some(super::scaled_probability::from_log(ln))
}

pub(super) fn evaluate_measured(
    f: Family,
    q: Query,
) -> Result<(Probability, Option<ScaledProbability>)> {
    if !f.valid() {
        return Err(domain(
            "Distribution parameters are outside the supported range.",
        ));
    }
    if let (Family::Normal { mean, sigma }, Query::Interval { lo, hi }) = (f, &q) {
        if let Some((value, tail)) = super::normal_tail::interval(mean, sigma, *lo, *hi) {
            return Ok((
                Probability::Finite {
                    value: bounded(value)?,
                },
                tail,
            ));
        }
    }
    if let Family::StudentT { df } = f {
        let cutoff = match q {
            Query::Cdf { x } => Some(-x),
            Query::Survival { x } | Query::RightInclusive { x } => Some(x),
            Query::Interval { lo, hi } => {
                if let Some((value, tail)) = student_tail::interval(df, lo, hi)? {
                    return Ok((
                        Probability::Finite {
                            value: bounded(value)?,
                        },
                        tail,
                    ));
                }
                None
            }
            _ => None,
        };
        let probability = evaluate_validated(f, q)?;
        let tail = match (cutoff, &probability) {
            (Some(x), Probability::Finite { value }) if *value < 1e-295 => {
                student_tail::tail(df, x, false)?
            }
            _ => None,
        };
        return Ok((probability, tail));
    }
    if f.discrete() {
        let result = evaluate_validated(f, q)?;
        let tail = match &result {
            Probability::Finite { value } if *value < 1e-295 => match f {
                Family::Binomial { n, p } => binomial_tail(n, p, &q),
                _ => discrete::tail(f, q),
            },
            _ => None,
        };
        return Ok((result, tail));
    }
    let tail = super::normal_tail::query(f, &q);
    Ok((evaluate_validated(f, q)?, tail))
}

fn evaluate_validated(f: Family, q: Query) -> Result<Probability> {
    // Quantiles read each input as its shortest decimal. The exact binary
    // table agrees with that reading only when both inputs are exact decimals.
    let decimal_quantile = match q {
        Query::Inverse { p: target } | Query::InverseSurvival { p: target } => {
            matches!(f, Family::Binomial { p, .. }
                if !(discrete_quantile::decimal_is_exact(p)
                    && discrete_quantile::decimal_is_exact(target)))
        }
        _ => false,
    };
    if let (Family::Binomial { n, p }, false) = (f, decimal_quantile) {
        if let Some(table) = DyadicBinomial::new(n, p) {
            if let Some(value) = table.evaluate(&q)? {
                return Ok(Probability::Finite { value });
            }
        }
    }
    let x = match q {
        Query::InverseCenter { p } | Query::LegacyCenter { p, .. } => {
            let (lower, upper) = f.inverse_center(p)?;
            return Ok(Probability::CenterInterval { lower, upper });
        }
        Query::InvNormCenter { area } if area > 0.0 && area < 1.0 => {
            let Family::Normal { mean, sigma } = f else {
                return Err(domain("A center area requires a Normal distribution."));
            };
            let (z, low, high) = normal_center(mean, sigma, area)?;
            return Ok(Probability::NormalCenter {
                value: high,
                low,
                high,
                z_low: -z,
                z_up: z,
                tail: "center",
            });
        }
        Query::InvNormCenter { .. } => {
            return Err(domain(
                "Supply one central area strictly between zero and one.",
            ))
        }
        Query::Density { x } => f.density(x)?,
        Query::Cdf { x } => f.tails(x)?.0,
        Query::Survival { x } => f.tails(x)?.1,
        Query::RightInclusive { x } => {
            if f.discrete() {
                f.tails(libm::ceil(x) - 1.0)?.1
            } else {
                f.tails(x)?.1
            }
        }
        Query::Inverse { p } => f.inverse(p)?,
        Query::InverseSurvival { p } => f.inverse_survival(p)?,
        Query::Interval { lo, hi } => {
            if lo > hi {
                return Err(domain("Interval endpoints must be ordered."));
            }
            if let Family::Geometric { p } = f {
                return Ok(Probability::Finite {
                    value: bounded(discrete::geometric_interval(p, lo, hi))?,
                });
            }
            let a = f.tails(if f.discrete() {
                libm::ceil(lo) - 1.0
            } else {
                lo
            })?;
            let b = f.tails(hi)?;
            bounded(if a.0 > 0.5 { a.1 - b.1 } else { b.0 - a.0 })?
        }
    };
    if x.is_infinite() {
        Ok(Probability::Infinite {
            endpoint: if x.is_sign_negative() {
                "negativeInfinity"
            } else {
                "positiveInfinity"
            },
        })
    } else {
        Ok(Probability::Finite { value: finite(x)? })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normal_sign_check_stops_at_the_documented_relative_boundary() {
        for mean in [1.0_f64, -1e100] {
            let edge = 1e-29 * mean.abs();
            for sign in [-1.0, 1.0] {
                assert!(sign_unresolved(mean, sign * edge.next_down()));
                assert!(sign_unresolved(mean, sign * edge));
                assert!(!sign_unresolved(mean, sign * edge.next_up()));
            }
        }
    }

    #[test]
    fn dyadic_binomial_quantiles_distinguish_exact_jumps_from_adjacent_probabilities() {
        for (n, chance, k, cdf, survival) in [
            (3, 0.5, 2., 7. / 8., 1. / 8.),
            (3, 0.25, 1., 54. / 64., 10. / 64.),
        ] {
            let family = Family::Binomial { n, p: chance };
            let value = |q| match evaluate(family, q).unwrap() {
                Probability::Finite { value } => value,
                _ => panic!("expected finite answer"),
            };
            assert_eq!(value(Query::Cdf { x: k }), cdf);
            assert_eq!(value(Query::Survival { x: k }), survival);
            assert_eq!(value(Query::Inverse { p: cdf }), k);
            assert_eq!(value(Query::Inverse { p: cdf.next_up() }), k + 1.);
            assert_eq!(value(Query::Inverse { p: cdf.next_down() }), k);
            assert_eq!(value(Query::InverseSurvival { p: survival }), k + 1.);
            assert_eq!(
                value(Query::InverseSurvival {
                    p: survival.next_up()
                }),
                k
            );
            assert_eq!(
                value(Query::InverseSurvival {
                    p: survival.next_down()
                }),
                k + 1.
            );
            assert_eq!(value(Query::Inverse { p: 0. }), 0.);
            assert_eq!(value(Query::Inverse { p: 1. }), f64::from(n));
            assert_eq!(value(Query::InverseSurvival { p: 0. }), f64::from(n));
            assert_eq!(value(Query::InverseSurvival { p: 1. }), 0.);
        }
    }

    #[test]
    fn exact_binomial_masses_retain_small_tails_and_respect_the_u128_limit() {
        let fair = DyadicBinomial::new(127, 0.5).unwrap();
        let mass = libm::scalbn(1., -127);
        for q in [
            Query::Density { x: 127. },
            Query::Interval { lo: 127., hi: 127. },
            Query::Survival { x: 126. },
            Query::RightInclusive { x: 127. },
            Query::Cdf { x: 0. },
        ] {
            assert_eq!(fair.evaluate(&q).unwrap(), Some(mass));
        }
        assert_eq!(fair.quantile(mass, true).unwrap(), 127.);
        assert_eq!(fair.quantile(mass.next_up(), true).unwrap(), 126.);
        assert!(DyadicBinomial::new(128, 0.5).is_none());
        assert!(DyadicBinomial::new(64, 0.25).is_none());
        assert!(DyadicBinomial::new(1, mass).is_some());
        assert!(DyadicBinomial::new(1, mass * 0.5).is_none());
    }

    fn gamma_direct(a: f64, x: f64) -> Result<(f64, f64)> {
        let sigma = (x - a) / a;
        let half_eta_sq = sigma - libm::log1p(sigma);
        let log_scale =
            0.5 * libm::log(a / core::f64::consts::TAU) - a * half_eta_sq - stirling_delta(a);
        if x < a + 1.0 {
            let (mut term, mut sum) = (1.0 / a, 1.0 / a);
            for i in 1..=8192 {
                term *= x / (a + i as f64);
                sum += term;
                if term.abs() <= sum.abs() * EPS {
                    let p = bounded(libm::exp(log_scale + libm::log(sum)))?;
                    return Ok((p, 1.0 - p));
                }
            }
        } else {
            let mut b = x + 1.0 - a;
            let mut c = 1e300;
            let mut d = 1.0 / guard(b);
            let mut h = d;
            for i in 1..=8192 {
                let i = i as f64;
                let an = -i * (i - a);
                b += 2.0;
                d = 1.0 / guard(an * d + b);
                c = guard(b + an / c);
                let delta = c * d;
                h *= delta;
                if (delta - 1.0).abs() < EPS {
                    let q = bounded(libm::exp(log_scale + libm::log(h)))?;
                    return Ok((1.0 - q, q));
                }
            }
        }
        Err(domain("direct gamma did not converge"))
    }

    #[test]
    fn temme_matches_direct_series_and_cf_to_machine_precision() {
        for &a in &[200.0, 500.0, 2000.0] {
            for &rel in &[-0.24, -0.1, -0.01, -1e-4, 0.0, 1e-4, 0.01, 0.1, 0.24] {
                let x = a * (1.0 + rel);
                let (pt, qt) = gamma_temme(a, x).unwrap();
                let (pd, qd) = gamma_direct(a, x).unwrap();
                assert!(
                    (pt - pd).abs() < 2e-14 && (qt - qd).abs() < 2e-14,
                    "a={a}, x={x}: temme=({pt}, {qt}) vs direct=({pd}, {qd})"
                );
            }
        }
    }

    fn finite(family: Family, query: Query) -> f64 {
        match evaluate(family, query).unwrap() {
            Probability::Finite { value } => value,
            _ => panic!("expected finite answer"),
        }
    }

    fn assert_rel(actual: f64, expected: f64, tol: f64, label: &str) {
        let rel = ((actual - expected) / expected).abs();
        assert!(
            rel <= tol,
            "{label}: got {actual:e}, expected {expected:e}, rel {rel:e}"
        );
    }

    // Expected values in the tests below come from mpmath 1.4.1 at 60 digits, evaluated at the
    // exact binary64 inputs used here (generator: ref_tests.py, kept with the PR handoff notes).

    #[test]
    fn student_t_stays_accurate_at_very_large_df() {
        for (df, inv975, inv_tiny) in [
            (1e5, 1.959_987_707_534_609_3, -6.362_000_419_843_691_5),
            (1e6, 1.959_966_356_814_106_6, -6.361_406_848_876_743),
            (2e6, 1.959_965_170_676_374_5, -6.361_373_875_493_984),
        ] {
            let family = Family::StudentT { df };
            assert_rel(
                finite(family, Query::Inverse { p: 0.975 }),
                inv975,
                1e-14,
                "t inv 0.975",
            );
            assert_rel(
                finite(family, Query::Inverse { p: 1e-10 }),
                inv_tiny,
                1e-14,
                "t inv 1e-10",
            );
        }
        let family = Family::StudentT { df: 1e6 };
        assert_rel(
            finite(family, Query::Survival { x: 1.96 }),
            0.024_998_033_792_634_895,
            1e-14,
            "t sf",
        );
        assert_rel(
            finite(family, Query::Density { x: 1.96 }),
            0.058_441_033_085_845_48,
            1e-14,
            "t pdf",
        );
        assert_rel(
            finite(family, Query::Cdf { x: -8.0 }),
            6.227_531_716_601_26e-16,
            1e-13,
            "t far tail",
        );
    }

    #[test]
    fn incomplete_beta_with_one_large_and_one_small_shape_is_accurate() {
        // The large-shape expansion region (one F shape tiny, one large).
        let family = Family::F { df1: 0.5, df2: 1e5 };
        assert_rel(
            finite(family, Query::Survival { x: 20.0 }),
            4.921_849_330_126_057e-4,
            1e-13,
            "F sf",
        );
        // Tiny small shape with the gamma argument between 1 and 1 + b: must not use 1 - P.
        let family = Family::F {
            df1: 2e-10,
            df2: 40.0,
        };
        assert_rel(
            finite(
                family,
                Query::Survival {
                    x: 10_523_948_833.713_01,
                },
            ),
            2.193_033_615_271_758_6e-11,
            1e-12,
            "F sf tiny df1",
        );
    }

    #[test]
    fn small_shape_gamma_tail_keeps_full_precision() {
        let family = Family::ChiSquare { df: 2e-3 };
        assert_rel(
            finite(family, Query::Survival { x: 1.5 }),
            3.406_168_462_657_451e-4,
            1e-14,
            "chi2 sf 1.5",
        );
        assert_rel(
            finite(family, Query::Survival { x: 0.25 }),
            1.622_813_890_312_121_4e-3,
            1e-14,
            "chi2 sf 0.25",
        );
    }

    #[test]
    fn log_beta_avoids_cancellation_for_large_shapes() {
        assert_rel(
            log_beta(1e6, 0.5),
            -6.335_390_211_057_437,
            1e-15,
            "log_beta(1e6, 0.5)",
        );
        assert_rel(
            log_beta(3e5, 2.5),
            -31.244_167_763_609_04,
            1e-15,
            "log_beta(3e5, 2.5)",
        );
        assert_rel(
            log_beta(1e6, 1e6),
            -1_386_300.003_362_921,
            1e-15,
            "log_beta(1e6, 1e6)",
        );
    }
    #[test]
    fn densities_keep_their_digits_at_large_sizes() {
        // mpmath 1.4.1 at 50 digits from the log-gamma form; inputs are the
        // exact binary64 values. The old log forms missed these by up to
        // 2e-9 relative (S-03: chi-square at df = 1e15 was 1.1e-7).
        let cases = [
            (
                Family::ChiSquare { df: 1e15 },
                1e15,
                8.920_620_580_763_854e-9,
            ),
            (Family::ChiSquare { df: 5.0 }, 3.0, 0.154_180_329_803_769_28),
            (
                Family::Binomial { n: 100_000, p: 0.5 },
                50_000.0,
                0.002_523_126_214_196_74,
            ),
            (
                Family::Binomial {
                    n: 99_999,
                    p: 0.001,
                },
                100.0,
                0.039_880_942_234_625_6,
            ),
            (
                Family::Poisson { lambda: 100_000.0 },
                100_000.0,
                0.001_261_565_209_705_300_5,
            ),
            (
                Family::Poisson { lambda: 3.0 },
                2.0,
                0.224_041_807_655_387_75,
            ),
            (Family::F { df1: 2e6, df2: 2e6 }, 1.0, 282.094_756_512_031_4),
            (
                Family::F {
                    df1: 10.0,
                    df2: 20.0,
                },
                0.5,
                0.687_881_962_127_36,
            ),
        ];
        for (family, x, expected) in cases {
            let got = family.density(x).unwrap();
            assert_rel(got, expected, 1e-12, "density");
        }
    }
}
