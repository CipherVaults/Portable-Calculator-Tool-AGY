//! Geometry in a right-handed Cartesian frame. Rotation and projection belong to the renderer.
use crate::{compiler::compile_variables, AngleUnit, CompiledProgram, GraphError};
use core::f64::consts::{FRAC_PI_2, TAU};
use serde::{Deserialize, Serialize};

mod relationship;
mod section;
pub use relationship::{relate, RelateRequest, Relationship};
pub use section::{slice, Sections, SliceRequest};

pub type Point = [f64; 3];
type Range = [f64; 2];
type G<T> = Result<T, GraphError>;

fn invalid(field: &str, message: &str) -> GraphError {
    GraphError::new("domain_error", Some(field.to_owned()), message, None)
}
fn cross(a: Point, b: Point) -> Point {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}
fn scale(a: Point, v: f64) -> Point {
    a.map(|x| x * v)
}
fn add(a: Point, b: Point) -> Point {
    [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
}
fn sub(a: Point, b: Point) -> Point {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}
fn length(a: Point) -> f64 {
    libm::hypot(libm::hypot(a[0], a[1]), a[2])
}
fn unit(a: Point) -> G<Point> {
    let m = a.iter().map(|x| x.abs()).fold(0.0, f64::max);
    if m == 0.0 || !m.is_finite() {
        return Err(invalid("object", "A direction or normal must be nonzero."));
    }
    let b = a.map(|v| v / m);
    Ok(scale(b, 1.0 / length(b)))
}
fn basis(n: Point) -> (Point, Point) {
    // Choose the least aligned Cartesian axis to avoid a near-zero projection.
    let mut seed = [0.0; 3];
    let i = if n[0].abs() <= n[1].abs() && n[0].abs() <= n[2].abs() {
        0
    } else if n[1].abs() <= n[2].abs() {
        1
    } else {
        2
    };
    seed[i] = 1.0;
    let v = cross(n, seed);
    let v = scale(v, 1.0 / length(v));
    (cross(v, n), v)
}
fn valid(x: f64) -> bool {
    x.is_finite() && x.abs() <= 1e50
}
fn check_point(p: Point) -> G<Point> {
    if p.into_iter().all(valid) {
        Ok(p)
    } else {
        Err(invalid(
            "object",
            "Coordinate magnitude exceeds the supported range.",
        ))
    }
}
fn positive(x: f64) -> G<f64> {
    if valid(x) && x > 0.0 {
        Ok(x)
    } else {
        Err(invalid("object", "Dimensions must be positive and finite."))
    }
}
fn range(r: Range) -> G<Range> {
    if r.into_iter().all(valid) && r[0] < r[1] {
        Ok(r)
    } else {
        Err(invalid("range", "Specify increasing finite endpoints."))
    }
}
fn interpolate(r: Range, i: usize, n: usize) -> f64 {
    if i == n {
        r[1]
    } else {
        r[0] + (r[1] - r[0]) * (i as f64 / n as f64)
    }
}

#[derive(Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum Object {
    Line {
        point: Point,
        direction: Point,
    },
    LinePoints {
        a: Point,
        b: Point,
    },
    LineSymmetric {
        #[serde(alias = "origin")]
        point: Point,
        direction: Point,
    },
    Plane {
        normal: Point,
        offset: f64,
    },
    PlanePoints {
        a: Point,
        b: Point,
        c: Point,
    },
    PlaneVectors {
        #[serde(alias = "origin")]
        point: Point,
        u: Point,
        v: Point,
    },
    Sphere {
        center: Point,
        radius: f64,
    },
    /// x²+y²+z²+ax+by+cz+d=0.
    SphereExpanded {
        #[serde(default)]
        coefficients: Option<[f64; 4]>,
        #[serde(default)]
        a: Option<f64>,
        #[serde(default)]
        b: Option<f64>,
        #[serde(default)]
        c: Option<f64>,
        #[serde(default)]
        d: Option<f64>,
    },
    Point3d {
        point: Point,
    },
    Vector3d {
        #[serde(default)]
        origin: Point,
        #[serde(alias = "vector")]
        direction: Point,
    },
    Cylinder {
        center: Point,
        axis: Point,
        radius: f64,
        height: f64,
    },
    Cone {
        apex: Point,
        axis: Point,
        radius: f64,
        height: f64,
    },
    Explicit {
        z: String,
    },
    Parametric {
        x: String,
        y: String,
        z: String,
        s_range: Range,
        t_range: Option<Range>,
    },
    RevolveX {
        expression: String,
        range: Range,
    },
    RevolveY {
        expression: String,
        range: Range,
        #[serde(default, rename = "profileAxis")]
        profile_axis: RevolveProfileAxis,
    },
}
#[derive(Clone, Copy, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum RevolveProfileAxis {
    #[default]
    XOfY,
    YOfX,
}
#[derive(Clone, Copy)]
enum Flat {
    Line { origin: Point, direction: Point },
    Plane { origin: Point, normal: Point },
}
#[derive(Clone, Copy)]
struct Axial {
    origin: Point,
    axis: Point,
    u: Point,
    v: Point,
    radius: f64,
    height: f64,
    cone: bool,
}
impl Axial {
    fn heights(self) -> Range {
        if self.cone {
            [0.0, self.height]
        } else {
            [-self.height / 2.0, self.height / 2.0]
        }
    }
    fn radius_at(self, h: f64) -> f64 {
        if self.cone {
            self.radius * (h / self.height)
        } else {
            self.radius
        }
    }
}
#[derive(Clone, Copy)]
enum SphereForm {
    CenterRadius,
    Expanded([f64; 4]),
}

