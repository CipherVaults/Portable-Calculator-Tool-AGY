//! Parametric tests, confidence intervals and shaded continuous null distributions.
use super::distribution::{evaluate, Family, Probability, Query};
use super::{domain, finite, Result, SumAccumulator};
use crate::assurance::Assurance;
use serde::{Deserialize, Serialize};

mod anova;
mod categorical;

const MAX_N: u32 = 100_000;

#[derive(Clone, Copy, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
enum Kind {
    Z1,
    Z2,
    #[serde(alias = "prop1")]
    PropZ1,
    PropZ2,
    T1,
    T2,
    RegT,
    ChiGof,
    ChiInd,
    F2,
    #[default]
    Anova1,
    Anova2,
}

#[derive(Clone, Copy, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Alternative {
    Less,
    Greater,
    #[default]
    TwoSided,
}

#[derive(Clone, Copy, Default, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
enum PropIntervalMethod {
    #[default]
    Wald,
    Wilson,
    ClopperPearson,
}

#[derive(Deserialize)]
#[serde(untagged, deny_unknown_fields)]
enum Sample {
    List {
        values: Vec<f64>,
        freq: Option<Vec<u32>>,
    },
    Summary {
        n: u32,
        mean: Option<f64>,
        sd: Option<f64>,
    },
    Count {
        n: u32,
        successes: u32,
    },
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Request {
    kind: Kind,
    #[serde(default)]
    interval: bool,
    #[serde(default, rename = "intervalMethod")]
    interval_method: PropIntervalMethod,
    #[serde(default)]
    welch: bool,
    level: Option<f64>,
    #[serde(default)]
    alternative: Alternative,
    null: Option<f64>,
    sample: Option<Sample>,
    sample2: Option<Sample>,
    sigma: Option<f64>,
    sigma2: Option<f64>,
    #[serde(default)]
    pooled: bool,
    x: Option<Vec<f64>>,
    y: Option<Vec<f64>>,
    freq: Option<Vec<u32>>,
    observed: Option<Vec<f64>>,
    expected: Option<Vec<f64>>,
    df: Option<u32>,
    table: Option<Vec<Vec<f64>>>,
    factor_a: Option<Vec<f64>>,
    factor_b: Option<Vec<f64>>,
    values: Option<Vec<f64>>,
}

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Output {
    #[serde(skip_serializing_if = "Option::is_none")]
    statistic: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    p: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    normal_tail: Option<super::scaled_probability::ScaledProbability>,
    #[serde(skip_serializing_if = "Option::is_none")]
    student_tail: Option<super::scaled_probability::ScaledProbability>,
    #[serde(skip_serializing_if = "Option::is_none")]
    df: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    df2: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    estimate: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    lower: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    upper: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    critical: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    se: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pooled_sd: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    regression: Option<Regression>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    rows: Vec<anova::Row>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    contributions: Vec<f64>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    expected: Vec<Vec<f64>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    interaction: Option<anova::Interaction>,
    #[serde(skip_serializing_if = "Option::is_none")]
    plot: Option<Plot>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    samples: Vec<Summary>,
    #[serde(flatten)]
    assurance: Option<Assurance>,
    method_metadata: MethodMetadata,
    assumptions: Vec<&'static str>,
}

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
struct MethodMetadata {
    procedure: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    interval_method: Option<PropIntervalMethod>,
    #[serde(skip_serializing_if = "Option::is_none")]
    sums_of_squares: Option<&'static str>,
}

#[derive(Serialize)]
struct Plot {
    // The samples always remain (x, f(x)). A nonlinear axis must transform
    // the height as well so that area continues to represent probability.
    #[serde(rename = "xScale", skip_serializing_if = "Option::is_none")]
    x_scale: Option<&'static str>,
    points: Vec<[f64; 2]>,
    #[serde(skip_serializing_if = "Option::is_none")]
    left: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    right: Option<f64>,
}

#[derive(Serialize)]
struct Regression {
    a: f64,
    b: f64,
    r: f64,
    r2: f64,
    residual_sd: f64,
}

#[derive(Clone, Copy, Serialize)]
struct Summary {
    n: u32,
    mean: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    sd: Option<f64>,
    #[serde(skip)]
    origin: f64,
    #[serde(skip)]
    mean_offset: f64,
}

fn normal() -> Family {
    Family::Normal {
        mean: 0.0,
        sigma: 1.0,
    }
}

fn probability(family: Family, query: Query) -> Result<f64> {
    match evaluate(family, query)? {
        Probability::Finite { value } => Ok(value),
        Probability::Infinite { .. }
        | Probability::CenterInterval { .. }
        | Probability::NormalCenter { .. } => {
            Err(domain("A finite distribution result is required."))
        }
    }
}

fn quantile(family: Family, p: f64) -> Result<f64> {
    probability(family, Query::Inverse { p })
}

fn required<T>(x: Option<T>) -> Result<T> {
    x.ok_or_else(|| domain("A required input is missing."))
}

fn positive(x: f64) -> Result<f64> {
    if x > 0.0 && x.is_finite() {
        Ok(x)
    } else {
        Err(domain("A positive finite scale is required."))
    }
}

fn sum(terms: impl Iterator<Item = f64>) -> Result<f64> {
    let mut accumulator = SumAccumulator::default();
    for term in terms {
        accumulator.add(term);
    }
    finite(accumulator.value())
}

fn frequencies(len: usize, freq: Option<&[u32]>) -> Result<(u32, Vec<u32>)> {
    if len == 0 || len > MAX_N as usize || freq.is_some_and(|f| f.len() != len) {
        return Err(domain(
            "Supply a nonempty list and one frequency per value.",
        ));
    }
    let weights = freq.map_or_else(|| vec![1; len], |f| f.to_vec());
    let n = weights
        .iter()
        .try_fold(0u32, |n, &w| n.checked_add(w))
        .filter(|&n| (1..=MAX_N).contains(&n));
    Ok((
        n.ok_or_else(|| domain("The sample count must be between 1 and 100000."))?,
        weights,
    ))
}

/// Returns `(origin, mean_offset)` where true mean is `origin + mean_offset` without rounding loss.
/// The origin is the mean rounded once from the exact sum of `v * w`, and the
/// offset its remainder, so data that cancel (S-09: [5e15, 3, -5e15, 4] has
/// mean 1.75) keep their mean and deviations stay exact near the mean.
fn weighted_shifted_mean(values: &[f64], weights: &[u32], n: u32) -> Result<(f64, f64)> {
    let mut total = super::ExactSum::default();
    for (&v, &w) in values.iter().zip(weights).filter(|(_, w)| **w != 0) {
        let p = v * f64::from(w);
        total.add(p);
        total.add(libm::fma(v, f64::from(w), -p));
    }
    let (hi, lo) = total.value();
    let count = f64::from(n);
    let mean = finite(hi / count)?;
    let low = (libm::fma(-mean, count, hi) + lo) / count;
    if !low.is_finite() {
        return Err(domain("The mean is outside the finite binary64 range."));
    }
    Ok((mean, low))
}

/// Compensated TwoSum `(s, err)` with `s + err == a + b` exact.
#[inline]
fn two_sum(a: f64, b: f64) -> (f64, f64) {
    let s = a + b;
    let bb = s - a;
    let err = (a - (s - bb)) + (b - bb);
    (s, err)
}

fn summary(sample: Option<&Sample>, proportion: bool, variance_only: bool) -> Result<Summary> {
    let result = match required(sample)? {
        Sample::List { values, freq } => {
            let (n, weights) = frequencies(values.len(), freq.as_deref())?;
            if proportion
                && values
                    .iter()
                    .zip(&weights)
                    .any(|(&v, &w)| w > 0 && v != 0.0 && v != 1.0)
            {
                return Err(domain(
                    "A proportion list must contain only zeros and ones.",
                ));
            }
            let (origin, mean_offset) = weighted_shifted_mean(values, &weights, n)?;
            let mean = finite(origin + mean_offset)?;
            let sd =
                if n > 1 && !proportion {
                    let ss = sum(values.iter().zip(&weights).filter(|(_, w)| **w != 0).map(
                        |(&v, &w)| {
                            let d = (v - origin) - mean_offset;
                            d * d * f64::from(w)
                        },
                    ))?;
                    Some(libm::sqrt(ss / f64::from(n - 1)))
                } else {
                    None
                };
            Summary {
                n,
                mean,
                sd,
                origin,
                mean_offset,
            }
        }
        Sample::Count { n, successes } if proportion && successes <= n => {
            let mean = f64::from(*successes) / f64::from(*n);
            Summary {
                n: *n,
                mean,
                sd: None,
                origin: mean,
                mean_offset: 0.0,
            }
        }
        Sample::Summary { n, mean, sd } if !proportion => {
            if sd.is_some_and(|s| !s.is_finite() || s < 0.0) {
                return Err(domain("The sample deviation must be nonnegative."));
            }
            let m = if variance_only {
                mean.unwrap_or(0.0)
            } else {
                required(*mean)?
            };
            Summary {
                n: *n,
                mean: m,
                sd: *sd,
                origin: m,
                mean_offset: 0.0,
            }
        }
        _ => return Err(domain("Choose a compatible list or sample summary.")),
    };
    if !(1..=MAX_N).contains(&result.n) {
        return Err(domain("The sample count must be between 1 and 100000."));
    }
    Ok(result)
}

fn variance(s: Summary) -> Result<f64> {
    if s.n < 2 {
        return Err(domain(
            "A sample variance requires at least two observations.",
        ));
    }
    let sd = required(s.sd)?;
    finite(sd * sd)
}

impl Plot {
    // All signed null distributions used here are centered at zero. Build
    // the two halves from the same positive coordinates, including an exact
    // zero, instead of subtracting independently rounded endpoint quantiles.
    fn signed(family: Family, left: Option<f64>, right: Option<f64>) -> Result<Self> {
        let cutoff = left.unwrap_or(0.0).abs().max(right.unwrap_or(0.0).abs());
        let radius = (-quantile(family, 0.00001)?).max((cutoff * 1.04).min(f64::MAX));
        // A two-observation t test has a Cauchy null. A uniform grid over
        // both tails can put just one vertex on its entire central peak.
        // For wide plots the display uses u = asinh(x / 2). Densify the
        // peak in display space too, even with a very distant cutoff.
        let compressed = radius > 12.0;
        let edge = if compressed {
            libm::asinh(radius * 0.5)
        } else {
            radius
        };
        let scale = if compressed { 0.625 } else { 1.25 };
        let grid = libm::asinh(edge / scale);
        const HALF: i32 = 160;
        let mut xs = Vec::with_capacity((2 * HALF + 3) as usize);
        xs.extend([-radius, 0.0, radius]);
        for i in 1..HALF {
            let u = scale * libm::sinh(grid * f64::from(i) / f64::from(HALF));
            let x = if compressed { 2.0 * libm::sinh(u) } else { u };
            xs.extend([-x, x]);
        }
        xs.extend(left);
        xs.extend(right);
        xs.sort_by(f64::total_cmp);
        xs.dedup();
        let points = xs
            .into_iter()
            .map(|x| Ok([x, probability(family, Query::Density { x })?]))
            .collect::<Result<_>>()?;
        Ok(Self {
            x_scale: compressed.then_some("asinh"),
            points,
            left,
            right,
        })
    }

