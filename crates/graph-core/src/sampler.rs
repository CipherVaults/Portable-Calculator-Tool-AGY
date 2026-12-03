//! Deterministic `libm`-only adaptive curve sampler, discontinuity/pole/domain
//! detector, root & pair-intersection finder, cursor trace, and Table of Values.
#![forbid(unsafe_code)]

mod projected;
use serde::{Deserialize, Serialize};

use crate::compiler::{compile, AngleUnit, CompiledProgram, GraphError};

/// Maximum simultaneous functions supported in one graphing request.
pub const MAX_FUNCTIONS: usize = 6;

/// Minimum allowed `pixelWidth` for `graph.sample`.
pub const MIN_PIXEL_WIDTH: u32 = 16;

/// Maximum allowed `pixelWidth` for `graph.sample`.
pub const MAX_PIXEL_WIDTH: u32 = 2400;

/// Default `pixelWidth` when omitted.
pub const DEFAULT_PIXEL_WIDTH: u32 = 800;

/// Maximum rows permitted in `graph.table`.
pub const MAX_TABLE_ROWS: u32 = 200;

/// Maximum roots reported per curve.
const MAX_ROOTS_PER_CURVE: usize = 64;

/// Maximum pair intersections reported per `graph.sample`.
const MAX_INTERSECTIONS: usize = 64;

/// Maximum discontinuities reported per curve.
const MAX_DISCONTINUITIES_PER_CURVE: usize = 128;

fn default_true() -> bool {
    true
}

fn default_pixel_width() -> u32 {
    DEFAULT_PIXEL_WIDTH
}

/// Normalize `-0.0` to `+0.0` so JSON formatting is 100% canonical.
#[inline]
fn clean_zero(v: f64) -> f64 {
    if v == 0.0 {
        0.0
    } else {
        v
    }
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PlotType {
    #[default]
    Rect,
    Polar,
    Parametric,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct IntegralRange {
    pub id: String,
    pub a: f64,
    pub b: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct IntegralArea {
    pub a: f64,
    pub b: f64,
    pub value: f64,
    pub segments: Vec<Vec<[f64; 2]>>,
}

/// Specification of a single `y = f(x)` slot.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FunctionSpec {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub x_expression: Option<String>,
    pub id: String,
    pub expression: String,
    #[serde(default = "default_true")]
    pub enabled: bool,
}

/// Request payload for `graph.sample`.
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SampleRequest {
    #[serde(default)]
    pub plot_type: PlotType,
    pub parameter_min: Option<f64>,
    pub parameter_max: Option<f64>,
    #[serde(default)]
    pub extrema: bool,
    pub integral: Option<IntegralRange>,
    pub functions: Vec<FunctionSpec>,
    pub x_min: f64,
    pub x_max: f64,
    pub y_min: f64,
    pub y_max: f64,
    #[serde(default = "default_pixel_width")]
    pub pixel_width: u32,
    #[serde(default)]
    pub angle_unit: AngleUnit,
}

/// Sampled polyline segments, roots, y-intercept, and discontinuity markers for one curve.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CurveSample {
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub minima: Vec<[f64; 2]>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub maxima: Vec<[f64; 2]>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub integral: Option<IntegralArea>,
    pub id: String,
    pub expression: String,
    pub enabled: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<GraphError>,
    pub segments: Vec<Vec<[f64; 2]>>,
    pub roots: Vec<f64>,
    pub y_intercept: Option<f64>,
    pub discontinuities: Vec<f64>,
}

/// Visible intersection between two curves `fn_a(x) = fn_b(x)`.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IntersectionPoint {
    pub fn_a: String,
    pub fn_b: String,
    pub x: f64,
    pub y: f64,
}

/// Result payload for `graph.sample`.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SampleResult {
    pub x_min: f64,
    pub x_max: f64,
    pub y_min: f64,
    pub y_max: f64,
    pub pixel_width: u32,
    pub angle_unit: AngleUnit,
    pub sample_count: u32,
    pub curves: Vec<CurveSample>,
    pub intersections: Vec<IntersectionPoint>,
}

/// Request payload for `graph.trace`.
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TraceRequest {
    #[serde(default)]
    pub plot_type: PlotType,
    pub functions: Vec<FunctionSpec>,
    pub x: f64,
    #[serde(default)]
    pub angle_unit: AngleUnit,
    #[serde(default)]
    pub snap_x_range: Option<[f64; 2]>,
}

/// Nearest notable feature (root or y-intercept) snap hint for a traced curve.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TraceSnap {
    pub kind: &'static str,
    pub x: f64,
    pub y: f64,
}

/// Evaluation + numeric derivative at cursor `x` for one curve.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TraceValue {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub x_coordinate: Option<f64>,
    pub id: String,
    pub expression: String,
    pub enabled: bool,
    pub y: Option<f64>,
    pub dy_dx: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<GraphError>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub snap: Option<TraceSnap>,
}

/// Result payload for `graph.trace`.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TraceResult {
    pub x: f64,
    pub angle_unit: AngleUnit,
    pub values: Vec<TraceValue>,
}

