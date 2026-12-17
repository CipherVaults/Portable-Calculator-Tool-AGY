//! Rotate the symmetric quadratic form to its principal axes before sampling each branch.
use crate::{assurance::Assurance, instrument::Window, numerical::domain, AngleUnit, GraphError};
use serde::{Deserialize, Serialize};

type Point = [f64; 2];
type Line = [f64; 3]; // ax + by + c = 0, with a unit normal.

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ConicRequest {
    model: Model,
    #[serde(default)]
    coefficients: Option<Vec<f64>>,
    #[serde(default)]
    params: Option<Vec<f64>>,
    window: Window,
    pixel_width: u32,
    #[serde(default)]
    angle_unit: AngleUnit,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
enum Model {
    General,
    ParabolaY,
    ParabolaX,
    CircleCenter,
    Ellipse,
    HyperbolaX,
    HyperbolaY,
    PolarConic,
    ParametricConic,
}

impl ConicRequest {
    /// Reduce each input equation to Ax² + Bxy + Cy² + Dx + Ey + F = 0.
    fn implicit(&self) -> Result<[f64; 6], GraphError> {
        use Model::*;
        let params = self.params.as_deref().unwrap_or_default();
        let centered = |h: f64, k: f64, a: f64, c: f64, rhs: f64| {
            [
                a,
                0.,
                c,
                -2. * a * h,
                -2. * c * k,
                a * h * h + c * k * k - rhs,
            ]
        };
        if !matches!(self.model, General) && self.coefficients.is_some() {
            return Err(domain("Use params for conic templates."));
        }
        let q = match (&self.model, params) {
            (General, []) => self
                .coefficients
                .as_deref()
                .and_then(|c| c.try_into().ok())
                .ok_or_else(|| domain("A general conic requires six coefficients."))?,
            // y = ax²+bx+c, or equivalently x = ay²+by+c.
            (ParabolaY, &[a, b, c]) if a != 0. => [a, 0., 0., b, -1., c],
            (ParabolaX, &[a, b, c]) if a != 0. => [0., 0., a, -1., b, c],
            (CircleCenter, &[h, k, r]) if r > 0. => centered(h, k, 1., 1., r * r),
            // [h,k,a,b]; a is the transverse semi-axis for either hyperbola.
            // The parametric ellipse is (h+a*cos(t), k+b*sin(t)).
            (Ellipse | ParametricConic | HyperbolaX | HyperbolaY, &[h, k, a, b])
                if a > 0. && b > 0. =>
            {
                let (x, y) = match self.model {
                    HyperbolaX => (b * b, -a * a),
                    HyperbolaY => (-a * a, b * b),
                    _ => (b * b, a * a),
                };
                centered(h, k, x, y, a * a * b * b)
            }
            // One coefficient: r = 2A cos(theta). Two: r = l/(1+e cos(theta)).
            (PolarConic, &[a]) if a != 0. => [1., 0., 1., -2. * a, 0., 0.],
            (PolarConic, &[l, e]) if l > 0. && e >= 0. => {
                [1. - e * e, 0., 1., 2. * l * e, 0., -l * l]
            }
            _ => return Err(domain("Invalid conic template parameters or dimensions.")),
        };
        if q.iter().all(|c| c.is_finite()) {
            Ok(q)
        } else {
            Err(domain(
                "The conic coefficients exceed the finite graph range.",
            ))
        }
    }
}
#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Features {
    pub(crate) center: Option<Point>,
    vertices: Vec<Point>,
    foci: Vec<Point>,
    eccentricity: Option<f64>,
    pub(crate) radius: Option<f64>,
    x_intercepts: Vec<Point>,
    y_intercepts: Vec<Point>,
    directrices: Vec<Line>,
    asymptotes: Vec<Line>,
    symmetry_axes: Vec<Line>,
    latus_rectum: Option<f64>,
}
#[derive(Serialize)]
pub struct ConicResult {
    pub(crate) kind: &'static str,
    orientation: Point,
    pub(crate) features: Features,
    pub(crate) segments: Vec<Vec<Point>>,
    quality: &'static str,
    #[serde(flatten)]
    assurance: Assurance,
}

