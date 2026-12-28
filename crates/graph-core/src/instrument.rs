//! Addressed graph calculations for the handheld and its desktop companion.
use crate::assurance::Assurance;
use crate::compiler::compile_bound;
use crate::explore::{self, Region};
use crate::numerical::{domain, integrate_at};
use crate::sampler::{sample_bound, validate_functions_list, PlotType};
use crate::{AngleUnit, FunctionSpec, GraphError, SampleRequest, SampleResult, TraceRequest};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

mod enclosure;
mod isolate;

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Window {
    pub x_min: f64,
    pub x_max: f64,
    pub y_min: f64,
    pub y_max: f64,
}
impl Window {
    pub(crate) fn validate(self) -> Result<(), GraphError> {
        if [self.x_max - self.x_min, self.y_max - self.y_min]
            .iter()
            .all(|span| span.is_finite() && *span > 0.0)
        {
            Ok(())
        } else {
            Err(domain("The graph window must have finite positive spans."))
        }
    }
    pub(crate) fn request(
        self,
        functions: Vec<FunctionSpec>,
        angle_unit: AngleUnit,
        pixel_width: u32,
    ) -> SampleRequest {
        SampleRequest {
            functions,
            angle_unit,
            pixel_width,
            x_min: self.x_min,
            x_max: self.x_max,
            y_min: self.y_min,
            y_max: self.y_max,
            plot_type: PlotType::Rect,
            parameter_min: None,
            parameter_max: None,
            parameter_pitch: None,
            x_scale: None,
            y_scale: None,
            extrema: false,
            integral: None,
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DynamicParameter {
    id: String,
    start: f64,
    end: f64,
    step: f64,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DynamicRequest {
    #[serde(default)]
    region: Region,
    #[serde(default)]
    fixed_coefficients: BTreeMap<String, f64>,
    #[serde(default)]
    plot_type: PlotType,
    #[serde(default)]
    parameter_min: Option<f64>,
    #[serde(default)]
    parameter_max: Option<f64>,
    functions: Vec<FunctionSpec>,
    parameter: DynamicParameter,
    frame_index: u32,
    window: Window,
    pixel_width: u32,
    #[serde(default)]
    angle_unit: AngleUnit,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DynamicFrame {
    frame_index: u32,
    frame_count: u32,
    parameter_value: f64,
    sample: DynamicSample,
}

// Keep the existing sample contract for ordinary functions. Extended rows
// have the same geometry, family identity and region runs as graph.explore.
#[derive(Serialize)]
#[serde(untagged)]
enum DynamicSample {
    Functions(SampleResult),
    Relations(explore::Output),
}
fn coefficient_name(id: &str) -> bool {
    matches!(id.as_bytes(), [c] if c.is_ascii_alphabetic() && !matches!(c, b'x' | b'y' | b't' | b'e'))
}

fn coefficient_bindings(
    coefficients: &BTreeMap<String, f64>,
) -> Result<Vec<(&str, f64)>, GraphError> {
    let mut bindings: Vec<(&str, f64)> = Vec::with_capacity(coefficients.len());
    for (key, &value) in coefficients {
        if !coefficient_name(key)
            || !value.is_finite()
            || bindings
                .iter()
                .any(|(name, _)| name.eq_ignore_ascii_case(key))
        {
            return Err(domain(
                "Use distinct coefficient letters with finite values.",
            ));
        }
        bindings.push((key, value));
    }
    Ok(bindings)
}

// Honor entered tenths, hundredths, etc. when start and step both
// round-trip through an exact integer scale. Powers 10^0 through 10^22
// are exact in binary64. In this range, even a cancellation through zero
// happens on the integer grid before the one division for display/use.
fn sweep_grid(p: &DynamicParameter) -> (f64, f64, f64) {
    const MAX_EXACT: f64 = 9_007_199_254_740_991.0;
    let mut scale = 1.0;
    for _ in 0..=22 {
        if p.start.abs().max(p.end.abs()).max(p.step.abs()) * scale > MAX_EXACT {
            break;
        }
        let origin = libm::round(p.start * scale);
        let delta = libm::round(p.step * scale);
        if origin / scale == p.start && delta / scale == p.step {
            return (origin, delta, scale);
        }
        scale *= 10.0;
    }
    (p.start, p.step, 1.0)
}

// Compute every frame from the same origin, never from the previous frame.
// Validate the entire bounded sequence before drawing even its first point.
fn sweep_frame(p: &DynamicParameter, index: u32) -> Result<(u32, f64), GraphError> {
    let invalid = |message: &str| {
        GraphError::new(
            "domain_error",
            Some("parameter.step".to_owned()),
            message,
            None,
        )
    };
    if !p.start.is_finite() || !p.end.is_finite() || !p.step.is_finite() || p.step == 0.0 {
        return Err(invalid("Enter finite bounds and a nonzero step."));
    }
    // A tiny reversed interval divided by a huge step rounds to minus zero.
    if (p.end > p.start && p.step < 0.0) || (p.end < p.start && p.step > 0.0) {
        return Err(invalid("Step must point from Start toward End."));
    }
    let (origin, delta, scale) = sweep_grid(p);
    let too_many = || invalid("A sweep must contain 1 to 200 frames.");
    let mut value = p.start;
    let mut previous = p.start;
    let mut count = 1;
    while previous != p.end {
        let i = f64::from(count);
        // A fused operation avoids overflowing an intermediate product
        // even when the endpoints differ by more than binary64 MAX.
        let next = libm::fma(i, delta, origin) / scale;
        if (p.step > 0.0 && next > p.end) || (p.step < 0.0 && next < p.end) {
            break;
        }
        if next == previous || (next == p.end && libm::fma(i + 1.0, delta, origin) / scale == next)
        {
            return Err(invalid("Step is too small to distinguish adjacent frames."));
        }
        if count >= 200 {
            return Err(too_many());
        }
        if count == index {
            value = next;
        }
        previous = next;
        count += 1;
    }
    if index >= count {
        return Err(domain("Frame index is outside the sweep."));
    }
    Ok((count, value))
}

pub fn dynamic_frame(req: DynamicRequest) -> Result<DynamicFrame, GraphError> {
    req.window.validate()?;
    let p = req.parameter;
    if !coefficient_name(&p.id) {
        return Err(domain(
            "Select a coefficient letter and a finite nonzero step.",
        ));
    }
    let (frame_count, parameter_value) = sweep_frame(&p, req.frame_index)?;
    let mut bindings = coefficient_bindings(&req.fixed_coefficients)?;
    if bindings
        .iter()
        .any(|(name, _)| name.eq_ignore_ascii_case(&p.id))
    {
        return Err(domain("The swept coefficient cannot also be fixed."));
    }
    bindings.push((&p.id, parameter_value));
    let mut request = req
        .window
        .request(req.functions, req.angle_unit, req.pixel_width);
    request.plot_type = req.plot_type;
    request.parameter_min = req.parameter_min;
    request.parameter_max = req.parameter_max;
    let sample = if explore::needs_relations(&request.functions) {
        DynamicSample::Relations(explore::frame(request, &bindings, req.region)?)
    } else {
        DynamicSample::Functions(sample_bound(&request, &bindings)?)
    };
    Ok(DynamicFrame {
        frame_index: req.frame_index,
        frame_count,
        parameter_value,
        sample,
    })
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProjectedTableRequest {
    plot_type: PlotType,
    functions: Vec<FunctionSpec>,
    parameter_start: f64,
    parameter_step: f64,
    count: u32,
    #[serde(default)]
    angle_unit: AngleUnit,
}
#[derive(Serialize)]
pub struct ProjectedTable {
    rows: Vec<crate::TraceResult>,
}
pub fn projected_table(req: ProjectedTableRequest) -> Result<ProjectedTable, GraphError> {
    if req.plot_type == PlotType::Rect
        || req.parameter_step == 0.0
        || !(1..=crate::MAX_TABLE_ROWS).contains(&req.count)
    {
        return Err(domain(
            "Choose a projected plot and 1 to 200 rows with a nonzero step.",
        ));
    }
    let mut trace = TraceRequest {
        functions: req.functions,
        plot_type: req.plot_type,
        angle_unit: req.angle_unit,
        x: req.parameter_start,
        snap_x_range: None,
    };
    let mut rows = Vec::with_capacity(req.count as usize);
    for i in 0..req.count {
        trace.x = req.parameter_start + f64::from(i) * req.parameter_step;
        rows.push(crate::trace(&trace)?);
    }
    Ok(ProjectedTable { rows })
}

#[derive(Clone, Copy, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
enum Action {
    Root,
    Maximum,
    Minimum,
    YIntercept,
    Intersection,
    YCal,
    XCal,
    Integral,
    AbsoluteIntegral,
    AreaBetween,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SolveRequest {
    #[serde(default)]
    coefficients: BTreeMap<String, f64>,
    functions: Vec<FunctionSpec>,
    window: Window,
    selected_id: String,
    other_id: Option<String>,
    action: Action,
    bounds: Option<[f64; 2]>,
    input: Option<f64>,
    #[serde(default)]
    angle_unit: AngleUnit,
}
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DomainInterval {
    pub start: f64,
    pub end: f64,
    pub start_inclusive: bool,
    pub end_inclusive: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SolveResult {
    points: Vec<[f64; 2]>,
    intervals: Vec<[f64; 2]>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    domain_intervals: Vec<DomainInterval>,
    integral: Option<f64>,
    polygons: Vec<Vec<[f64; 2]>>,
    quality: &'static str,
    #[serde(flatten)]
    assurance: Assurance,
    truncated: bool,
    search_intervals: u32,
    tolerance: f64,
    tolerance_kind: &'static str,
    coverage: [f64; 2],
    work: u32,
}

/// Places to split an area: sampled crossings and local minima of the difference.
/// An interval around a pole can change sign; its candidate must still satisfy the
/// residual. A false or missing cut moves a boundary between panels, not the integrand.
/// Roots and intersections are found by `isolate` instead.
fn area_cuts(eval: &impl Fn(f64) -> f64, a: f64, b: f64) -> (Vec<f64>, u32, bool) {
    const N: u32 = SEARCH_INTERVALS;
    let step = (b - a) / f64::from(N);
    let mut roots = Vec::new();
    let evaluations = std::cell::Cell::new(0u32);
    let f = |x| {
        evaluations.set(evaluations.get() + 1);
        eval(x)
    };
    let mut insert = |x: f64| {
        // Duplicate refinements scale with this search span. A fixed
        // coordinate floor can merge every root of a short interval.
        if roots.iter().all(|old: &f64| {
            let roundoff = 2.0 * f64::EPSILON * x.abs().max(old.abs());
            (*old - x).abs() > (1e-8 * (b - a).abs()).max(roundoff)
        }) {
            roots.push(x);
        }
    };
    let mut prev = (a, f(a));
    let mut before = prev;
    let mut sampled_zero = prev.1 == 0.0;
    for i in 1..=N {
        let x = if i == N { b } else { a + f64::from(i) * step };
        let v = f(x);
        sampled_zero &= v == 0.0;
        if prev.1 == 0.0 {
            insert(prev.0);
        }
        if v == 0.0 {
            insert(x);
        }
        // Multiplication can underflow to signed zero even for two
        // normal, nonzero values on opposite sides of a crossing.
        if prev.1.is_finite()
            && v.is_finite()
            && prev.1 != 0.0
            && v != 0.0
            && prev.1.is_sign_negative() != v.is_sign_negative()
        {
            let (mut lo, mut hi) = (prev.0, x);
            for _ in 0..60 {
                let mid = lo + (hi - lo) * 0.5;
                let val = f(mid);
                if !val.is_finite() {
                    break;
                }
                if val == 0.0 {
                    lo = mid;
                    hi = mid;
                    break;
                }
                if val.is_sign_negative() == prev.1.is_sign_negative() {
                    lo = mid;
                } else {
                    hi = mid;
                }
            }
            let candidate = lo + (hi - lo) * 0.5;
            // A step which merely changes sign should not become a root
            // when the entire expression is multiplied by a small number.
            let tolerance =
                (ROOT_TOLERANCE * prev.1.abs().max(v.abs())).min(0.25 * prev.1.abs().min(v.abs()));
            if f(candidate).abs() <= tolerance {
                insert(candidate);
            }
        }
        if i >= 2 && prev.1.abs() < before.1.abs() && prev.1.abs() < v.abs() && prev.1 != 0.0 {
            let (mut lo, mut hi) = (before.0, x);
            for _ in 0..65 {
                let l = lo + (hi - lo) / 3.0;
                let r = hi - (hi - lo) / 3.0;
                if f(l).abs() < f(r).abs() {
                    hi = r;
                } else {
                    lo = l;
                }
            }
            let candidate = lo + (hi - lo) * 0.5;
            if f(candidate).abs() <= 1e-11 * before.1.abs().min(v.abs()).min(1.0) {
                insert(candidate);
            }
        }
        before = prev;
        prev = (x, v);
    }
    if sampled_zero {
        // The quadrature still samples the integrand independently, including
        // the interior of intervals whose endpoints both vanish.
        roots.clear();
    }
    roots.sort_by(f64::total_cmp);
    let truncated = roots.len() > 128;
    roots.truncate(128);
    (roots, evaluations.get(), truncated)
}

const SEARCH_INTERVALS: u32 = 512;
const ROOT_TOLERANCE: f64 = 1e-9;
const COINCIDENCE_TOLERANCE: f64 = 4.0 * f64::EPSILON;

pub fn solve(req: SolveRequest) -> Result<SolveResult, GraphError> {
    use Action::*;
    req.window.validate()?;
    validate_functions_list(&req.functions)?;
    let lookup = |id: &str| {
        let mut choices = req
            .functions
            .iter()
            .enumerate()
            .filter(|(_, spec)| spec.enabled && spec.id == id);
        let found = choices
            .next()
            .ok_or_else(|| domain("Select an enabled function."))?;
        if choices.next().is_some() {
            return Err(domain("Curve identifiers must be unique."));
        }
        if found.1.plot_type.is_some_and(|kind| kind != PlotType::Rect) {
            return Err(domain("Select a Cartesian curve for this solve operation."));
        }
        Ok(found)
    };
    let bindings = coefficient_bindings(&req.coefficients)?;
    let (main_index, main) = lookup(&req.selected_id)?;
    let (source, [mut lower, mut upper]) =
        crate::explore::solve_source(&req.functions, main_index, &bindings)?;
    let f = compile_bound(&source, req.angle_unit, &bindings)?;
    if matches!(req.action, Intersection | AreaBetween) != req.other_id.is_some()
        || matches!(req.action, Integral | AbsoluteIntegral | AreaBetween) != req.bounds.is_some()
        || matches!(req.action, YCal | XCal) != req.input.is_some()
    {
        return Err(domain(
            "The selected action has missing or inapplicable arguments.",
        ));
    }
    let other = if let Some(id) = &req.other_id {
        if id == &req.selected_id {
            return Err(domain("Select two distinct curve IDs."));
        }
        let (index, _) = lookup(id)?;
        let (source, [lo, hi]) = crate::explore::solve_source(&req.functions, index, &bindings)?;
        lower = lower.max(lo);
        upper = upper.min(hi);
        Some(compile_bound(&source, req.angle_unit, &bindings)?)
    } else {
        None
    };
    let mut win = req.window;
    if matches!(req.action, Maximum | Minimum | Root | XCal | Intersection) {
        win.x_min = win.x_min.max(lower);
        win.x_max = win.x_max.min(upper);
        if win.x_min > win.x_max
            || (win.x_min == win.x_max && matches!(req.action, Maximum | Minimum))
        {
            return Err(domain(
                "The selected curves have no common search interval in the window.",
            ));
        }
    }
    let coverage = [win.x_min, win.x_max];
    let (method, tolerance, tolerance_kind) = match req.action {
        YCal | YIntercept => ("direct_evaluation", f64::EPSILON, "binary64_spacing_at_one"),
        Maximum | Minimum => (
            "sampled_extremum_refinement",
            16.0 * f64::EPSILON,
            "relative_interpolation_check",
        ),
        Root | XCal | Intersection => (
            "sampled_residual_search",
            f64::EPSILON,
            "evaluation_rounding_bound",
        ),
        Integral | AbsoluteIntegral | AreaBetween => (
            "adaptive_gauss_kronrod",
            1e-11,
            "per_subintegral_absolute_and_relative_target",
        ),
    };
    let mut res = SolveResult {
        points: Vec::new(),
        intervals: Vec::new(),
        domain_intervals: Vec::new(),
        integral: None,
        polygons: Vec::new(),
        quality: "binary64",
        assurance: Assurance::new(
            method,
            &["Finite sampling can miss narrow features, isolated roots and domain breaks."],
        ),
        truncated: false,
        search_intervals: 0,
        tolerance,
        tolerance_kind,
        coverage,
        work: 0,
    };
    let rhs = |x: f64| other.as_ref().map_or(0.0, |g| g.eval(x));
    let diff = |x: f64| f.eval(x) - rhs(x);
    match req.action {
        YCal | YIntercept => {
            let x = req.input.unwrap_or(0.0);
            let y = f.eval(x);
            if x < lower || x > upper || !y.is_finite() {
                return Err(domain("The function is undefined at this coordinate."));
            }
            res.assurance.limitations = &["Values are rounded to binary64 precision."];
            res.assurance.convergence = "not_applicable";
            res.points.push([x, y]);
            res.coverage = [x, x];
            res.work = 1;
        }
        Maximum | Minimum => {
            let mut spec = main.clone();
            spec.expression = source;
            let mut request = win.request(vec![spec], req.angle_unit, 1024);
            request.extrema = true;
            let sampled = sample_bound(&request, &bindings)?;
            res.search_intervals = sampled.sample_count.saturating_sub(1);
            if let Some(c) = sampled.curves.into_iter().next() {
                if let Some(error) = c.error {
                    return Err(error);
                }
                res.truncated = c.truncated_extrema[usize::from(req.action == Maximum)];
                res.points = if req.action == Maximum {
                    c.maxima
                } else {
                    c.minima
                };
            }
            res.work = sampled.sample_count;
        }
        Root | XCal | Intersection if win.x_min == win.x_max => {
            // Closed ranges can meet at just one coordinate. Evaluate it
            // once instead of building a grid of identical samples.
            let x = win.x_min;
            let y = f.eval(x);
            let target = other
                .as_ref()
                .map_or(req.input.unwrap_or(0.0), |g| g.eval(x));
            if y.is_finite() && y == target {
                res.points.push([x, y]);
            }
            res.assurance.method = "direct_evaluation";
            res.assurance.limitations = &["Values are rounded to binary64 precision."];
            res.assurance.convergence = "not_applicable";
            res.tolerance = 0.0;
            res.tolerance_kind = "exact_binary64_comparison";
            res.work = if other.is_some() { 2 } else { 1 };
        }
        Root | XCal | Intersection => {
            res.search_intervals = SEARCH_INTERVALS;
            if let Some(g) = other.as_ref().filter(|_| req.action == Intersection) {
                if let Some((dom_intervals, isolated_pts, work)) =
                    coincident_common_domain(&f, g, win)
                {
                    res.assurance.method = "sampled_common_domain";
                    res.tolerance = COINCIDENCE_TOLERANCE;
                    res.tolerance_kind = "scaled_coincidence_check";
                    let (dom_intervals, extra) = without_gaps(&f, g, win, dom_intervals);
                    res.intervals = dom_intervals.iter().map(|iv| [iv.start, iv.end]).collect();
                    res.domain_intervals = dom_intervals;
                    res.points = isolated_pts;
                    res.work = work + extra;
                    return Ok(res);
                }
                res.search_intervals += SEARCH_INTERVALS;
            }
            let curve = isolate::Curve::new(&f, other.as_ref(), req.input.unwrap_or(0.0));
            let found = isolate::solve(&curve, win.x_min, win.x_max, SEARCH_INTERVALS);
            res.truncated = found.truncated;
            res.points = found.points.into_iter().map(|x| [x, f.eval(x)]).collect();
            res.intervals = found.flats.iter().map(|iv| [iv.start, iv.end]).collect();
            res.domain_intervals = found.flats;
            res.work = found.work;
        }
        Integral | AbsoluteIntegral | AreaBetween => {
            let [a, b] = req
                .bounds
                .ok_or_else(|| domain("Integral bounds are required."))?;
            if a.min(b) < lower || a.max(b) > upper {
                return Err(domain("Integral bounds exceed the selected curve domain."));
            }
            if !(b - a).is_finite() {
                return Err(domain("Integral bounds must have a finite span."));
            }
            res.coverage = [a.min(b), a.max(b)];
            if a == b {
                res.assurance.convergence = "not_applicable";
                res.integral = Some(0.0);
                return Ok(res);
            }
            let (lo, hi) = (a.min(b), a.max(b));
            if let Some(area) = f.wave_area(other.as_ref(), lo, hi, req.action != Integral) {
                res.integral = Some(if a > b && req.action == Integral {
                    -area
                } else {
                    area
                });
                res.assurance = Assurance::new(
                    "periodic_wave_area",
                    &["Too many cycles to shade reliably. Reduce the interval to inspect the curve."],
                );
                res.assurance.convergence = "not_applicable";
                res.tolerance = 0.;
                res.tolerance_kind = "not_applicable";
                return Ok(res);
            }
            let mut cuts = vec![lo];
            let (crossings, work, truncated) = area_cuts(&diff, lo, hi);
            res.search_intervals = SEARCH_INTERVALS;
            res.truncated = truncated;
            res.work = work;
            cuts.extend(crossings.into_iter().filter(|x| *x > lo && *x < hi));
            cuts.push(hi);
            let mut points = Vec::new();
            let left = f.for_integration([lo, hi], &mut points);
            let right = other
                .as_ref()
                .map(|g| g.for_integration([lo, hi], &mut points));
            let quadrature_evaluations = std::cell::Cell::new(0u32);
            let mut value = 0.0;
            for ab in cuts.windows(2) {
                let (l, h) = (ab[0], ab[1]);
                value += integrate_at(
                    &|x, low| {
                        quadrature_evaluations.set(quadrature_evaluations.get() + 1);
                        let y = left.eval_pair(x, low)
                            - right.as_ref().map_or(0.0, |g| g.eval_pair(x, low));
                        if req.action == Integral {
                            y
                        } else {
                            y.abs()
                        }
                    },
                    l,
                    h,
                    &points,
                    cuts.len() == 2
                        && (f.may_have_flat_tail()
                            || other.as_ref().is_some_and(|p| p.may_have_flat_tail())),
                )?;
                let mut polygon = Vec::with_capacity(130);
                for i in 0..=64 {
                    let x = l + (h - l) * f64::from(i) / 64.0;
                    polygon.push([x, f.eval(x)]);
                }
                for i in (0..=64).rev() {
                    let x = l + (h - l) * f64::from(i) / 64.0;
                    polygon.push([x, rhs(x)]);
                }
                if polygon.iter().flatten().any(|v| !v.is_finite()) {
                    return Err(domain("Undefined point in integral."));
                }
                res.polygons.push(polygon);
            }
            if left.unresolved() || right.as_ref().is_some_and(|g| g.unresolved()) {
                return Err(crate::numerical::unresolved_area());
            }
            res.work += quadrature_evaluations.get();
            res.integral = Some(if a > b && req.action == Integral {
                -value
            } else {
                value
            });
        }
    }
    Ok(res)
}

#[inline]
fn clean_zero_coord(v: f64) -> f64 {
    if v == 0.0 {
        0.0
    } else {
        v
    }
}

/// Split intervals of agreement at single numbers where a curve has no value, as at
/// 0 for x/x = 1. The samples can step over them.
fn without_gaps(
    f: &crate::CompiledProgram,
    g: &crate::CompiledProgram,
    win: Window,
    mut intervals: Vec<DomainInterval>,
) -> (Vec<DomainInterval>, u32) {
    let curve = isolate::Curve::new(f, Some(g), 0.0);
    isolate::settle_ends(&curve, [win.x_min, win.x_max], &mut intervals);
    let mut out = Vec::with_capacity(intervals.len());
    for mut rest in intervals {
        for x in curve.gaps(rest.start, rest.end) {
            if x > rest.start && x < rest.end {
                out.push(DomainInterval {
                    end: x,
                    end_inclusive: false,
                    ..rest
                });
                rest.start = x;
                rest.start_inclusive = false;
            }
        }
        out.push(rest);
    }
    (out, curve.work())
}

/// Detect whether `f` and `g` coincide on their common real domain inside `win`,
/// returning validated common-domain subintervals (with exact endpoint inclusivity)
/// and any isolated single-point common domains. Returns `None` if the curves are
/// not coincident (so normal isolated-intersection root finding runs).
fn coincident_common_domain(
    f: &crate::CompiledProgram,
    g: &crate::CompiledProgram,
    win: Window,
) -> Option<(Vec<DomainInterval>, Vec<[f64; 2]>, u32)> {
    const N: usize = SEARCH_INTERVALS as usize;
    let a = win.x_min;
    let b = win.x_max;
    let span = b - a;
    let y_span = (win.y_max - win.y_min).max(1.0);
    let identical_ops = f.ops() == g.ops() && f.angle_unit() == g.angle_unit();

    let mut work: u32 = 0;
    let mut xs = Vec::with_capacity(N + 1);
    let mut fx = Vec::with_capacity(N + 1);
    let mut gx = Vec::with_capacity(N + 1);
    let mut defined = Vec::with_capacity(N + 1);
    let mut defined_count = 0usize;
    // A tolerance in graph units can mark two separate parallel lines as
    // coincident. Compare at the scale of the evaluated values, and require
    // at least one exact agreement even when the roundoff is small.
    let agrees =
        |vf: f64, vg: f64| (vf - vg).abs() <= COINCIDENCE_TOLERANCE * vf.abs().max(vg.abs());
    let mut exact = identical_ops;
    let mut mismatch = false;

    for i in 0..=N {
        let x = if i == N {
            b
        } else {
            a + span * (i as f64 / N as f64)
        };
        let vf = f.eval(x);
        let vg = if identical_ops { vf } else { g.eval(x) };
        work += if identical_ops { 1 } else { 2 };
        let ok = vf.is_finite() && vg.is_finite();
        if ok {
            defined_count += 1;
            exact |= vf == vg;
            mismatch |= !identical_ops && !agrees(vf, vg);
        }
        xs.push(x);
        fx.push(vf);
        gx.push(vg);
        defined.push(ok);
    }

    if mismatch {
        return None;
    }

    // Check 32 off-grid points for differences hidden by the regular grid.
    const PHI_FRAC: f64 = 0.618_033_988_749_894_9;
    let mut probe_defined = 0usize;
    for k in 0..32 {
        let t = libm::fmod((k as f64 + 0.5) * PHI_FRAC, 1.0);
        let x = a + span * t;
        let vf = f.eval(x);
        let vg = if identical_ops { vf } else { g.eval(x) };
        work += if identical_ops { 1 } else { 2 };
        if vf.is_finite() && vg.is_finite() {
            probe_defined += 1;
            exact |= vf == vg;
            if !identical_ops && !agrees(vf, vg) {
                return None;
            }
        }
    }

    if !exact || (!identical_ops && (defined_count + probe_defined) < 16) {
        return None;
    }
    // Rounded values can agree at every sample although the curves differ, as
    // when both underflow to zero or a large offset hides a slope.
    if !identical_ops {
        let curve = isolate::Curve::new(f, Some(g), 0.0);
        let apart = |i: usize| curve.separates(xs[i], xs[i + 1], COINCIDENCE_TOLERANCE);
        if (0..N).any(|i| defined[i] && defined[i + 1] && apart(i)) {
            return None;
        }
    }

    if defined_count == 0 && probe_defined == 0 {
        return Some((Vec::new(), Vec::new(), work));
    }

    let both_ok = |x: f64| -> bool {
        let vf = f.eval(x);
        if !vf.is_finite() {
            return false;
        }
        identical_ops || g.eval(x).is_finite()
    };

    // Refine a domain transition between `x_good` (valid) and `x_bad` (invalid).
    // Returns `(boundary_x, boundary_is_inclusive)`.
    let refine_boundary = |mut x_good: f64, mut x_bad: f64, work: &mut u32| -> (f64, bool) {
        for _ in 0..54 {
            let m = 0.5 * (x_good + x_bad);
            if m == x_good || m == x_bad {
                break;
            }
            *work += if identical_ops { 1 } else { 2 };
            if both_ok(m) {
                x_good = m;
            } else {
                x_bad = m;
            }
        }
        let mut boundary = 0.5 * (x_good + x_bad);
        if boundary.abs() <= 1e-12 * span && (x_good.min(x_bad)..=x_good.max(x_bad)).contains(&0.0)
        {
            boundary = 0.0;
        } else if (boundary - a).abs() <= 1e-12 * span {
            boundary = a;
        } else if (boundary - b).abs() <= 1e-12 * span {
            boundary = b;
        }
        *work += if identical_ops { 1 } else { 2 };
        let inclusive = both_ok(boundary);
        (clean_zero_coord(boundary), inclusive)
    };

    // Detect an internal pole (unbounded divergence or non-finite point) strictly inside `(x0, x1)`
    // where both endpoints are finite, without splitting step jumps like `floor(x)`.
    let detect_internal_pole = |x0: f64,
                                x1: f64,
                                y0: f64,
                                y1: f64,
                                prog: &crate::CompiledProgram,
                                work: &mut u32|
     -> Option<f64> {
        let orig_jump = (y1 - y0).abs();
        let bound = y_span.max(y0.abs()).max(y1.abs()).max(1.0);
        let q1 = x0 + 0.25 * (x1 - x0);
        let q2 = x0 + 0.50 * (x1 - x0);
        let q3 = x0 + 0.75 * (x1 - x0);
        let v1 = prog.eval(q1);
        let v2 = prog.eval(q2);
        let v3 = prog.eval(q3);
        *work += 3;
        let pts = [(x0, y0), (q1, v1), (q2, v2), (q3, v3), (x1, y1)];
        let any_nonfinite = pts.iter().any(|(_, v)| !v.is_finite());
        let max_interior = [v1, v2, v3]
            .into_iter()
            .filter(|v| v.is_finite())
            .map(f64::abs)
            .fold(0.0_f64, f64::max);
        let mid_dev = if v2.is_finite() {
            (v2 - 0.5 * (y0 + y1)).abs()
        } else {
            f64::INFINITY
        };
        if !any_nonfinite
            && orig_jump < 0.5 * bound
            && mid_dev < 0.2 * bound
            && max_interior < 4.0 * bound
        {
            return None;
        }

        // Pick the quarter subinterval containing either non-finite endpoint or the largest jump.
        let mut best_sub = (x0, y0, x1, y1);
        let mut best_score = -1.0_f64;
        for w in pts.windows(2) {
            let (lx, ly) = w[0];
            let (rx, ry) = w[1];
            let score = if !ly.is_finite() || !ry.is_finite() {
                f64::INFINITY
            } else {
                (ry - ly).abs()
            };
            if score > best_score {
                best_score = score;
                best_sub = (lx, ly, rx, ry);
            }
        }

        let (mut lo, mut ylo, mut hi, mut yhi) = best_sub;
        let mut saw_nonfinite = !ylo.is_finite() || !yhi.is_finite();
        let mut max_seen = [y0, y1, v1, v2, v3]
            .into_iter()
            .filter(|v| v.is_finite())
            .map(f64::abs)
            .fold(0.0_f64, f64::max);

        for _ in 0..48 {
            let m = 0.5 * (lo + hi);
            if m == lo || m == hi {
                break;
            }
            let ym = prog.eval(m);
            *work += 1;
            if !ym.is_finite() {
                saw_nonfinite = true;
                lo = m;
                hi = m;
                break;
            }
            max_seen = max_seen.max(ym.abs());
            let dl = if ylo.is_finite() {
                (ym - ylo).abs()
            } else {
                f64::INFINITY
            };
            let dr = if yhi.is_finite() {
                (yhi - ym).abs()
            } else {
                f64::INFINITY
            };
            if dl >= dr {
                hi = m;
                yhi = ym;
            } else {
                lo = m;
                ylo = ym;
            }
        }

        // True pole/asymptote: either hit a non-finite point or grew unboundedly (`> 1e6 * bound`),
        // NOT a bounded step jump (e.g. `floor(x)` stays O(1) while sub-jump stays fixed).
        let is_pole = saw_nonfinite || max_seen > 1e6 * bound;
        if !is_pole {
            return None;
        }
        let mut x_pole = 0.5 * (lo + hi);
        if x_pole.abs() <= 1e-11 * span && x0 <= 0.0 && 0.0 <= x1 && !both_ok(0.0) {
            x_pole = 0.0;
        }
        Some(clean_zero_coord(x_pole))
    };

    let mut intervals: Vec<DomainInterval> = Vec::new();
    let mut isolated: Vec<[f64; 2]> = Vec::new();
    let mut current_start: Option<(f64, bool)> = if defined[0] {
        Some((clean_zero_coord(xs[0]), true))
    } else {
        None
    };

    let push_interval = |intervals: &mut Vec<DomainInterval>,
                         isolated: &mut Vec<[f64; 2]>,
                         start: f64,
                         start_inc: bool,
                         end: f64,
                         end_inc: bool| {
        if end > start + 1e-13 * span {
            intervals.push(DomainInterval {
                start: clean_zero_coord(start),
                end: clean_zero_coord(end),
                start_inclusive: start_inc,
                end_inclusive: end_inc,
            });
        } else if start_inc && end_inc {
            let y = f.eval(start);
            if y.is_finite() {
                isolated.push([clean_zero_coord(start), clean_zero_coord(y)]);
            }
        }
    };

    for i in 0..N {
        let x0 = xs[i];
        let x1 = xs[i + 1];
        match (defined[i], defined[i + 1]) {
            (true, true) => {
                // Check for a pole strictly between `x0` and `x1` in either `f` or `g`.
                let pole =
                    detect_internal_pole(x0, x1, fx[i], fx[i + 1], f, &mut work).or_else(|| {
                        if identical_ops {
                            None
                        } else {
                            detect_internal_pole(x0, x1, gx[i], gx[i + 1], g, &mut work)
                        }
                    });
                if let Some(xp) = pole {
                    if let Some((st, st_inc)) = current_start.take() {
                        push_interval(&mut intervals, &mut isolated, st, st_inc, xp, false);
                    }
                    current_start = Some((xp, false));
                }
            }
            (true, false) => {
                let (end_x, end_inc) = refine_boundary(x0, x1, &mut work);
                if let Some((st, st_inc)) = current_start.take() {
                    push_interval(&mut intervals, &mut isolated, st, st_inc, end_x, end_inc);
                }
            }
            (false, true) => {
                let (start_x, start_inc) = refine_boundary(x1, x0, &mut work);
                current_start = Some((start_x, start_inc));
            }
            (false, false) => {
                // Check if an isolated interior island exists at the midpoint.
                let mid = 0.5 * (x0 + x1);
                work += if identical_ops { 1 } else { 2 };
                if both_ok(mid) {
                    let (st, st_inc) = refine_boundary(mid, x0, &mut work);
                    let (en, en_inc) = refine_boundary(mid, x1, &mut work);
                    push_interval(&mut intervals, &mut isolated, st, st_inc, en, en_inc);
                }
            }
        }
    }

    if let Some((st, st_inc)) = current_start.take() {
        push_interval(
            &mut intervals,
            &mut isolated,
            st,
            st_inc,
            clean_zero_coord(xs[N]),
            true,
        );
    }

    Some((intervals, isolated, work))
}
