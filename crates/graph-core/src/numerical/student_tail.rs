//! Small Student probabilities. Evaluate tiny tails in log space and
//! integrate short intervals directly instead of subtracting rounded CDFs.
use super::distribution::{beta_fraction, log_a_beta, log_beta, zeta_series};
use super::scaled_probability::{from_decade, from_log, ScaledProbability};
use super::student_cutoff;
use super::{domain, finite, Result};
use core::f64::consts::LN_2;

// ln(1 / B(df / 2, 1/2)). Avoid rounding the first shape to only
// one significant bit for df in the subnormal range.
fn log_scale(df: f64) -> f64 {
    if df < 1.0 {
        libm::log(df) - LN_2 - log_a_beta(df * 0.5, 0.5)
    } else {
        -log_beta(df * 0.5, 0.5)
    }
}

pub(super) fn log_density(df: f64, x: f64) -> f64 {
    let u = x.abs() / libm::sqrt(df);
    let log_shape = if u <= 1e100 {
        libm::log1p(u * u)
    } else {
        2.0 * libm::log(x.abs()) - libm::log(df)
    };
    log_scale(df) - 0.5 * libm::log(df) - (df + 1.0) * 0.5 * log_shape
}

// Student t at positive x has upper tail I_z(df/2, 1/2) / 2,
// z = df / (df + x²). Use the incomplete beta continued fraction
// (DLMF 8.17.22) before exponentiation when the power z^(df/2) is
// tiny. Its argument is then well inside the direct-tail region.
fn log_tail(df: f64, x: f64) -> Result<Option<f64>> {
    if x <= 0.0 {
        return Ok(None);
    }
    let a = df * 0.5;
    let u = x / libm::sqrt(df);
    if u > 1e100 {
        // At this scale, replacing 1 + u² by u² has relative error
        // below 1e-200. The ratio itself can overflow for fractional df.
        return Ok(Some(asymptote(df, x)));
    }
    let r = u * u;
    let power = -a * libm::log1p(r);
    if power > -600.0 {
        return Ok(None);
    }
    let z = 1.0 / (1.0 + r);
    let factor = beta_fraction(a, 0.5, z)?;
    let log_tail =
        power + 0.5 * libm::log(r / (1.0 + r)) - log_beta(a, 0.5) + libm::log(factor / a) - LN_2;
    Ok(Some(finite(log_tail)?))
}

pub(super) fn asymptote(df: f64, x: f64) -> f64 {
    let a = df * 0.5;
    let log_ab = if a < 1.0 {
        log_a_beta(a, 0.5)
    } else {
        libm::log(a) + log_beta(a, 0.5)
    };
    -LN_2 - log_ab - df * (libm::log(x) - 0.5 * libm::log(df))
}

pub(super) fn tail(df: f64, x: f64, two_sided: bool) -> Result<Option<ScaledProbability>> {
    let Some(mut ln) = log_tail(df, x)? else {
        return Ok(None);
    };
    if two_sided {
        ln += LN_2;
    }
    Ok(scaled(df, ln, || student_cutoff::tail(df, x, two_sided)))
}

fn scaled(df: f64, ln: f64, relative_to_limit: impl FnOnce() -> f64) -> Option<ScaledProbability> {
    // Start before the subnormal range to retain relative precision.
    if ln >= -690.0 {
        return None;
    }
    if df >= 32.0 && (ln + 9999.0 * core::f64::consts::LN_10).abs() < 1e-6 {
        return Some(from_decade(-9999, relative_to_limit()));
    }
    Some(from_log(ln))
}

// Eight-point Gauss-Legendre rule on [0,1]. Both uses below rescale
// the interval and bound the variation of the integrand first.
fn average(f: impl Fn(f64) -> f64) -> f64 {
    let mut sum = 0.0;
    for (node, weight) in [
        (0.183_434_642_495_649_8, 0.362_683_783_378_362),
        (0.525_532_409_916_329, 0.313_706_645_877_887_27),
        (0.796_666_477_413_626_7, 0.222_381_034_453_374_48),
        (0.960_289_856_497_536_3, 0.101_228_536_290_376_26),
    ] {
        sum += weight * (f(0.5 - 0.5 * node) + f(0.5 + 0.5 * node));
    }
    sum * 0.5
}

// For very small df even distant CDFs can both round to 1/2.
// x = sqrt(df) sinh(y) gives density cosh(y)^(-df) / B(df/2,1/2).
// The caller has already handled nearby endpoints. At y >= 20 the
// correction to ln(cosh(y)) = y - ln(2) is less than exp(-40).
fn diffuse_interval(df: f64, lo: f64, hi: f64) -> f64 {
    let transform = |x: f64| {
        let u = x / libm::sqrt(df);
        if u > 1e100 {
            libm::log(x) - 0.5 * libm::log(df) + LN_2
        } else {
            libm::asinh(u)
        }
    };
    let integral = transformed_integral(df, transform(lo), transform(hi));
    log_scale(df) + libm::log(integral)
}

fn log_cosh(y: f64) -> f64 {
    // Near zero, cosh(y) can round to 1 even when df * log(cosh(y)) matters.
    let s = libm::sinh(0.5 * y);
    libm::log1p(2.0 * s * s)
}

