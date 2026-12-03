//! Bounded numerical analysis and distribution functions on the graph bytecode VM.
pub mod distribution;
pub mod inequality;
pub mod regression;
use crate::{compile, AngleUnit, CompiledProgram, GraphError};
use serde::{Deserialize, Serialize};

type Result<T> = core::result::Result<T, GraphError>;
pub(crate) fn domain(message: &str) -> GraphError {
    GraphError::new("domain_error", None, message, None)
}

fn finite(value: f64) -> Result<f64> {
    if value.is_finite() {
        Ok(if value == 0.0 { 0.0 } else { value })
    } else {
        Err(domain("The result is outside the finite real domain."))
    }
}

#[derive(Serialize)]
pub struct Number {
    pub value: f64,
}

#[derive(Deserialize)]
#[serde(
    tag = "action",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum CalculusRequest {
    Derivative {
        expression: String,
        x0: f64,
        #[serde(default)]
        angle_unit: AngleUnit,
    },
    Integral {
        expression: String,
        a: f64,
        b: f64,
        #[serde(default)]
        angle_unit: AngleUnit,
    },
    Sum(Series),
    Product(Series),
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Series {
    expression: String,
    start: i64,
    end: i64,
    #[serde(default)]
    angle_unit: AngleUnit,
}

impl Series {
    fn terms(&self) -> Result<impl Iterator<Item = Result<f64>>> {
        if self.end.saturating_sub(self.start) >= 10_000
            || self.start.unsigned_abs() > (1 << 53)
            || self.end.unsigned_abs() > (1 << 53)
        {
            return Err(domain(
                "Use at most 10000 consecutive exactly representable integers.",
            ));
        }
        let p = compile(&self.expression, self.angle_unit)?;
        Ok((self.start..=self.end).map(move |k| finite(p.eval(k as f64))))
    }
}

pub fn calculus(req: CalculusRequest) -> Result<Number> {
    use CalculusRequest::*;
    let value = match req {
        Derivative {
            expression,
            x0,
            angle_unit,
        } => derivative(&compile(&expression, angle_unit)?, x0)?,
        Integral {
            expression,
            a,
            b,
            angle_unit,
        } => integral(&compile(&expression, angle_unit)?, a, b)?,
        Sum(series) => {
            let mut acc = SumAccumulator::default();
            for term in series.terms()? {
                acc.add(term?);
            }
            finite(acc.value())?
        }
        Product(series) => series.terms()?.try_fold(1.0, |v, term| finite(v * term?))?,
    };
    Ok(Number { value })
}

/// Compensated summation keeps small terms when positive and negative terms cancel.
#[derive(Default)]
struct SumAccumulator {
    sum: f64,
    correction: f64,
}
impl SumAccumulator {
    fn add(&mut self, v: f64) {
        let t = self.sum + v;
        self.correction += if self.sum.abs() >= v.abs() {
            (self.sum - t) + v
        } else {
            (v - t) + self.sum
        };
        self.sum = t;
    }
    fn value(&self) -> f64 {
        self.sum + self.correction
    }
}

pub fn derivative(p: &CompiledProgram, x: f64) -> Result<f64> {
    finite(p.eval(x))?;
    // Four-point central stencil. Choose the best pair of successive refinements,
    // and reject a jump/cusp when the one-sided slopes fail to agree.
    let mut h = 0.001 * x.abs().max(1.0);
    let center = p.eval(x);
    let mut best = None;
    let mut prev = None;
    let mut best_error = f64::INFINITY;
    for _ in 0..12 {
        let (left, right) = (p.eval(x - h), p.eval(x + h));
        let (far_left, far_right) = (p.eval(x - 2.0 * h), p.eval(x + 2.0 * h));
        let derivative = ((far_left - far_right) + 8.0 * (right - left)) / (12.0 * h);
        // Compare second-order one-sided slopes. First-order slopes disagree
        // by O(h) even at the smooth vertex of a sharply curved parabola.
        let right_slope = (4.0 * (right - center) - (far_right - center)) / (2.0 * h);
        let left_slope = (4.0 * (center - left) - (center - far_left)) / (2.0 * h);
        let jump = (right_slope - left_slope).abs();
        let threshold = 1e-4 * (1.0 + derivative.abs()) + 32.0 * f64::EPSILON * center.abs() / h;
        if let Some(last) = prev {
            let error: f64 = derivative - last;
            if jump <= threshold && error.abs() <= best_error {
                best = Some(derivative);
                best_error = error.abs();
            }
        }
        prev = Some(derivative);
        h *= 0.5;
    }
    best.ok_or_else(|| domain("The derivative is undefined at this point."))
        .and_then(finite)
}

// The embedded Gauss (7-point) and Kronrod (15-point) formulas share seven
// abscissae. Their difference estimates local error without forcing smooth,
// oscillatory functions to meet the lower order of Simpson's rule.
const QUADRATURE: [(f64, f64, f64); 7] = [
    (0.991_455_371_120_812_6, 0.022_935_322_010_529_225, 0.0),
    (
        0.949_107_912_342_758_5,
        0.063_092_092_629_978_55,
        0.129_484_966_168_869_7,
    ),
    (0.864_864_423_359_769_1, 0.104_790_010_322_250_18, 0.0),
    (
        0.741_531_185_599_394_5,
        0.140_653_259_715_525_92,
        0.279_705_391_489_276_64,
    ),
    (0.586_087_235_467_691_1, 0.169_004_726_639_267_9, 0.0),
    (
        0.405_845_151_377_397_2,
        0.190_350_578_064_785_42,
        0.381_830_050_505_118_9,
    ),
    (0.207_784_955_007_898_48, 0.204_432_940_075_298_89, 0.0),
];

fn integrate_panel(
    eval: &impl Fn(f64) -> f64,
    a: f64,
    b: f64,
    absolute_error: f64,
    depth: u8,
    budget: &mut usize,
) -> Result<f64> {
    if *budget < 15 {
        return Err(domain(
            "Integration did not converge within the evaluation budget.",
        ));
    }
    *budget -= 15;
    let half = (b - a) * 0.5;
    let mid = a + half;
    let center = finite(eval(mid))?;
    let mut gauss = 0.417_959_183_673_469_4 * center;
    let mut kronrod = 0.209_482_141_084_727_82 * center;
    for (node, kw, gw) in QUADRATURE {
        let pair = finite(eval(mid - half * node))? + finite(eval(mid + half * node))?;
        gauss += gw * pair;
        kronrod += kw * pair;
    }
    let estimate = finite(kronrod * half)?;
    if ((kronrod - gauss) * half).abs() <= absolute_error + 1e-11 * estimate.abs() {
        return Ok(estimate);
    }
    if depth == 0 || mid == a || mid == b {
        return Err(domain("Integration did not converge on this interval."));
    }
    let local_error = absolute_error * 0.5;
    finite(
        integrate_panel(eval, a, mid, local_error, depth - 1, budget)?
            + integrate_panel(eval, mid, b, local_error, depth - 1, budget)?,
    )
}

pub fn integral(p: &CompiledProgram, a: f64, b: f64) -> Result<f64> {
    integrate(&|x| p.eval(x), a, b)
}

pub(crate) fn integrate(eval: &impl Fn(f64) -> f64, a: f64, b: f64) -> Result<f64> {
    if a == b {
        return Ok(0.0);
    }
    let step = finite(b - a)? / 16.0;
    // Ordinary integrals require defined endpoints. Preserve explicit checks
    // at the partition boundaries, which the open quadrature does not sample.
    finite(eval(a))?;
    let mut budget = 16_384 - 17;
    let mut acc = SumAccumulator::default();
    let mut left = a;
    for i in 1..=16 {
        let right = if i == 16 { b } else { a + f64::from(i) * step };
        finite(eval(right))?;
        acc.add(integrate_panel(
            eval,
            left,
            right,
            1e-11 / 16.0,
            20,
            &mut budget,
        )?);
        left = right;
    }
    finite(acc.value())
}

pub fn root(expression: &str, x0: f64, unit: AngleUnit) -> Result<Number> {
    let p = compile(expression, unit)?;
    let mut x = x0;
    for _ in 0..96 {
        let y = finite(p.eval(x))?;
        if y == 0.0 {
            return Ok(Number { value: x });
        }
        let h = 1e-6 * x.abs().max(1.0);
        let slope = (p.eval(x + h) - p.eval(x - h)) / (2.0 * h);
        if !slope.is_finite() || slope == 0.0 {
            break;
        }
        let delta = y / slope;
        let next = finite(x - delta)?;
        let residual = finite(p.eval(next))?;
        if delta.abs() <= 1e-12 * (1.0 + next.abs()) && residual.abs() <= 1e-11 {
            return Ok(Number { value: next });
        }
        x = next;
    }
    Err(domain("No convergent root near this starting value."))
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "camelCase", deny_unknown_fields)]
pub enum StatsRequest {
    Distribution {
        family: distribution::Family,
        query: distribution::Query,
    },
    Regression {
        model: regression::Model,
        x: Vec<f64>,
        y: Vec<f64>,
        #[serde(default, rename = "forecastAt")]
        forecast_at: Option<f64>,
    },
    Paired {
        x: Vec<f64>,
        y: Vec<f64>,
    },
    Summary {
        values: Vec<f64>,
    },
    NormalPdf {
        x: f64,
        mean: f64,
        sigma: f64,
    },
    NormalCdf {
        x: f64,
        mean: f64,
        sigma: f64,
    },
    BinomialPmf {
        n: u32,
        k: i32,
        p: f64,
    },
    BinomialCdf {
        n: u32,
        k: i32,
        p: f64,
    },
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Summary {
    n: usize,
    mean: f64,
    sum: f64,
    sum_squares: f64,
    population_std: f64,
    sample_std: Option<f64>,
    min: f64,
    q1: f64,
    median: f64,
    q3: f64,
    max: f64,
}
#[derive(Serialize)]
#[serde(untagged)]
pub enum Stats {
    Probability(distribution::Probability),
    Regression(regression::Fit),
    Paired(Box<regression::Paired>),
    Summary(Summary),
    Distribution(Number),
}

fn median(sorted: &[f64]) -> f64 {
    let mid = sorted.len() / 2;
    if sorted.len().is_multiple_of(2) {
        sorted[mid - 1] * 0.5 + sorted[mid] * 0.5
    } else {
        sorted[mid]
    }
}

fn summary(mut values: Vec<f64>) -> Result<Summary> {
    let n = values.len();
    if n == 0 || n > 4096 {
        return Err(domain("Supply between 1 and 4096 observations."));
    }
    values.sort_by(f64::total_cmp);
    let mut sum = SumAccumulator::default();
    let mut squares = SumAccumulator::default();
    for &v in &values {
        sum.add(v);
        squares.add(v * v);
    }
    let sum = finite(sum.value())?;
    let sum_squares = finite(squares.value())?;
    let mean = sum / n as f64;
    let mut variance = SumAccumulator::default();
    for v in &values {
        let d = v - mean;
        variance.add(d * d);
    }
    let ss = finite(variance.value())?;
    // Exclusive median-of-halves convention, including endpoints for singleton sets.
    let (q1, q3) = if n == 1 {
        (values[0], values[0])
    } else {
        (median(&values[..n / 2]), median(&values[n.div_ceil(2)..]))
    };
    Ok(Summary {
        n,
        mean,
        sum,
        sum_squares,
        population_std: libm::sqrt(ss / n as f64),
        sample_std: (n > 1).then(|| libm::sqrt(ss / (n - 1) as f64)),
        min: values[0],
        q1,
        median: median(&values),
        q3,
        max: values[n - 1],
    })
}

fn binomial(n: u32, k: i32, p: f64, cumulative: bool) -> Result<f64> {
    if n > 10_000 || !(0.0..=1.0).contains(&p) {
        return Err(domain(
            "Use n <= 10000 and a probability between zero and one.",
        ));
    }
    if k < 0 {
        return Ok(0.0);
    }
    let k = k as u32;
    if k > n {
        return Ok(if cumulative { 1.0 } else { 0.0 });
    }
    if p == 0.0 {
        return Ok(if cumulative || k == 0 { 1.0 } else { 0.0 });
    }
    if p == 1.0 {
        return Ok(if k == n { 1.0 } else { 0.0 });
    }
    // Begin at the mode with relative mass one. Both recurrences run downhill,
    // avoiding overflow in binomial coefficients and underflow at an endpoint.
    let mode = libm::floor(f64::from(n + 1) * p) as u32;
    let mut total = SumAccumulator::default();
    let mut selected = SumAccumulator::default();
    let mut collect = |i, weight| {
        total.add(weight);
        if i == k || (cumulative && i < k) {
            selected.add(weight);
        }
    };
    collect(mode, 1.0);
    let odds = p / (1.0 - p);
    let mut weight = 1.0;
    for i in mode..n {
        weight *= f64::from(n - i) / f64::from(i + 1) * odds;
        collect(i + 1, weight);
    }
    weight = 1.0;
    for i in (1..=mode).rev() {
        weight *= f64::from(i) / f64::from(n - i + 1) / odds;
        collect(i - 1, weight);
    }
    finite(selected.value() / total.value())
}

pub fn stats(req: StatsRequest) -> Result<Stats> {
    use StatsRequest::*;
    let value = match req {
        Distribution { family, query } => {
            return Ok(Stats::Probability(distribution::evaluate(family, query)?))
        }
        Regression {
            model,
            x,
            y,
            forecast_at,
        } => {
            return Ok(Stats::Regression(regression::fit(
                model,
                x,
                y,
                forecast_at,
            )?))
        }
        Paired { x, y } => return Ok(Stats::Paired(Box::new(regression::paired(x, y)?))),
        Summary { values } => return Ok(Stats::Summary(summary(values)?)),
        NormalPdf { x, mean, sigma } | NormalCdf { x, mean, sigma } => {
            if sigma <= 0.0 {
                return Err(domain("Normal standard deviation must be positive."));
            }
            let z = (x - mean) / sigma;
            if matches!(req, NormalCdf { .. }) {
                0.5 * libm::erfc(-z * core::f64::consts::FRAC_1_SQRT_2)
            } else {
                libm::exp(-0.5 * z * z) / libm::sqrt(core::f64::consts::TAU) / sigma
            }
        }
        BinomialPmf { n, k, p } | BinomialCdf { n, k, p } => {
            binomial(n, k, p, matches!(req, BinomialCdf { .. }))?
        }
    };
    Ok(Stats::Distribution(Number {
        value: finite(value)?,
    }))
}
