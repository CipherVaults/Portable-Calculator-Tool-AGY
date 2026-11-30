//! Bounded numerical analysis and distribution functions on the graph bytecode VM.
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
    Sum {
        expression: String,
        start: i64,
        end: i64,
        #[serde(default)]
        angle_unit: AngleUnit,
    },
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
        Sum {
            expression,
            start,
            end,
            angle_unit,
        } => {
            if start > end
                || end.abs_diff(start) >= 10_000
                || start.unsigned_abs() > (1 << 53)
                || end.unsigned_abs() > (1 << 53)
            {
                return Err(domain(
                    "Use at most 10000 consecutive exactly representable integers.",
                ));
            }
            let p = compile(&expression, angle_unit)?;
            let mut acc = SumAccumulator::default();
            for k in start..=end {
                acc.add(finite(p.eval(k as f64))?);
            }
            finite(acc.value())?
        }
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

#[derive(Clone, Copy)]
struct Panel {
    a: f64,
    b: f64,
    fa: f64,
    fm: f64,
    fb: f64,
}
impl Panel {
    fn estimate(self) -> f64 {
        (self.b - self.a) / 6.0 * (self.fa + 4.0 * self.fm + self.fb)
    }

    fn refine(
        self,
        eval: &impl Fn(f64) -> f64,
        tolerance: f64,
        depth: u8,
        budget: &mut usize,
    ) -> Result<f64> {
        if *budget < 2 {
            return Err(domain(
                "Integration did not converge within the evaluation budget.",
            ));
        }
        *budget -= 2;
        let mid = self.a + (self.b - self.a) * 0.5;
        let l = Panel {
            a: self.a,
            b: mid,
            fa: self.fa,
            fm: finite(eval(self.a + (mid - self.a) * 0.5))?,
            fb: self.fm,
        };
        let r = Panel {
            a: mid,
            b: self.b,
            fa: self.fm,
            fm: finite(eval(mid + (self.b - mid) * 0.5))?,
            fb: self.fb,
        };
        let coarse = self.estimate();
        let fine = finite(l.estimate() + r.estimate())?;
        let delta = fine - coarse;
        if delta.abs() <= 15.0 * tolerance {
            return finite(fine + delta / 15.0);
        }
        if depth == 0 {
            return Err(domain("Integration did not converge on this interval."));
        }
        finite(
            l.refine(eval, tolerance * 0.5, depth - 1, budget)?
                + r.refine(eval, tolerance * 0.5, depth - 1, budget)?,
        )
    }
}

pub fn integral(p: &CompiledProgram, a: f64, b: f64) -> Result<f64> {
    integrate(&|x| p.eval(x), a, b)
}

pub(crate) fn integrate(eval: &impl Fn(f64) -> f64, a: f64, b: f64) -> Result<f64> {
    if a == b {
        return Ok(0.0);
    }
    let step = finite(b - a)? / 16.0;
    let mut budget = 16_384;
    let mut acc = SumAccumulator::default();
    let mut left = a;
    let mut fa = finite(eval(a))?;
    for i in 1..=16 {
        let right = if i == 16 { b } else { a + f64::from(i) * step };
        let fb = finite(eval(right))?;
        let panel = Panel {
            a: left,
            b: right,
            fa,
            fb,
            fm: finite(eval(left + (right - left) * 0.5))?,
        };
        let tolerance = 1e-11 * (1.0 / 16.0 + panel.estimate().abs());
        acc.add(panel.refine(eval, tolerance, 20, &mut budget)?);
        left = right;
        fa = fb;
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
    Summary { values: Vec<f64> },
    NormalPdf { x: f64, mean: f64, sigma: f64 },
    NormalCdf { x: f64, mean: f64, sigma: f64 },
    BinomialPmf { n: u32, k: i32, p: f64 },
    BinomialCdf { n: u32, k: i32, p: f64 },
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