    fn new(family: Family, left: Option<f64>, right: Option<f64>) -> Result<Self> {
        // Trim the infinite support and avoid sampling singular densities exactly at zero.
        if matches!(family, Family::Normal { .. } | Family::StudentT { .. }) {
            return Self::signed(family, left, right);
        }
        let lo = quantile(family, 0.001)?;
        let hi = quantile(family, 0.999)?;
        // Some F and chi-square densities have an integrable singularity
        // at zero. A uniform grid between the quantiles misses almost all
        // of the probability mass. Sample equal distances in log x for
        // positive laws spanning at least two orders of magnitude.
        let log_axis = lo > 0.0 && hi / lo >= 100.0;
        let (lo, hi) = if log_axis {
            (
                quantile(family, 0.0001)
                    .ok()
                    .filter(|x| *x > 0.0 && *x < lo)
                    .unwrap_or(lo),
                quantile(family, 0.9999)
                    .ok()
                    .filter(|x| *x > hi && x.is_finite())
                    .unwrap_or(hi),
            )
        } else {
            (lo, hi)
        };
        let span = hi - lo;
        let mut xs: Vec<_> = if log_axis {
            let start = libm::log(lo);
            let width = libm::log(hi) - start;
            let mut grid: Vec<_> = (0..=256)
                .map(|i| libm::exp(start + width * f64::from(i) / 256.0))
                .collect();
            grid.extend([lo, hi]);
            grid
        } else {
            (0..=64).map(|i| lo + span * f64::from(i) / 64.0).collect()
        };
        for cutoff in left.into_iter().chain(right) {
            // Keep the peak at full resolution when an observed tail lies far outside
            // the central quantiles. Include points on both sides of its boundary.
            let edge = cutoff.clamp(lo, hi);
            if log_axis {
                if cutoff > 0.0 {
                    xs.push(cutoff);
                    if edge != cutoff {
                        let a = libm::log(edge);
                        let distance = libm::log(cutoff) - a;
                        for j in 1..32 {
                            xs.push(libm::exp(a + distance * f64::from(j) / 32.0));
                        }
                    }
                    xs.extend([cutoff / 1.1, cutoff * 1.1]);
                }
                continue;
            }
            for j in 1..=8 {
                let t = f64::from(j) / 8.0;
                xs.push((1.0 - t) * edge + t * cutoff);
            }
            let padding = (span * 0.03).max(cutoff.abs() * 0.01);
            xs.extend([cutoff - padding, cutoff + padding]);
        }
        xs.retain(|&x| x.is_finite() && x > 0.0);
        xs.sort_by(f64::total_cmp);
        xs.dedup();
        let points = xs
            .into_iter()
            .map(|x| Ok([x, probability(family, Query::Density { x })?]))
            .collect::<Result<_>>()?;
        Ok(Self {
            x_scale: Some(if log_axis { "log10" } else { "positive" }),
            points,
            left,
            right,
        })
    }
}

fn test(out: &mut Output, family: Family, alternative: Alternative, statistic: f64) -> Result<()> {
    let x = finite(statistic)?;
    let left = probability(family, Query::Cdf { x })?;
    let right = probability(family, Query::Survival { x })?;
    let (p, low, high) = match alternative {
        Alternative::Less => (left, Some(x), None),
        Alternative::Greater => (right, None, Some(x)),
        Alternative::TwoSided => {
            let tail = left.min(right);
            let (lo, hi) = if let Family::F { df1, df2 } = family {
                // Q_F(p; a,b) = 1 / Q_F(1-p; b,a); avoid subtracting a small tail from one.
                if tail == 0.0 {
                    (
                        if left == 0.0 { Some(x) } else { None },
                        if right == 0.0 { Some(x) } else { None },
                    )
                } else if left < right {
                    (
                        Some(x),
                        Some(finite(
                            1.0 / quantile(Family::F { df1: df2, df2: df1 }, tail)?,
                        )?),
                    )
                } else {
                    (Some(quantile(family, tail)?), Some(x))
                }
            } else {
                (Some(-x.abs()), Some(x.abs()))
            };
            ((2.0 * tail).min(1.0), lo, hi)
        }
    };
    out.statistic = Some(x);
    out.p = Some(p);
    let z = match alternative {
        Alternative::Less => -x,
        Alternative::Greater => x,
        Alternative::TwoSided => x.abs(),
    };
    let both = matches!(alternative, Alternative::TwoSided);
    match family {
        Family::Normal { .. } => out.normal_tail = super::normal_tail::tail(z, both),
        Family::StudentT { df } if p < 1e-295 => {
            out.student_tail = super::student_tail::tail(df, z, both)?;
        }
        _ => {}
    }
    out.plot = Plot::new(family, low, high).ok();
    Ok(())
}

fn estimate_shifted(
    req: &Request,
    out: &mut Output,
    family: Family,
    origin: f64,
    offset: f64,
    se: f64,
    null: f64,
) -> Result<()> {
    let point = finite(origin + offset)?;
    out.estimate = Some(point);
    out.se = Some(finite(se)?);
    if req.interval {
        let level = req.level.unwrap_or(0.95);
        if !(0.0 < level && level < 1.0) {
            return Err(domain("Confidence must lie strictly between zero and one."));
        }
        let critical = -quantile(family, (1.0 - level) / 2.0)?;
        out.critical = Some(critical);
        out.lower = Some(finite(origin + (offset - critical * se))?);
        out.upper = Some(finite(origin + (offset + critical * se))?);
        out.plot = Plot::new(family, Some(-critical), Some(critical)).ok();
        Ok(())
    } else {
        // Compute (origin + offset) - null without cancelling small offset against large origin.
        let (s, err) = two_sum(origin, -null);
        let diff = finite(s + (offset + err))?;
        test(out, family, req.alternative, diff / positive(se)?)
    }
}

fn estimate(
    req: &Request,
    out: &mut Output,
    family: Family,
    point: f64,
    se: f64,
    null: f64,
) -> Result<()> {
    estimate_shifted(req, out, family, point, 0.0, se, null)
}

// Work in standard-deviation units when the input is supplied as moments.
// A finite SD may have a non-representable square even when both SE and
// the standardized test statistic fit. Scale before pooling or weighting.
fn moment_error(
    req: &Request,
    first: Summary,
    second: Option<Summary>,
    out: &mut Output,
) -> Result<(f64, Option<f64>)> {
    let n = f64::from(first.n);
    let known = matches!(req.kind, Kind::Z1 | Kind::Z2);
    let sd = |s: Summary, sigma: Option<f64>| -> Result<f64> {
        if known {
            return positive(required(sigma)?);
        }
        if s.n < 2 {
            return Err(domain(
                "A sample variance requires at least two observations.",
            ));
        }
        required(s.sd)
    };
    let x = sd(first, req.sigma)?;
    let Some(other) = second else {
        return Ok((positive(x / libm::sqrt(n))?, (!known).then_some(n - 1.0)));
    };
    let y = sd(other, req.sigma2)?;
    let m = f64::from(other.n);
    if !known && req.pooled {
        let df = n + m - 2.0;
        let scale = positive(x.max(y))?;
        let a = x / scale;
        let b = y / scale;
        let pooled = finite(scale * libm::sqrt(((n - 1.0) * a * a + (m - 1.0) * b * b) / df))?;
        out.pooled_sd = Some(pooled);
        return Ok((positive(pooled * libm::sqrt(1.0 / n + 1.0 / m))?, Some(df)));
    }
    let a = x / libm::sqrt(n);
    let b = y / libm::sqrt(m);
    let se = positive(libm::hypot(a, b))?;
    let df = if known {
        None
    } else {
        let va = (a / se) * (a / se);
        let vb = (b / se) * (b / se);
        Some(1.0 / (va * va / (n - 1.0) + vb * vb / (m - 1.0)))
    };
    Ok((se, df))
}

fn means(req: &Request, out: &mut Output, contrast: Option<f64>) -> Result<()> {
    use Kind::*;
    let first = summary(req.sample.as_ref(), false, false)?;
    out.samples.push(first);
    let two = matches!(req.kind, Z2 | T2);
    let second = if two {
        let s = summary(req.sample2.as_ref(), false, false)?;
        out.samples.push(s);
        Some(s)
    } else {
        None
    };
    if let Some(center) = contrast {
        let (se, df) = moment_error(req, first, second, out)?;
        out.df = df;
        let family = df.map_or_else(normal, |df| Family::StudentT { df });
        return estimate_shifted(req, out, family, center, 0.0, se, 0.0);
    }
    let n = f64::from(first.n);
    let null = req.null.unwrap_or(0.0);
    let (var, df) = match req.kind {
        Z1 | Z2 => {
            let term = |sigma: Option<f64>, n: u32| -> Result<f64> {
                let s = positive(required(sigma)?)?;
                finite(s * s / f64::from(n))
            };
            (
                term(req.sigma, first.n)?
                    + if let Some(s) = second {
                        term(req.sigma2, s.n)?
                    } else {
                        0.0
                    },
                None,
            )
        }
        _ => {
            let v = variance(first)?;
            if let Some(s) = second {
                let m = f64::from(s.n);
                let u = variance(s)?;
                if req.pooled {
                    let df = n + m - 2.0;
                    let pooled = ((n - 1.0) * v + (m - 1.0) * u) / df;
                    out.pooled_sd = Some(libm::sqrt(pooled));
                    (pooled * (1.0 / n + 1.0 / m), Some(df))
                } else {
                    let (a, b) = (v / n, u / m);
                    let total = positive(a + b)?;
                    let df = 1.0
                        / ((a / total) * (a / total) / (n - 1.0)
                            + (b / total) * (b / total) / (m - 1.0));
                    (total, Some(df))
                }
            } else {
                (v / n, Some(n - 1.0))
            }
        }
    };
    out.df = df;
    let (origin, offset) = if let Some(s) = second {
        let (d_orig, d_err) = two_sum(first.origin, -s.origin);
        (d_orig, (first.mean_offset - s.mean_offset) + d_err)
    } else {
        (first.origin, first.mean_offset)
    };
    estimate_shifted(
        req,
        out,
        df.map_or_else(normal, |df| Family::StudentT { df }),
        origin,
        offset,
        libm::sqrt(var),
        null,
    )
}

/// Equal-tailed Clopper-Pearson endpoint by inversion of the small binomial tail.
fn exact_proportion_endpoint(n: u32, k: u32, alpha: f64, lower: bool) -> Result<f64> {
    if lower && k == 0 {
        return Ok(0.);
    }
    if !lower && k == n {
        return Ok(1.);
    }
    let (mut lo, mut hi) = (0., 1.);
    for _ in 0..128 {
        let mid = lo + (hi - lo) * 0.5;
        if mid == lo || mid == hi {
            break;
        }
        let family = Family::Binomial { n, p: mid };
        let x = f64::from(k);
        let below_endpoint = if lower {
            probability(family, Query::RightInclusive { x })? < alpha
        } else {
            probability(family, Query::Cdf { x })? > alpha
        };
        if below_endpoint {
            lo = mid;
        } else {
            hi = mid;
        }
    }
    Ok(lo + (hi - lo) * 0.5)
}

fn proportions(req: &Request, out: &mut Output) -> Result<()> {
    let first = summary(req.sample.as_ref(), true, false)?;
    out.samples.push(first);
    let p = first.mean;
    let n = f64::from(first.n);
    if matches!(req.kind, Kind::PropZ1) && req.interval {
        out.method_metadata.interval_method = Some(req.interval_method);
        let level = req.level.unwrap_or(0.95);
        if !(0. < level && level < 1.) {
            return Err(domain("Confidence must lie strictly between zero and one."));
        }
        let alpha = (1. - level) * 0.5;
        out.estimate = Some(p);
        match req.interval_method {
            PropIntervalMethod::Wilson => {
                let z = -quantile(normal(), alpha)?;
                let correction = z * z / n;
                let scale = 1. + correction;
                let half = z * libm::sqrt((p * (1. - p) + correction / 4.) / n);
                let upper = if p == 1. {
                    1.
                } else {
                    (p + correction / 2. + half) / scale
                };
                // Product of the score-quadratic roots avoids lower-tail cancellation.
                out.lower = Some(if p == 0. { 0. } else { p * p / (scale * upper) });
                out.upper = Some(upper);
                out.critical = Some(z);
                out.plot = Plot::new(normal(), Some(-z), Some(z)).ok();
                return Ok(());
            }
            PropIntervalMethod::ClopperPearson => {
                let k = libm::round(n * p) as u32;
                out.lower = Some(exact_proportion_endpoint(first.n, k, alpha, true)?);
                out.upper = Some(exact_proportion_endpoint(first.n, k, alpha, false)?);
                return Ok(());
            }
            PropIntervalMethod::Wald => {}
        }
    }
    let (point, var, null) = if matches!(req.kind, Kind::PropZ2) {
        let second = summary(req.sample2.as_ref(), true, false)?;
        out.samples.push(second);
        if req.null.is_some_and(|v| v != 0.0) {
            return Err(domain(
                "Two-proportion testing uses equality under the null.",
            ));
        }
        let q = second.mean;
        let m = f64::from(second.n);
        let pooled = (p * n + q * m) / (n + m);
        (
            p - q,
            if req.interval {
                p * (1.0 - p) / n + q * (1.0 - q) / m
            } else {
                pooled * (1.0 - pooled) * (1.0 / n + 1.0 / m)
            },
            0.0,
        )
    } else {
        let null = req.null.unwrap_or(0.5);
        if !req.interval && !(0.0 < null && null < 1.0) {
            return Err(domain(
                "The null proportion must be strictly between zero and one.",
            ));
        }
        let scale = if req.interval { p } else { null };
        (p, scale * (1.0 - scale) / n, null)
    };
    estimate(req, out, normal(), point, libm::sqrt(var), null)
}

fn regression(req: &Request, out: &mut Output) -> Result<()> {
    let x = required(req.x.as_deref())?;
    let y = required(req.y.as_deref())?;
    let (n, weights) = frequencies(x.len(), req.freq.as_deref())?;
    if n <= 2 || x.len() != y.len() {
        return Err(domain("Use paired observations with at least three cases."));
    }
    let (ox, mx_off) = weighted_shifted_mean(x, &weights, n)?;
    let (oy, my_off) = weighted_shifted_mean(y, &weights, n)?;
    let mx = finite(ox + mx_off)?;
    let my = finite(oy + my_off)?;
    let weighted_sum = |f: &dyn Fn(f64, f64) -> f64| {
        sum(x
            .iter()
            .zip(y)
            .zip(&weights)
            .filter(|(_, w)| **w != 0)
            .map(|((&xi, &yi), &w)| f((xi - ox) - mx_off, (yi - oy) - my_off) * f64::from(w)))
    };
    let xx = positive(weighted_sum(&|a, _| a * a)?)?;
    let yy = positive(weighted_sum(&|_, b| b * b)?)?;
    let xy = weighted_sum(&|a, b| a * b)?;
    let slope = xy / xx;
    let df = f64::from(n - 2);
    let residual_sd = libm::sqrt(weighted_sum(&|a, b| (b - slope * a) * (b - slope * a))? / df);
    let r = (xy / libm::sqrt(xx) / libm::sqrt(yy)).clamp(-1.0, 1.0);
    out.regression = Some(Regression {
        a: finite(my - slope * mx)?,
        b: finite(slope)?,
        r,
        r2: r * r,
        residual_sd,
    });
    out.df = Some(df);
    estimate(
        req,
        out,
        Family::StudentT { df },
        slope,
        residual_sd / libm::sqrt(xx),
        req.null.unwrap_or(0.0),
    )
}

/// A common translation preserves residuals, sums of squares and F. Restore
/// the origin only on the interaction plot, whose axes show the input units.
pub fn centered_anova(
    offsets: Vec<f64>,
    restore: impl Fn(f64) -> Option<f64>,
    factor_a: Vec<f64>,
    factor_b: Option<Vec<f64>>,
    welch: bool,
) -> Result<Output> {
    let mut out = run(Request {
        kind: if factor_b.is_some() {
            Kind::Anova2
        } else {
            Kind::Anova1
        },
        values: Some(offsets),
        factor_a: Some(factor_a),
        factor_b,
        welch,
        ..Request::default()
    })?;
    if let Some(interaction) = &mut out.interaction {
        for value in interaction.means.iter_mut().flatten() {
            *value = finite(
                restore(*value).ok_or_else(|| domain("Cannot restore the absolute response."))?,
            )?;
        }
    }
    if let Some(assurance) = &mut out.assurance {
        assurance.arithmetic_tier = "mixed";
    }
    Ok(out)
}

/// The decimal adapter supplies the contrast before rounding to binary64.
/// These procedures depend only on sample moments and replication counts.
#[derive(Clone, Copy, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum MomentKind {
    T1,
    T2,
    Z1,
    Z2,
    F2,
}

