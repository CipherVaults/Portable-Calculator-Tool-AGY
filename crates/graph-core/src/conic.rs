//! Rotate the symmetric quadratic form to its principal axes before sampling each branch.
use crate::{instrument::Window, numerical::domain, AngleUnit, GraphError};
use serde::{Deserialize, Serialize};

type Point = [f64; 2];
type Line = [f64; 3]; // ax + by + c = 0, with a unit normal.

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ConicRequest {
    model: Model,
    coefficients: [f64; 6],
    window: Window,
    pixel_width: u32,
    #[serde(default)]
    angle_unit: AngleUnit,
}
#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
enum Model {
    General,
}
#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Features {
    pub(crate) center: Option<Point>,
    vertices: Vec<Point>,
    foci: Vec<Point>,
    eccentricity: Option<f64>,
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
}

pub(crate) fn section(coefficients: [f64; 6], extent: f64, samples: u32) -> Option<ConicResult> {
    analyze(ConicRequest {
        model: Model::General,
        coefficients,
        window: Window {
            x_min: -extent,
            x_max: extent,
            y_min: -extent,
            y_max: extent,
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
    let Model::General = req.model;
    let _unit = req.angle_unit;
    req.window.validate()?;
    if !(crate::MIN_PIXEL_WIDTH..=crate::MAX_PIXEL_WIDTH).contains(&req.pixel_width) {
        return Err(domain("Pixel width is outside the sampler range."));
    }
    let scale = req.coefficients.iter().map(|v| v.abs()).fold(0.0, f64::max);
    if !(scale.is_finite() && scale > 0.0) {
        return Err(domain("Supply a nonzero finite quadratic equation."));
    }
    let [a, b, c, d, e, f] = req.coefficients.map(|v| v / scale);
    let angle = 0.5 * libm::atan2(b, a - c);
    let (s, t) = (libm::sin(angle), libm::cos(angle));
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
    if segments.iter().flatten().flatten().any(|v| !v.is_finite())
        || features
            .center
            .iter()
            .chain(&features.vertices)
            .chain(&features.foci)
            .flatten()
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
    })
}
