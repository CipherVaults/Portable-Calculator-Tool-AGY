// Copyright 2026 Ahmed Emara
// SPDX-License-Identifier: Apache-2.0

//! Seeded Monte Carlo check for the science engine (lane V4-09).
//!
//! This is the independent, binary64 cross-check of a first-order uncertainty
//! result: draw the inputs from normal distributions (correlated through an
//! LDL^T factor of the correlation matrix, singular matrices included), push each
//! draw through the model, and report the mean and spread of the results.
//!
//! - Deterministic: xoshiro256** seeded by SplitMix64, Box-Muller with libm, so the
//!   same seed gives the same numbers on every platform.
//! - Bounded: default 50 000 draws, at most 1 000 000; larger requests are refused,
//!   never truncated.
//! - Cancellable: the progress callback is asked every 4096 draws.
//! - Honest: results are labelled `binary64` estimates with their standard error;
//!   they are never presented as exact.

#![forbid(unsafe_code)]

pub mod rng;

use rng::Rng;
use science_core::jet::Func;
use science_core::model::Step;
use science_core::rational::Rat;
use science_core::uncertainty::{prepare, Prepared, PropagateRequest};
use science_core::ScienceError;
use serde::Serialize;

pub const DEFAULT_SAMPLES: u64 = 50_000;
pub const MIN_SAMPLES: u64 = 1_000;
pub const MAX_SAMPLES: u64 = 1_000_000;
/// How often (in draws) the progress callback is asked whether to go on.
pub const PROGRESS_EVERY: u64 = 4096;

/// The generator and transform, with a version that changes whenever the numbers would.
pub const RNG_ID: &str = "xoshiro256** 1.0, seeded by 4 SplitMix64 outputs; Box-Muller normals via libm; pct-science-mc v1";
/// What happens to a draw where the model is undefined.
pub const INVALID_DRAW_POLICY: &str = "excluded_from_statistics_and_counted_in_failed_draws";

/// One input's sampling distribution, in coherent SI units.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McInput {
    pub name: String,
    pub distribution: &'static str,
    pub mean: String,
    pub standard_deviation: String,
    pub unit: String,
}

/// A simple stability check: the two halves of the draws should agree.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Convergence {
    pub method: &'static str,
    pub first_half_mean: String,
    pub second_half_mean: String,
    /// `(mean_2 - mean_1) / (2 sd / sqrt(n))`; |z| <= 3 is expected for a stable estimate.
    pub half_difference_z: String,
    /// `stable` (|z| <= 3) or `halves_disagree`.
    pub verdict: &'static str,
}

/// The Monte Carlo block of an uncertainty result.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McSummary {
    pub method: &'static str,
    pub rng: &'static str,
    pub samples: u64,
    pub seed: String,
    pub inputs: Vec<McInput>,
    /// `independent` or `correlation_matrix` (then `correlation` holds it).
    pub dependence: &'static str,
    pub correlation: Option<Vec<Vec<String>>>,
    pub invalid_draw_policy: &'static str,
    /// Draws whose model value was undefined or not finite (for example ln of a negative draw).
    pub failed_draws: u64,
    pub mean: String,
    pub variance: String,
    pub standard_deviation: String,
    /// Standard error of the mean, `sd / sqrt(n)`.
    pub standard_error: String,
    pub unit: String,
    pub convergence: Convergence,
    /// Always null: no coverage interval is computed or claimed.
    pub coverage_interval: Option<String>,
    /// Always false: a Monte Carlo result is a statistical estimate.
    pub exact: bool,
    /// `binary64`: the sampling arithmetic, separate from the statistical standard error
    /// above and from the measurement uncertainty being estimated.
    pub arithmetic_tier: &'static str,
    pub unit_table: science_core::units::UnitTableRef,
    pub warnings: Vec<&'static str>,
}

/// Raw binary64 estimates, for tests and callers that format their own output.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Estimate {
    pub n: u64,
    pub failed: u64,
    pub mean: f64,
    pub variance: f64,
    /// Mean of the valid draws among the first and the second half of the draws.
    pub half_means: (f64, f64),
}

#[derive(Clone, Copy, Default)]
struct Welford {
    n: u64,
    mean: f64,
    m2: f64,
}

impl Welford {
    fn push(&mut self, y: f64) {
        self.n += 1;
        let delta = y - self.mean;
        self.mean += delta / self.n as f64;
        self.m2 += delta * (y - self.mean);
    }
}