pub struct Moments {
    pub n: u32,
    pub mean: f64,
    pub sd: Option<f64>,
}

impl Moments {
    fn as_sample(&self) -> Sample {
        Sample::Summary {
            n: self.n,
            mean: Some(self.mean),
            sd: self.sd,
        }
    }
}

pub struct MomentTest {
    pub kind: MomentKind,
    pub first: Moments,
    pub second: Option<Moments>,
    pub sigma: Option<f64>,
    pub sigma2: Option<f64>,
    pub pooled: bool,
    pub interval: bool,
    pub level: Option<f64>,
    pub alternative: Alternative,
}

/// The test is evaluated relative to its null, or the interval relative to
/// its estimate. No offset is serialized until the caller restores locations.
pub struct RelativeResult(Output);

impl RelativeResult {
    pub fn radius(&self) -> Option<f64> {
        self.0.upper
    }

    pub fn restore(
        mut self,
        estimate: Option<f64>,
        interval: Option<(f64, f64)>,
    ) -> Result<Output> {
        if self.0.estimate.is_some() != estimate.is_some()
            || self.0.upper.is_some() != interval.is_some()
        {
            return Err(domain("Supply the corresponding estimate and bounds."));
        }
        self.0.estimate = estimate.map(finite).transpose()?;
        if let Some((lo, hi)) = interval {
            self.0.lower = Some(finite(lo)?);
            self.0.upper = Some(finite(hi)?);
        }
        if let Some(a) = &mut self.0.assurance {
            a.arithmetic_tier = "mixed";
        }
        Ok(self.0)
    }
}

