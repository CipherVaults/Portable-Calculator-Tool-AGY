//! When a lock references an attached or constructed point, differentiate
//! the rebuilt construction with respect to its free ancestors. The common
//! all-free case uses the analytic edge projections in the parent module.
use super::*;

enum Equation {
    Edge(Lock),
    Coordinate {
        point: usize,
        axis: usize,
        target: f64,
    },
}
impl Equation {
    fn error(&self, points: &[P]) -> f64 {
        match self {
            Self::Edge(lock) => {
                let [a, b, c, d] = lock.ends;
                if !matches!(lock.kind, Condition::Distance(_))
                    && (points[a] == points[b] || points[c] == points[d])
                {
                    return f64::NAN;
                }
                lock.equation(points).0
            }
            Self::Coordinate {
                point,
                axis,
                target,
            } => points[*point][*axis] - target,
        }
    }
}
struct System<'a, 'b> {
    figure: &'a Figure<'b>,
    driver: Option<(usize, f64)>,
    count: usize,
    equations: Vec<Equation>,
}
impl System<'_, '_> {
    fn points(&self, p: &[P]) -> G<Vec<P>> {
        Ok(self
            .figure
            .shapes_at(p, self.driver, false, self.count)?
            .iter()
            .map(|s| s.location().unwrap_or([f64::NAN; 2]))
            .collect())
    }
    fn errors(&self, p: &[P]) -> G<Vec<f64>> {
        let points = self.points(p)?;
        let values = self
            .equations
            .iter()
            .map(|e| e.error(&points))
            .collect::<Vec<_>>();
        if values.iter().all(|v| v.is_finite()) {
            Ok(values)
        } else {
            Err(conflict())
        }
    }
    fn gradient(&self, p: &mut [P], dofs: &[(usize, usize)], base: &[f64]) -> G<Vec<Vec<f64>>> {
        let mut rows = vec![vec![0.; dofs.len()]; base.len()];
        for (j, &(i, axis)) in dofs.iter().enumerate() {
            let x = p[i][axis];
            let h = 1e-6 * x.abs().max(1.);
            p[i][axis] = x + h;
            let plus = self.errors(p);
            p[i][axis] = x - h;
            let minus = self.errors(p);
            p[i][axis] = x;
            for (k, row) in rows.iter_mut().enumerate() {
                let plus = plus.as_ref().ok().map(|v| (v[k] - base[k]) / h);
                let minus = minus.as_ref().ok().map(|v| (base[k] - v[k]) / h);
                row[j] = match (plus, minus) {
                    (Some(a), Some(b)) if (a - b).abs() <= 0.1 * (1. + a.abs() + b.abs()) => {
                        (a + b) * 0.5
                    }
                    (Some(a), Some(b)) => {
                        if a.abs() < b.abs() {
                            a
                        } else {
                            b
                        }
                    }
                    (Some(a), None) | (None, Some(a)) => a,
                    _ => return Err(conflict()),
                };
            }
        }
        Ok(rows)
    }
}
fn max_error(values: &[f64]) -> f64 {
    values.iter().fold(0_f64, |m, v| m.max(v.abs()))
}
pub(in super::super) fn solve(fig: &Figure, driver: Option<(usize, f64)>, p: &mut [P]) -> G<f64> {
    let fixed = fixed_axes(fig.req, &fig.ids, p)?;
    let mut active = vec![false; p.len()];
    for id in fig.req.constraints.iter().flat_map(|c| &c.refs) {
        active[*fig.ids.get(id).ok_or_else(wrong)?] = true;
    }
    let count = active.iter().rposition(|v| *v).map_or(0, |i| i + 1);
    for (i, obj) in fig.req.objects[..count].iter().enumerate().rev() {
        if active[i] {
            for id in &obj.refs {
                active[*fig.ids.get(id).ok_or_else(wrong)?] = true;
            }
        }
    }
    let mut dofs = Vec::new();
    for i in 0..count {
        if active[i] && fig.req.objects[i].kind == "point" {
            for (axis, coordinate) in fixed[i].iter().enumerate() {
                if coordinate.is_none() {
                    dofs.push((i, axis));
                }
            }
        }
    }
    let mut sys = System {
        figure: fig,
        driver,
        count,
        equations: Vec::new(),
    };
    let initial = sys.points(p)?;
    for c in &fig.req.constraints {
        for id in &c.refs {
            if !valid(initial[*fig.ids.get(id).ok_or_else(wrong)?]) {
                return Err(invalid(
                    "constraints",
                    "Select defined points for this lock.",
                ));
            }
        }
        let eq = if matches!(c.kind.as_str(), "x" | "y") {
            let [id] = c.refs.as_slice() else {
                return Err(wrong());
            };
            let point = fig.ids[id];
            if fig.req.objects[point].kind == "point" {
                continue;
            }
            Equation::Coordinate {
                point,
                axis: usize::from(c.kind == "y"),
                target: c
                    .value
                    .filter(|v| v.is_finite() && v.abs() <= LIMIT)
                    .ok_or_else(wrong)?,
            }
        } else {
            Equation::Edge(Lock::parse(c, &fig.ids, &initial)?)
        };
        sys.equations.push(eq);
    }
    let mut error = sys.errors(p)?;
    // Linearize the simultaneous equations and use successive projections
    // to obtain a small displacement in free-coordinate space.
    for _ in 0..40 {
        let residual = max_error(&error);
        if residual <= 1e-10 {
            return Ok(residual);
        }
        let rows = sys.gradient(p, &dofs, &error)?;
        let mut delta = vec![0.; dofs.len()];
        for _ in 0..12 {
            for (row, e) in rows.iter().zip(&error) {
                let denom = row.iter().map(|g| g * g).sum::<f64>();
                if denom <= 1e-24 {
                    continue;
                }
                let correction =
                    (*e + row.iter().zip(&delta).map(|(a, b)| a * b).sum::<f64>()) / denom;
                for (d, g) in delta.iter_mut().zip(row) {
                    *d -= correction * g;
                }
            }
        }
        let original = p.to_vec();
        let cost = error.iter().map(|e| e * e).sum::<f64>();
        let mut fraction = 1.;
        let mut accepted = false;
        for _ in 0..12 {
            for (&(i, axis), step) in dofs.iter().zip(&delta) {
                p[i][axis] = original[i][axis] + fraction * step;
            }
            if p.iter().all(|&v| valid(v)) {
                if let Ok(next) = sys.errors(p) {
                    if next.iter().map(|e| e * e).sum::<f64>() < cost {
                        error = next;
                        accepted = true;
                        break;
                    }
                }
            }
            fraction *= 0.5;
        }
        if !accepted {
            p.copy_from_slice(&original);
            break;
        }
    }
    let residual = max_error(&error);
    if residual <= 1e-8 {
        Ok(residual)
    } else {
        Err(conflict())
    }
}