/// Request payload for `graph.table`.
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TableRequest {
    #[serde(default)]
    pub derivatives: bool,
    pub functions: Vec<FunctionSpec>,
    pub x_start: f64,
    pub x_step: f64,
    pub count: u32,
    #[serde(default)]
    pub angle_unit: AngleUnit,
}

/// Column header metadata for `graph.table`.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TableColumn {
    pub id: String,
    pub expression: String,
    pub enabled: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<GraphError>,
}

/// One row of `graph.table` containing `x` and `f_i(x)` for every column.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TableRow {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub derivatives: Option<Vec<Option<f64>>>,
    pub x: f64,
    pub values: Vec<Option<f64>>,
}

/// Result payload for `graph.table`.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TableResult {
    pub x_start: f64,
    pub x_step: f64,
    pub count: u32,
    pub angle_unit: AngleUnit,
    pub columns: Vec<TableColumn>,
    pub rows: Vec<TableRow>,
}

pub(crate) fn validate_functions_list(functions: &[FunctionSpec]) -> Result<(), GraphError> {
    if functions.len() > MAX_FUNCTIONS {
        return Err(GraphError::new(
            "too_many_functions",
            Some("functions".to_string()),
            format!("At most {MAX_FUNCTIONS} simultaneous functions are supported."),
            None,
        ));
    }
    for (idx, f) in functions.iter().enumerate() {
        if f.id.is_empty() || f.id.len() > 32 {
            return Err(GraphError::new(
                "invalid_function_id",
                Some(format!("functions[{idx}].id")),
                "Function id must be 1..=32 bytes.",
                None,
            ));
        }
    }
    Ok(())
}

/// Result of probing a suspiciously steep interval `[x0, x1]` with finite endpoints.
enum IntervalSplit {
    Continuous,
    Discontinuous {
        x_break: f64,
        /// Optional refined left endpoint just before a step jump (e.g. `floor(x)`).
        left_edge: Option<[f64; 2]>,
        /// Optional refined right endpoint just after a step jump.
        right_edge: Option<[f64; 2]>,
    },
}

/// Probe `[x0, x1]` via bounded 8-step bisection to distinguish true discontinuities
/// (vertical asymptotes / poles like `1/x`, `tan(x)`, `1/(x-2)` and step jumps like
/// `floor(x)`, `ceil(x)`, `sign(x)`) from smooth steep curves (like `x^3`, `sin(20x)`).
pub(crate) fn has_section_break(prog: &CompiledProgram, a: f64, b: f64, extent: f64) -> bool {
    let y0 = prog.eval(a);
    let y1 = prog.eval(b);
    let mid = prog.eval((a + b) * 0.5);
    if !y0.is_finite() || !y1.is_finite() || !mid.is_finite() {
        return true;
    }
    let bound = extent.max(y0.abs()).max(y1.abs());
    if (y1 - y0).abs().max((mid - (y0 + y1) * 0.5).abs()) < 0.005 * bound {
        return false;
    }
    !matches!(
        classify_steep_interval(prog, a, y0, b, y1, -bound, bound),
        IntervalSplit::Continuous
    )
}

fn classify_steep_interval(
    prog: &CompiledProgram,
    x0: f64,
    y0: f64,
    x1: f64,
    y1: f64,
    y_min: f64,
    y_max: f64,
) -> IntervalSplit {
    let y_span = (y_max - y_min).max(1e-12);
    let dy_orig = libm::fabs(y1 - y0);
    let y_hi_bound = y_max + 20.0 * y_span;
    let y_lo_bound = y_min - 20.0 * y_span;

    let mut a = x0;
    let mut ya = y0;
    let mut b = x1;
    let mut yb = y1;
    let mut saw_nonfinite = false;
    let mut saw_blowup = false;

    for _ in 0..8 {
        let m = 0.5 * (a + b);
        let ym = prog.eval(m);
        if !ym.is_finite() {
            saw_nonfinite = true;
            a = m;
            b = m;
            break;
        }
        if ym > y_hi_bound || ym < y_lo_bound {
            saw_blowup = true;
        }
        let dl = libm::fabs(ym - ya);
        let dr = libm::fabs(yb - ym);
        if dl >= dr {
            b = m;
            yb = ym;
        } else {
            a = m;
            ya = ym;
        }
    }

    if saw_nonfinite {
        return IntervalSplit::Discontinuous {
            x_break: clean_zero(0.5 * (a + b)),
            left_edge: None,
            right_edge: None,
        };
    }

    let dy_sub = libm::fabs(yb - ya);
    let x_break = clean_zero(0.5 * (a + b));

    // Pole / asymptote: magnitude blew up or sub-interval jump grew / flipped sign across viewport
    if saw_blowup
        || dy_sub > dy_orig * 1.25
        || ((ya > y_max + y_span && yb < y_min - y_span)
            || (ya < y_min - y_span && yb > y_max + y_span))
    {
        return IntervalSplit::Discontinuous {
            x_break,
            left_edge: None,
            right_edge: None,
        };
    }

    // Step jump discontinuity (e.g., `floor(x)`, `ceil(x)`, `sign(x)`):
    // After 8 halvings (1/256 width), a smooth function shrinks dy by ~1/256,
    // whereas a step jump retains almost the entire dy_orig (>= 0.45 * dy_orig).
    if dy_orig > 0.01 * y_span && dy_sub >= 0.45 * dy_orig {
        let left_edge = if ya >= y_min - 2.0 * y_span && ya <= y_max + 2.0 * y_span {
            Some([clean_zero(a), clean_zero(ya)])
        } else {
            None
        };
        let right_edge = if yb >= y_min - 2.0 * y_span && yb <= y_max + 2.0 * y_span {
            Some([clean_zero(b), clean_zero(yb)])
        } else {
            None
        };
        return IntervalSplit::Discontinuous {
            x_break,
            left_edge,
            right_edge,
        };
    }

    IntervalSplit::Continuous
}