/// Parse a decimal seed of 1 to 20 digits within `u64`.
pub fn parse_seed(s: &str) -> Result<u64, ScienceError> {
    if s.is_empty() || s.len() > 20 || !s.bytes().all(|c| c.is_ascii_digit()) {
        return Err(ScienceError::new(
            "invalid_input",
            "monteCarlo.seed",
            "The seed must be a whole number of 1 to 20 digits.",
        ));
    }
    s.parse::<u64>().map_err(|_| {
        ScienceError::new(
            "invalid_input",
            "monteCarlo.seed",
            "The seed must be at most 18446744073709551615.",
        )
    })
}

fn check_samples(n: u64) -> Result<(), ScienceError> {
    if !(MIN_SAMPLES..=MAX_SAMPLES).contains(&n) {
        return Err(ScienceError::new(
            "invalid_input",
            "monteCarlo.samples",
            format!("Monte Carlo needs between {MIN_SAMPLES} and {MAX_SAMPLES} draws."),
        )
        .with_limit(MAX_SAMPLES));
    }
    Ok(())
}

fn to_f64(r: &Rat, field: &str) -> Result<f64, ScienceError> {
    let d = r.to_dec().map_err(|e| ScienceError::from_num(&e, field))?;
    d.to_canonical_string()
        .parse::<f64>()
        .ok()
        .filter(|x| x.is_finite())
        .ok_or_else(|| {
            ScienceError::new("overflow", field, "A value is outside the binary64 range.")
        })
}

/// A model compiled for fast binary64 evaluation.
#[derive(Clone, Debug, PartialEq)]
enum Op {
    Num(f64),
    Var(usize),
    Neg,
    Add,
    Sub,
    Mul,
    Div,
    PowInt(i64),
    PowConst(f64),
    Pow,
    Call(Func),
}

fn compile(steps: &[Step]) -> Result<Vec<Op>, ScienceError> {
    steps
        .iter()
        .map(|s| {
            Ok(match s {
                Step::Num(r) => Op::Num(to_f64(r, "model")?),
                Step::Pi => Op::Num(core::f64::consts::PI),
                Step::E => Op::Num(core::f64::consts::E),
                Step::Var(i) => Op::Var(*i),
                Step::Neg => Op::Neg,
                Step::Add => Op::Add,
                Step::Sub => Op::Sub,
                Step::Mul => Op::Mul,
                Step::Div => Op::Div,
                Step::PowInt(n) => Op::PowInt(*n),
                Step::PowConst(r) => Op::PowConst(to_f64(r, "model")?),
                Step::Pow => Op::Pow,
                Step::Call(f) => Op::Call(*f),
            })
        })
        .collect()
}

fn call(f: Func, x: f64) -> f64 {
    match f {
        Func::Sqrt => libm::sqrt(x),
        Func::Exp => libm::exp(x),
        Func::Ln => {
            if x > 0.0 {
                libm::log(x)
            } else {
                f64::NAN
            }
        }
        Func::Log10 => {
            if x > 0.0 {
                libm::log10(x)
            } else {
                f64::NAN
            }
        }
        Func::Sin => libm::sin(x),
        Func::Cos => libm::cos(x),
        Func::Tan => libm::tan(x),
        Func::Asin => libm::asin(x),
        Func::Acos => libm::acos(x),
        Func::Atan => libm::atan(x),
        Func::Sinh => libm::sinh(x),
        Func::Cosh => libm::cosh(x),
        Func::Tanh => libm::tanh(x),
        Func::Abs => libm::fabs(x),
    }
}

/// Evaluate; NaN or infinity marks an undefined draw.
fn eval(ops: &[Op], x: &[f64], stack: &mut Vec<f64>) -> f64 {
    stack.clear();
    for op in ops {
        let v = match op {
            Op::Num(c) => *c,
            Op::Var(i) => x.get(*i).copied().unwrap_or(f64::NAN),
            Op::Neg | Op::PowInt(_) | Op::PowConst(_) | Op::Call(_) => {
                let a = stack.pop().unwrap_or(f64::NAN);
                match op {
                    Op::Neg => -a,
                    Op::PowInt(n) => {
                        if *n == 0 && a == 0.0 {
                            f64::NAN
                        } else {
                            libm::pow(a, *n as f64)
                        }
                    }
                    Op::PowConst(r) => {
                        if a < 0.0 {
                            f64::NAN
                        } else {
                            libm::pow(a, *r)
                        }
                    }
                    Op::Call(f) => call(*f, a),
                    _ => f64::NAN,
                }
            }
            Op::Add | Op::Sub | Op::Mul | Op::Div | Op::Pow => {
                let b = stack.pop().unwrap_or(f64::NAN);
                let a = stack.pop().unwrap_or(f64::NAN);
                match op {
                    Op::Add => a + b,
                    Op::Sub => a - b,
                    Op::Mul => a * b,
                    Op::Div => {
                        if b == 0.0 {
                            f64::NAN
                        } else {
                            a / b
                        }
                    }
                    Op::Pow => {
                        if a > 0.0 {
                            libm::pow(a, b)
                        } else {
                            f64::NAN
                        }
                    }
                    _ => f64::NAN,
                }
            }
        };
        stack.push(v);
    }
    stack.pop().unwrap_or(f64::NAN)
}

