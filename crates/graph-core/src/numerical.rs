//! Bounded numerical analysis and distribution functions on the graph bytecode VM.
pub mod charts;
mod discrete_quantile;
pub mod distribution;
pub mod inequality;
pub mod inference;
pub mod models;
mod normal_tail;
mod quadrature;
use quadrature::Miss;
pub mod regression;
mod scaled_probability;
mod student_cutoff;
mod student_tail;
pub mod typed_decimal;
mod weighted_product;
use crate::compiler::Landmarks;
use crate::{compile, AngleUnit, CompiledProgram, GraphError};
use serde::{Deserialize, Serialize};
use typed_decimal::TypedValues;
use weighted_product::WeightedProducts;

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
#[serde(rename_all = "camelCase")]
pub struct Number {
    pub value: f64,
    #[serde(flatten)]
    pub assurance: crate::assurance::Assurance,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub evaluations: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub status: Option<&'static str>,
}

impl Number {
    pub(crate) fn binary64(value: f64, method: &'static str) -> Self {
        Self {
            value,
            assurance: crate::assurance::Assurance::new(
                method,
                &["Finite-precision numerical evaluation."],
            ),
            evaluations: None,
            status: None,
        }
    }
}

#[derive(Deserialize)]
#[serde(
    tag = "action",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum CalculusRequest {
    SecondDerivative {
        expression: String,
        x0: f64,
        #[serde(default)]
        angle_unit: AngleUnit,
    },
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
        #[serde(default)]
        tolerance: Option<f64>,
        #[serde(default)]
        breakpoints: Option<Vec<f64>>,
    },
    ImproperIntegral {
        expression: String,
        a: f64,
        b: f64,
        #[serde(default)]
        angle_unit: AngleUnit,
        #[serde(default)]
        tolerance: Option<f64>,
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
    let (value, method) = match req {
        SecondDerivative {
            expression,
            x0,
            angle_unit,
        } => (
            second_derivative(&compile(&expression, angle_unit)?, x0)?,
            "automaticDifferentiationStencil",
        ),
        Derivative {
            expression,
            x0,
            angle_unit,
        } => {
            let p = compile(&expression, angle_unit)?;
            let eval = p.classify_derivative(x0);
            let val = derivative_from_eval(eval)?;
            let m = match eval.method {
                crate::compiler::DerivativeMethod::Automatic => "automaticDifferentiation",
                crate::compiler::DerivativeMethod::FiniteDifference => "finiteDifference",
            };
            (val, m)
        }
        Integral {
            expression,
            a,
            b,
            angle_unit,
            tolerance,
            breakpoints,
        } => {
            let p = compile(&expression, angle_unit)?;
            let mut result =
                quadrature::compiled(&p, a, b, tolerance, breakpoints.unwrap_or_default())?.number;
            if matches!(p.ops(), [crate::OpCode::PushConst(v)] if *v == 0.0) {
                result.assurance.exactness = "exact";
                result.assurance.convergence = "not_applicable";
                result.assurance.error_estimate = Some(0.0);
                result.status = Some("converged");
            }
            return Ok(result);
        }
        ImproperIntegral {
            expression,
            a,
            b,
            angle_unit,
            tolerance,
        } => {
            let p = compile(&expression, angle_unit)?;
            return quadrature::improper(&p, a, b, tolerance);
        }
        Sum(series) => {
            let mut acc = SumAccumulator::default();
            for term in series.terms()? {
                acc.add(term?);
            }
            (finite(acc.value())?, "compensatedSum")
        }
        Product(series) => (
            series.terms()?.try_fold(1.0, |v, term| finite(v * term?))?,
            "directProduct",
        ),
    };
    Ok(Number::binary64(value, method))
}

/// `a + b = s + e` exactly (Knuth's two-sum).
fn two_sum(a: f64, b: f64) -> (f64, f64) {
    let s = a + b;
    let bb = s - a;
    (s, (a - (s - bb)) + (b - bb))
}

/// Exact running sum as non-overlapping partials (Shewchuk; Python's
/// math.fsum), read back as a double-double `(hi, lo)`.
#[derive(Default)]
struct ExactSum {
    partials: Vec<f64>,
}
impl ExactSum {
    fn add(&mut self, mut x: f64) {
        let mut kept = 0;
        for i in 0..self.partials.len() {
            let y = self.partials[i];
            let (hi, lo) = if x.abs() < y.abs() {
                two_sum(y, x)
            } else {
                two_sum(x, y)
            };
            if lo != 0.0 {
                self.partials[kept] = lo;
                kept += 1;
            }
            x = hi;
        }
        self.partials.truncate(kept);
        self.partials.push(x);
    }
    fn value(&self) -> (f64, f64) {
        let mut parts = self.partials.iter().rev();
        let Some(&first) = parts.next() else {
            return (0.0, 0.0);
        };
        let (mut hi, mut lo) = (first, 0.0);
        for &p in parts {
            let (s, e) = two_sum(hi, p);
            hi = s;
            lo += e;
        }
        two_sum(hi, lo)
    }
}

/// Compensated summation keeps small terms when positive and negative terms cancel.
#[derive(Clone, Copy, Debug, Default)]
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