/// Refine the domain boundary where `f(x_bad)` is non-finite and `f(x_good)` is finite
/// (e.g., `sqrt(x)` at `x = 0` or `ln(x)` approaching `0+`).
fn refine_domain_boundary(
    prog: &CompiledProgram,
    mut x_bad: f64,
    mut x_good: f64,
    y_min: f64,
    y_max: f64,
) -> Option<[f64; 2]> {
    let y_span = (y_max - y_min).max(1e-12);
    let y_lo = y_min - 2.0 * y_span;
    let y_hi = y_max + 2.0 * y_span;
    let mut best_x = x_good;
    let mut best_y = prog.eval(x_good);

    for _ in 0..16 {
        let m = 0.5 * (x_bad + x_good);
        let ym = prog.eval(m);
        if ym.is_finite() && ym >= y_lo && ym <= y_hi {
            x_good = m;
            best_x = m;
            best_y = ym;
        } else {
            x_bad = m;
        }
    }

    // Snap tiny values near 0.0 (e.g. sqrt(0) boundary) cleanly to exact 0.0 if valid
    if libm::fabs(best_x) < 1e-6 * libm::fabs(x_good - x_bad).max(1e-6) {
        let y0 = prog.eval(0.0);
        if y0.is_finite() && y0 >= y_lo && y0 <= y_hi {
            best_x = 0.0;
            best_y = y0;
        }
    }

    if best_y.is_finite() && best_y >= y_lo && best_y <= y_hi {
        Some([clean_zero(best_x), clean_zero(best_y)])
    } else {
        None
    }
}

/// Bisect a root of `f(x) = 0` on `[a, b]` where `ya` and `yb` have opposite signs.
fn bisect_root(
    prog: &CompiledProgram,
    mut a: f64,
    mut ya: f64,
    mut b: f64,
    y_span: f64,
) -> Option<f64> {
    for _ in 0..48 {
        let m = 0.5 * (a + b);
        let ym = prog.eval(m);
        if !ym.is_finite() {
            return None;
        }
        if ym == 0.0 {
            a = m;
            b = m;
            break;
        }
        if (ya < 0.0 && ym < 0.0) || (ya > 0.0 && ym > 0.0) {
            a = m;
            ya = ym;
        } else {
            b = m;
        }
    }
    let mut r = 0.5 * (a + b);
    if libm::fabs(r) < 1e-12 {
        let y0 = prog.eval(0.0);
        if y0.is_finite() && libm::fabs(y0) < 1e-9 * y_span.max(1.0) {
            r = 0.0;
        }
    }
    let yr = prog.eval(r);
    if yr.is_finite() && libm::fabs(yr) < 1e-5 * y_span.max(1.0) {
        Some(clean_zero(r))
    } else {
        None
    }
}

/// Golden-section minimization of `|f(x)|` to catch even-multiplicity touching roots (e.g., `x^2 = 0`).
fn refine_touching_root(
    prog: &CompiledProgram,
    mut a: f64,
    mut b: f64,
    y_span: f64,
) -> Option<f64> {
    const INV_PHI: f64 = 0.6180339887498949;
    let mut c = b - (b - a) * INV_PHI;
    let mut d = a + (b - a) * INV_PHI;
    let mut fc = libm::fabs(prog.eval(c));
    let mut fd = libm::fabs(prog.eval(d));
    if !fc.is_finite() || !fd.is_finite() {
        return None;
    }
    for _ in 0..40 {
        if fc < fd {
            b = d;
            d = c;
            fd = fc;
            c = b - (b - a) * INV_PHI;
            fc = libm::fabs(prog.eval(c));
            if !fc.is_finite() {
                return None;
            }
        } else {
            a = c;
            c = d;
            fc = fd;
            d = a + (b - a) * INV_PHI;
            fd = libm::fabs(prog.eval(d));
            if !fd.is_finite() {
                return None;
            }
        }
    }
    let mut r = 0.5 * (a + b);
    if libm::fabs(r) < 1e-10 {
        let y0 = prog.eval(0.0);
        if y0.is_finite() && libm::fabs(y0) < 1e-7 * y_span.max(1.0) {
            r = 0.0;
        }
    }
    let yr = prog.eval(r);
    if yr.is_finite() && libm::fabs(yr) < 1e-6 * y_span.max(1.0) {
        Some(clean_zero(r))
    } else {
        None
    }
}

