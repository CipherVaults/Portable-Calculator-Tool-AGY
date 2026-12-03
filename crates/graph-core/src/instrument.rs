//! Addressed graph calculations for the handheld and its desktop companion.
use crate::numerical::{domain, integrate};
use crate::sampler::{sample_bound, validate_functions_list, PlotType};
use crate::{
    compile, AngleUnit, FunctionSpec, GraphError, SampleRequest, SampleResult, TraceRequest,
};
use serde::{Deserialize, Serialize};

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
    sample: SampleResult,
}
pub fn dynamic_frame(req: DynamicRequest) -> Result<DynamicFrame, GraphError> {
    req.window.validate()?;
    let p = req.parameter;
    if !matches!(p.id.as_str(), "A" | "a" | "k" | "K") || p.step == 0.0 {
        return Err(domain("Select A or k and a nonzero parameter step."));
    }
    let steps = (p.end - p.start) / p.step;
    if !(0.0..200.0).contains(&steps) {
        return Err(domain("A sweep must contain 1 to 200 frames."));
    }
    let frame_count = 1 + libm::floor(steps + 16.0 * f64::EPSILON * steps.abs().max(1.0)) as u32;
    if frame_count > 200 || req.frame_index >= frame_count {
        return Err(domain("Frame index is outside the sweep."));
    }
    let parameter_value = p.start + f64::from(req.frame_index) * p.step;
    let sample = sample_bound(
        &req.window
            .request(req.functions, req.angle_unit, req.pixel_width),
        &[(&p.id, parameter_value)],
    )?;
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
#[derive(Serialize)]
pub struct SolveResult {
    points: Vec<[f64; 2]>,
    intervals: Vec<[f64; 2]>,
    integral: Option<f64>,
    polygons: Vec<Vec<[f64; 2]>>,
    quality: &'static str,
    coverage: [f64; 2],
    work: u32,
}

/// Search the finite window, refining crossings and local minima of the residual.
/// An interval around a pole can change sign; its candidate must still satisfy the residual.
fn zeros(f: &impl Fn(f64) -> f64, a: f64, b: f64) -> Result<(Vec<f64>, u32), GraphError> {
    const N: u32 = 512;
    let step = (b - a) / f64::from(N);
    let mut roots = Vec::new();
    let mut work = 0;
    let mut insert = |x: f64| {
        if roots
            .iter()
            .all(|old: &f64| (*old - x).abs() > 1e-8 * (1.0 + (b - a).abs()))
        {
            roots.push(x);
        }
    };
    let mut prev = (a, f(a));
    let mut before = prev;
    for i in 1..=N {
        let x = if i == N { b } else { a + f64::from(i) * step };
        let v = f(x);
        work += 1;
        if prev.1 == 0.0 {
            insert(prev.0);
        }
        if v == 0.0 {
            insert(x);
        }
        if prev.1.is_finite() && v.is_finite() && prev.1 * v < 0.0 {
            let (mut lo, mut hi) = (prev.0, x);
            for _ in 0..60 {
                let mid = lo + (hi - lo) * 0.5;
                let val = f(mid);
                work += 1;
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
            if f(candidate).abs() <= 1e-9 * prev.1.abs().min(v.abs()).max(1.0) {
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
                work += 2;
            }
            let candidate = lo + (hi - lo) * 0.5;
            if f(candidate).abs() <= 1e-11 * before.1.abs().min(v.abs()).min(1.0) {
                insert(candidate);
            }
        }
        before = prev;
        prev = (x, v);
    }
    roots.sort_by(f64::total_cmp);
    if roots.len() > 128 {
        return Err(domain(
            "Too many solutions in this window. Narrow the bounds.",
        ));
    }
    Ok((roots, work))
}

pub fn solve(req: SolveRequest) -> Result<SolveResult, GraphError> {
    use Action::*;
    req.window.validate()?;
    validate_functions_list(&req.functions)?;
    let lookup = |id: &str| {
        let mut choices = req
            .functions
            .iter()
            .filter(|spec| spec.enabled && spec.id == id);
        let found = choices
            .next()
            .ok_or_else(|| domain("Select an enabled function."))?;
        if choices.next().is_some() {
            return Err(domain("Curve identifiers must be unique."));
        }
        Ok(found)
    };
    let main = lookup(&req.selected_id)?;
    let f = compile(&main.expression, req.angle_unit)?;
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
        Some(compile(&lookup(id)?.expression, req.angle_unit)?)
    } else {
        None
    };
    let win = req.window;
    let coverage = [win.x_min, win.x_max];
    let mut res = SolveResult {
        points: Vec::new(),
        intervals: Vec::new(),
        integral: None,
        polygons: Vec::new(),
        quality: "binary64",
        coverage,
        work: 0,
    };
    let rhs = |x: f64| other.as_ref().map_or(0.0, |g| g.eval(x));
    let diff = |x: f64| f.eval(x) - rhs(x);
    match req.action {
        YCal | YIntercept => {
            let x = req.input.unwrap_or(0.0);
            let y = f.eval(x);
            if !y.is_finite() {
                return Err(domain("The function is undefined at this coordinate."));
            }
            res.points.push([x, y]);
            res.work = 1;
        }
        Maximum | Minimum => {
            let mut request = win.request(vec![main.clone()], req.angle_unit, 1024);
            request.extrema = true;
            let sampled = crate::sample(&request)?;
            if let Some(c) = sampled.curves.into_iter().next() {
                res.points = if req.action == Maximum {
                    c.maxima
                } else {
                    c.minima
                };
            }
            res.work = sampled.sample_count;
        }
        Root | XCal | Intersection => {
            if req.action == Intersection
                && req
                    .other_id
                    .as_deref()
                    .map(lookup)
                    .transpose()?
                    .is_some_and(|o| o.expression.trim() == main.expression.trim())
            {
                res.intervals.push(coverage);
            } else {
                let input = req.input.unwrap_or(0.0);
                let (xs, work) = zeros(&|x| diff(x) - input, win.x_min, win.x_max)?;
                res.points = xs.into_iter().map(|x| [x, f.eval(x)]).collect();
                res.work = work;
            }
        }
        Integral | AbsoluteIntegral | AreaBetween => {
            let [a, b] = req
                .bounds
                .ok_or_else(|| domain("Integral bounds are required."))?;
            if !(b - a).is_finite() {
                return Err(domain("Integral bounds must have a finite span."));
            }
            if a == b {
                res.integral = Some(0.0);
                return Ok(res);
            }
            let (lo, hi) = (a.min(b), a.max(b));
            let mut cuts = vec![lo];
            // Split only at isolated crossings. Coincident and zero curves contribute zero.
            let all_zero = (0..=32).all(|i| diff(lo + (hi - lo) * f64::from(i) / 32.0) == 0.0);
            if !all_zero {
                let (crossings, work) = zeros(&diff, lo, hi)?;
                res.work = work;
                cuts.extend(crossings.into_iter().filter(|x| *x > lo && *x < hi));
            }
            cuts.push(hi);
            let mut value = 0.0;
            for ab in cuts.windows(2) {
                let (l, h) = (ab[0], ab[1]);
                let area = integrate(&diff, l, h)?;
                value += if req.action == Integral {
                    area
                } else {
                    area.abs()
                };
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
            res.integral = Some(if a > b && req.action == Integral {
                -value
            } else {
                value
            });
        }
    }
    Ok(res)
}