#[inline]
fn clean_zero(v: f64) -> f64 {
    if v == 0.0 {
        0.0
    } else {
        v
    }
}

/// Real finite roots of `q2 * t^2 + q1 * t + q0 = 0`, sorted ascending and deduplicated
/// for tangent (double) intercepts. Returns empty when the entire axis lies on the conic.
fn real_quadratic_roots(q2: f64, q1: f64, q0: f64) -> Vec<f64> {
    let mag = q2.abs() + q1.abs() + q0.abs();
    let tol = 64.0 * f64::EPSILON * mag.max(1e-30);
    if q2.abs() <= tol {
        if q1.abs() > tol {
            let r = -q0 / q1;
            if r.is_finite() {
                return vec![clean_zero(r)];
            }
        }
        return Vec::new();
    }
    let disc = q1 * q1 - 4.0 * q2 * q0;
    let disc_tol = 64.0 * f64::EPSILON * (q1 * q1 + 4.0 * (q2 * q0).abs());
    if disc < -disc_tol {
        return Vec::new();
    }
    if disc.abs() <= disc_tol {
        let r = -q1 / (2.0 * q2);
        return if r.is_finite() {
            vec![clean_zero(r)]
        } else {
            Vec::new()
        };
    }
    let sqrt_d = libm::sqrt(disc);
    let q = -0.5 * (q1 + libm::copysign(sqrt_d, q1));
    let mut roots = Vec::with_capacity(2);
    if q != 0.0 {
        let r1 = q / q2;
        let r2 = q0 / q;
        if r1.is_finite() {
            roots.push(clean_zero(r1));
        }
        if r2.is_finite() {
            roots.push(clean_zero(r2));
        }
    } else {
        let r = sqrt_d / (2.0 * q2);
        if r.is_finite() {
            roots.push(clean_zero(-r));
            roots.push(clean_zero(r));
        }
    }
    roots.sort_by(f64::total_cmp);
    roots.dedup_by(|r, l| (*r - *l).abs() <= 1e-11 * (1.0 + r.abs().max(l.abs())));
    roots
}

