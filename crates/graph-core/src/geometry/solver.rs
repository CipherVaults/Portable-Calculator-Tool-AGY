use super::*;
pub(super) mod dependent;
use std::f64::consts::{FRAC_PI_2, PI};

#[derive(Clone, Copy)]
enum Condition {
    Distance(f64),
    Slope(P),
    Equal,
    Angle(f64),
    Parallel,
    Perpendicular,
}
struct Lock {
    kind: Condition,
    ends: [usize; 4],
    seed: [P; 2],
}

impl Lock {
    fn parse(c: &Constraint, ids: &Lookup, positions: &[P]) -> G<Self> {
        let indices = c
            .refs
            .iter()
            .map(|id| ids.get(id).copied().ok_or_else(wrong))
            .collect::<G<Vec<_>>>()?;
        let (kind, ends) = match (c.kind.as_str(), indices.as_slice()) {
            ("length" | "radius" | "circumference", [a, b]) => {
                let length = c
                    .value
                    .filter(|v| v.is_finite() && *v > 0. && *v <= LIMIT)
                    .ok_or_else(|| invalid("value", "The locked length must be positive."))?;
                let target = if c.kind == "circumference" {
                    length / std::f64::consts::TAU
                } else {
                    length
                };
                (Condition::Distance(target), [*a, *b, *a, *b])
            }
            ("slope", [a, b]) => {
                let slope = c
                    .value
                    .filter(|v| v.is_finite())
                    .ok_or_else(|| invalid("value", "Use a finite slope."))?;
                let normal = unit([-slope, 1.]).ok_or_else(wrong)?;
                (Condition::Slope(normal), [*a, *b, *a, *b])
            }
            ("angle", [a, b, d]) => {
                let degrees = c
                    .value
                    .filter(|v| (0.0..=180.).contains(v))
                    .ok_or_else(|| invalid("value", "Use an angle between 0 and 180 degrees."))?;
                (Condition::Angle(degrees.to_radians()), [*b, *a, *b, *d])
            }
            (kind, [a, b, d, e]) => {
                let condition = match kind {
                    "parallel" => Condition::Parallel,
                    "perpendicular" => Condition::Perpendicular,
                    "congruent" => Condition::Equal,
                    _ => return Err(invalid("constraints", "Unknown lock type.")),
                };
                (condition, [*a, *b, *d, *e])
            }
            _ => {
                return Err(invalid(
                    "constraints",
                    "Incorrect number of points for the lock.",
                ))
            }
        };
        if ends[0] == ends[1] || ends[2] == ends[3] {
            return Err(invalid(
                "constraints",
                "A locked edge needs distinct point identifiers.",
            ));
        }
        let [a, b, d, e] = ends;
        Ok(Self {
            kind,
            ends,
            seed: [
                sub(positions[b], positions[a]),
                sub(positions[e], positions[d]),
            ],
        })
    }
    // Each equation contributes its actual geometric residual and derivatives
    // with respect to the two edge vectors. Shared vertices are combined below.
    fn equation(&self, p: &[P]) -> (f64, P, P) {
        let [a, b, c, d] = self.ends;
        let (u, v) = (sub(p[b], p[a]), sub(p[d], p[c]));
        let (lu, lv) = (norm(u), norm(v));
        let dir = |v: P, seed: P| unit(v).or_else(|| unit(seed)).unwrap_or([1., 0.]);
        let (eu, ev) = (dir(u, self.seed[0]), dir(v, self.seed[1]));
        match self.kind {
            Condition::Distance(target) => (lu - target, eu, [0., 0.]),
            Condition::Equal => (lu - lv, eu, scale(ev, -1.)),
            Condition::Slope(normal) => (dot(u, normal), normal, [0., 0.]),
            kind => {
                let theta = angle(eu, ev);
                let target = match kind {
                    Condition::Angle(a) => a.copysign(theta),
                    Condition::Perpendicular => FRAC_PI_2.copysign(theta),
                    _ => {
                        if theta.abs() > FRAC_PI_2 {
                            PI.copysign(theta)
                        } else {
                            0.
                        }
                    }
                };
                (
                    theta - target,
                    scale(perp(eu), -1. / lu.max(1e-9)),
                    scale(perp(ev), 1. / lv.max(1e-9)),
                )
            }
        }
    }
    fn step(&self, p: &mut [P], fixed: &[[Option<f64>; 2]]) {
        let (error, u, v) = self.equation(p);
        if error.abs() < 1e-12 {
            return;
        }
        let gradients = [scale(u, -1.), u, scale(v, -1.), v];
        let mut combined = [[0., 0.]; 4];
        for (i, &id) in self.ends.iter().enumerate() {
            if self.ends[..i].contains(&id) {
                continue;
            }
            for (j, &other) in self.ends.iter().enumerate() {
                if id == other {
                    combined[i] = add(combined[i], gradients[j]);
                }
            }
            for (g, coordinate) in combined[i].iter_mut().zip(fixed[id]) {
                if coordinate.is_some() {
                    *g = 0.;
                }
            }
        }
        let denom: f64 = combined.iter().map(|g| dot(*g, *g)).sum();
        if denom > 0. {
            for (&id, g) in self.ends.iter().zip(combined) {
                p[id] = sub(p[id], scale(g, error / denom));
            }
        }
    }
    fn residual(&self, p: &[P]) -> f64 {
        let [a, b, c, d] = self.ends;
        if !matches!(self.kind, Condition::Distance(_)) && (p[a] == p[b] || p[c] == p[d]) {
            return f64::INFINITY;
        }
        self.equation(p).0.abs()
    }
}
fn conflict() -> GraphError {
    GraphError::new(
        "constraint_conflict",
        Some("constraints".into()),
        "The locked measurements could not be satisfied at this position.",
        None,
    )
}
fn fixed_axes(req: &Request, ids: &Lookup, p: &mut [P]) -> G<Vec<[Option<f64>; 2]>> {
    let mut fixed = vec![[None, None]; p.len()];
    for lock in req
        .constraints
        .iter()
        .filter(|c| matches!(c.kind.as_str(), "x" | "y"))
    {
        let [id] = lock.refs.as_slice() else {
            return Err(wrong());
        };
        let i = ids.get(id).copied().ok_or_else(wrong)?;
        if req.objects[i].kind != "point" {
            continue;
        }
        let value = lock
            .value
            .filter(|v| v.is_finite() && v.abs() <= LIMIT)
            .ok_or_else(|| invalid("value", "Enter a finite coordinate."))?;
        let coord = usize::from(lock.kind == "y");
        if fixed[i][coord].is_some_and(|prior| prior != value) {
            return Err(conflict());
        }
        fixed[i][coord] = Some(value);
    }
    if let Some(d) = &req.drag {
        let id = ids
            .get(&d.id)
            .copied()
            .filter(|&i| req.objects[i].kind == "point")
            .ok_or_else(|| invalid("drag", "Only a free point can be dragged."))?;
        if !valid([d.x, d.y]) {
            return Err(invalid(
                "drag",
                "Drag coordinates exceed the supported range.",
            ));
        }
        fixed[id][0].get_or_insert(d.x);
        fixed[id][1].get_or_insert(d.y);
    }
    for (point, coords) in p.iter_mut().zip(&fixed) {
        for (v, target) in point.iter_mut().zip(coords) {
            if let Some(value) = target {
                *v = *value;
            }
        }
    }
    Ok(fixed)
}
pub(super) fn solve(req: &Request, ids: &Lookup, p: &mut [P]) -> G<f64> {
    let locks = req
        .constraints
        .iter()
        .filter(|c| !matches!(c.kind.as_str(), "x" | "y"))
        .map(|c| Lock::parse(c, ids, p))
        .collect::<G<Vec<_>>>()?;
    let fixed = fixed_axes(req, ids, p)?;
    // Re-seed collapsed edges from their pre-drag direction. A zero-length
    // angular edge has no derivative and cannot project on its own.
    for lock in &locks {
        let [a, b, c, d] = lock.ends;
        for ((a, b), seed) in [(a, b), (c, d)].into_iter().zip(lock.seed) {
            if p[a] != p[b] {
                continue;
            }
            let delta = if norm(seed) > 0. { seed } else { [1., 0.] };
            for (axis, d) in delta.into_iter().enumerate() {
                if fixed[b][axis].is_none() {
                    p[b][axis] += d;
                } else if fixed[a][axis].is_none() {
                    p[a][axis] -= d;
                }
            }
        }
    }
    for _ in 0..256 {
        let error = locks.iter().map(|l| l.residual(p)).fold(0., f64::max);
        if error < 1e-10 && p.iter().all(|&point| valid(point)) {
            return Ok(error);
        }
        for lock in &locks {
            lock.step(p, &fixed);
        }
    }
    let error = locks.iter().map(|l| l.residual(p)).fold(0., f64::max);
    if error <= 1e-8 && p.iter().all(|&v| valid(v)) {
        Ok(error)
    } else {
        Err(conflict())
    }
}
