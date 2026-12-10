//! Cartesian projection for polar and parametric plots. The independent variable
//! always stays in the user's chosen unit, including trace and integral bounds.
use super::*;
use crate::numerical::{domain, integrate};

pub(super) struct Projection {
    kind: PlotType,
    y: CompiledProgram,
    x: Option<CompiledProgram>,
    unit: AngleUnit,
}
impl Projection {
    pub(super) fn new(
        spec: &FunctionSpec,
        kind: PlotType,
        unit: AngleUnit,
        bindings: &[(&str, f64)],
    ) -> Result<Self, GraphError> {
        let y = crate::compiler::compile_bound(spec.expression.trim(), unit, bindings)?;
        let x = if kind == PlotType::Parametric {
            Some(crate::compiler::compile_bound(
                spec.x_expression.as_deref().unwrap_or("t"),
                unit,
                bindings,
            )?)
        } else {
            None
        };
        Ok(Self { y, x, unit, kind })
    }
    pub(super) fn at(&self, t: f64) -> [f64; 2] {
        let y = self.y.eval(t);
        if self.kind == PlotType::Rect {
            [t, y]
        } else if let Some(x) = &self.x {
            [x.eval(t), y]
        } else {
            [
                y * crate::compiler::eval_cos(t, self.unit),
                y * crate::compiler::eval_sin(t, self.unit),
            ]
        }
    }
    fn tangent(&self, t: f64) -> [f64; 2] {
        let h = 0.0001 * t.abs().max(1.0);
        let (a, b, c, d) = (
            self.at(t - 2.0 * h),
            self.at(t - h),
            self.at(t + h),
            self.at(t + 2.0 * h),
        );
        std::array::from_fn(|i| ((a[i] - d[i]) + 8.0 * (c[i] - b[i])) / (12.0 * h))
    }
    pub(super) fn slope(&self, t: f64) -> (Option<f64>, DerivativeStatus) {
        if self.kind == PlotType::Rect {
            let derivative = self.y.classify_derivative(t);
            return (derivative.value, derivative.status);
        }
        let [dx, dy] = self.tangent(t);
        let slope = dy / dx;
        if slope.is_finite() && dx.abs() > 1e-12 * dy.abs() {
            (Some(clean_zero(slope)), DerivativeStatus::Finite)
        } else if dx.is_finite() && dy.is_finite() && dy.abs() > 0.0 {
            (None, DerivativeStatus::Vertical)
        } else {
            (None, DerivativeStatus::Unresolved)
        }
    }
}

pub(super) fn extreme(mut a: f64, mut b: f64, max: bool, eval: impl Fn(f64) -> f64) -> f64 {
    // Near a smooth vertex several adjacent x coordinates round to the same y.
    // Fit the original, well-separated samples before shrinking the bracket.
    let half = (b - a) * 0.5;
    let center = a + half;
    let middle = eval(center);
    let left = eval(a) - middle;
    let right = eval(b) - middle;
    let curvature = left + right;
    let offset = half * (left - right) / (2.0 * curvature);
    if (curvature < 0.0) == max && offset.abs() <= half {
        // Check the interpolation away from its three fitting points. A cusp or
        // a noticeably nonquadratic patch should retain the bracketed search.
        let tolerance = 16.0 * f64::EPSILON * (middle.abs() + left.abs() + right.abs());
        if [-0.5, 0.5].iter().all(|&t| {
            let predicted = middle + 0.5 * t * ((right - left) + t * curvature);
            (eval(center + t * half) - predicted).abs() <= tolerance
        }) {
            return center + offset;
        }
    }
    for _ in 0..58 {
        let l = a + (b - a) / 3.0;
        let r = b - (b - a) / 3.0;
        let yl = eval(l);
        let yr = eval(r);
        if yl == yr {
            a = l;
            b = r;
        } else if (yl < yr) == max {
            a = l;
        } else {
            b = r;
        }
    }
    a + (b - a) / 2.0
}

pub(super) fn area(
    range: &IntegralRange,
    value: f64,
    point: impl Fn(f64) -> [f64; 2],
) -> Result<IntegralArea, GraphError> {
    let mut path = Vec::with_capacity(129);
    for i in 0..=128 {
        let t = if i == 128 {
            range.b
        } else {
            range.a + (range.b - range.a) * (f64::from(i) / 128.0)
        };
        let p = point(t);
        if !p.iter().all(|v| v.is_finite()) {
            return Err(domain("The integral crosses an undefined point."));
        }
        path.push(p);
    }
    Ok(IntegralArea {
        a: range.a,
        b: range.b,
        value,
        segments: vec![path],
    })
}