pub(crate) fn section(
    coefficients: [f64; 6],
    x: Point,
    y: Point,
    samples: u32,
) -> Option<ConicResult> {
    analyze(ConicRequest {
        model: Model::General,
        coefficients: Some(coefficients.to_vec()),
        params: None,
        window: Window {
            x_min: x[0],
            x_max: x[1],
            y_min: y[0],
            y_max: y[1],
        },
        pixel_width: samples.clamp(crate::MIN_PIXEL_WIDTH, crate::MAX_PIXEL_WIDTH),
        angle_unit: AngleUnit::Rad,
    })
    .ok()
}
fn add(origin: Point, u: Point, r: f64) -> Point {
    [origin[0] + r * u[0], origin[1] + r * u[1]]
}
fn normal_line(origin: Point, n: Point) -> Line {
    [n[0], n[1], -(origin[0] * n[0] + origin[1] * n[1])]
}
fn dot(p: Point, q: Point) -> f64 {
    p[0] * q[0] + p[1] * q[1]
}
fn sample_path(n: u32, locate: impl Fn(f64) -> Point) -> Vec<Point> {
    (0..=n)
        .map(|i| locate(f64::from(i) / f64::from(n)))
        .collect()
}
pub fn analyze(req: ConicRequest) -> Result<ConicResult, GraphError> {
    let coefficients = req.implicit()?;
    let _unit = req.angle_unit;
    req.window.validate()?;
    if !(crate::MIN_PIXEL_WIDTH..=crate::MAX_PIXEL_WIDTH).contains(&req.pixel_width) {
        return Err(domain("Pixel width is outside the sampler range."));
    }
    let scale = coefficients.iter().map(|v| v.abs()).fold(0.0, f64::max);
    if !(scale.is_finite() && scale > 0.0) {
        return Err(domain("Supply a nonzero finite quadratic equation."));
    }
    let [a, b, c, d, e, f] = coefficients.map(|v| v / scale);
    // A diagonal form already has an exact orthonormal basis. Rotating it by
    // π/2 numerically would leak cos(π/2) into a zero coordinate or a tiny offset.
    // Preserve the same axis order and handedness as atan2, including signed zero.
    let (s, t) = if b == 0.0 {
        if a < c {
            (1.0_f64.copysign(b), 0.0)
        } else {
            (b, 1.0)
        }
    } else {
        let angle = 0.5 * libm::atan2(b, a - c);
        (libm::sin(angle), libm::cos(angle))
    };
    let (mut u, mut v) = ([t, s], [-s, t]);
    let eig = |p: Point| a * p[0] * p[0] + b * p[0] * p[1] + c * p[1] * p[1];
    let (mut l, mut m) = (eig(u), eig(v));
    if l.abs() < m.abs() {
        std::mem::swap(&mut u, &mut v);
        std::mem::swap(&mut l, &mut m);
    }
    let threshold = 64.0 * f64::EPSILON * l.abs();
    if l == 0.0 {
        return Err(domain("A nonzero quadratic coefficient is required."));
    }
    let (du, dv) = (dot([d, e], u), dot([d, e], v));
    let w = req.window;
    let reach = |o: Point| {
        [w.x_min, w.x_max]
            .into_iter()
            .flat_map(|x| [w.y_min, w.y_max].map(|y| libm::hypot(x - o[0], y - o[1])))
            .fold(0.0, f64::max)
    };
    let mut features = Features::default();
    let mut segments = Vec::new();
    let kind;
    let mut orientation = u;
    if m.abs() <= threshold {
        let shift = -du / (2.0 * l);
        let k = f + du * shift * 0.5;
        if dv.abs() <= 64.0 * f64::EPSILON * (du.abs() + dv.abs()) {
            let r2 = -k / l;
            kind = if r2 < 0.0 {
                "empty"
            } else if r2 == 0.0 {
                "line"
            } else {
                "parallelLines"
            };
            if r2 >= 0.0 {
                let r = libm::sqrt(r2);
                let n = if r == 0.0 { 1 } else { 2 };
                for sign in [1.0, -1.0].into_iter().take(n) {
                    let o = add([0.0, 0.0], u, shift + sign * r);
                    let radius = reach(o);
                    segments.push(vec![add(o, v, -radius), add(o, v, radius)]);
                }
            }
        } else {
            kind = "parabola";
            let o = add(add([0.0, 0.0], u, shift), v, -k / dv);
            let p = -dv / (4.0 * l);
            orientation = if p < 0.0 { [-v[0], -v[1]] } else { v };
            features.vertices.push(o);
            features.foci.push(add(o, v, p));
            features.eccentricity = Some(1.0);
            features.directrices.push(normal_line(add(o, v, -p), v));
            features.symmetry_axes.push(normal_line(o, u));
            features.latus_rectum = Some(4.0 * p.abs());
            let radius = reach(o).min(libm::sqrt(4.0 * p.abs() * reach(o)));
            segments.push(sample_path(req.pixel_width, |s| {
                let t = (2.0 * s - 1.0) * radius;
                add(add(o, u, t), v, t * t / (4.0 * p))
            }));
        }
    } else {
        let (ou, ov) = (-du / (2.0 * l), -dv / (2.0 * m));
        let o = add(add([0.0, 0.0], u, ou), v, ov);
        features.center = Some(o);
        let k = f + (du * ou + dv * ov) * 0.5;
        let near_zero =
            k.abs() <= 64.0 * f64::EPSILON * (f.abs() + (du * ou).abs() + (dv * ov).abs());
        if near_zero && l.signum() == m.signum() {
            kind = "point";
            segments.push(vec![o]);
            features.vertices.push(o);
        } else if near_zero {
            kind = "intersectingLines";
            for sign in [-1.0, 1.0] {
                let slope = sign * libm::sqrt(-l / m);
                let raw = add(u, v, slope);
                let norm = libm::hypot(raw[0], raw[1]);
                let dir = [raw[0] / norm, raw[1] / norm];
                segments.push(vec![add(o, dir, -reach(o)), add(o, dir, reach(o))]);
            }
        } else {
            let (mut aa, mut bb) = (-k / l, -k / m);
            if aa < bb {
                std::mem::swap(&mut aa, &mut bb);
                std::mem::swap(&mut u, &mut v);
            }
            orientation = u;
            if aa <= 0.0 {
                kind = "empty";
            } else {
                let major = libm::sqrt(aa);
                let minor = libm::sqrt(bb.abs());
                let circle = (aa - bb).abs() <= 64.0 * f64::EPSILON * aa;
                let focal = if circle { 0.0 } else { libm::sqrt(aa - bb) };
                kind = if circle {
                    "circle"
                } else if bb > 0.0 {
                    "ellipse"
                } else {
                    "hyperbola"
                };
                features.eccentricity = Some(focal / major);
                features.latus_rectum = Some(2.0 * bb.abs() / major);
                features.symmetry_axes = vec![normal_line(o, u), normal_line(o, v)];
                for sign in [-1.0, 1.0] {
                    features.vertices.push(add(o, u, sign * major));
                    if bb > 0.0 {
                        features.vertices.push(add(o, v, sign * minor));
                    }
                    if focal > 0.0 {
                        features.foci.push(add(o, u, sign * focal));
                        features
                            .directrices
                            .push(normal_line(add(o, u, sign * aa / focal), u));
                    }
                }
                if circle {
                    features.foci.push(o);
                    features.radius = Some(major);
                }
                if bb > 0.0 {
                    segments.push(sample_path(req.pixel_width, |s| {
                        let angle = std::f64::consts::TAU * s;
                        add(
                            add(o, u, major * libm::cos(angle)),
                            v,
                            minor * libm::sin(angle),
                        )
                    }));
                } else {
                    let limit = libm::asinh(reach(o) / minor);
                    for sign in [-1.0, 1.0] {
                        let raw = add(v, u, sign * minor / major);
                        let n = libm::hypot(raw[0], raw[1]);
                        features
                            .asymptotes
                            .push(normal_line(o, [raw[0] / n, raw[1] / n]));
                        segments.push(sample_path(req.pixel_width, |s| {
                            let t = (2.0 * s - 1.0) * limit;
                            add(
                                add(o, u, sign * major * libm::cosh(t)),
                                v,
                                minor * libm::sinh(t),
                            )
                        }));
                    }
                }
            }
        }
    }
    if kind != "empty" {
        features.x_intercepts = real_quadratic_roots(a, d, f)
            .into_iter()
            .map(|x| [x, 0.0])
            .collect();
        features.y_intercepts = real_quadratic_roots(c, e, f)
            .into_iter()
            .map(|y| [0.0, y])
            .collect();
    }
    if segments.iter().flatten().flatten().any(|v| !v.is_finite())
        || features
            .center
            .iter()
            .chain(&features.vertices)
            .chain(&features.foci)
            .chain(&features.x_intercepts)
            .chain(&features.y_intercepts)
            .flatten()
            .chain(features.radius.iter())
            .any(|v| !v.is_finite())
    {
        return Err(domain("These coefficients exceed the finite graph range."));
    }
    Ok(ConicResult {
        kind,
        orientation,
        features,
        segments,
        quality: "binary64",
        assurance: Assurance {
            convergence: "not_applicable",
            ..Assurance::new("principal_axis_reduction", &["Classification uses floating-point tolerances. Segments are samples for display."])
        },
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn horizontal_parabola_preserves_zero_and_tiny_offsets() -> Result<(), GraphError> {
        // x = 2y² + by + 1. A tolerance around zero would hide the displaced axis.
        for b in [0.0, 4.0e-24, -4.0e-24] {
            let result = analyze(ConicRequest {
                model: Model::ParabolaX,
                coefficients: None,
                params: Some(vec![2.0, b, 1.0]),
                window: Window {
                    x_min: -4.0,
                    x_max: 4.0,
                    y_min: -3.0,
                    y_max: 3.0,
                },
                pixel_width: 128,
                angle_unit: AngleUnit::Rad,
            })?;
            assert_eq!(result.features.vertices, [[1.0, -b / 4.0]]);
            assert_eq!(result.features.foci, [[1.125, -b / 4.0]]);
        }
        Ok(())
    }
}