/// Bisect an intersection `f_a(x) - f_b(x) = 0` on `[a, b]` with opposite difference signs.
fn bisect_intersection(
    pa: &CompiledProgram,
    pb: &CompiledProgram,
    mut a: f64,
    mut da: f64,
    mut b: f64,
    y_span: f64,
) -> Option<[f64; 2]> {
    for _ in 0..48 {
        let m = 0.5 * (a + b);
        let ya = pa.eval(m);
        let yb = pb.eval(m);
        if !ya.is_finite() || !yb.is_finite() {
            return None;
        }
        let dm = ya - yb;
        if dm == 0.0 {
            a = m;
            b = m;
            break;
        }
        if (da < 0.0 && dm < 0.0) || (da > 0.0 && dm > 0.0) {
            a = m;
            da = dm;
        } else {
            b = m;
        }
    }
    let mut x = 0.5 * (a + b);
    if libm::fabs(x) < 1e-12 {
        x = 0.0;
    }
    let ya = pa.eval(x);
    let yb = pb.eval(x);
    if ya.is_finite() && yb.is_finite() && libm::fabs(ya - yb) < 1e-5 * y_span.max(1.0) {
        let y = 0.5 * (ya + yb);
        Some([clean_zero(x), clean_zero(y)])
    } else {
        None
    }
}

fn push_unique_sorted(list: &mut Vec<f64>, val: f64, tol: f64, cap: usize) {
    if list.len() >= cap {
        return;
    }
    if list.iter().any(|&prev| libm::fabs(prev - val) <= tol) {
        return;
    }
    list.push(clean_zero(val));
}

struct SampledGrid {
    id: String,
    prog: CompiledProgram,
    ys: Vec<f64>,
    /// `broken[i]` is true when the interval `(xs[i], xs[i+1])` had a discontinuity/pole/non-finite.
    broken: Vec<bool>,
}

/// Deterministically sample up to 6 functions over `[x_min, x_max]` at `pixel_width`,
/// detecting poles, asymptotes, step jumps, domain boundaries, roots, y-intercepts,
/// and pair intersections.
pub fn sample(req: &SampleRequest) -> Result<SampleResult, GraphError> {
    sample_bound(req, &[])
}