/// Five-point central second derivative, preferring AD first derivatives when available
/// (immune to large constant offsets like `1e20 + x^2`) and falling back to value stencils.
pub fn second_derivative(p: &CompiledProgram, x: f64) -> Result<f64> {
    let center = finite(p.eval(x))?;
    // First try differentiating exact AD first derivatives so constant offsets cancel completely.
    if let Some(d0) = p.classify_derivative(x).value.filter(|v| v.is_finite()) {
        let mut h = 0.001 * x.abs().max(1.0);
        let mut prev: Option<f64> = None;
        let mut best = None;
        let mut best_error = f64::INFINITY;
        for _ in 0..12 {
            let (dl, dr) = (p.classify_derivative(x - h), p.classify_derivative(x + h));
            let (dll, drr) = (
                p.classify_derivative(x - 2.0 * h),
                p.classify_derivative(x + 2.0 * h),
            );
            if let (Some(l), Some(r), Some(ll), Some(rr)) =
                (dl.value, dr.value, dll.value, drr.value)
            {
                let value = ((ll - rr) + 8.0 * (r - l)) / (12.0 * h);
                let right_slope = (4.0 * (r - d0) - (rr - d0)) / (2.0 * h);
                let left_slope = (4.0 * (d0 - l) - (d0 - ll)) / (2.0 * h);
                let jump = (right_slope - left_slope).abs();
                let tol = 1e-4 * (1.0 + value.abs()) + 32.0 * f64::EPSILON * d0.abs() / h;
                if let Some(last) = prev {
                    let error = (last - value).abs();
                    if value.is_finite()
                        && jump <= tol
                        && error <= 1e-6 * (1.0 + value.abs())
                        && error < best_error
                    {
                        best = Some(value);
                        best_error = error;
                    }
                }
                prev = Some(value);
            } else {
                prev = None;
            }
            h *= 0.5;
        }
        if let Some(val) = best {
            return finite(val);
        }
    }

    let mut h = 0.01 * x.abs().max(1.0);
    let mut previous: Option<f64> = None;
    let mut best = None;
    let mut best_error = f64::INFINITY;
    for _ in 0..12 {
        let (ll, l, r, rr) = (
            p.eval(x - 2.0 * h),
            p.eval(x - h),
            p.eval(x + h),
            p.eval(x + 2.0 * h),
        );
        let value = (16.0 * ((r - center) + (l - center)) - ((rr - center) + (ll - center)))
            / (12.0 * h * h);
        if let Some(last) = previous {
            let error = (last - value).abs();
            // One-sided curvatures exclude jumps such as x * abs(x) at zero.
            let sides = ((ll - l) - (l - center) - (rr - r) + (r - center)).abs() / (h * h);
            if error < best_error
                && error <= 1e-6 * (1.0 + value.abs())
                && sides <= 0.02 * (1.0 + value.abs())
            {
                best = Some(value);
                best_error = error;
            }
        }
        previous = Some(value);
        h *= 0.5;
    }
    best.ok_or_else(|| domain("The second derivative did not converge at this point."))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RootList {
    pub values: Vec<f64>,
    pub coverage: &'static str,
}

fn bracketed_root(p: &CompiledProgram, mut lo: f64, mut hi: f64) -> Option<f64> {
    let (left, right) = (p.eval(lo), p.eval(hi));
    if !left.is_finite()
        || !right.is_finite()
        || left.is_sign_negative() == right.is_sign_negative()
    {
        return None;
    }
    for _ in 0..80 {
        let mid = lo + (hi - lo) * 0.5;
        if mid == lo || mid == hi {
            break;
        }
        let v = p.eval(mid);
        if !v.is_finite() {
            return None;
        }
        if v == 0.0 {
            return Some(mid);
        }
        if v.is_sign_negative() == left.is_sign_negative() {
            lo = mid;
        } else {
            hi = mid;
        }
    }
    let x = if p.eval(lo).abs() < p.eval(hi).abs() {
        lo
    } else {
        hi
    };
    (p.eval(x).abs() <= 1e-7 * left.abs().min(right.abs())).then_some(x)
}

/// Locate resolved crossings and isolated tangencies on a finite interval.
pub fn roots_in_window(expression: &str, a: f64, b: f64, angle: AngleUnit) -> Result<RootList> {
    if !a.is_finite() || !b.is_finite() || a >= b || !(b - a).is_finite() {
        return Err(domain("A finite, increasing domain is required."));
    }
    let p = compile(expression, angle)?;
    let count = 2048;
    let step = (b - a) / count as f64;
    let mut values = Vec::new();
    let mut consecutive_zero = 0;
    let mut previous = (a, p.eval(a));
    let mut older = previous;
    if previous.1 == 0.0 {
        values.push(a);
    }
    for i in 1..=count {
        let x = if i == count { b } else { a + (i as f64) * step };
        let y = p.eval(x);
        consecutive_zero = if y == 0.0 { consecutive_zero + 1 } else { 0 };
        if consecutive_zero > 8 {
            return Err(domain(
                "The zero set is not isolated at the sampling resolution.",
            ));
        }
        if y == 0.0 {
            values.push(x);
        }
        if let Some(root) = bracketed_root(&p, previous.0, x) {
            values.push(root);
        }
        if i > 1
            && [older.1, previous.1, y].iter().all(|v| v.is_finite())
            && older.1.is_sign_negative() == y.is_sign_negative()
            && previous.1.abs() < older.1.abs()
            && previous.1.abs() <= y.abs()
        {
            // A narrow valley may contain two crossings between adjacent samples.
            // Minimize the signed curve, then bracket both sides of its extremum.
            let direction = if older.1.is_sign_negative() {
                -1.0
            } else {
                1.0
            };
            let (mut lo, mut hi) = (older.0, x);
            for _ in 0..80 {
                let l = lo + (hi - lo) / 3.0;
                let r = hi - (hi - lo) / 3.0;
                if direction * p.eval(l) < direction * p.eval(r) {
                    hi = r;
                } else {
                    lo = l;
                }
            }
            let extremum = lo + (hi - lo) * 0.5;
            let at = p.eval(extremum);
            if at * direction < 0.0 {
                if let Some(root) = bracketed_root(&p, older.0, extremum) {
                    values.push(root);
                }
                if let Some(root) = bracketed_root(&p, extremum, x) {
                    values.push(root);
                }
            } else if at.abs() <= 1e-12 * older.1.abs().min(y.abs()) {
                values.push(extremum);
            }
        }
        older = previous;
        previous = (x, y);
        if values.len() > 1024 {
            return Err(domain("Too many roots in this domain."));
        }
    }
    values.sort_by(f64::total_cmp);
    values.dedup_by(|r, l| (*r - *l).abs() <= 64.0 * f64::EPSILON * r.abs().max(l.abs()).max(1.0));
    Ok(RootList {
        values,
        coverage: "sampledWindow",
    })
}

fn derivative_from_eval(eval: crate::compiler::DerivativeEvaluation) -> Result<f64> {
    match eval.status {
        crate::DerivativeStatus::Finite => eval
            .value
            .ok_or_else(|| domain("The derivative is undefined at this point."))
            .and_then(finite),
        crate::DerivativeStatus::Cusp => Err(domain(
            "The derivative is undefined at this cusp or corner.",
        )),
        crate::DerivativeStatus::Vertical => Err(domain(
            "The derivative diverges (vertical tangent) at this point.",
        )),
        crate::DerivativeStatus::Unresolved => Err(domain(
            "The derivative could not be resolved reliably due to numerical cancellation.",
        )),
        crate::DerivativeStatus::DomainError => {
            Err(domain("The derivative is undefined at this point."))
        }
    }
}

pub fn derivative(p: &CompiledProgram, x: f64) -> Result<f64> {
    derivative_from_eval(p.classify_derivative(x))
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

/// The area that Graph shades, which has no room for a caution: a near miss
/// of the goal is shown, such as x^3 from -100 to 100, anything else refused.
pub fn integral(p: &CompiledProgram, a: f64, b: f64) -> Result<f64> {
    let out = quadrature::compiled(p, a, b, None, Vec::new())?;
    if out.miss == Miss::Near {
        return Ok(out.number.value);
    }
    checked_integral(out.number, true)
}

/// A Graph area, or one part of it between two crossings.
#[derive(Clone, Copy)]
pub(crate) struct Area {
    pub(crate) value: f64,
    pub(crate) error: f64,
    /// The error is above the goal, because of rounding or, for a sum of
    /// parts, because they cancel.
    pub(crate) limited: bool,
    /// It is small all the same (see `Miss::Near`).
    pub(crate) near: bool,
}

/// `eval` returns the integrand and a bound on its rounding error.
pub(crate) fn integrate_at(
    eval: &impl Fn(f64, f64) -> (f64, f64),
    a: f64,
    b: f64,
    tolerance: Option<f64>,
    landmarks: &Landmarks,
    check_flat_tail: bool,
) -> Result<Area> {
    let (points, single) = landmarks.between(a, b);
    let marks = (&points[..], single, &[][..]);
    let out = quadrature::adaptive(eval, a, b, tolerance, Vec::new(), marks, check_flat_tail)?;
    let error = out.number.assurance.error_estimate.unwrap_or_default();
    let limited = out.miss != Miss::Other;
    let near = out.miss == Miss::Near;
    let value = if limited {
        out.number.value
    } else {
        checked_integral(out.number, check_flat_tail)?
    };
    Ok(Area {
        value,
        error,
        limited,
        near,
    })
}

/// The sum of the integrals between neighbouring `cuts`. Each part meets
/// the goal for its own size first. Where large parts cancel, as for a
/// narrow pulse on 2x from -20 to 20, that is not enough for the sum: the
/// parts are then integrated again with a share of the goal for the sum.
pub(crate) fn integrate_between(
    eval: &impl Fn(f64, f64) -> (f64, f64),
    cuts: &[f64],
    landmarks: &Landmarks,
    check_flat_tail: bool,
) -> Result<Area> {
    const GOAL: f64 = 1e-11;
    let one = |w: &[f64], goal| integrate_at(eval, w[0], w[1], goal, landmarks, check_flat_tail);
    let mut parts = cuts
        .windows(2)
        .map(|w| one(w, None))
        .collect::<Result<Vec<_>>>()?;
    let total = |parts: &[Area]| {
        let (mut value, mut error) = (SumAccumulator::default(), SumAccumulator::default());
        for part in parts {
            value.add(part.value);
            error.add(part.error);
        }
        Ok::<_, GraphError>((finite(value.value())?, finite(error.value())?))
    };
    let (mut value, mut error) = total(&parts)?;
    if parts.len() > 1 && error > GOAL * (1.0 + value.abs()) {
        let share = 0.5 * GOAL * (1.0 + value.abs()) / parts.len() as f64;
        for (part, w) in parts.iter_mut().zip(cuts.windows(2)) {
            if part.error > share && !part.limited {
                // Out of samples, the first answer still stands.
                if let Ok(better) = one(w, Some(share / (1.0 + part.value.abs()))) {
                    *part = better;
                }
            }
        }
        (value, error) = total(&parts)?;
    }
    Ok(Area {
        value,
        error,
        limited: parts.iter().any(|p| p.limited) || error > GOAL * (1.0 + value.abs()),
        near: parts.iter().all(|p| p.near || !p.limited),
    })
}

pub(crate) fn unresolved_area() -> GraphError {
    domain("The area is unresolved. Check for discontinuities or specify a breakpoint in Calculus.")
}

fn checked_integral(result: Number, require_resolved: bool) -> Result<f64> {
    // A segment that is identically zero can be legitimate, for example
    // between two coincident graphs. A nonzero residual at machine
    // resolution can instead indicate a pole. Never return that estimate.
    if result.status == Some("unresolved_narrow_feature")
        && (require_resolved || result.assurance.error_estimate.is_some())
    {
        return Err(unresolved_area());
    }
    if result.status == Some("rounding_limited") {
        return Err(unresolved_area());
    }
    if result.status == Some("budget_exhausted") {
        Err(domain(
            "Integration did not converge within the evaluation budget.",
        ))
    } else {
        Ok(result.value)
    }
}

/// A 0 that the function returns at `x` is a zero of the function unless it
/// only exists because a product, quotient, exponential or power rounded to
/// 0 (or a denominator overflowed) and the function does not change sign at
/// any of the distances `steps` on either side of `x`: exp(x) at -750 is
/// spurious; x - 40 + exp(-x^2) at 40 is a root up to rounding;
/// (x - 30)*(1 + exp(-x^2)) at 30 is exactly a root.
pub(crate) fn spurious_zero(
    p: &crate::CompiledProgram,
    x: f64,
    steps: impl IntoIterator<Item = f64>,
) -> bool {
    if !p.zero_depends_on_underflow(x) {
        return false;
    }
    !steps.into_iter().any(|step| {
        let (left, right) = (p.eval(x - step), p.eval(x + step));
        left.is_finite()
            && right.is_finite()
            && left != 0.0
            && right != 0.0
            && left.is_sign_negative() != right.is_sign_negative()
    })
}

/// Four floating-point spacings of `scale`, the reach of rounding.
pub(crate) fn rounding_steps(scale: f64) -> impl Iterator<Item = f64> {
    let spacing = libm::nextafter(scale.abs(), f64::INFINITY) - scale.abs();
    (1..=4).map(move |j| f64::from(j) * spacing)
}

pub fn root(expression: &str, x0: f64, unit: AngleUnit) -> Result<Number> {
    let p = compile(expression, unit)?;
    let no_root = || domain("No convergent root near this starting value.");
    // A stored 0 is a root unless it only comes from an underflowed
    // exponential or power: exp(x) below about -745 is 0 but never zero.
    let underflow = || {
        domain("The function underflows to zero near this starting value, so a root cannot be determined.")
    };
    // Newton accepts a root within 1e-12(1 + |x|), so a sign change within
    // that distance makes a stored 0 a root: 1e-300*x*exp(-x^2) reaches a 0
    // near 1e-24 that only rounding made exact, with the true root at 0.
    let true_zero = |x: f64| {
        let reach = 1e-12 * (1.0 + x.abs());
        let wider = (0..=12).map(|k| reach * libm::pow(10.0, -f64::from(k)));
        !spurious_zero(&p, x, rounding_steps(x).chain(wider))
    };
    let mut x = x0;
    for _ in 0..96 {
        let y = finite(p.eval(x))?;
        if y == 0.0 {
            if !true_zero(x) {
                return Err(underflow());
            }
            return Ok(Number::binary64(x, "newton"));
        }
        let slope = p.classify_derivative(x).value.unwrap_or_else(|| {
            let h = 1e-6 * x.abs().max(1.0);
            (p.eval(x + h) - p.eval(x - h)) / (2.0 * h)
        });
        if !slope.is_finite() || slope == 0.0 {
            break;
        }
        let delta = y / slope;
        let next = finite(x - delta)?;
        let residual = finite(p.eval(next))?;
        // The residual is judged against the slope, so multiplying the whole
        // equation by a constant changes nothing: |f| <= |f'| * 4e-12(1 + |x|)
        // puts a root within that distance. A stored 0 must be a true zero.
        let near =
            residual.abs() <= 1e-11 || residual.abs() <= 4e-12 * slope.abs() * (1.0 + next.abs());
        if delta.abs() <= 1e-12 * (1.0 + next.abs()) && near {
            if residual == 0.0 && !true_zero(next) {
                return Err(underflow());
            }
            return Ok(Number::binary64(next, "newton"));
        }
        x = next;
    }
    Err(no_root())
}

/// Quartile calculation convention (OS 2.20 Q1Q3 Type).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum QuartileMode {
    /// Exclusive median-of-halves convention (default).
    #[default]
    Standard,
    /// OnData convention: `Q1` at `ceil(N/4)` and `Q3` at `ceil(3N/4)` (always an observed data value).
    OnData,
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "camelCase", deny_unknown_fields)]
pub enum StatsRequest {
    DistributionBatch {
        family: distribution::Family,
        queries: Vec<distribution::Query>,
    },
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
        #[serde(default, alias = "freq")]
        frequency: Option<Vec<f64>>,
        #[serde(default, rename = "quartileMode", alias = "q1q3")]
        quartile_mode: QuartileMode,
    },
    Summary {
        values: Vec<f64>,
        #[serde(default, alias = "freq")]
        frequency: Option<Vec<f64>>,
        #[serde(default, rename = "quartileMode", alias = "q1q3")]
        quartile_mode: QuartileMode,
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

fn serialize_count<S: serde::Serializer>(v: &f64, s: S) -> core::result::Result<S::Ok, S::Error> {
    if v.is_finite() && *v >= 0.0 && libm::floor(*v) == *v && *v <= 9_007_199_254_740_992.0 {
        s.serialize_u64(*v as u64)
    } else {
        s.serialize_f64(*v)
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Summary {
    #[serde(serialize_with = "serialize_count")]
    pub(crate) n: f64,
    pub(crate) mean: f64,
    pub(crate) sum: f64,
    pub(crate) sum_squares: f64,
    pub(crate) population_std: f64,
    pub(crate) sample_std: Option<f64>,
    pub(crate) min: f64,
    pub(crate) q1: f64,
    pub(crate) median: f64,
    pub(crate) q3: f64,
    pub(crate) max: f64,
    pub(crate) mode: Vec<f64>,
    pub(crate) mode_count: usize,
    pub(crate) mode_frequency: f64,
    pub(crate) quartile_mode: QuartileMode,
    /// The observations behind Q1 and Q3, for exact box-plot limits.
    #[serde(skip)]
    pub(crate) quartile_rows: [typed_decimal::Middle; 2],
    #[serde(flatten)]
    assurance: crate::assurance::Assurance,
}
#[derive(Serialize)]
#[serde(untagged)]
pub enum Stats {
    Batch {
        probabilities: Vec<MeasuredProbability>,
        #[serde(flatten)]
        assurance: crate::assurance::Assurance,
    },
    Probability(MeasuredProbability),
    Regression(regression::Fit),
    Paired(Box<regression::Paired>),
    Summary(Summary),
    Distribution(Number),
}

/// Centered origin + shifted offset + compensated second central moment.
/// Keeps `mean = origin + mean_offset` decomposed so small differences around
/// large offsets (e.g. `[1e16, 1e16 + 2]`) never suffer catastrophic cancellation.
#[derive(Clone, Copy, Debug)]
pub(crate) struct ShiftedMoments {
    pub origin: f64,
    pub mean_offset: f64,
    /// The weighted mean, rounded once from exact sums.
    pub mean: f64,
    pub total_weight: f64,
    mean_low: f64,
    m2: WeightedProducts,
    weight_shift: i32,
}

impl ShiftedMoments {
    pub(crate) fn compute(values: &[f64], weights: Option<&[f64]>) -> Result<Self> {
        let mut origin = None;
        let mut largest_weight = 0.0;
        let mut total_weight = ExactSum::default();
        for (i, &v) in values.iter().enumerate() {
            let w = weights.map_or(1.0, |ws| ws[i]);
            if !w.is_finite() || w < 0.0 {
                return Err(domain("Frequencies must be finite and nonnegative."));
            }
            if w == 0.0 {
                continue;
            }
            if !v.is_finite() {
                return Err(domain("Observations must be finite."));
            }
            // A negligible first row can be much larger than every
            // meaningful observation. Center on a highest-weight row.
            if w > largest_weight {
                origin = Some(v);
                largest_weight = w;
            }
            total_weight.add(w);
        }
        let (w_hi, w_lo) = total_weight.value();
        let w_total = finite(w_hi)?;
        let Some(origin) = origin.filter(|_| w_total > 0.0) else {
            return Err(domain("The total frequency must be positive."));
        };

        // Bring tiny frequency units up together, preserving their ratios.
        // Keep the original total for the sample count and reported sums.
        let weight_shift = (-libm::frexp(w_hi).1 - 1).max(0);
        let weight = |i: usize| libm::scalbn(weights.map_or(1.0, |ws| ws[i]), weight_shift);
        let w_hi = libm::scalbn(w_hi, weight_shift);
        let w_lo = libm::scalbn(w_lo, weight_shift);

        // Sum the exact offsets and products (two-sum and fma residuals), so
        // data that cancel, such as [5e15, 3, -5e15, 4], keep their mean (S-09).
        let mut offset_sum = ExactSum::default();
        for (i, &v) in values.iter().enumerate() {
            let w = weight(i);
            if w == 0.0 {
                continue;
            }
            let (dh, dl) = two_sum(v, -origin);
            for (a, b) in [(dh, w), (dl, w)] {
                let p = a * b;
                offset_sum.add(p);
                offset_sum.add(libm::fma(a, b, -p));
            }
        }
        // Both sums are exact (to double-double); divide keeping the total
        // weight's remainder: 0.1 + 0.1 + 0.1 is not 3 x 0.1, and that last
        // digit, multiplied by a large offset, moved the mean by about 1.
        let (s_hi, s_lo) = offset_sum.value();
        let mean_offset = finite(s_hi / w_hi)?;
        let remainder = libm::fma(-mean_offset, w_hi, s_hi) + s_lo - mean_offset * w_lo;
        let mean_low = remainder / w_hi;
        let mean_low = if mean_low.is_finite() { mean_low } else { 0.0 };
        // The displayed mean divides the exact sum of v*w by the exact total
        // weight, so no shift has to cancel: [1e20, -1e20, 3] with weights
        // [0.3, 0.3, 0.2] gives 0.75. Fall back to the shifted form if a
        // product overflows.
        let mut weighted = ExactSum::default();
        for (i, &v) in values.iter().enumerate() {
            let w = weight(i);
            if w != 0.0 {
                let p = v * w;
                weighted.add(p);
                weighted.add(libm::fma(v, w, -p));
            }
        }
        let (n_hi, n_lo) = weighted.value();
        let q = n_hi / w_hi;
        let q_low = (libm::fma(-q, w_hi, n_hi) + n_lo - q * w_lo) / w_hi;
        let mean = if q.is_finite() && q_low.is_finite() && n_hi.is_finite() {
            q + q_low
        } else {
            let (hi, lo) = two_sum(origin, mean_offset);
            hi + (lo + mean_low)
        };

        let mut moments = Self {
            origin,
            mean_offset,
            mean_low,
            mean,
            total_weight: w_total,
            m2: WeightedProducts::default(),
            weight_shift,
        };
        for (i, &v) in values.iter().enumerate() {
            let w = weights.map_or(1.0, |ws| ws[i]);
            if w != 0.0 {
                let d = moments.centered(v);
                moments.m2.add(d, d, w);
            }
        }
        Ok(moments)
    }

    fn sample_std(&self) -> Result<Option<f64>> {
        (self.total_weight > 1.0)
            .then(|| self.m2.deviation(self.total_weight - 1.0))
            .transpose()
    }

    pub(crate) fn display_mean(&self) -> Result<f64> {
        finite(self.mean)
    }

    /// Exact shifted deviation `(x - origin) - mean_offset` without collapsing `origin + mean_offset`.
    #[inline]
    pub(crate) fn centered(&self, x: f64) -> f64 {
        let (delta, tail) = two_sum(x, -self.origin);
        let (hi, lo) = two_sum(delta, -self.mean_offset);
        hi + ((tail + lo) - self.mean_low)
    }
}

fn median(sorted: &[f64]) -> f64 {
    let mid = sorted.len() / 2;
    if sorted.len().is_multiple_of(2) {
        sorted[mid - 1] * 0.5 + sorted[mid] * 0.5
    } else {
        sorted[mid]
    }
}

/// Lookup 1-indexed rank `r` (integer `1..=total`) in cumulative weighted sorted distinct values.
fn value_at_integer_rank(grouped: &[(f64, f64)], cumulative: &[f64], rank: u64) -> f64 {
    let target = rank as f64;
    let idx = cumulative.partition_point(|&c| c < target);
    grouped[idx.min(grouped.len() - 1)].0
}

fn median_of_integer_range(
    grouped: &[(f64, f64)],
    cumulative: &[f64],
    lo: u64,
    hi: u64,
) -> typed_decimal::Middle {
    let count = hi - lo + 1;
    let b = value_at_integer_rank(grouped, cumulative, lo + count / 2);
    if count % 2 == 1 {
        (b, b)
    } else {
        let a = value_at_integer_rank(grouped, cumulative, lo + count / 2 - 1);
        (a, b)
    }
}

/// The weighted quantile at `quarter`/4 of the total weight: the first value
/// whose running total reaches that point, or the mean of it and the next
/// value when the running total lands exactly on it (`on_data` takes the
/// first value either way). With the typed group totals the comparison is
/// exact in integers (0.1 + 0.7 is exactly half of 1.6). Without them, a
/// running total within 1e-12 of the point counts as landing on it, and the
/// search allows for that before it picks the value.
fn weighted_quantile(
    grouped: &[(f64, f64)],
    cumulative: &[f64],
    totals: Option<&[discrete_quantile::Big]>,
    quarter: u32,
    on_data: bool,
) -> typed_decimal::Middle {
    let last = grouped.len() - 1;
    // Preserve the input pair. A weight can land exactly at the rank
    // even when the two observations do not average exactly in binary.
    let pick = |idx: usize, landed: bool| {
        let first = idx.min(last);
        let next = if landed && !on_data && first < last {
            first + 1
        } else {
            first
        };
        (grouped[first].0, grouped[next].0)
    };
    if let Some(totals) = totals {
        use core::cmp::Ordering;
        let mut running = discrete_quantile::Big::from_u64(0);
        let mut scaled = Vec::with_capacity(totals.len());
        for t in totals {
            running = running.add(t);
            let mut four = running.clone();
            four.mul_u32(4);
            scaled.push(four);
        }
        let mut goal = running;
        goal.mul_u32(quarter);
        let idx = scaled.partition_point(|c| c.cmp_big(&goal) == Ordering::Less);
        return pick(
            idx,
            scaled
                .get(idx)
                .is_some_and(|c| c.cmp_big(&goal) == Ordering::Equal),
        );
    }
    // Relative to the total weight only: an absolute floor would tie every
    // row of a table whose frequencies are all tiny.
    let total = cumulative[last];
    let target = total * (quarter as f64) / 4.0;
    let tolerance = 1e-12 * total;
    let idx = cumulative.partition_point(|&c| c < target - tolerance);
    pick(
        idx,
        cumulative
            .get(idx)
            .is_some_and(|&c| (c - target).abs() <= tolerance),
    )
}

/// Each distinct value's total frequency as an exact integer count of
/// 10^-scale, reading every frequency as the decimal typed (its shortest
/// round-trip form, with any number of decimal places). Multiplying every
/// frequency by the same number scales every total alike, so comparisons
/// between totals do not change. `None` only when a frequency has no such
/// decimal (more than 400 places); the caller then compares with a
/// tolerance relative to the total weight.
fn typed_group_totals(
    values: &[f64],
    frequency: Option<&[f64]>,
    grouped: &[(f64, f64)],
) -> Option<Vec<discrete_quantile::Big>> {
    use discrete_quantile::Big;
    let typed = |w: f64| -> Option<(u64, u32)> {
        if libm::floor(w) == w && w < 9_007_199_254_740_992.0 {
            return Some((w as u64, 0));
        }
        discrete_quantile::decimal_of(w)
    };
    let mut rows = Vec::with_capacity(values.len());
    let mut scale = 0;
    for (i, &v) in values.iter().enumerate() {
        let w = frequency.map_or(1.0, |f| f[i]);
        if w == 0.0 {
            continue;
        }
        let (d, s) = typed(w)?;
        scale = scale.max(s);
        rows.push((if v == 0.0 { 0.0 } else { v }, d, s));
    }
    let mut totals = vec![Big::from_u64(0); grouped.len()];
    for (v, d, s) in rows {
        let at = grouped.binary_search_by(|g| g.0.total_cmp(&v)).ok()?;
        let units = Big::from_u64(d).mul(&Big::pow10(scale - s));
        totals[at] = totals[at].add(&units);
    }
    Some(totals)
}

pub(crate) fn summary_weighted(
    values: &[f64],
    frequency: Option<&[f64]>,
    quartile_mode: QuartileMode,
) -> Result<(Summary, ShiftedMoments)> {
    summary_typed(values, frequency, quartile_mode, &TypedValues::default())
}

/// As above. The median and quartiles average the typed decimals.
pub(crate) fn summary_typed(
    values: &[f64],
    frequency: Option<&[f64]>,
    quartile_mode: QuartileMode,
    typed_values: &TypedValues,
) -> Result<(Summary, ShiftedMoments)> {
    let raw_len = values.len();
    if raw_len == 0 || raw_len > 4096 {
        return Err(domain("Supply between 1 and 4096 observations."));
    }
    if let Some(freq) = frequency {
        if freq.len() != raw_len {
            return Err(domain("Frequency and data lists must have equal length."));
        }
    }
    let moments = ShiftedMoments::compute(values, frequency)?;
    let mut sum = ExactSum::default();
    let mut squares = WeightedProducts::default();
    let mut pairs: Vec<(f64, f64)> = Vec::with_capacity(raw_len);
    for (i, &v) in values.iter().enumerate() {
        let w = frequency.map_or(1.0, |f| f[i]);
        if w == 0.0 {
            continue;
        }
        let scaled = libm::scalbn(w, moments.weight_shift);
        let p = v * scaled;
        sum.add(p);
        sum.add(libm::fma(v, scaled, -p));
        squares.add(v, v, w);
        pairs.push((if v == 0.0 { 0.0 } else { v }, w));
    }
    let (sum_hi, sum_lo) = sum.value();
    let sum = finite(libm::scalbn(sum_hi + sum_lo, -moments.weight_shift))?;
    let sum_squares = squares.divided_by(1.0)?;
    let mean = moments.display_mean()?;
    let w_total = moments.total_weight;

    pairs.sort_by(|a, b| a.0.total_cmp(&b.0));
    let mut grouped: Vec<(f64, f64)> = Vec::with_capacity(pairs.len());
    for (v, w) in pairs {
        if let Some(last) = grouped.last_mut() {
            if last.0 == v {
                last.1 += w;
                continue;
            }
        }
        grouped.push((v, w));
    }
    let mut cumulative = Vec::with_capacity(grouped.len());
    let mut running = SumAccumulator::default();
    for &(_, w) in &grouped {
        running.add(w);
        cumulative.push(running.value());
    }

    // Mode, mode count (`Mod:n`), and mode frequency (`Mod:F`)
    let mode_frequency = grouped.iter().map(|&(_, w)| w).fold(0.0_f64, f64::max);
    let typed = typed_group_totals(values, frequency, &grouped);
    let mode: Vec<f64> = match typed.as_deref() {
        // Compare each value's total frequency exactly, reading every
        // frequency as typed: 1e12 and 1e12 + 1 are not tied (S-10), while
        // 0.1 + 0.2 and 0.3 are.
        Some(totals) => {
            let top = totals
                .iter()
                .max_by(|a, b| a.cmp_big(b))
                .cloned()
                .unwrap_or_else(|| discrete_quantile::Big::from_u64(0));
            grouped
                .iter()
                .zip(totals)
                .filter(|&(_, t)| t.cmp_big(&top) == core::cmp::Ordering::Equal)
                .map(|(&(v, _), _)| v)
                .collect()
        }
        None => {
            let mode_tol = 1e-12 * mode_frequency;
            grouped
                .iter()
                .filter(|&&(_, w)| (mode_frequency - w).abs() <= mode_tol)
                .map(|&(v, _)| v)
                .collect()
        }
    };
    let mode_count = mode.len();

    let min = grouped[0].0;
    let max = grouped[grouped.len() - 1].0;

    // Integer ranks need integer counts. Relative frequencies such as 0.25
    // each can sum to a whole number without being counts (S-06).
    let counts = frequency.is_none_or(|f| f.iter().all(|&w| libm::floor(w) == w));
    let is_exact_int = counts
        && libm::floor(w_total) == w_total
        && (1.0..=9_007_199_254_740_992.0).contains(&w_total);
    let (q1, med, q3) = if is_exact_int {
        let n_int = w_total as u64;
        let med = median_of_integer_range(&grouped, &cumulative, 1, n_int);
        match quartile_mode {
            QuartileMode::Standard => {
                if n_int == 1 {
                    ((min, min), med, (max, max))
                } else {
                    let half = n_int / 2;
                    let upper_start = n_int.div_ceil(2) + 1;
                    (
                        median_of_integer_range(&grouped, &cumulative, 1, half),
                        med,
                        median_of_integer_range(&grouped, &cumulative, upper_start, n_int),
                    )
                }
            }
            QuartileMode::OnData => {
                let r1 = n_int.div_ceil(4).max(1);
                let r3 = (3u64.saturating_mul(n_int)).div_ceil(4).clamp(1, n_int);
                let at = |rank| value_at_integer_rank(&grouped, &cumulative, rank);
                ((at(r1), at(r1)), med, (at(r3), at(r3)))
            }
        }
    } else {
        // Decimal frequencies: compare running totals of the frequencies as
        // typed, exactly, as the modes do.
        let at = |quarter, on_data| {
            weighted_quantile(&grouped, &cumulative, typed.as_deref(), quarter, on_data)
        };
        let on_data = quartile_mode == QuartileMode::OnData;
        (at(1, on_data), at(2, false), at(3, on_data))
    };

    let summary = Summary {
        n: w_total,
        mean,
        sum,
        sum_squares,
        population_std: moments.m2.deviation(w_total)?,
        sample_std: moments.sample_std()?,
        min,
        q1: typed_values.average(q1),
        median: typed_values.average(med),
        q3: typed_values.average(q3),
        max,
        mode,
        mode_count,
        mode_frequency,
        quartile_mode,
        quartile_rows: [q1, q3],
        assurance: crate::assurance::Assurance::new("shiftedWeightedMoments", &["Population variance divides by total frequency. Sample variance divides by total frequency minus one."]),
    };
    Ok((summary, moments))
}

/// Moments of decimal-centered observations. Absolute coordinates, modes,
/// sums and quantiles retain the original units. Validate lengths before the
/// weights can be indexed and do not report an underflowed spread as zero.
pub fn centered_summary(
    values: &[f64],
    offsets: &[f64],
    restore: impl Fn(f64) -> Option<f64>,
    frequency: Option<&[f64]>,
    quartile_mode: QuartileMode,
    typed_values: &TypedValues,
) -> Result<Summary> {
    if offsets.len() != values.len() {
        return Err(domain("Supply an offset for each observation."));
    }
    let (mut summary, _) = summary_typed(values, frequency, quartile_mode, typed_values)?;
    let moments = ShiftedMoments::compute(offsets, frequency)?;
    summary.mean = finite(
        restore(moments.display_mean()?)
            .ok_or_else(|| domain("Cannot restore the absolute mean."))?,
    )?;
    let total = moments.total_weight;
    summary.population_std = moments.m2.deviation(total)?;
    if summary.population_std == 0.0 && summary.min != summary.max {
        return Err(domain(
            "The spread is too small to measure. Rescale the observations.",
        ));
    }
    summary.sample_std = moments.sample_std()?;
    summary.assurance.arithmetic_tier = "mixed";
    Ok(summary)
}

fn summary(
    values: Vec<f64>,
    frequency: Option<Vec<f64>>,
    quartile_mode: QuartileMode,
) -> Result<Summary> {
    Ok(summary_weighted(&values, frequency.as_deref(), quartile_mode)?.0)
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

// Reuse the same scale-safe normalization as the tail calculation. An
// unbounded side or a score outside binary64 has no finite value to recall.
#[derive(Serialize)]
#[serde(untagged, rename_all_fields = "camelCase")]
enum CumulativeBounds {
    Normal {
        #[serde(skip_serializing_if = "Option::is_none")]
        z_low: Option<f64>,
        #[serde(skip_serializing_if = "Option::is_none")]
        z_up: Option<f64>,
    },
    Student {
        #[serde(skip_serializing_if = "Option::is_none")]
        t_low: Option<f64>,
        #[serde(skip_serializing_if = "Option::is_none")]
        t_up: Option<f64>,
    },
}

fn cumulative_bounds(
    family: distribution::Family,
    query: &distribution::Query,
) -> Option<CumulativeBounds> {
    use distribution::Query::*;
    let (lo, hi) = match *query {
        Interval { lo, hi } => (Some(lo), Some(hi)),
        Cdf { x } => (None, Some(x)),
        Survival { x } | RightInclusive { x } => (Some(x), None),
        _ => return None,
    };
    match family {
        distribution::Family::Normal { mean, sigma } => {
            let score = |x| {
                let z = distribution::standardized_z(x, mean, sigma);
                z.is_finite().then_some(z)
            };
            Some(CumulativeBounds::Normal {
                z_low: lo.and_then(score),
                z_up: hi.and_then(score),
            })
        }
        distribution::Family::StudentT { .. } => Some(CumulativeBounds::Student {
            t_low: lo,
            t_up: hi,
        }),
        _ => None,
    }
}

#[derive(Serialize)]
pub struct MeasuredProbability {
    #[serde(flatten)]
    probability: distribution::Probability,
    #[serde(skip_serializing_if = "Option::is_none")]
    bounds: Option<CumulativeBounds>,
    #[serde(rename = "normalTail", skip_serializing_if = "Option::is_none")]
    normal_tail: Option<scaled_probability::ScaledProbability>,
    #[serde(rename = "studentTail", skip_serializing_if = "Option::is_none")]
    student_tail: Option<scaled_probability::ScaledProbability>,
    #[serde(rename = "binomialTail", skip_serializing_if = "Option::is_none")]
    binomial_tail: Option<scaled_probability::ScaledProbability>,
    #[serde(rename = "discreteTail", skip_serializing_if = "Option::is_none")]
    discrete_tail: Option<scaled_probability::ScaledProbability>,
    #[serde(flatten)]
    assurance: crate::assurance::Assurance,
}

fn probability(
    family: distribution::Family,
    query: distribution::Query,
) -> Result<MeasuredProbability> {
    use distribution::Query::*;
    // A dyadic binomial quantile uses the exact binary table only when both
    // inputs are exact decimals (see distribution::evaluate_validated); any
    // other quantile is decided on the typed decimals and labelled as such.
    let exact_counts = family.has_exact_binomial_counts()
        && match query {
            Inverse { p: target } | InverseSurvival { p: target } => {
                matches!(family, distribution::Family::Binomial { p, .. }
                    if discrete_quantile::decimal_is_exact(p)
                        && discrete_quantile::decimal_is_exact(target))
            }
            _ => true,
        };
    let method = match &query {
        Inverse { .. } | InverseSurvival { .. } if exact_counts => "dyadicBinomialQuantile",
        _ if exact_counts => "dyadicBinomialCounts",
        Inverse { .. } if family.discrete() => "lowerDiscreteQuantile",
        Inverse { .. } | InverseSurvival { .. } => "bracketedTailInverse",
        InvNormCenter { .. } | InverseCenter { .. } | LegacyCenter { .. } => {
            "symmetricCentralQuantile"
        }
        Density { .. } => "probabilityDensityOrMass",
        _ => "directProbabilityTails",
    };
    let mut assurance = crate::assurance::Assurance::new(
        method,
        &["Finite-precision distribution kernel on its supported parameter domain."],
    );
    if exact_counts {
        assurance.convergence = "not_applicable";
        assurance.arithmetic_tier = "mixed";
        assurance.limitations =
            &["Exact integer binomial counts. Probabilities round once to binary64."];
        if matches!(query, Inverse { .. } | InverseSurvival { .. }) {
            assurance.arithmetic_tier = "exact";
            assurance.exactness = "exact";
        }
    }
    let bounds = cumulative_bounds(family, &query);
    let (probability, extended) = distribution::evaluate_measured(family, query)?;
    let (normal_tail, student_tail, binomial_tail, discrete_tail) = match family {
        distribution::Family::Normal { .. } => (extended, None, None, None),
        distribution::Family::StudentT { .. } => (None, extended, None, None),
        distribution::Family::Binomial { .. } => (None, None, extended, None),
        _ if family.discrete() => (None, None, None, extended),
        _ => (None, None, None, None),
    };
    Ok(MeasuredProbability {
        bounds,
        normal_tail,
        student_tail,
        binomial_tail,
        discrete_tail,
        probability,
        assurance,
    })
}

pub fn stats(req: StatsRequest) -> Result<Stats> {
    use StatsRequest::*;
    let value = match req {
        DistributionBatch { family, queries } => {
            if queries.is_empty() || queries.len() > 999 {
                return Err(domain("Provide 1 to 999 probability queries."));
            }
            let mut assurance = crate::assurance::Assurance::new(
                "distributionBatch",
                &["Each query uses the same distribution parameters."],
            );
            if family.has_exact_binomial_counts() {
                assurance.arithmetic_tier = "mixed";
            }
            return Ok(Stats::Batch {
                assurance,
                probabilities: queries
                    .into_iter()
                    .map(|q| probability(family, q))
                    .collect::<Result<_>>()?,
            });
        }
        Distribution { family, query } => {
            return Ok(Stats::Probability(probability(family, query)?))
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
        Paired {
            x,
            y,
            frequency,
            quartile_mode,
        } => {
            return Ok(Stats::Paired(Box::new(regression::paired_weighted(
                x,
                y,
                frequency,
                quartile_mode,
            )?)))
        }
        Summary {
            values,
            frequency,
            quartile_mode,
        } => return Ok(Stats::Summary(summary(values, frequency, quartile_mode)?)),
        NormalPdf { x, mean, sigma } | NormalCdf { x, mean, sigma } => {
            if !sigma.is_finite() || sigma <= 0.0 {
                return Err(domain("Normal standard deviation must be positive."));
            }
            if matches!(req, NormalCdf { .. }) {
                let score = distribution::standardized_z(x, mean, sigma);
                if score <= -37.0 {
                    return Ok(Stats::Probability(probability(
                        distribution::Family::Normal { mean, sigma },
                        distribution::Query::Cdf { x },
                    )?));
                }
                0.5 * libm::erfc(-score * core::f64::consts::FRAC_1_SQRT_2)
            } else {
                let value = distribution::normal_density(x, mean, sigma);
                // Retain the legacy numeric field and attach the same
                // scaled answer as the Distribution panel where needed.
                if value < 1e-299 {
                    return Ok(Stats::Probability(probability(
                        distribution::Family::Normal { mean, sigma },
                        distribution::Query::Density { x },
                    )?));
                }
                value
            }
        }
        BinomialPmf { n, k, p } | BinomialCdf { n, k, p } => {
            let cumulative = matches!(req, BinomialCdf { .. });
            let value = binomial(n, k, p, cumulative)?;
            if value < 1e-295 && k >= 0 && k <= n as i32 && p > 0.0 && p < 1.0 {
                let x = f64::from(k);
                let query = if cumulative {
                    distribution::Query::Cdf { x }
                } else {
                    distribution::Query::Density { x }
                };
                return Ok(Stats::Probability(probability(
                    distribution::Family::Binomial { n, p },
                    query,
                )?));
            }
            value
        }
    };
    Ok(Stats::Distribution(Number::binary64(
        finite(value)?,
        "distribution",
    )))
}
