use super::*;
use std::f64::consts::TAU;

#[derive(Clone)]
pub(super) struct Curve {
    program: CompiledProgram,
    domain: P,
    origin: P,
    ex: P,
    ey: P,
}
impl Curve {
    pub(super) fn valid_frame(&self) -> bool {
        valid(self.origin) && valid(self.ex) && valid(self.ey)
    }
    fn at(&self, x: f64) -> P {
        add(
            self.origin,
            add(scale(self.ex, x), scale(self.ey, self.program.eval(x))),
        )
    }
    pub(super) fn break_between(&self, t: f64, next: f64) -> bool {
        let span = self.domain[1] - self.domain[0];
        let a = self.domain[0] + span * t;
        let b = self.domain[0] + span * next;
        crate::sampler::has_section_break(&self.program, a.min(b), a.max(b), span)
    }
    fn paths(&self) -> Vec<Vec<P>> {
        let mut paths = Vec::new();
        let mut path = Vec::new();
        let step = (self.domain[1] - self.domain[0]) / 192.;
        for i in 0..=192 {
            let x = self.domain[0] + step * i as f64;
            let p = self.at(x);
            // Test in the graph's own parameter space before applying any
            // similarity transform. Reuse the graph sampler's bounded pole
            // and jump classification for the interval between adjacent samples.
            if !path.is_empty()
                && crate::sampler::has_section_break(
                    &self.program,
                    self.domain[0] + step * (i - 1) as f64,
                    x,
                    self.domain[1] - self.domain[0],
                )
            {
                paths.push(std::mem::take(&mut path));
            }
            if valid(p) {
                path.push(p);
            } else if !path.is_empty() {
                paths.push(std::mem::take(&mut path));
            }
        }
        if !path.is_empty() {
            paths.push(path);
        }
        paths
    }
}

fn value(o: &Object) -> G<f64> {
    o.value
        .filter(|v| v.is_finite() && v.abs() <= LIMIT)
        .ok_or_else(|| invalid("value", "Enter a finite construction parameter."))
}
fn angle_shape(a: P, b: P, c: P) -> Shape {
    let u = sub(a, b);
    let v = sub(c, b);
    if unit(u).is_none() || unit(v).is_none() {
        return Shape::missing();
    }
    let mut s = Shape::new("angle", vec![a, b, c]);
    s.value = Some(angle(u, v).abs().to_degrees());
    s
}
fn round_shape(kind: &'static str, p: Vec<P>) -> Shape {
    let r = norm(sub(p[1], p[0]));
    if r == 0. {
        return Shape::missing();
    }
    let mut s = Shape::new(kind, p);
    s.radius = Some(r);
    s
}
fn straight(kind: &'static str, a: P, b: P) -> Shape {
    if a == b {
        Shape::missing()
    } else {
        Shape::new(kind, vec![a, b])
    }
}
fn through(a: P, d: P) -> Shape {
    straight("line", a, add(a, d))
}

