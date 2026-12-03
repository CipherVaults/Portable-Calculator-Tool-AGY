//! Bounded probability kernels. Compute the smaller tail directly to preserve
//! tiny probabilities; inversion uses the same monotone tail on a finite bracket.
use super::{domain, finite, Result};
use serde::{Deserialize, Serialize};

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
#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub enum Query {
    Density { x: f64 },
    Cdf { x: f64 },
    Survival { x: f64 },
    Interval { lo: f64, hi: f64 },
    Inverse { p: f64 },
}
#[derive(Serialize)]
#[serde(untagged)]
pub enum Probability {
    Finite { value: f64 },
    Infinite { endpoint: &'static str },
}
const ITER: usize = 2048;
const EPS: f64 = 1e-15;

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

// Regularized lower/upper incomplete gamma, using a series on the left and
// the modified Lentz continued fraction on the right.
fn gamma(a: f64, x: f64) -> Result<(f64, f64)> {
    if x <= 0.0 {
        return Ok((0.0, 1.0));
    }
    if x == f64::INFINITY {
        return Ok((1.0, 0.0));
    }
    if a < 0.1 && x <= 1.0 {
        // P = x^a / Gamma(1+a) * (1 + sum((-x)^n*a / (n!*(a+n)))).
        // Keep the leading 1 separate so Q remains accurate even when P rounds to one.
        let log_gamma_one = if a < 1e-7 {
            a * (-core::f64::consts::EULER_GAMMA
                + a * (core::f64::consts::PI * core::f64::consts::PI) / 12.0)
        } else {
            libm::lgamma(1.0 + a)
        };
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
                let q = bounded(libm::exp(log_scale + libm::log(h)))?;
                return Ok((1.0 - q, q));
            }
        }
    }
    Err(domain("Gamma iteration limit exceeded."))
}

fn beta_fraction(a: f64, b: f64, x: f64) -> Result<f64> {
    let mut c = 1.0;
    let mut d = 1.0 / guard(1.0 - (a + b) * x / (a + 1.0));
    let mut h = d;
    for m in 1..=ITER {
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
fn log_beta(a: f64, b: f64) -> f64 {
    libm::lgamma(a) + libm::lgamma(b) - libm::lgamma(a + b)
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
    let l = a * log_x + b * log_xc - log_beta(a, b);
    if x < (a + 1.0) / (a + b + 2.0) {
        let p = bounded(libm::exp(l + libm::log(beta_fraction(a, b, x)? / a)))?;
        Ok((p, 1.0 - p))
    } else {
        let q = bounded(libm::exp(l + libm::log(beta_fraction(b, a, xc)? / b)))?;
        Ok((1.0 - q, q))
    }
}

// Normalize the mass recurrence at its mode. Starting there keeps weights
// finite even when the probability at either support endpoint underflows.
fn hyper_mass(population: u32, successes: u32, draws: u32, x: f64) -> (f64, f64, f64) {
    let lo = draws.saturating_sub(population - successes);
    let hi = draws.min(successes);
    let mode = (((draws + 1) as u64 * (successes + 1) as u64) / (population + 2) as u64) as u32;
    let mode = mode.clamp(lo, hi);
    let mut below = 0.0;
    let mut above = 0.0;
    let mut point = 0.0;
    let mut add = |k: u32, weight: f64| {
        if f64::from(k) <= x {
            below += weight;
        } else {
            above += weight;
        }
        if f64::from(k) == x {
            point = weight;
        }
    };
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
    let sum = below + above;
    (point / sum, below / sum, above / sum)
}

impl Family {
    fn valid(self) -> bool {
        let df = |v: f64| v * 0.5 > 0.0 && v <= 1e5;
        match self {
            Self::Normal { sigma, .. } => sigma > 0.0,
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
            Self::StudentT { df: v } | Self::ChiSquare { df: v } => df(v),
            Self::F { df1, df2 } => df(df1) && df(df2),
        }
    }
    fn discrete(self) -> bool {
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
                let z = (x - mean) / sigma * core::f64::consts::FRAC_1_SQRT_2;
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
                beta(f64::from(n) - k, k + 1.0, 1.0 - p, p)
            }
            Self::ChiSquare { df } => gamma(df * 0.5, x * 0.5),
            Self::StudentT { df } => {
                let square = x * x;
                let ratio = square / df;
                let t = 1.0 / (1.0 + ratio);
                let complement = 1.0 / (1.0 + df / square);
                let tail = 0.5 * beta(df * 0.5, 0.5, t, complement)?.0;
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
                beta(df1 * 0.5, df2 * 0.5, 1.0 / (1.0 + 1.0 / r), 1.0 / (1.0 + r))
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
                let z = (x - mean) / sigma;
                -0.5 * z * z - 0.5 * libm::log(core::f64::consts::TAU) - libm::log(sigma)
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
                -lambda + x * libm::log(lambda) - libm::lgamma(x + 1.0)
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
                libm::lgamma(n + 1.0) - libm::lgamma(x + 1.0) - libm::lgamma(n - x + 1.0)
                    + x * libm::log(p)
                    + (n - x) * libm::log1p(-p)
            }
            Self::StudentT { df } => {
                -0.5 * libm::log(df)
                    - log_beta(0.5, df * 0.5)
                    - (df + 1.0) * 0.5 * libm::log1p(x * x / df)
            }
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
                let (a, b) = (df1 * 0.5, df2 * 0.5);
                a * libm::log(df1 / df2) + (a - 1.0) * libm::log(x)
                    - log_beta(a, b)
                    - (a + b) * libm::log1p((df1 / df2) * x)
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
            // Bracket in standard units, even when the location dwarfs the scale.
            let z = Self::Normal {
                mean: 0.0,
                sigma: 1.0,
            };
            if mean != 0.0 || sigma != 1.0 {
                return finite(mean + sigma * z.inverse(p)?);
            }
            (-1.0, 1.0)
        } else if signed {
            (-1.0, 1.0)
        } else {
            (0.0, 1.0)
        };
        if !below(lo)? && !signed {
            return Ok(0.0);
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
        Ok(hi)
    }
}
pub fn evaluate(f: Family, q: Query) -> Result<Probability> {
    if !f.valid() {
        return Err(domain(
            "Distribution parameters are outside the supported range.",
        ));
    }
    let x = match q {
        Query::Density { x } => f.density(x)?,
        Query::Cdf { x } => f.tails(x)?.0,
        Query::Survival { x } => f.tails(x)?.1,
        Query::Inverse { p } => f.inverse(p)?,
        Query::Interval { lo, hi } => {
            if lo > hi {
                return Err(domain("Interval endpoints must be ordered."));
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