enum Surface {
    Flat(Flat),
    Sphere(Point, f64, SphereForm),
    Axial(Axial),
    Explicit(CompiledProgram),
    Parametric([CompiledProgram; 3], Range, Option<Range>),
    Revolution(CompiledProgram, Range, bool),
    RadialProfile(CompiledProgram, Range),
    Marker(Point),
    Vector(Point, Point),
}
impl Object {
    fn flat(&self) -> G<Flat> {
        match *self {
            Self::Line { point, direction } | Self::LineSymmetric { point, direction } => {
                Ok(Flat::Line {
                    origin: check_point(point)?,
                    direction: unit(check_point(direction)?)?,
                })
            }
            Self::LinePoints { a, b } => Ok(Flat::Line {
                origin: check_point(a)?,
                direction: unit(sub(check_point(b)?, a))?,
            }),
            Self::Plane { normal, offset } => {
                check_point(normal)?;
                let n = unit(normal)?;
                let d = offset / length(normal);
                if !valid(d) {
                    return Err(invalid(
                        "offset",
                        "Plane offset is outside the supported range.",
                    ));
                }
                Ok(Flat::Plane {
                    origin: scale(n, d),
                    normal: n,
                })
            }
            Self::PlanePoints { a, b, c } => {
                check_point(a)?;
                let n = unit(cross(
                    unit(sub(check_point(b)?, a))?,
                    unit(sub(check_point(c)?, a))?,
                ))?;
                Ok(Flat::Plane {
                    origin: a,
                    normal: n,
                })
            }
            Self::PlaneVectors { point, u, v } => Ok(Flat::Plane {
                origin: check_point(point)?,
                normal: unit(cross(unit(check_point(u)?)?, unit(check_point(v)?)?))?,
            }),
            _ => Err(invalid(
                "object",
                "Select two lines or planes for a relationship.",
            )),
        }
    }
    fn prepare(&self, angle_unit: AngleUnit) -> G<Surface> {
        let expr = |raw: &str, lhs: &str, vars: [&str; 2]| -> G<CompiledProgram> {
            let rhs = raw
                .split_once('=')
                .filter(|(s, _)| s.trim().eq_ignore_ascii_case(lhs))
                .map_or(raw, |(_, r)| r);
            compile_variables(rhs, angle_unit, &[], Some(vars))
        };
        match self {
            Self::Sphere { center, radius } => Ok(Surface::Sphere(
                check_point(*center)?,
                positive(*radius)?,
                SphereForm::CenterRadius,
            )),
            Self::SphereExpanded {
                coefficients,
                a,
                b,
                c,
                d,
            } => {
                let [a, b, c, d] = match (*coefficients, [*a, *b, *c, *d]) {
                    (Some(q), [None, None, None, None]) => q,
                    (None, [Some(a), Some(b), Some(c), Some(d)]) => [a, b, c, d],
                    _ => {
                        return Err(invalid(
                            "coefficients",
                            "Supply either four coefficients or the four terms a, b, c and d.",
                        ))
                    }
                };
                let center = check_point([-a / 2., -b / 2., -c / 2.])?;
                let q = [a, b, c, d];
                let radius = relationship::expanded_radius(q)?;
                Ok(Surface::Sphere(
                    center,
                    positive(radius)?,
                    SphereForm::Expanded(q),
                ))
            }
            Self::Point3d { point } => Ok(Surface::Marker(check_point(*point)?)),
            Self::Vector3d { origin, direction } => {
                let origin = check_point(*origin)?;
                let direction = check_point(*direction)?;
                check_point(add(origin, direction))?;
                Ok(Surface::Vector(origin, direction))
            }
            Self::Cylinder {
                center: origin,
                axis,
                radius,
                height,
            }
            | Self::Cone {
                apex: origin,
                axis,
                radius,
                height,
            } => {
                let axis = unit(check_point(*axis)?)?;
                let (u, v) = basis(axis);
                Ok(Surface::Axial(Axial {
                    origin: check_point(*origin)?,
                    axis,
                    u,
                    v,
                    radius: positive(*radius)?,
                    height: positive(*height)?,
                    cone: matches!(self, Self::Cone { .. }),
                }))
            }
            Self::Explicit { z } => Ok(Surface::Explicit(expr(z, "z", ["x", "y"])?)),
            Self::Parametric {
                x,
                y,
                z,
                s_range,
                t_range,
            } => {
                let vars = if t_range.is_some() {
                    ["s", "t"]
                } else {
                    ["s", ""]
                };
                Ok(Surface::Parametric(
                    [
                        expr(x, "x", vars)?,
                        expr(y, "y", vars)?,
                        expr(z, "z", vars)?,
                    ],
                    range(*s_range)?,
                    t_range.map(range).transpose()?,
                ))
            }
            Self::RevolveY {
                expression,
                range: r,
                profile_axis: RevolveProfileAxis::YOfX,
            } => Ok(Surface::RadialProfile(
                expr(expression, "y", ["x", ""])?,
                range(*r)?,
            )),
            Self::RevolveX {
                expression,
                range: r,
            }
            | Self::RevolveY {
                expression,
                range: r,
                profile_axis: RevolveProfileAxis::XOfY,
            } => {
                let x_axis = matches!(self, Self::RevolveX { .. });
                let (lhs, arg) = if x_axis { ("y", "x") } else { ("x", "y") };
                Ok(Surface::Revolution(
                    expr(expression, lhs, [arg, ""])?,
                    range(*r)?,
                    x_axis,
                ))
            }
            _ => Ok(Surface::Flat(self.flat()?)),
        }
    }
}
impl Surface {
    fn domain(&self, view: &View) -> (Range, Option<Range>) {
        let span = [-view.extent, view.extent];
        match self {
            Self::Flat(Flat::Line { origin, direction }) => {
                (view.projection(*origin, *direction), None)
            }
            Self::Flat(Flat::Plane { origin, normal }) if view.clip.iter().any(|flag| *flag) => {
                let (u, v) = basis(*normal);
                (
                    view.projection(*origin, u),
                    Some(view.projection(*origin, v)),
                )
            }
            Self::Flat(Flat::Plane { .. }) => (span, Some(span)),
            Self::Explicit(_) => (view.axes[0], Some(view.axes[1])),
            Self::Marker(_) => ([0., 0.], None),
            Self::Vector(..) => ([0., 1.], None),
            Self::Sphere(..) => ([0.0, TAU], Some([-FRAC_PI_2, FRAC_PI_2])),
            Self::Axial(a) => ([0.0, TAU], Some(a.heights())),
            Self::Parametric(_, s, t) => (*s, *t),
            Self::Revolution(_, r, _) | Self::RadialProfile(_, r) => (*r, Some([0.0, TAU])),
        }
    }
    fn at(&self, s: f64, t: f64) -> Option<Point> {
        let p = match self {
            Self::Marker(p) => *p,
            Self::Vector(origin, direction) => add(*origin, scale(*direction, s)),
            Self::RadialProfile(p, _) => [s * libm::cos(t), p.eval(s), s * libm::sin(t)],
            Self::Flat(Flat::Line { origin, direction }) => add(*origin, scale(*direction, s)),
            Self::Flat(Flat::Plane { origin, normal }) => {
                let (u, v) = basis(*normal);
                add(*origin, add(scale(u, s), scale(v, t)))
            }
            Self::Sphere(c, r, _) => add(
                *c,
                scale(
                    [
                        libm::cos(t) * libm::cos(s),
                        libm::cos(t) * libm::sin(s),
                        libm::sin(t),
                    ],
                    *r,
                ),
            ),
            Self::Axial(a) => add(
                a.origin,
                add(
                    scale(a.axis, t),
                    scale(
                        add(scale(a.u, libm::cos(s)), scale(a.v, libm::sin(s))),
                        a.radius_at(t),
                    ),
                ),
            ),
            Self::Explicit(p) => [s, t, p.eval_pair(s, t)],
            Self::Parametric(p, ..) => [
                p[0].eval_pair(s, t),
                p[1].eval_pair(s, t),
                p[2].eval_pair(s, t),
            ],
            Self::Revolution(p, _, x_axis) => {
                let r = p.eval(s);
                if *x_axis {
                    [s, r * libm::cos(t), r * libm::sin(t)]
                } else {
                    [r * libm::cos(t), s, r * libm::sin(t)]
                }
            }
        };
        p.into_iter().all(f64::is_finite).then_some(p)
    }
}
fn default_extent() -> f64 {
    5.0
}
fn default_resolution() -> usize {
    24
}
#[derive(Clone, Copy)]
struct View {
    extent: f64,
    axes: [Range; 3],
    clip: [bool; 3],
}
impl View {
    fn new(extent: f64, axes: [Option<Range>; 3]) -> G<Self> {
        positive(extent)?;
        let axes_checked = axes.map(|r| r.unwrap_or([-extent, extent]));
        for bounds in axes_checked {
            range(bounds)?;
        }
        Ok(Self {
            extent,
            axes: axes_checked,
            clip: axes.map(|r| r.is_some()),
        })
    }
    fn contains(&self, p: Point) -> bool {
        (0..3).all(|i| !self.clip[i] || (self.axes[i][0]..=self.axes[i][1]).contains(&p[i]))
    }
    fn projection(&self, origin: Point, dir: Point) -> Range {
        if !self.clip.iter().any(|flag| *flag) {
            return [-self.extent, self.extent];
        }
        let mut endpoints = [0., 0.];
        for i in 0..3 {
            let [a, b] = self.axes[i].map(|v| (v - origin[i]) * dir[i]);
            endpoints[0] += a.min(b);
            endpoints[1] += a.max(b);
        }
        endpoints
    }
    fn at(&self, surface: &Surface, s: f64, t: f64) -> Option<Point> {
        surface.at(s, t).filter(|p| self.contains(*p))
    }
}
fn sampling(objects: &[Object], n: usize, u: Option<usize>, v: Option<usize>) -> G<(usize, usize)> {
    let (u, v) = (u.unwrap_or(n), v.unwrap_or(n));
    if objects.len() > 3 || ![n, u, v].into_iter().all(|count| (2..=50).contains(&count)) {
        return Err(invalid(
            "scene",
            "Use up to three objects and resolutions from 2 to 50.",
        ));
    }
    Ok((u, v))
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SceneRequest {
    pub objects: Vec<Object>,
    #[serde(default = "default_extent")]
    pub extent: f64,
    #[serde(default = "default_resolution")]
    pub resolution: usize,
    #[serde(default)]
    pub x_range: Option<Range>,
    #[serde(default)]
    pub y_range: Option<Range>,
    #[serde(default)]
    pub z_range: Option<Range>,
    #[serde(default)]
    pub u_resolution: Option<usize>,
    #[serde(default)]
    pub v_resolution: Option<usize>,
    #[serde(default, rename = "angleUnit")]
    pub angle_unit: AngleUnit,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Mesh {
    pub rows: usize,
    pub cols: usize,
    pub points: Vec<Option<Point>>,
    pub valid_cells: Vec<bool>,
    pub valid_row_edges: Vec<bool>,
    pub valid_col_edges: Vec<bool>,
    pub discontinuity_count: u32,
}
#[derive(Serialize)]
pub struct Scene {
    pub meshes: Vec<Mesh>,
}

fn max_coord(p: Point) -> f64 {
    p[0].abs().max(p[1].abs()).max(p[2].abs())
}

fn max_delta(a: Point, b: Point) -> f64 {
    (b[0] - a[0])
        .abs()
        .max((b[1] - a[1]).abs())
        .max((b[2] - a[2]).abs())
}

/// Probe a parameter-space segment `u0 -> u1` on a non-analytic surface to detect poles,
/// asymptotes, step jumps, or domain gaps strictly between grid vertices.
fn segment_continuous(
    surface: &Surface,
    u0: [f64; 2],
    p0: Point,
    u1: [f64; 2],
    p1: Point,
    view: &View,
) -> bool {
    let custom = view.clip.iter().any(|clip| *clip);
    let metric = |p: Point| {
        if custom {
            std::array::from_fn(|i| {
                let [lo, hi] = view.axes[i];
                2. * ((p[i] - lo) / (hi - lo)) - 1.
            })
        } else {
            p
        }
    };
    let probe = |u: Range| view.at(surface, u[0], u[1]).map(metric);
    let (p0, p1) = (metric(p0), metric(p1));
    let extent = if custom { 1. } else { view.extent };
    let um = [0.5 * (u0[0] + u1[0]), 0.5 * (u0[1] + u1[1])];
    let Some(pm) = probe(um) else {
        return false;
    };
    let orig_jump = max_delta(p0, p1);
    let mid_avg = [
        0.5 * (p0[0] + p1[0]),
        0.5 * (p0[1] + p1[1]),
        0.5 * (p0[2] + p1[2]),
    ];
    let dev = max_delta(pm, mid_avg);
    let bound = extent.max(max_coord(p0)).max(max_coord(p1)).max(1.0);
    let outside = max_coord(p0) > extent || max_coord(p1) > extent;

    if !outside && orig_jump <= 0.15 * extent && dev <= 0.02 * bound {
        return true;
    }

    // Check quarter points as well so even-order poles centered near a sub-interval
    // cannot hide behind symmetric endpoint magnitudes (e.g. `1/(x - 0.1)^2`).
    let uq1 = [0.75 * u0[0] + 0.25 * u1[0], 0.75 * u0[1] + 0.25 * u1[1]];
    let uq3 = [0.25 * u0[0] + 0.75 * u1[0], 0.25 * u0[1] + 0.75 * u1[1]];
    let (Some(pq1), Some(pq3)) = (probe(uq1), probe(uq3)) else {
        return false;
    };
    let samples = [(u0, p0), (uq1, pq1), (um, pm), (uq3, pq3), (u1, p1)];
    let blowup_limit = 20.0 * bound;
    if samples.iter().any(|(_, p)| max_coord(*p) > blowup_limit) {
        return false;
    }

    // Bisect the steepest quarter sub-interval up to 10 times.
    let mut best = (u0, p0, u1, p1);
    let mut best_jump = -1.0_f64;
    for w in samples.windows(2) {
        let d = max_delta(w[0].1, w[1].1);
        if d > best_jump {
            best_jump = d;
            best = (w[0].0, w[0].1, w[1].0, w[1].1);
        }
    }

    let (mut a, mut pa, mut b, mut pb) = best;
    let initial_jump = orig_jump.max(best_jump);
    for _ in 0..10 {
        let m = [0.5 * (a[0] + b[0]), 0.5 * (a[1] + b[1])];
        let Some(p_mid) = probe(m) else {
            return false;
        };
        if max_coord(p_mid) > blowup_limit {
            return false;
        }
        let dl = max_delta(pa, p_mid);
        let dr = max_delta(p_mid, pb);
        if dl >= dr {
            b = m;
            pb = p_mid;
        } else {
            a = m;
            pa = p_mid;
        }
    }

    let sub_jump = max_delta(pa, pb);
    // Pole/asymptote: jump grew or endpoints straddle opposite sides past the view extent.
    if sub_jump > initial_jump * 1.25 {
        return false;
    }
    for axis in 0..3 {
        if (pa[axis] > extent * 2.0 && pb[axis] < -extent * 2.0)
            || (pa[axis] < -extent * 2.0 && pb[axis] > extent * 2.0)
        {
            return false;
        }
    }
    // Step jump or logarithmic singularity: after 10 halvings (1/1024 width),
    // a smooth curve shrinks its delta dramatically, whereas a jump keeps >= 45%.
    if initial_jump > 0.05 * extent && sub_jump >= 0.45 * initial_jump {
        return false;
    }
    true
}

pub fn scene(r: SceneRequest) -> G<Scene> {
    let view = View::new(r.extent, [r.x_range, r.y_range, r.z_range])?;
    let (nu, nv) = sampling(&r.objects, r.resolution, r.u_resolution, r.v_resolution)?;
    let mut meshes = Vec::new();
    for object in r.objects {
        let surface = object.prepare(r.angle_unit)?;
        let (s_range, t_range) = surface.domain(&view);
        let cols = match surface {
            Surface::Marker(_) => 1,
            Surface::Vector(..) => 2,
            _ => nu + 1,
        };
        let base_rows = if t_range.is_some() { nv + 1 } else { 1 };
        let mut points = Vec::with_capacity((base_rows + 2) * cols);
        let mut params = Vec::with_capacity(base_rows * cols);
        for j in 0..base_rows {
            let t = t_range.map_or(0.0, |v| interpolate(v, j, nv));
            for i in 0..cols {
                let s = interpolate(s_range, i, (cols - 1).max(1));
                params.push([s, t]);
                points.push(view.at(&surface, s, t));
            }
        }
        let is_analytic_primitive = matches!(
            surface,
            Surface::Flat(_)
                | Surface::Sphere(..)
                | Surface::Axial(_)
                | Surface::Marker(_)
                | Surface::Vector(..)
        );
        // Duplicate the center along each end row to form triangular end caps within the same grid.
        if let Surface::Axial(a) = surface {
            let [lo, hi] = a.heights();
            let cap = |h| {
                let p = add(a.origin, scale(a.axis, h));
                view.contains(p).then_some(p)
            };
            if !a.cone {
                points.splice(..0, std::iter::repeat_n(cap(lo), cols));
            }
            points.extend(std::iter::repeat_n(cap(hi), cols));
        }
        let rows = points.len() / cols;
        let mut valid_row_edges = vec![false; rows * cols.saturating_sub(1)];
        let mut valid_col_edges = vec![false; rows.saturating_sub(1) * cols];
        let mut valid_cells = vec![false; rows.saturating_sub(1) * cols.saturating_sub(1)];
        let mut discontinuity_count = 0u32;

        if is_analytic_primitive {
            for r_idx in 0..rows {
                for c_idx in 1..cols {
                    let i = r_idx * cols + c_idx;
                    valid_row_edges[r_idx * (cols - 1) + (c_idx - 1)] =
                        points[i - 1].is_some() && points[i].is_some();
                }
            }
            for r_idx in 1..rows {
                for c_idx in 0..cols {
                    let i = r_idx * cols + c_idx;
                    valid_col_edges[(r_idx - 1) * cols + c_idx] =
                        points[i - cols].is_some() && points[i].is_some();
                }
            }
            for r_idx in 1..rows {
                for c_idx in 1..cols {
                    let i = r_idx * cols + c_idx;
                    valid_cells[(r_idx - 1) * (cols - 1) + (c_idx - 1)] = points[i - cols - 1]
                        .is_some()
                        && points[i - cols].is_some()
                        && points[i - 1].is_some()
                        && points[i].is_some();
                }
            }
        } else {
            for r_idx in 0..rows {
                for c_idx in 1..cols {
                    let a = r_idx * cols + (c_idx - 1);
                    let b = a + 1;
                    let ok = match (points[a], points[b]) {
                        (Some(pa), Some(pb)) => {
                            segment_continuous(&surface, params[a], pa, params[b], pb, &view)
                        }
                        _ => false,
                    };
                    valid_row_edges[r_idx * (cols - 1) + (c_idx - 1)] = ok;
                    if rows == 1 && !ok && (points[a].is_some() || points[b].is_some()) {
                        discontinuity_count += 1;
                    }
                }
            }
            for r_idx in 1..rows {
                for c_idx in 0..cols {
                    let a = (r_idx - 1) * cols + c_idx;
                    let b = a + cols;
                    let ok = match (points[a], points[b]) {
                        (Some(pa), Some(pb)) => {
                            segment_continuous(&surface, params[a], pa, params[b], pb, &view)
                        }
                        _ => false,
                    };
                    valid_col_edges[(r_idx - 1) * cols + c_idx] = ok;
                }
            }
            for r_idx in 1..rows {
                for c_idx in 1..cols {
                    let i00 = (r_idx - 1) * cols + (c_idx - 1);
                    let i01 = i00 + 1;
                    let i10 = i00 + cols;
                    let i11 = i10 + 1;
                    let top = valid_row_edges[(r_idx - 1) * (cols - 1) + (c_idx - 1)];
                    let bottom = valid_row_edges[r_idx * (cols - 1) + (c_idx - 1)];
                    let left = valid_col_edges[(r_idx - 1) * cols + (c_idx - 1)];
                    let right = valid_col_edges[(r_idx - 1) * cols + c_idx];
                    let ok = if top && bottom && left && right {
                        match (points[i00], points[i01], points[i10], points[i11]) {
                            (Some(p00), Some(p01), Some(p10), Some(p11)) => {
                                segment_continuous(
                                    &surface,
                                    params[i00],
                                    p00,
                                    params[i11],
                                    p11,
                                    &view,
                                ) && segment_continuous(
                                    &surface,
                                    params[i01],
                                    p01,
                                    params[i10],
                                    p10,
                                    &view,
                                )
                            }
                            _ => false,
                        }
                    } else {
                        false
                    };
                    valid_cells[(r_idx - 1) * (cols - 1) + (c_idx - 1)] = ok;
                    if !ok
                        && (points[i00].is_some()
                            || points[i01].is_some()
                            || points[i10].is_some()
                            || points[i11].is_some())
                    {
                        discontinuity_count += 1;
                    }
                }
            }
        }
        meshes.push(Mesh {
            rows,
            cols,
            points,
            valid_cells,
            valid_row_edges,
            valid_col_edges,
            discontinuity_count,
        });
    }
    Ok(Scene { meshes })
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct TraceRequest {
    pub object: Object,
    pub s: f64,
    #[serde(default)]
    pub t: f64,
    #[serde(default = "default_extent")]
    pub extent: f64,
    #[serde(default, rename = "angleUnit")]
    pub angle_unit: AngleUnit,
}
#[derive(Serialize)]
pub struct Trace {
    pub point: Option<Point>,
}
pub fn trace(r: TraceRequest) -> G<Trace> {
    positive(r.extent)?;
    if !valid(r.s) || !valid(r.t) {
        return Err(invalid("trace", "Use finite trace coordinates."));
    }
    let surface = r.object.prepare(r.angle_unit)?;
    let (s_range, t_range) = surface.domain(&View::new(r.extent, [None; 3])?);
    // Unbounded planes, lines and explicit graphs can be traced beyond the current view window.
    if !matches!(surface, Surface::Flat(_) | Surface::Explicit(_))
        && (!(s_range[0]..=s_range[1]).contains(&r.s)
            || t_range.is_some_and(|v| !(v[0]..=v[1]).contains(&r.t)))
    {
        return Err(invalid("trace", "Trace lies outside the object domain."));
    }
    Ok(Trace {
        point: surface.at(r.s, r.t),
    })
}