pub(super) fn trace(spec: &FunctionSpec, kind: PlotType, req: &TraceRequest) -> TraceValue {
    let mut value = TraceValue {
        id: spec.id.clone(),
        expression: spec.expression.clone(),
        enabled: spec.enabled,
        x_coordinate: None,
        y: None,
        dy_dx: None,
        derivative_status: None,
        snap: None,
        error: None,
    };
    if spec.enabled && !spec.expression.trim().is_empty() && in_domain(spec, kind, req.x) {
        match Projection::new(spec, kind, req.angle_unit, &[]) {
            Err(err) => value.error = Some(err),
            Ok(p) => {
                let [x, y] = p.at(req.x);
                if x.is_finite() && y.is_finite() {
                    value.x_coordinate = Some(clean_zero(x));
                    value.y = Some(clean_zero(y));
                    let (slope, status) = p.slope(req.x);
                    value.dy_dx = slope;
                    value.derivative_status = Some(status);
                } else {
                    value.derivative_status = Some(DerivativeStatus::DomainError);
                }
            }
        }
    }
    value
}

fn crossing(p: &Projection, mut a: f64, mut b: f64, axis: usize) -> Option<[f64; 2]> {
    let start = p.at(a)[axis];
    let end = p.at(b)[axis];
    if start == 0.0 {
        return Some(p.at(a));
    }
    if end == 0.0 {
        return Some(p.at(b));
    }
    if start.is_sign_negative() == end.is_sign_negative() {
        return None;
    }
    for _ in 0..48 {
        let m = a + (b - a) * 0.5;
        let v = p.at(m)[axis];
        if !v.is_finite() {
            return None;
        }
        if v == 0.0 {
            return Some(p.at(m));
        }
        if v.is_sign_negative() == start.is_sign_negative() {
            a = m;
        } else {
            b = m;
        }
    }
    Some(p.at(a + (b - a) * 0.5))
}

pub(super) fn sample_curve(
    req: &SampleRequest,
    spec: &FunctionSpec,
    kind: PlotType,
    bindings: &[(&str, f64)],
) -> Result<(CurveSample, u32), GraphError> {
    let mut curve = CurveSample::empty(spec, kind);
    let lo = spec.parameter_min.or(req.parameter_min).unwrap_or(0.0);
    let turn = match req.angle_unit {
        AngleUnit::Rad => core::f64::consts::TAU,
        AngleUnit::Deg => 360.0,
        AngleUnit::Grad => 400.0,
    };
    let hi = spec.parameter_max.or(req.parameter_max).unwrap_or(turn);
    if lo >= hi || !(hi - lo).is_finite() {
        return Err(domain("Parameter bounds must be finite and increasing."));
    }
    let pitch = spec.parameter_pitch.or(req.parameter_pitch);
    let intervals = if let Some(pitch) = pitch {
        let n = libm::ceil((hi - lo) / pitch).max(1.0);
        if n > f64::from(MAX_PIXEL_WIDTH) {
            return Err(domain(
                "Parameter pitch exceeds the per-curve sampling budget.",
            ));
        }
        n as u32
    } else {
        req.pixel_width
    };
    if !spec.enabled || spec.expression.trim().is_empty() {
        return Ok((curve, intervals + 1));
    }
    let step = pitch.unwrap_or((hi - lo) / f64::from(intervals));
    let parameter = |i| {
        if i == intervals {
            hi
        } else {
            lo + f64::from(i) * step
        }
    };
    let proj = match Projection::new(spec, kind, req.angle_unit, bindings) {
        Ok(p) => p,
        Err(e) => {
            curve.error = Some(e);
            return Ok((curve, intervals + 1));
        }
    };
    let scale = [req.x_max - req.x_min, req.y_max - req.y_min];
    let tol = 1e-7 * scale[0];
    let mut path: Vec<[f64; 2]> = Vec::new();
    for i in 0..=intervals {
        let t = parameter(i);
        let previous_t = parameter(i.saturating_sub(1));
        let point = proj.at(t);
        let valid = point.iter().all(|v| v.is_finite())
            && point[0] >= req.x_min - 2.0 * scale[0]
            && point[0] <= req.x_max + 2.0 * scale[0]
            && point[1] >= req.y_min - 2.0 * scale[1]
            && point[1] <= req.y_max + 2.0 * scale[1];
        if !valid {
            if !path.is_empty() {
                curve.segments.push(core::mem::take(&mut path));
            }
            continue;
        }
        if let Some(prev) = path.last() {
            let mid = proj.at(previous_t + (t - previous_t) * 0.5);
            let discontinuous = (0..2).any(|i| {
                !mid[i].is_finite() || (mid[i] - (point[i] + prev[i]) * 0.5).abs() > scale[i] * 0.05
            });
            if discontinuous {
                curve.segments.push(core::mem::take(&mut path));
                if curve.discontinuities.len() < MAX_DISCONTINUITIES_PER_CURVE {
                    curve
                        .discontinuities
                        .push(previous_t + (t - previous_t) * 0.5);
                }
            } else {
                if curve.roots.len() < MAX_ROOTS_PER_CURVE {
                    if let Some(p) = crossing(&proj, previous_t, t, 1) {
                        if !curve.roots.iter().any(|v| (v - p[0]).abs() <= tol) {
                            curve.roots.push(p[0]);
                        }
                    }
                }
                if curve.y_intercept.is_none() {
                    curve.y_intercept = crossing(&proj, previous_t, t, 0).map(|p| p[1]);
                }
                if req.extrema && path.len() >= 2 {
                    let l = path[path.len() - 2][1];
                    let m = prev[1];
                    let r = point[1];
                    let high = m >= l && m > r;
                    let low = m <= l && m < r;
                    if (high && curve.maxima.len() < 64) || (low && curve.minima.len() < 64) {
                        let at =
                            extreme(parameter(i.saturating_sub(2)), t, high, |t| proj.at(t)[1]);
                        let vertex = proj.at(at);
                        if high {
                            curve.maxima.push(vertex);
                        } else {
                            curve.minima.push(vertex);
                        }
                    }
                }
            }
        }
        path.push(point);
    }
    if !path.is_empty() {
        curve.segments.push(path);
    }
    curve.roots.sort_by(f64::total_cmp);
    if let Some(range) = req.integral.as_ref().filter(|r| r.id == spec.id) {
        let value = integrate(&|t| proj.at(t)[1] * proj.tangent(t)[0], range.a, range.b)?;
        curve.integral = Some(area(range, value, |t| proj.at(t))?);
    }
    Ok((curve, intervals + 1))
}