pub(crate) fn sample_bound(
    req: &SampleRequest,
    bindings: &[(&str, f64)],
) -> Result<SampleResult, GraphError> {
    validate_functions_list(&req.functions)?;

    if !req.x_min.is_finite() || !req.x_max.is_finite() || req.x_min >= req.x_max {
        return Err(GraphError::new(
            "invalid_bounds",
            Some("xMin".to_string()),
            "xMin and xMax must be finite with xMin < xMax.",
            None,
        ));
    }
    if !req.y_min.is_finite() || !req.y_max.is_finite() || req.y_min >= req.y_max {
        return Err(GraphError::new(
            "invalid_bounds",
            Some("yMin".to_string()),
            "yMin and yMax must be finite with yMin < yMax.",
            None,
        ));
    }
    if req.pixel_width < MIN_PIXEL_WIDTH || req.pixel_width > MAX_PIXEL_WIDTH {
        return Err(GraphError::new(
            "invalid_pixel_width",
            Some("pixelWidth".to_string()),
            format!("pixelWidth must be between {MIN_PIXEL_WIDTH} and {MAX_PIXEL_WIDTH}."),
            None,
        ));
    }

    if !(req.x_max - req.x_min).is_finite() || !(req.y_max - req.y_min).is_finite() {
        return Err(crate::numerical::domain(
            "Viewport span exceeds the finite range.",
        ));
    }
    if let Some(range) = &req.integral {
        if !req.functions.iter().any(|s| s.enabled && s.id == range.id) {
            return Err(crate::numerical::domain(
                "Select an enabled function for integration.",
            ));
        }
    }
    if req.plot_type != PlotType::Rect {
        return projected::sample(req);
    }
    let n = req.pixel_width as usize;
    let x_span = req.x_max - req.x_min;
    let y_span = req.y_max - req.y_min;
    let dx = x_span / (n as f64);
    let y_soft_lo = req.y_min - 2.0 * y_span;
    let y_soft_hi = req.y_max + 2.0 * y_span;
    let root_tol = (x_span * 1e-4).max(1e-9);

    let mut xs = Vec::with_capacity(n + 1);
    for i in 0..=n {
        let xi = if i == 0 {
            req.x_min
        } else if i == n {
            req.x_max
        } else {
            req.x_min + x_span * (i as f64) / (n as f64)
        };
        xs.push(clean_zero(xi));
    }

    let mut curves = Vec::with_capacity(req.functions.len());
    let mut active_grids: Vec<SampledGrid> = Vec::with_capacity(req.functions.len());

    for spec in &req.functions {
        let trimmed = spec.expression.trim();
        if !spec.enabled || trimmed.is_empty() {
            curves.push(CurveSample {
                minima: Vec::new(),
                maxima: Vec::new(),
                integral: None,
                id: spec.id.clone(),
                expression: spec.expression.clone(),
                enabled: spec.enabled,
                error: None,
                segments: Vec::new(),
                roots: Vec::new(),
                y_intercept: None,
                discontinuities: Vec::new(),
            });
            continue;
        }

        let prog = match crate::compiler::compile_bound(trimmed, req.angle_unit, bindings) {
            Ok(p) => p,
            Err(err) => {
                curves.push(CurveSample {
                    minima: Vec::new(),
                    maxima: Vec::new(),
                    integral: None,
                    id: spec.id.clone(),
                    expression: spec.expression.clone(),
                    enabled: spec.enabled,
                    error: Some(err),
                    segments: Vec::new(),
                    roots: Vec::new(),
                    y_intercept: None,
                    discontinuities: Vec::new(),
                });
                continue;
            }
        };

        let mut ys = Vec::with_capacity(n + 1);
        for &xi in &xs {
            ys.push(prog.eval(xi));
        }

        let mut broken = vec![false; n];
        let mut segments: Vec<Vec<[f64; 2]>> = Vec::new();
        let mut current: Vec<[f64; 2]> = Vec::new();
        let mut discontinuities: Vec<f64> = Vec::new();
        let mut roots: Vec<f64> = Vec::new();

        // Check first point
        if ys[0].is_finite() && ys[0] >= y_soft_lo && ys[0] <= y_soft_hi {
            current.push([xs[0], clean_zero(ys[0])]);
            if ys[0] == 0.0 {
                push_unique_sorted(&mut roots, xs[0], root_tol, MAX_ROOTS_PER_CURVE);
            }
        }

        for i in 0..n {
            let x0 = xs[i];
            let x1 = xs[i + 1];
            let y0 = ys[i];
            let y1 = ys[i + 1];

            let f0 = y0.is_finite();
            let f1 = y1.is_finite();
            let in0 = f0 && y0 >= y_soft_lo && y0 <= y_soft_hi;
            let in1 = f1 && y1 >= y_soft_lo && y1 <= y_soft_hi;

            if !f0 && !f1 {
                broken[i] = true;
                if !current.is_empty() {
                    segments.push(core::mem::take(&mut current));
                }
                continue;
            }

            // Domain entry: non-finite -> finite
            if !f0 && f1 {
                broken[i] = true;
                if !current.is_empty() {
                    segments.push(core::mem::take(&mut current));
                }
                if let Some(edge) = refine_domain_boundary(&prog, x0, x1, req.y_min, req.y_max) {
                    push_unique_sorted(
                        &mut discontinuities,
                        edge[0],
                        root_tol,
                        MAX_DISCONTINUITIES_PER_CURVE,
                    );
                    if libm::fabs(edge[1]) <= 1e-9 * y_span.max(1.0) {
                        push_unique_sorted(&mut roots, edge[0], root_tol, MAX_ROOTS_PER_CURVE);
                    }
                    current.push(edge);
                }
                if in1 {
                    if current.last().is_none_or(|p| libm::fabs(p[0] - x1) > 1e-12) {
                        current.push([x1, clean_zero(y1)]);
                    }
                } else if !current.is_empty() {
                    segments.push(core::mem::take(&mut current));
                }
                continue;
            }

            // Domain exit: finite -> non-finite
            if f0 && !f1 {
                broken[i] = true;
                if let Some(edge) = refine_domain_boundary(&prog, x1, x0, req.y_min, req.y_max) {
                    push_unique_sorted(
                        &mut discontinuities,
                        edge[0],
                        root_tol,
                        MAX_DISCONTINUITIES_PER_CURVE,
                    );
                    if libm::fabs(edge[1]) <= 1e-9 * y_span.max(1.0) {
                        push_unique_sorted(&mut roots, edge[0], root_tol, MAX_ROOTS_PER_CURVE);
                    }
                    if in0
                        && current
                            .last()
                            .is_none_or(|p| libm::fabs(p[0] - edge[0]) > 1e-12)
                    {
                        current.push(edge);
                    }
                }
                if !current.is_empty() {
                    segments.push(core::mem::take(&mut current));
                }
                continue;
            }

            // Both y0 and y1 are finite
            if !in0 && !in1 {
                // Both outside soft viewport bounds; check if they jumped across opposite sides (pole!)
                if (y0 > y_soft_hi && y1 < y_soft_lo) || (y0 < y_soft_lo && y1 > y_soft_hi) {
                    broken[i] = true;
                    push_unique_sorted(
                        &mut discontinuities,
                        0.5 * (x0 + x1),
                        root_tol,
                        MAX_DISCONTINUITIES_PER_CURVE,
                    );
                }
                if !current.is_empty() {
                    segments.push(core::mem::take(&mut current));
                }
                continue;
            }

            let dy = libm::fabs(y1 - y0);
            let norm_slope = (dy / y_span) / (dx / x_span);
            let opposite_far =
                (y0 > req.y_max && y1 < req.y_min) || (y0 < req.y_min && y1 > req.y_max);
            let suspicious =
                opposite_far || dy > 0.25 * y_span || (norm_slope > 8.0 && dy > 0.015 * y_span);

            if suspicious {
                match classify_steep_interval(&prog, x0, y0, x1, y1, req.y_min, req.y_max) {
                    IntervalSplit::Discontinuous {
                        x_break,
                        left_edge,
                        right_edge,
                    } => {
                        broken[i] = true;
                        push_unique_sorted(
                            &mut discontinuities,
                            x_break,
                            root_tol,
                            MAX_DISCONTINUITIES_PER_CURVE,
                        );
                        if in0 {
                            if let Some(le) = left_edge {
                                if current
                                    .last()
                                    .is_none_or(|p| libm::fabs(p[0] - le[0]) > 1e-12)
                                {
                                    current.push(le);
                                }
                            }
                        }
                        if !current.is_empty() {
                            segments.push(core::mem::take(&mut current));
                        }
                        if in1 {
                            if let Some(re) = right_edge {
                                current.push(re);
                            }
                            if current.last().is_none_or(|p| libm::fabs(p[0] - x1) > 1e-12) {
                                current.push([x1, clean_zero(y1)]);
                            }
                        }
                        continue;
                    }
                    IntervalSplit::Continuous => {}
                }
            }

            // Continuous interval between (x0, y0) and (x1, y1)
            if in0 && in1 {
                if current.is_empty() {
                    current.push([x0, clean_zero(y0)]);
                }
                current.push([x1, clean_zero(y1)]);
            } else if in0 && !in1 {
                // Exiting soft range smoothly: push clamped exit point and finish segment
                let y_clip = if y1 > y_soft_hi { y_soft_hi } else { y_soft_lo };
                let denom = y1 - y0;
                if denom != 0.0 {
                    let t = ((y_clip - y0) / denom).clamp(0.0, 1.0);
                    current.push([clean_zero(x0 + t * (x1 - x0)), clean_zero(y_clip)]);
                }
                if !current.is_empty() {
                    segments.push(core::mem::take(&mut current));
                }
            } else if !in0 && in1 {
                // Entering soft range smoothly: start segment at clamped entry point
                let y_clip = if y0 > y_soft_hi { y_soft_hi } else { y_soft_lo };
                let denom = y1 - y0;
                if denom != 0.0 {
                    let t = ((y_clip - y0) / denom).clamp(0.0, 1.0);
                    current.push([clean_zero(x0 + t * (x1 - x0)), clean_zero(y_clip)]);
                }
                current.push([x1, clean_zero(y1)]);
            }

            // Root detection on continuous finite interval
            if y1 == 0.0 {
                push_unique_sorted(&mut roots, x1, root_tol, MAX_ROOTS_PER_CURVE);
            } else if (y0 < 0.0 && y1 > 0.0) || (y0 > 0.0 && y1 < 0.0) {
                if let Some(r) = bisect_root(&prog, x0, y0, x1, y_span) {
                    push_unique_sorted(&mut roots, r, root_tol, MAX_ROOTS_PER_CURVE);
                }
            }
        }

        if !current.is_empty() {
            segments.push(current);
        }

        // Check touching roots (local minima of |f(x)| that hit 0 without sign change, e.g. x^2)
        for i in 1..n {
            if broken[i - 1] || broken[i] {
                continue;
            }
            let ym = ys[i];
            let yl = ys[i - 1];
            let yr = ys[i + 1];
            if !ym.is_finite() || !yl.is_finite() || !yr.is_finite() {
                continue;
            }
            let am = libm::fabs(ym);
            if am > 0.0
                && am < 1e-2 * y_span.max(1.0)
                && am <= libm::fabs(yl)
                && am <= libm::fabs(yr)
            {
                if let Some(r) = refine_touching_root(&prog, xs[i - 1], xs[i + 1], y_span) {
                    push_unique_sorted(&mut roots, r, root_tol, MAX_ROOTS_PER_CURVE);
                }
            }
        }

        roots.sort_by(f64::total_cmp);
        discontinuities.sort_by(f64::total_cmp);

        let y_intercept = if req.x_min <= 0.0 && 0.0 <= req.x_max {
            let y0 = prog.eval(0.0);
            if y0.is_finite() {
                Some(clean_zero(y0))
            } else {
                None
            }
        } else {
            None
        };

        curves.push(CurveSample {
            minima: Vec::new(),
            maxima: Vec::new(),
            integral: None,
            id: spec.id.clone(),
            expression: spec.expression.clone(),
            enabled: spec.enabled,
            error: None,
            segments,
            roots,
            y_intercept,
            discontinuities,
        });

        if let Some(curve) = curves.last_mut() {
            if req.extrema {
                for i in 1..n {
                    if broken[i - 1] || broken[i] {
                        continue;
                    }
                    let (l, m, r) = (ys[i - 1], ys[i], ys[i + 1]);
                    let high = m >= l && m > r;
                    let low = m <= l && m < r;
                    if !(high || low)
                        || !m.is_finite()
                        || (high && curve.maxima.len() >= 64)
                        || (low && curve.minima.len() >= 64)
                    {
                        continue;
                    }
                    let t = projected::extreme(xs[i - 1], xs[i + 1], high, |x| prog.eval(x));
                    let point = [t, prog.eval(t)];
                    if point[1].is_finite() {
                        if high {
                            curve.maxima.push(point);
                        } else {
                            curve.minima.push(point);
                        }
                    }
                }
            }
            if let Some(range) = req.integral.as_ref().filter(|range| range.id == spec.id) {
                let value = crate::numerical::integral(&prog, range.a, range.b)?;
                curve.integral = Some(projected::area(range, value, |x| [x, prog.eval(x)])?);
            }
        }

        active_grids.push(SampledGrid {
            id: spec.id.clone(),
            prog,
            ys,
            broken,
        });
    }

    // Pairwise intersections between enabled valid curves
    let mut intersections: Vec<IntersectionPoint> = Vec::new();
    'outer: for a_idx in 0..active_grids.len() {
        for b_idx in (a_idx + 1)..active_grids.len() {
            let ga = &active_grids[a_idx];
            let gb = &active_grids[b_idx];
            for i in 0..n {
                if ga.broken[i] || gb.broken[i] {
                    continue;
                }
                let ya0 = ga.ys[i];
                let ya1 = ga.ys[i + 1];
                let yb0 = gb.ys[i];
                let yb1 = gb.ys[i + 1];
                if !ya0.is_finite() || !ya1.is_finite() || !yb0.is_finite() || !yb1.is_finite() {
                    continue;
                }
                let d0 = ya0 - yb0;
                let d1 = ya1 - yb1;

                let hit = if d0 == 0.0 {
                    Some([xs[i], clean_zero(ya0)])
                } else if (d0 < 0.0 && d1 > 0.0) || (d0 > 0.0 && d1 < 0.0) {
                    bisect_intersection(&ga.prog, &gb.prog, xs[i], d0, xs[i + 1], y_span)
                } else if i + 1 == n && d1 == 0.0 {
                    Some([xs[i + 1], clean_zero(ya1)])
                } else {
                    None
                };

                if let Some([ix, iy]) = hit {
                    let dup = intersections.iter().any(|p| {
                        p.fn_a == ga.id && p.fn_b == gb.id && libm::fabs(p.x - ix) <= root_tol
                    });
                    if !dup {
                        intersections.push(IntersectionPoint {
                            fn_a: ga.id.clone(),
                            fn_b: gb.id.clone(),
                            x: ix,
                            y: iy,
                        });
                        if intersections.len() >= MAX_INTERSECTIONS {
                            break 'outer;
                        }
                    }
                }
            }
        }
    }

    Ok(SampleResult {
        x_min: clean_zero(req.x_min),
        x_max: clean_zero(req.x_max),
        y_min: clean_zero(req.y_min),
        y_max: clean_zero(req.y_max),
        pixel_width: req.pixel_width,
        angle_unit: req.angle_unit,
        sample_count: req.pixel_width + 1,
        curves,
        intersections,
    })
}