/// Lower-triangular `A` with `A A^T = R` from LDL^T, keeping zero pivots (singular PSD).
/// `R` passed the exact semidefinite check, so a tiny negative pivot is rounding and is set to 0.
fn factor(r: &[Vec<f64>]) -> Vec<Vec<f64>> {
    let n = r.len();
    let get = |m: &[Vec<f64>], i: usize, j: usize| {
        m.get(i).and_then(|row| row.get(j)).copied().unwrap_or(0.0)
    };
    let mut l = vec![vec![0.0f64; n]; n];
    let mut d = vec![0.0f64; n];
    for k in 0..n {
        let mut dk = get(r, k, k);
        for j in 0..k {
            dk -= get(&l, k, j) * get(&l, k, j) * d.get(j).copied().unwrap_or(0.0);
        }
        let tiny = 1e-12;
        if dk <= tiny {
            dk = 0.0;
        }
        if let Some(slot) = d.get_mut(k) {
            *slot = dk;
        }
        if let Some(row) = l.get_mut(k) {
            if let Some(slot) = row.get_mut(k) {
                *slot = 1.0;
            }
        }
        if dk == 0.0 {
            continue;
        }
        for i in k + 1..n {
            let mut s = get(r, i, k);
            for j in 0..k {
                s -= get(&l, i, j) * get(&l, k, j) * d.get(j).copied().unwrap_or(0.0);
            }
            if let Some(slot) = l.get_mut(i).and_then(|row| row.get_mut(k)) {
                *slot = s / dk;
            }
        }
    }
    // A = L sqrt(D)
    for row in &mut l {
        for (j, v) in row.iter_mut().enumerate() {
            *v *= libm::sqrt(d.get(j).copied().unwrap_or(0.0));
        }
    }
    l
}

/// Run on validated inputs. `progress(done, total)` returning false cancels.
pub fn estimate(
    p: &Prepared,
    samples: u64,
    seed: u64,
    progress: &mut dyn FnMut(u64, u64) -> bool,
) -> Result<Estimate, ScienceError> {
    check_samples(samples)?;
    let ops = compile(&p.model.program()?)?;
    let n = p.values.len();
    let mu: Vec<f64> = p
        .values
        .iter()
        .map(|v| to_f64(v, "inputs"))
        .collect::<Result<_, _>>()?;
    let u: Vec<f64> = p
        .uncertainties
        .iter()
        .map(|v| to_f64(v, "inputs"))
        .collect::<Result<_, _>>()?;
    let a = match &p.correlation {
        None => None,
        Some(r) => {
            let rf: Vec<Vec<f64>> = r
                .iter()
                .map(|row| {
                    row.iter()
                        .map(|v| to_f64(v, "correlation"))
                        .collect::<Result<_, _>>()
                })
                .collect::<Result<_, _>>()?;
            Some(factor(&rf))
        }
    };
    let mut rng = Rng::from_seed(seed);
    let mut z = vec![0.0f64; n];
    let mut x = vec![0.0f64; n];
    let mut stack = Vec::with_capacity(ops.len());
    let mut failed = 0u64;
    let (mut all, mut halves) = (Welford::default(), [Welford::default(); 2]);
    let half = samples / 2;
    for draw in 0..samples {
        if draw % PROGRESS_EVERY == 0 && draw > 0 && !progress(draw, samples) {
            return Err(ScienceError::new(
                "cancelled",
                "",
                "The Monte Carlo check was cancelled; no partial result is kept.",
            ));
        }
        for zi in z.iter_mut() {
            *zi = rng.normal();
        }
        for (i, xi) in x.iter_mut().enumerate() {
            let shock = match &a {
                None => z.get(i).copied().unwrap_or(0.0),
                Some(a) => a
                    .get(i)
                    .map(|row| {
                        row.iter()
                            .zip(&z)
                            .take(i + 1)
                            .map(|(aij, zj)| aij * zj)
                            .sum()
                    })
                    .unwrap_or(0.0),
            };
            *xi = mu.get(i).copied().unwrap_or(0.0) + u.get(i).copied().unwrap_or(0.0) * shock;
        }
        let y = eval(&ops, &x, &mut stack);
        if !y.is_finite() {
            failed += 1;
            continue;
        }
        all.push(y);
        if let Some(h) = halves.get_mut(usize::from(draw >= half)) {
            h.push(y);
        }
    }
    progress(samples, samples);
    if all.n < 2 || halves.iter().any(|h| h.n == 0) {
        return Err(ScienceError::new(
            "domain_error",
            "model",
            "The model is undefined for almost every draw.",
        ));
    }
    let [h1, h2] = halves;
    Ok(Estimate {
        n: all.n,
        failed,
        mean: all.mean,
        variance: all.m2 / (all.n - 1) as f64,
        half_means: (h1.mean, h2.mean),
    })
}

