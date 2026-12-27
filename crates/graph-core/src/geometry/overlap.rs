//! Boundary integration for disk intersections and signed triangle-fan
//! integration for general simple polygons, including concave outlines.
use super::*;
use std::f64::consts::PI;
pub(super) fn edges(p: &[P]) -> impl Iterator<Item = (P, P)> + '_ {
    p.iter()
        .copied()
        .zip(p.iter().copied().cycle().skip(1))
        .take(p.len())
}
pub(super) fn signed_area(p: &[P]) -> f64 {
    p.first().map_or(0., |&o| {
        edges(p)
            .map(|(a, b)| cross(sub(a, o), sub(b, o)))
            .sum::<f64>()
            * 0.5
    })
}
fn disks(a: &Shape, b: &Shape) -> G<f64> {
    let (p, _, r) = a.circle()?;
    let (q, _, s) = b.circle()?;
    let d = norm(sub(q, p));
    if d >= r + s {
        return Ok(0.);
    }
    if d <= (r - s).abs() {
        return Ok(PI * r.min(s) * r.min(s));
    }
    let foot = (d + (r - s) * (r + s) / d) * 0.5;
    let end = d - foot;
    let height = libm::sqrt(((r - foot) * (r + foot)).max(0.));
    Ok((r * r * libm::atan2(height, foot) + s * s * libm::atan2(height, end) - d * height).max(0.))
}
fn disk_edge(a: P, b: P, r: f64) -> f64 {
    let d = sub(b, a);
    let d2 = dot(d, d);
    if d2 == 0. {
        return 0.;
    }
    let closest = -dot(a, d) / d2;
    let nearest = add(a, scale(d, closest));
    let h2 = r * r - dot(nearest, nearest);
    let mut cuts = vec![0.];
    if h2 > 0. {
        let dt = libm::sqrt(h2 / d2);
        for t in [closest - dt, closest + dt] {
            if t > 0. && t < 1. {
                cuts.push(t);
            }
        }
    }
    cuts.push(1.);
    // The disk is convex, so a piece lies inside exactly when its ends do.
    // Decide by the edge's own vertices (with a relative allowance for a
    // vertex rounded onto the circle); a piece between two crossings is a
    // chord. A midpoint test misreads an edge that only touches the circle
    // (a tangent) as inside once rounding nudges the touch point inward.
    let limit = r * r * (1. + 1e-12);
    let (a_in, b_in) = (dot(a, a) <= limit, dot(b, b) <= limit);
    cuts.windows(2)
        .map(|ts| {
            let p = add(a, scale(d, ts[0]));
            let q = add(a, scale(d, ts[1]));
            let inside = match (ts[0] == 0., ts[1] == 1.) {
                (true, true) => a_in && b_in,
                (true, false) => a_in,
                (false, true) => b_in,
                (false, false) => true,
            };
            if inside {
                cross(p, q) * 0.5
            } else {
                r * r * angle(p, q) * 0.5
            }
        })
        .sum()
}
fn polygon_disk(poly: &Shape, disk: &Shape) -> G<f64> {
    let (o, _, r) = disk.circle()?;
    Ok(edges(&poly.points)
        .map(|(a, b)| disk_edge(sub(a, o), sub(b, o), r))
        .sum::<f64>()
        .abs())
}
fn triangles(p: &[P]) -> impl Iterator<Item = ([P; 3], f64)> + '_ {
    p[1..].windows(2).filter_map(|edge| {
        let a = p[0];
        let b = edge[0];
        let c = edge[1];
        let orientation = cross(sub(b, a), sub(c, a));
        if orientation > 0. {
            Some(([a, b, c], 1.))
        } else if orientation < 0. {
            Some(([a, c, b], -1.))
        } else {
            None
        }
    })
}
fn triangle_overlap(a: [P; 3], b: [P; 3]) -> f64 {
    let mut polygon = a.to_vec();
    let mut output = Vec::with_capacity(6);
    for (p, q) in edges(&b) {
        output.clear();
        let direction = sub(q, p);
        for (s, e) in edges(&polygon) {
            let left = cross(direction, sub(s, p));
            let right = cross(direction, sub(e, p));
            if (left > 0. && right < 0.) || (left < 0. && right > 0.) {
                output.push(add(s, scale(sub(e, s), left / (left - right))));
            }
            if right >= 0. {
                output.push(e);
            }
        }
        std::mem::swap(&mut output, &mut polygon);
        if polygon.len() < 3 {
            return 0.;
        }
    }
    signed_area(&polygon).abs()
}
pub(super) fn area(a: &Shape, b: &Shape) -> G<f64> {
    match (a.kind, b.kind) {
        ("circle", "circle") => disks(a, b),
        ("polygon", "circle") => polygon_disk(a, b),
        ("circle", "polygon") => polygon_disk(b, a),
        ("polygon", "polygon") => {
            let mut result = 0.;
            for (left, x) in triangles(&a.points) {
                for (right, y) in triangles(&b.points) {
                    result += x * y * triangle_overlap(left, right);
                }
            }
            Ok(result.abs())
        }
        _ => Err(invalid(
            "refs",
            "Area intersection requires two disks or polygons.",
        )),
    }
}