/// Evaluate all active functions at cursor `x` with numeric derivative `dy/dx`
/// and optional nearest root / y-intercept snap info.
pub fn trace(req: &TraceRequest) -> Result<TraceResult, GraphError> {
    validate_functions_list(&req.functions)?;
    if !req.x.is_finite() {
        return Err(GraphError::new(
            "invalid_x",
            Some("x".to_string()),
            "Trace x coordinate must be finite.",
            None,
        ));
    }

    let snap_window = match req.snap_x_range {
        Some([lo, hi]) if lo.is_finite() && hi.is_finite() && lo < hi => Some((hi - lo) * 0.025),
        Some(_) => {
            return Err(GraphError::new(
                "invalid_bounds",
                Some("snapXRange".to_string()),
                "snapXRange must be [min, max] with finite min < max.",
                None,
            ));
        }
        None => None,
    };

    if req.plot_type != PlotType::Rect {
        return projected::trace(req);
    }
    let x = clean_zero(req.x);
    let h = 1e-6 * (1.0 + libm::fabs(x));
    let mut values = Vec::with_capacity(req.functions.len());

    for spec in &req.functions {
        let trimmed = spec.expression.trim();
        if !spec.enabled || trimmed.is_empty() {
            values.push(TraceValue {
                x_coordinate: None,
                id: spec.id.clone(),
                expression: spec.expression.clone(),
                enabled: spec.enabled,
                y: None,
                dy_dx: None,
                error: None,
                snap: None,
            });
            continue;
        }

        let prog = match compile(trimmed, req.angle_unit) {
            Ok(p) => p,
            Err(err) => {
                values.push(TraceValue {
                    x_coordinate: None,
                    id: spec.id.clone(),
                    expression: spec.expression.clone(),
                    enabled: spec.enabled,
                    y: None,
                    dy_dx: None,
                    error: Some(err),
                    snap: None,
                });
                continue;
            }
        };

        let y_raw = prog.eval(x);
        let y = if y_raw.is_finite() {
            Some(clean_zero(y_raw))
        } else {
            None
        };

        // Central difference with one-sided consistency check (avoids bogus slope at step/pole)
        let dy_dx = if let Some(yc) = y {
            let yp = prog.eval(x + h);
            let ym = prog.eval(x - h);
            if yp.is_finite() && ym.is_finite() {
                let left_d = (yc - ym) / h;
                let right_d = (yp - yc) / h;
                let central = (yp - ym) / (2.0 * h);
                let max_mag = libm::fabs(left_d).max(libm::fabs(right_d)).max(1.0);
                if central.is_finite()
                    && libm::fabs(central) < 1e9
                    && libm::fabs(right_d - left_d) <= 0.5 * max_mag + 1e-2
                {
                    Some(clean_zero(central))
                } else {
                    None
                }
            } else {
                None
            }
        } else {
            None
        };

        // Nearest notable feature snap (y-intercept or nearby root)
        let snap = if let Some(tol) = snap_window {
            let mut best: Option<(f64, TraceSnap)> = None;
            if libm::fabs(x) <= tol {
                let y0 = prog.eval(0.0);
                if y0.is_finite() {
                    let kind = if libm::fabs(y0) < 1e-9 {
                        "origin"
                    } else {
                        "y_intercept"
                    };
                    best = Some((
                        libm::fabs(x),
                        TraceSnap {
                            kind,
                            x: 0.0,
                            y: clean_zero(y0),
                        },
                    ));
                }
            }
            // Probe small neighborhood [x - tol, x + tol] for a nearby sign-change root
            let xa = x - tol;
            let xb = x + tol;
            let ya = prog.eval(xa);
            let yb = prog.eval(xb);
            if ya.is_finite()
                && yb.is_finite()
                && ((ya < 0.0 && yb > 0.0) || (ya > 0.0 && yb < 0.0))
            {
                if let Some(rx) = bisect_root(&prog, xa, ya, xb, 1.0) {
                    let dist = libm::fabs(rx - x);
                    if dist <= tol && best.as_ref().is_none_or(|(bd, _)| dist < *bd) {
                        best = Some((
                            dist,
                            TraceSnap {
                                kind: "root",
                                x: rx,
                                y: 0.0,
                            },
                        ));
                    }
                }
            }
            best.map(|(_, s)| s)
        } else {
            None
        };

        values.push(TraceValue {
            x_coordinate: None,
            id: spec.id.clone(),
            expression: spec.expression.clone(),
            enabled: spec.enabled,
            y,
            dy_dx,
            error: None,
            snap,
        });
    }

    Ok(TraceResult {
        x,
        angle_unit: req.angle_unit,
        values,
    })
}