fn exact_str(r: &Rat, field: &str) -> Result<String, ScienceError> {
    r.to_dec()
        .map(|d| d.to_canonical_string())
        .map_err(|e| ScienceError::from_num(&e, field))
}

fn show(x: f64, field: &str) -> Result<String, ScienceError> {
    if !x.is_finite() {
        return Err(ScienceError::new(
            "overflow",
            field,
            "The Monte Carlo estimate is not finite.",
        ));
    }
    Ok(format!("{x}"))
}

/// Validate the request, run the check and format it for the result.
pub fn run(
    req: &PropagateRequest,
    samples: Option<u64>,
    seed: &str,
    progress: &mut dyn FnMut(u64, u64) -> bool,
) -> Result<McSummary, ScienceError> {
    let seed_v = parse_seed(seed)?;
    let samples = samples.unwrap_or(DEFAULT_SAMPLES);
    check_samples(samples)?;
    let p = prepare(req)?;
    let e = estimate(&p, samples, seed_v, progress)?;
    let sd = libm::sqrt(e.variance);
    let z = if sd > 0.0 {
        (e.half_means.1 - e.half_means.0) / (2.0 * sd / libm::sqrt(e.n as f64))
    } else {
        0.0
    };
    let stable = z.abs() <= 3.0;
    let mut warnings = vec!["coverage_interval_not_computed"];
    if e.failed > 0 {
        warnings.push("invalid_draws_excluded");
    }
    if !stable {
        warnings.push("monte_carlo_halves_disagree");
    }
    let inputs = req
        .inputs
        .iter()
        .zip(p.values.iter().zip(&p.uncertainties).zip(&p.in_tys))
        .map(|(inp, ((v, u), ty))| {
            Ok(McInput {
                name: inp.name.clone(),
                distribution: "normal",
                mean: exact_str(v, "monteCarlo.inputs")?,
                standard_deviation: exact_str(u, "monteCarlo.inputs")?,
                unit: science_core::units::UnitSpec::coherent(ty.dim, ty.temp).symbol,
            })
        })
        .collect::<Result<Vec<_>, ScienceError>>()?;
    let correlation = match &p.correlation {
        None => None,
        Some(r) => Some(
            r.iter()
                .map(|row| {
                    row.iter()
                        .map(|x| exact_str(x, "monteCarlo.correlation"))
                        .collect::<Result<Vec<_>, _>>()
                })
                .collect::<Result<Vec<_>, _>>()?,
        ),
    };
    Ok(McSummary {
        method: "monte_carlo_propagation_normal_inputs",
        rng: RNG_ID,
        samples,
        seed: seed_v.to_string(),
        inputs,
        dependence: if correlation.is_some() {
            "correlation_matrix"
        } else {
            "independent"
        },
        correlation,
        invalid_draw_policy: INVALID_DRAW_POLICY,
        failed_draws: e.failed,
        mean: show(e.mean, "monteCarlo.mean")?,
        variance: show(e.variance, "monteCarlo.variance")?,
        standard_deviation: show(sd, "monteCarlo.standardDeviation")?,
        standard_error: show(sd / libm::sqrt(e.n as f64), "monteCarlo.standardError")?,
        unit: science_core::units::UnitSpec::coherent(p.out_ty.dim, p.out_ty.temp).symbol,
        convergence: Convergence {
            method: "compare_halves",
            first_half_mean: show(e.half_means.0, "monteCarlo.convergence")?,
            second_half_mean: show(e.half_means.1, "monteCarlo.convergence")?,
            half_difference_z: show(z, "monteCarlo.convergence")?,
            verdict: if stable { "stable" } else { "halves_disagree" },
        },
        coverage_interval: None,
        exact: false,
        arithmetic_tier: "binary64",
        unit_table: science_core::units::table_ref(),
        warnings,
    })
}