pub fn centered_moments(test: MomentTest, contrast: f64) -> Result<RelativeResult> {
    let kind = match test.kind {
        MomentKind::T1 => Kind::T1,
        MomentKind::T2 => Kind::T2,
        MomentKind::Z1 => Kind::Z1,
        MomentKind::Z2 => Kind::Z2,
        MomentKind::F2 => Kind::F2,
    };
    if test.second.is_some() != matches!(kind, Kind::Z2 | Kind::T2 | Kind::F2)
        || (test.pooled && !matches!(kind, Kind::T2))
        || (test.level.is_some() && !test.interval)
        || test.sigma.is_some() != matches!(kind, Kind::Z1 | Kind::Z2)
        || test.sigma2.is_some() != matches!(kind, Kind::Z2)
    {
        return Err(domain(
            "Check the samples, pooling and scales for this test.",
        ));
    }
    let req = Request {
        kind,
        sample: Some(test.first.as_sample()),
        sample2: test.second.as_ref().map(Moments::as_sample),
        sigma: test.sigma,
        sigma2: test.sigma2,
        pooled: test.pooled,
        interval: test.interval,
        level: test.level,
        alternative: test.alternative,
        ..Request::default()
    };
    let center = if req.interval { 0.0 } else { finite(contrast)? };
    run_with_contrast(req, Some(center)).map(RelativeResult)
}