pub(super) fn build(o: &Object, refs: &[&Shape], free: P, t: Option<f64>, draw: bool) -> G<Shape> {
    let point = |i: usize| refs.get(i).ok_or_else(wrong)?.location();
    let shape = match (o.kind.as_str(), refs) {
        ("point", []) => Shape::point(free),
        ("segment" | "line" | "ray" | "vector", [_, _]) => {
            let kind = match o.kind.as_str() {
                "segment" => "segment",
                "line" => "line",
                "ray" => "ray",
                _ => "vector",
            };
            straight(kind, point(0)?, point(1)?)
        }
        ("circle", [_, _]) => round_shape("circle", vec![point(0)?, point(1)?]),
        ("arc", [_, _, _]) => {
            let (center, start, end) = (point(0)?, point(1)?, point(2)?);
            let Some(direction) = unit(sub(end, center)) else {
                return Ok(Shape::missing());
            };
            round_shape(
                "arc",
                vec![
                    center,
                    start,
                    add(center, scale(direction, norm(sub(start, center)))),
                ],
            )
        }
        ("polygon", p) if p.len() >= 3 => {
            Shape::new("polygon", p.iter().map(|s| s.location()).collect::<G<_>>()?)
        }
        ("regular", [_, _]) => {
            let n = value(o)?;
            if !(3.0..=64.).contains(&n) || n != libm::floor(n) {
                return Err(invalid("value", "Use 3 to 64 sides."));
            }
            let a = point(0)?;
            let b = point(1)?;
            if a == b {
                return Ok(Shape::missing());
            }
            let edge = sub(b, a);
            let center = add(
                scale(add(a, b), 0.5),
                scale(perp(edge), 0.5 / libm::tan(std::f64::consts::PI / n)),
            );
            let mut vertices = vec![a, b];
            vertices.extend(
                (2..n as usize).map(|i| add(center, turn(sub(a, center), TAU * i as f64 / n))),
            );
            Shape::new("polygon", vertices)
        }
        ("function", []) => {
            let domain = [o.x.unwrap_or(-10.), o.y.unwrap_or(10.)];
            if !valid(domain) || domain[0] >= domain[1] {
                return Err(invalid("function", "Enter increasing domain endpoints."));
            }
            let program =
                crate::compile(o.expression.as_deref().ok_or_else(wrong)?, AngleUnit::Rad)?;
            let curve = Curve {
                program,
                domain,
                origin: [0., 0.],
                ex: [1., 0.],
                ey: [0., 1.],
            };
            let mut s = Shape::new("function", vec![]);
            if draw {
                s.paths = curve.paths();
            }
            s.curve = Some(curve);
            s
        }
        ("attached", [path]) => {
            path_point(path, t.or(o.value).unwrap_or(0.))?.map_or_else(Shape::missing, Shape::point)
        }
        ("midpoint" | "perpendicularBisector", _) => {
            let (a, b) = match refs {
                [s] => {
                    let (a, d) = s.axis()?;
                    (a, add(a, d))
                }
                [_, _] => (point(0)?, point(1)?),
                _ => return Err(wrong()),
            };
            let m = scale(add(a, b), 0.5);
            if o.kind == "midpoint" {
                Shape::point(m)
            } else {
                through(m, perp(sub(b, a)))
            }
        }
        ("perpendicular" | "parallel", [axis, p]) => {
            let (_, d) = axis.axis()?;
            through(
                p.location()?,
                if o.kind == "parallel" { d } else { perp(d) },
            )
        }
        ("angleBisector", [_, _, _]) => {
            let b = point(1)?;
            let (Some(u), Some(v)) = (unit(sub(point(0)?, b)), unit(sub(point(2)?, b))) else {
                return Ok(Shape::missing());
            };
            let d = if norm(add(u, v)) <= EPS {
                perp(u)
            } else {
                add(u, v)
            };
            through(b, d)
        }
        ("attachedAngle", [_, _, _]) => angle_shape(point(0)?, point(1)?, point(2)?),
        ("attachedAngle", [_, _]) => {
            let b = point(1)?;
            straight(
                "ray",
                b,
                add(b, turn(sub(point(0)?, b), value(o)?.to_radians())),
            )
        }
        ("intersection", [a, b]) => intersections(a, b)?
            .get(o.branch)
            .copied()
            .map_or_else(Shape::missing, Shape::point),
        ("tangent", [s, p]) => tangent(s, p.location()?, o.branch)?,
        ("reflect" | "translate" | "central" | "rotate" | "dilate", [s, guide]) => {
            transform(o, s, guide)?
        }
        _ => {
            return Err(invalid(
                "objects",
                "Unknown construction or incorrect number of references.",
            ))
        }
    };
    Ok(shape)
}
pub(super) fn path_point(s: &Shape, t: f64) -> G<Option<P>> {
    if !t.is_finite() || t.abs() > LIMIT {
        return Err(invalid("value", "Use a finite path parameter."));
    }
    if let Some(curve) = &s.curve {
        if !(0.0..=1.).contains(&t) {
            return Ok(None);
        }
        let p = curve.at(curve.domain[0] + (curve.domain[1] - curve.domain[0]) * t);
        return Ok(valid(p).then_some(p));
    }
    if let Ok((o, v, r)) = s.circle() {
        let sweep = if s.kind == "arc" {
            ccw(v, sub(s.points[2], o))
        } else {
            TAU
        };
        if s.kind == "arc" && !(0.0..=1.).contains(&t) {
            return Ok(None);
        }
        return Ok(Some(add(o, scale(turn(scale(v, 1. / r), t * sweep), r))));
    }
    if s.kind == "polygon" {
        let count = s.points.len();
        let q = t.rem_euclid(1.) * count as f64;
        let i = (q as usize).min(count - 1);
        return Ok(Some(add(
            s.points[i],
            scale(sub(s.points[(i + 1) % count], s.points[i]), q - i as f64),
        )));
    }
    let (a, d) = s.axis()?;
    Ok(on_axis(s, t).then(|| add(a, scale(d, t))))
}
fn on_axis(s: &Shape, t: f64) -> bool {
    match s.kind {
        "segment" | "vector" => (-EPS..=1. + EPS).contains(&t),
        "ray" => t >= -EPS,
        _ => true,
    }
}
fn on_arc(s: &Shape, p: P) -> bool {
    if s.kind != "arc" {
        return true;
    }
    let o = s.points[0];
    let v = sub(s.points[1], o);
    ccw(v, sub(p, o)) <= ccw(v, sub(s.points[2], o)) + EPS
        || norm(sub(p, s.points[1])) <= EPS * s.radius.unwrap_or(0.)
}
fn intersections(a: &Shape, b: &Shape) -> G<Vec<P>> {
    let points = match (a.axis().ok(), b.axis().ok()) {
        (Some((p, u)), Some((q, v))) => {
            let det = cross(u, v);
            if det == 0. {
                vec![]
            } else {
                let delta = sub(q, p);
                let t = cross(delta, v) / det;
                let s = cross(delta, u) / det;
                if on_axis(a, t) && on_axis(b, s) {
                    vec![add(p, scale(u, t))]
                } else {
                    vec![]
                }
            }
        }
        (Some((p, d)), None) => {
            let (o, _, r) = b.circle()?;
            let n = norm(d);
            let u = scale(d, 1. / n);
            let w = sub(o, p);
            let h = cross(w, u).abs();
            let l = dot(w, u);
            if h > r + EPS * r {
                vec![]
            } else {
                let delta = libm::sqrt(((r - h) * (r + h)).max(0.));
                let mut v = Vec::new();
                for offset in [-delta, delta] {
                    let t = (l + offset) / n;
                    let x = add(p, scale(d, t));
                    if on_axis(a, t) && on_arc(b, x) && v.last() != Some(&x) {
                        v.push(x);
                    }
                }
                v
            }
        }
        (None, Some(_)) => return intersections(b, a),
        (None, None) => {
            let (o, _, r) = a.circle()?;
            let (p, _, s) = b.circle()?;
            let delta = sub(p, o);
            let d = norm(delta);
            if d == 0. || d > r + s + EPS * (r + s) || d < (r - s).abs() - EPS * (r + s) {
                vec![]
            } else {
                let u = scale(delta, 1. / d);
                let foot = 0.5 * (d + (r - s) * (r + s) / d);
                let h = libm::sqrt(((r - foot) * (r + foot)).max(0.));
                let c = add(o, scale(u, foot));
                let mut v = vec![];
                for side in [h, -h] {
                    let x = add(c, scale(perp(u), side));
                    if on_arc(a, x) && on_arc(b, x) && v.last() != Some(&x) {
                        v.push(x);
                    }
                }
                v
            }
        }
    };
    Ok(points)
}
fn tangent(s: &Shape, p: P, branch: usize) -> G<Shape> {
    if let Some(curve) = &s.curve {
        let local_x = dot(sub(p, curve.origin), curve.ex) / dot(curve.ex, curve.ex);
        if local_x < curve.domain[0] - EPS || local_x > curve.domain[1] + EPS {
            return Ok(Shape::missing());
        }
        let q = curve.at(local_x);
        let slope = curve.program.slope_radians(local_x);
        if !valid(q) || slope.is_nan() {
            return Ok(Shape::missing());
        }
        let direction = if slope.is_infinite() {
            curve.ey
        } else {
            add(curve.ex, scale(curve.ey, slope))
        };
        return Ok(through(q, direction));
    }
    let (o, _, r) = s.circle()?;
    let delta = sub(p, o);
    let d = norm(delta);
    if d == 0. || d < r - r * EPS {
        return Ok(Shape::missing());
    }
    let u = scale(delta, 1. / d);
    let ratio = (r / d).min(1.);
    let side = if branch == 0 { 1. } else { -1. };
    let normal = add(
        scale(u, ratio),
        scale(
            perp(u),
            side * libm::sqrt(((1. - ratio) * (1. + ratio)).max(0.)),
        ),
    );
    let q = add(o, scale(normal, r));
    if on_arc(s, q) {
        Ok(through(q, perp(normal)))
    } else {
        Ok(Shape::missing())
    }
}
pub(super) fn mapping(o: &Object, guide: &Shape) -> G<(P, P, P)> {
    Ok(match o.kind.as_str() {
        "reflect" => {
            let (a, d) = guide.axis()?;
            let u = unit(d).ok_or_else(wrong)?;
            let mirror = |v: P| sub(scale(u, 2. * dot(u, v)), v);
            (sub(a, mirror(a)), mirror([1., 0.]), mirror([0., 1.]))
        }
        "translate" => {
            if guide.kind != "vector" {
                return Err(wrong());
            }
            (
                [
                    guide.points[1][0] - guide.points[0][0],
                    guide.points[1][1] - guide.points[0][1],
                ],
                [1., 0.],
                [0., 1.],
            )
        }
        _ => {
            let p = guide.location()?;
            let ex = match o.kind.as_str() {
                "rotate" => turn([1., 0.], value(o)?.to_radians()),
                "dilate" => {
                    let k = value(o)?;
                    if k == 0. {
                        return Err(invalid("value", "The scale factor must be nonzero."));
                    }
                    [k, 0.]
                }
                _ => [-1., 0.],
            };
            let ey = perp(ex);
            (sub(p, add(scale(ex, p[0]), scale(ey, p[1]))), ex, ey)
        }
    })
}
fn transform(o: &Object, s: &Shape, guide: &Shape) -> G<Shape> {
    let (origin, ex, ey) = mapping(o, guide)?;
    let linear = |p: P| add(scale(ex, p[0]), scale(ey, p[1]));
    let map = |p: P| add(origin, linear(p));
    let mut transformed = s.clone();
    transformed.points.iter_mut().for_each(|p| *p = map(*p));
    if s.kind == "arc" && cross(ex, ey) < 0. {
        transformed.points.swap(1, 2);
    }
    transformed.radius = s.radius.map(|r| r * norm(ex));
    for p in transformed.paths.iter_mut().flatten() {
        *p = map(*p);
    }
    if let Some(c) = &mut transformed.curve {
        c.origin = map(c.origin);
        c.ex = linear(c.ex);
        c.ey = linear(c.ey);
    }
    Ok(transformed)
}