fn transformed_integral(df: f64, mut a: f64, end: f64) -> f64 {
    let mut integral = 0.0;
    for _ in 0..21 {
        if a >= end || a >= 20.0 {
            break;
        }
        // Split the first panel where the curvature changes fastest.
        let b = end.min(20.0).min(if a < 0.5 { 0.5 } else { a + 1.0 });
        let width = b - a;
        integral += width * average(|t| libm::exp(-df * log_cosh(a + t * width)));
        a = b;
    }
    if end > a {
        let width = end - a;
        let change = df * width;
        let avg = if change < 1e-16 {
            1.0
        } else {
            -libm::expm1(-change) / change
        };
        integral += libm::exp(-df * (a - LN_2)) * width * avg;
    }
    integral
}

// For 0 < area < 1/2 solve the symmetric mass itself. Comparing rounded
// probabilities near 1/2 loses the displacement, sometimes all of it.
// With x = sqrt(df) sinh(y) the integrand starts at one and decreases,
// so Newton steps from the constant-density estimate approach from below.
pub(super) fn center_limit(df: f64, area: f64) -> Result<f64> {
    let root = libm::sqrt(df);
    let twice_density = if df < 1.0 {
        root * libm::exp(-log_a_beta(0.5 * df, 0.5))
    } else {
        2.0 * libm::exp(log_density(df, 0.0))
    };
    let start = area / twice_density;
    let target = start / root;
    // Both sinh(y)/y and the mean density differ from one by less than
    // one ulp here. Avoid a tiny intermediate y rounding to zero.
    if start.max(target) < 1e-8 {
        return Ok(start);
    }
    if df < 0.1 {
        // For large y invert the power tail directly. Gamma duplication gives
        // log(a B(a,1/2)) = df log(2) + 2 log Gamma(1+a) - log Gamma(1+df)
        // for a=df/2. Divide the series by df before it can underflow.
        let y = -libm::log1p(-area) / df + df * (zeta_series(df) - 0.5 * zeta_series(df * 0.5));
        if y >= 19.0 {
            // sinh(y) differs from exp(y)/2 by less than exp(-38) in
            // relative terms. The unscaled exponential could overflow.
            let half = libm::exp(0.5 * y);
            let x = (0.5 * root * half) * half;
            return if x.is_finite() {
                Ok(x)
            } else {
                Err(domain("Quantile exceeds the finite range."))
            };
        }
    }
    let mut y = target;
    for _ in 0..12 {
        let remaining = target - transformed_integral(df, 0.0, y);
        let step = remaining * libm::exp(df * log_cosh(y));
        y += step;
        if step.abs() <= 8.0 * f64::EPSILON * y {
            return finite(root * libm::sinh(y));
        }
    }
    Err(domain("Student t central quantile did not converge."))
}

// Integrate short ranges in offsets from their left edge.
fn log_average(df: f64, lo: f64, hi: f64) -> Option<f64> {
    let width = hi - lo;
    let root = libm::sqrt(df);
    let scale = root.max(lo);
    let h = width / scale;
    if h <= 0.25 {
        let v = lo / scale;
        let r = root / scale;
        let denominator = v * v + r * r;
        let p = (df + 1.0) * 0.5;
        let drop = |s: f64| p * libm::log1p(s * (2.0 * v + s) / denominator);
        if drop(h) <= 0.25 {
            // Nodes are offsets, even if there is no binary64 value between the endpoints.
            return Some(libm::log1p(average(|t| libm::expm1(-drop(h * t)))));
        }
    }
    None
}

fn positive_interval(df: f64, lo: f64, hi: f64) -> Result<Option<f64>> {
    if let Some(avg) = log_average(df, lo, hi) {
        return Ok(Some(libm::log(hi - lo) + log_density(df, lo) + avg));
    }
    if df < 0.05 {
        return Ok(Some(diffuse_interval(df, lo, hi)));
    }
    let Some(start) = log_tail(df, lo)? else {
        return Ok(None);
    };
    if start > -600.0 {
        return Ok(None);
    }
    let Some(end) = log_tail(df, hi)? else {
        return Ok(None);
    };
    Ok(Some(start + libm::log(-libm::expm1(end - start))))
}

pub(super) fn interval(
    df: f64,
    lo: f64,
    hi: f64,
) -> Result<Option<(f64, Option<ScaledProbability>)>> {
    if lo >= hi {
        return Ok(None);
    }
    let log_area = if lo >= 0.0 {
        positive_interval(df, lo, hi)?
    } else if hi <= 0.0 {
        positive_interval(df, -hi, -lo)?
    } else {
        match (
            positive_interval(df, 0.0, -lo)?,
            positive_interval(df, 0.0, hi)?,
        ) {
            (Some(a), Some(b)) => Some(a.max(b) + libm::log1p(libm::exp(-(a - b).abs()))),
            _ => None,
        }
    };
    let Some(ln) = log_area else { return Ok(None) };
    let ln = finite(ln)?;
    let extended = scaled(df, ln, || {
        // A central interval cannot be this small at any supported df.
        let (a, b) = if lo >= 0.0 { (lo, hi) } else { (-hi, -lo) };
        if let Some(avg) = log_average(df, a, b) {
            student_cutoff::short_interval(df, a, b - a, avg)
        } else {
            let start = student_cutoff::tail(df, a, false);
            let end = student_cutoff::tail(df, b, false);
            start + libm::log(-libm::expm1(end - start))
        }
    });
    Ok(Some((libm::exp(ln), extended)))
}
