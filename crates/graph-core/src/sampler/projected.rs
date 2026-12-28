//! Cartesian projection for polar and parametric plots. The independent variable
//! always stays in the user's chosen unit, including trace and integral bounds.
use super::*;
use crate::compiler::Landmarks;
use crate::numerical::{domain, integrate_at};

pub(crate) struct Projection {
    kind: PlotType,
    y: CompiledProgram,
    x: Option<CompiledProgram>,
    unit: AngleUnit,
}
impl Projection {
    pub(crate) fn new(
        spec: &FunctionSpec,
        kind: PlotType,
        unit: AngleUnit,
        bindings: &[(&str, f64)],
    ) -> Result<Self, GraphError> {
        let y = crate::compiler::compile_bound(spec.expression.trim(), unit, bindings)?;
        let x = if kind == PlotType::Parametric {
            let source = spec.x_expression.as_deref().unwrap_or("t");
            Some(
                crate::compiler::compile_bound(source, unit, bindings).map_err(|mut error| {
                    if error.field.as_deref() == Some("expression") {
                        error.field = Some("xExpression".into());
                    }
                    error
                })?,
            )
        } else {
            None
        };
        Ok(Self { y, x, unit, kind })
    }
    pub(crate) fn at(&self, t: f64) -> [f64; 2] {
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
    // For polar curves the independent variable may be in degrees or
    // gradians. The derivative of the angle includes radians per unit.
    fn polar_tangent(&self, t: f64, dr: f64) -> [f64; 2] {
        let c = crate::compiler::eval_cos(t, self.unit);
        let s = crate::compiler::eval_sin(t, self.unit);
        let angular = self.y.eval(t) * crate::compiler::angle_scale(self.unit);
        [dr * c - angular * s, dr * s + angular * c]
    }

    // The line integral y dx needs only dx/dt. Quadrature samples the
    // endpoints for a magnitude check, so take the interior limit there.
    fn integrand(&self, t: f64, bounds: [f64; 2], amplitude: (f64, f64)) -> (f64, f64) {
        let [lo, hi] = bounds;
        let inside = if t == lo {
            t.next_up()
        } else if t == hi {
            t.next_down()
        } else {
            t
        };
        let point = self.at(t);
        if !point.iter().all(|v| v.is_finite()) {
            return (f64::NAN, 0.0);
        }
        let dx = if let Some(x) = &self.x {
            x.integral_derivative(inside, bounds)
        } else {
            self.y
                .integral_derivative(inside, bounds)
                .map(|dr| self.polar_tangent(inside, dr)[0])
        };
        // The rounding of dx/dt itself has no bound here: allow a few units
        // in the last place.
        let (y, e) = amplitude;
        let turn = if self.x.is_some() {
            1.0
        } else {
            crate::compiler::eval_sin(t, self.unit)
        };
        let dx = dx.unwrap_or(f64::NAN);
        let value = y * turn * dx;
        (
            value,
            (e * turn * dx).abs() + 2.0 * f64::EPSILON * value.abs(),
        )
    }

    pub(crate) fn slope(&self, t: f64, bounds: [f64; 2]) -> (Option<f64>, DerivativeStatus) {
        use DerivativeStatus::{Cusp, DomainError, Finite, Unresolved, Vertical};
        let y = self.y.derivative_in(t, bounds);
        if self.kind == PlotType::Rect {
            return (y.value, y.status);
        }
        let [dx, dy] = if let Some(x) = &self.x {
            let x = x.derivative_in(t, bounds);
            match (x.status, y.status) {
                (DomainError, _) | (_, DomainError) => return (None, DomainError),
                (Finite, Finite) => match (x.value, y.value) {
                    (Some(dx), Some(dy)) => [dx, dy],
                    _ => return (None, Unresolved),
                },
                (Finite, Vertical) => return (None, Vertical),
                (Vertical, Finite) => return (Some(0.0), Finite),
                (Cusp, Finite) if y.value != Some(0.0) => return (None, Cusp),
                (Finite, Cusp) if x.value != Some(0.0) => return (None, Cusp),
                _ => return (None, Unresolved),
            }
        } else if let Some(dr) = y.value {
            self.polar_tangent(t, dr)
        } else if y.status == Vertical {
            // An infinite radius derivative dominates angular motion.
            [
                crate::compiler::eval_cos(t, self.unit),
                crate::compiler::eval_sin(t, self.unit),
            ]
        } else {
            return (None, y.status);
        };
        if !dx.is_finite() || !dy.is_finite() || (dx == 0.0 && dy == 0.0) {
            return (None, Unresolved);
        }
        if dx == 0.0 {
            return (None, Vertical);
        }
        let slope = dy / dx;
        if slope.is_finite() {
            (Some(clean_zero(slope)), Finite)
        } else {
            (None, Unresolved)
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
                    let (slope, status) = p.slope(req.x, curve_domain(spec, kind));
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
        let interval = [range.a.min(range.b), range.a.max(range.b)];
        let mut landmarks = Landmarks::default();
        // Projected area uses y dx. A scale too small to affect the
        // rendered position can still hide a pole in dx/dt.
        if range.a != range.b
            && proj
                .x
                .as_ref()
                .is_some_and(|x| x.has_possible_pole(interval))
        {
            return Err(crate::numerical::unresolved_area());
        }
        let y = landmarks.add(&proj.y, interval);
        let sum = integrate_at(
            &|t, low| proj.integrand(t, interval, y.eval_bounded(t, low)),
            range.a,
            range.b,
            None,
            &landmarks,
            proj.y.may_have_flat_tail(),
        )?;
        if range.a != range.b && (y.unresolved() || (sum.limited && !sum.near)) {
            return Err(crate::numerical::unresolved_area());
        }
        curve.integral = Some(area(range, sum.value, |t| proj.at(t))?);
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