pub fn run(req: Request) -> Result<Output> {
    run_with_contrast(req, None)
}

fn run_with_contrast(req: Request, contrast: Option<f64>) -> Result<Output> {
    use Kind::*;
    if req.interval && !matches!(req.kind, Z1 | Z2 | T1 | T2 | PropZ1 | PropZ2) {
        return Err(domain("Choose a mean or proportion interval."));
    }
    if req.welch && !matches!(req.kind, Anova1) {
        return Err(domain("The Welch ANOVA option requires one-way ANOVA."));
    }
    if req.interval_method != PropIntervalMethod::Wald
        && !(matches!(req.kind, PropZ1) && req.interval)
    {
        return Err(domain(
            "A proportion interval method requires a one-proportion interval.",
        ));
    }
    let (procedure, assumption) = match req.kind {
        Z1 | Z2 => ("normal_known_sigma", "Known population SD; normal sampling distribution of the mean."),
        T2 if !req.pooled => ("welch_t", "Independent groups; sample SD uses n - 1 and group variances may differ."),
        T1 | T2 => ("student_t", "Normally distributed observations; sample SD uses n - 1. Pooled samples assume equal variances."),
        PropZ1 if req.interval => match req.interval_method {
            PropIntervalMethod::Wald => ("wald", "Binomial sampling; normal approximation with estimated standard error."),
            PropIntervalMethod::Wilson => ("wilson", "Binomial sampling; two-sided Wilson score inversion without continuity correction."),
            PropIntervalMethod::ClopperPearson => ("clopper_pearson", "Independent Bernoulli trials with constant success probability; equal-tailed exact binomial interval."),
        },
        PropZ1 | PropZ2 => ("proportion_z", "Independent Bernoulli trials and sufficiently large expected counts for the normal approximation."),
        RegT => ("regression_slope_t", "Independent normal errors around a linear mean with constant variance."),
        ChiGof | ChiInd => ("pearson_chi_squared", "Independent counts with sufficiently large expected frequencies."),
        F2 => ("variance_ratio_f", "Independent normal samples; sample variances use n - 1."),
        Anova1 if req.welch => ("welch_anova", "Independent normal samples; group variances may differ. Sample variances use n - 1."),
        Anova1 | Anova2 => ("fixed_effects_anova", "Independent observations with normal, equal-variance errors."),
    };
    let mut out = Output {
        method_metadata: MethodMetadata {
            procedure,
            ..MethodMetadata::default()
        },
        assumptions: vec![assumption],
        assurance: Some(Assurance::new(
            procedure,
            &["Inference depends on the model and sampling design."],
        )),
        ..Output::default()
    };
    if !req.interval {
        out.assumptions
            .push("The p-value is a null-model tail probability, not P(H0 true).");
    }
    match req.kind {
        Z1 | Z2 | T1 | T2 => means(&req, &mut out, contrast)?,
        PropZ1 | PropZ2 => proportions(&req, &mut out)?,
        RegT => regression(&req, &mut out)?,
        ChiGof | ChiInd => categorical::run(&req, &mut out)?,
        F2 => {
            let a = summary(req.sample.as_ref(), false, true)?;
            let b = summary(req.sample2.as_ref(), false, true)?;
            let ratio = if contrast.is_some() {
                if a.n < 2 || b.n < 2 {
                    return Err(domain(
                        "A sample variance requires at least two observations.",
                    ));
                }
                let x = required(a.sd)?;
                let r = x / positive(required(b.sd)?)?;
                if x == 0.0 {
                    0.0
                } else {
                    positive(r * r)?
                }
            } else {
                variance(a)? / positive(variance(b)?)?
            };
            let (df1, df2) = (f64::from(a.n - 1), f64::from(b.n - 1));
            out.samples = vec![a, b];
            out.df = Some(df1);
            out.df2 = Some(df2);
            test(&mut out, Family::F { df1, df2 }, req.alternative, ratio)?;
        }
        Anova1 | Anova2 => anova::run(&req, &mut out)?,
    }
    Ok(out)
}