/// Generate a deterministic Table of Values (`x_start + k * x_step`, `count <= 200`)
/// for all active functions.
pub fn table(req: &TableRequest) -> Result<TableResult, GraphError> {
    validate_functions_list(&req.functions)?;

    if !req.x_start.is_finite() {
        return Err(GraphError::new(
            "invalid_bounds",
            Some("xStart".to_string()),
            "xStart must be finite.",
            None,
        ));
    }
    if !req.x_step.is_finite() || req.x_step == 0.0 {
        return Err(GraphError::new(
            "invalid_step",
            Some("xStep".to_string()),
            "xStep must be finite and non-zero.",
            None,
        ));
    }
    if req.count == 0 || req.count > MAX_TABLE_ROWS {
        return Err(GraphError::new(
            "invalid_count",
            Some("count".to_string()),
            format!("count must be between 1 and {MAX_TABLE_ROWS}."),
            None,
        ));
    }

    let mut columns = Vec::with_capacity(req.functions.len());
    let mut programs: Vec<Option<CompiledProgram>> = Vec::with_capacity(req.functions.len());

    for spec in &req.functions {
        let trimmed = spec.expression.trim();
        if !spec.enabled || trimmed.is_empty() {
            columns.push(TableColumn {
                id: spec.id.clone(),
                expression: spec.expression.clone(),
                enabled: spec.enabled,
                error: None,
            });
            programs.push(None);
            continue;
        }
        match compile(trimmed, req.angle_unit) {
            Ok(prog) => {
                columns.push(TableColumn {
                    id: spec.id.clone(),
                    expression: spec.expression.clone(),
                    enabled: spec.enabled,
                    error: None,
                });
                programs.push(Some(prog));
            }
            Err(err) => {
                columns.push(TableColumn {
                    id: spec.id.clone(),
                    expression: spec.expression.clone(),
                    enabled: spec.enabled,
                    error: Some(err),
                });
                programs.push(None);
            }
        }
    }

    let mut rows = Vec::with_capacity(req.count as usize);
    for k in 0..req.count {
        let xk = clean_zero(req.x_start + (k as f64) * req.x_step);
        let mut vals = Vec::with_capacity(programs.len());
        for prog_opt in &programs {
            let v = match prog_opt {
                Some(p) => {
                    let y = p.eval(xk);
                    if y.is_finite() {
                        Some(clean_zero(y))
                    } else {
                        None
                    }
                }
                None => None,
            };
            vals.push(v);
        }
        if !xk.is_finite() {
            return Err(crate::numerical::domain(
                "Table abscissa exceeds the finite range.",
            ));
        }
        rows.push(TableRow {
            derivatives: req.derivatives.then(|| {
                programs
                    .iter()
                    .map(|p| {
                        p.as_ref()
                            .and_then(|p| crate::numerical::derivative(p, xk).ok())
                    })
                    .collect()
            }),
            x: xk,
            values: vals,
        });
    }

    Ok(TableResult {
        x_start: clean_zero(req.x_start),
        x_step: clean_zero(req.x_step),
        count: req.count,
        angle_unit: req.angle_unit,
        columns,
        rows,
    })
}
