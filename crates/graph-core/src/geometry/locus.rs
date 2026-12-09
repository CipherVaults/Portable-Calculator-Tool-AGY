//! Propagate affine point dependencies symbolically. This lets the renderer
//! draw the exact segment, circle or circular arc whenever that form follows
//! from the construction; other dependencies still use full scene evaluation
//! at every animation parameter.
use super::*;
mod parabola;
use std::f64::consts::TAU;

#[derive(Clone, Copy)]
struct Affine {
    offset: P,
    u: P,
    v: P,
}
impl Affine {
    fn constant(p: P) -> Self {
        Self {
            offset: p,
            u: [0., 0.],
            v: [0., 0.],
        }
    }
    fn at(self, p: P) -> P {
        add(self.offset, add(scale(self.u, p[0]), scale(self.v, p[1])))
    }
    fn middle(self, b: Self) -> Self {
        let mid = |a, b| scale(add(a, b), 0.5);
        Self {
            offset: mid(self.offset, b.offset),
            u: mid(self.u, b.u),
            v: mid(self.v, b.v),
        }
    }
    fn then(self, origin: P, ex: P, ey: P) -> Self {
        let linear = |p: P| add(scale(ex, p[0]), scale(ey, p[1]));
        Self {
            offset: add(origin, linear(self.offset)),
            u: linear(self.u),
            v: linear(self.v),
        }
    }
}
pub(super) fn analytic(
    fig: &Figure,
    frame: &Scene,
    driver: usize,
    trace: usize,
    start: f64,
    end: f64,
) -> G<Option<Shape>> {
    if let Some(curve) = parabola::recognize(fig, frame, driver, trace, start, end) {
        return Ok(Some(curve));
    }
    if fig.dependent_locks {
        return Ok(None);
    }
    let mut fixed = Vec::new();
    let mut points: Vec<Option<Affine>> = Vec::new();
    for (i, o) in fig.req.objects.iter().enumerate().take(trace + 1) {
        let refs: Vec<_> = o
            .refs
            .iter()
            .filter_map(|id| fig.ids.get(id).copied())
            .collect();
        let constant = i != driver && refs.iter().all(|&idx| fixed[idx]);
        let form = if i == driver {
            Some(Affine {
                offset: [0., 0.],
                u: [1., 0.],
                v: [0., 1.],
            })
        } else if constant {
            frame.objects[i].location().ok().map(Affine::constant)
        } else {
            match (o.kind.as_str(), refs.as_slice()) {
                ("midpoint", [a, b]) => points[*a].zip(points[*b]).map(|(a, b)| a.middle(b)),
                ("reflect" | "central" | "translate" | "rotate" | "dilate", [source, guide])
                    if fixed[*guide]
                        && points[*source].is_some()
                        && frame.objects[*guide].kind != "undefined" =>
                {
                    let (offset, u, v) = construct::mapping(o, &frame.objects[*guide])?;
                    points[*source].map(|p| p.then(offset, u, v))
                }
                _ => None,
            }
        };
        fixed.push(constant);
        points.push(form);
    }
    let Some(form) = points[trace] else {
        return Ok(None);
    };
    let path_id = fig.req.objects[driver]
        .refs
        .first()
        .and_then(|id| fig.ids.get(id))
        .ok_or_else(wrong)?;
    let path = &frame.objects[*path_id];
    if path.kind == "undefined" {
        return Ok(None);
    }
    if form.u == [0., 0.] && form.v == [0., 0.] {
        return Ok(Some(Shape::point(form.offset)));
    }
    let (Some(a), Some(b)) = (
        construct::path_point(path, start)?,
        construct::path_point(path, end)?,
    ) else {
        return Ok(None);
    };
    let (a, b) = (form.at(a), form.at(b));
    if path.axis().is_ok() {
        return Ok(Some(if a == b {
            Shape::point(a)
        } else {
            Shape::new("segment", vec![a, b])
        }));
    }
    if path.radius.is_none() {
        return Ok(None);
    }
    let (u, v) = (norm(form.u), norm(form.v));
    if (u - v).abs() > EPS * (u + v) || dot(form.u, form.v).abs() > EPS * u * v {
        return Ok(None);
    }
    let (center, radial, radius) = path.circle()?;
    let center_out = form.at(center);
    let sweep = if path.kind == "circle" {
        TAU
    } else {
        ccw(radial, sub(path.points[2], center))
    };
    let traveled = (end - start) * sweep;
    let mut shape = if traveled.abs() >= TAU {
        Shape::new("circle", vec![center_out, a])
    } else if traveled == 0. {
        return Ok(Some(Shape::point(a)));
    } else if traveled * cross(form.u, form.v) > 0. {
        Shape::new("arc", vec![center_out, a, b])
    } else {
        Shape::new("arc", vec![center_out, b, a])
    };
    shape.radius = Some(u * radius);
    Ok(Some(shape))
}