#[derive(Clone, Copy)]
struct Edge {
    a: [f64; 2],
    b: [f64; 2],
    curve: usize,
}
impl Edge {
    fn cross(self, other: Self) -> Option<[f64; 2]> {
        let cross = |a: [f64; 2], b: [f64; 2]| a[0] * b[1] - a[1] * b[0];
        let sub = |a: [f64; 2], b: [f64; 2]| [a[0] - b[0], a[1] - b[1]];
        let u = sub(self.b, self.a);
        let v = sub(other.b, other.a);
        let den = cross(u, v);
        if den == 0.0 {
            return None;
        }
        let d = sub(other.a, self.a);
        let s = cross(d, v) / den;
        let t = cross(d, u) / den;
        if (0.0..=1.0).contains(&s) && (0.0..=1.0).contains(&t) {
            Some([self.a[0] + s * u[0], self.a[1] + s * u[1]])
        } else {
            None
        }
    }
}

pub(super) fn intersections(
    curves: &[CurveSample],
    req: &SampleRequest,
) -> Result<Vec<IntersectionPoint>, GraphError> {
    // Compare only edges sharing screen cells. The fixed grid and limit on
    // reported solutions keep the common two-curve path inexpensive.
    const N: usize = 32;
    let mut insertions = 0usize;
    let mut comparisons = 0usize;
    let limit = || {
        GraphError::new("expression_too_complex",Some("functions".to_string()),"The projected intersection search exceeded its budget. Narrow the parameter range or reduce the pixel width.",None)
    };
    let mut cells = vec![Vec::<usize>::new(); N * N];
    let mut edges: Vec<Edge> = Vec::new();
    let mut seen = Vec::new();
    let mut hits: Vec<IntersectionPoint> = Vec::new();
    let bucket = |x: f64, lo: f64, hi: f64| (((x - lo) / (hi - lo) * N as f64) as usize).min(N - 1);
    for (ci, curve) in curves.iter().enumerate() {
        for w in curve.segments.iter().flat_map(|s| s.windows(2)) {
            let e = Edge {
                a: w[0],
                b: w[1],
                curve: ci,
            };
            if e.a[0].min(e.b[0]) > req.x_max
                || e.a[0].max(e.b[0]) < req.x_min
                || e.a[1].min(e.b[1]) > req.y_max
                || e.a[1].max(e.b[1]) < req.y_min
            {
                continue;
            }
            if e.a == e.b {
                continue;
            }
            let len = edges.len();
            let (x1, x2) = (
                bucket(e.a[0], req.x_min, req.x_max),
                bucket(e.b[0], req.x_min, req.x_max),
            );
            let (y1, y2) = (
                bucket(e.a[1], req.y_min, req.y_max),
                bucket(e.b[1], req.y_min, req.y_max),
            );
            for y in y1.min(y2)..=y1.max(y2) {
                for x in x1.min(x2)..=x1.max(x2) {
                    let cell = &mut cells[y * N + x];
                    insertions += 1;
                    comparisons += cell.len();
                    if insertions > 131_072 || comparisons > 1_000_000 {
                        return Err(limit());
                    }
                    for &j in cell.iter() {
                        if edges[j].curve == ci || seen[j] == len {
                            continue;
                        }
                        seen[j] = len;
                        if let Some([ix, iy]) = e.cross(edges[j]) {
                            let other = &curves[edges[j].curve].id;
                            if !hits.iter().any(|h| {
                                h.fn_a == *other
                                    && h.fn_b == curve.id
                                    && (h.x - ix).abs() < 1e-7 * (req.x_max - req.x_min)
                                    && (h.y - iy).abs() < 1e-7 * (req.y_max - req.y_min)
                            }) {
                                hits.push(IntersectionPoint {
                                    fn_a: other.clone(),
                                    fn_b: curve.id.clone(),
                                    x: ix,
                                    y: iy,
                                });
                                if hits.len() == MAX_INTERSECTIONS {
                                    return Ok(hits);
                                }
                            }
                        }
                    }
                    cell.push(len);
                }
            }
            edges.push(e);
            seen.push(usize::MAX);
        }
    }
    Ok(hits)
}
