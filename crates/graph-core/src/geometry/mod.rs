//! Ordered Euclidean constructions. A drag pins one free point and projects the
//! other free points onto their constraints before rebuilding dependent objects.
use crate::{AngleUnit, CompiledProgram, GraphError};
use serde::{Deserialize, Serialize};
use std::cell::Cell;
use std::collections::BTreeMap;

mod construct;
mod locus;
mod measure;
mod overlap;
mod solver;

type P = [f64; 2];
type G<T> = Result<T, GraphError>;
type Lookup = BTreeMap<String, usize>;
const EPS: f64 = 1e-12;
const LIMIT: f64 = 1e12;

fn invalid(field: &str, message: &str) -> GraphError {
    GraphError::new("domain_error", Some(field.into()), message, None)
}
fn wrong() -> GraphError {
    invalid("refs", "Select compatible objects in construction order.")
}
fn add(a: P, b: P) -> P {
    [a[0] + b[0], a[1] + b[1]]
}
fn sub(a: P, b: P) -> P {
    [a[0] - b[0], a[1] - b[1]]
}
fn scale(a: P, k: f64) -> P {
    [a[0] * k, a[1] * k]
}
fn dot(a: P, b: P) -> f64 {
    a[0] * b[0] + a[1] * b[1]
}
fn cross(a: P, b: P) -> f64 {
    a[0] * b[1] - a[1] * b[0]
}
fn perp(a: P) -> P {
    [-a[1], a[0]]
}
fn norm(a: P) -> f64 {
    libm::hypot(a[0], a[1])
}
fn unit(a: P) -> Option<P> {
    let n = norm(a);
    (n > 0. && n.is_finite()).then(|| scale(a, 1. / n))
}
fn valid(p: P) -> bool {
    p.iter().all(|x| x.is_finite() && x.abs() <= LIMIT)
}
fn turn(p: P, rad: f64) -> P {
    let (s, c) = libm::sincos(rad);
    add(scale(p, c), scale(perp(p), s))
}
fn angle(a: P, b: P) -> f64 {
    libm::atan2(cross(a, b), dot(a, b))
}
fn ccw(a: P, b: P) -> f64 {
    let r = angle(a, b);
    if r < 0. {
        r + std::f64::consts::TAU
    } else {
        r
    }
}

#[derive(Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Object {
    id: String,
    kind: String,
    #[serde(default)]
    hidden: bool,
    #[serde(default)]
    label: Option<String>,
    #[serde(default)]
    color: Option<String>,
    #[serde(default)]
    refs: Vec<String>,
    value: Option<f64>,
    x: Option<f64>,
    y: Option<f64>,
    expression: Option<String>,
    #[serde(default)]
    branch: usize,
}
#[derive(Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Constraint {
    kind: String,
    refs: Vec<String>,
    value: Option<f64>,
}
#[derive(Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Measure {
    kind: String,
    #[serde(default)]
    refs: Vec<String>,
    expression: Option<String>,
}
#[derive(Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Drag {
    id: String,
    x: f64,
    y: f64,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Animation {
    driver: String,
    trace: String,
    steps: usize,
    start: Option<f64>,
    end: Option<f64>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Request {
    objects: Vec<Object>,
    #[serde(default)]
    constraints: Vec<Constraint>,
    #[serde(default)]
    measures: Vec<Measure>,
    drag: Option<Drag>,
    animation: Option<Animation>,
}

#[derive(Clone, Serialize)]
pub struct Shape {
    id: String,
    kind: &'static str,
    hidden: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    label: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    color: Option<String>,
    points: Vec<P>,
    #[serde(skip_serializing_if = "Option::is_none")]
    radius: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    value: Option<f64>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    paths: Vec<Vec<P>>,
    #[serde(skip)]
    curve: Option<construct::Curve>,
}
impl Shape {
    fn new(kind: &'static str, points: Vec<P>) -> Self {
        Self {
            id: String::new(),
            kind,
            hidden: false,
            label: None,
            color: None,
            points,
            radius: None,
            value: None,
            paths: Vec::new(),
            curve: None,
        }
    }
    fn missing() -> Self {
        Self::new("undefined", vec![])
    }
    fn point(p: P) -> Self {
        Self::new("point", vec![p])
    }
    fn location(&self) -> G<P> {
        if self.kind == "point" {
            self.points.first().copied().ok_or_else(wrong)
        } else {
            Err(wrong())
        }
    }
    fn axis(&self) -> G<(P, P)> {
        if matches!(self.kind, "segment" | "line" | "ray" | "vector") {
            Ok((self.points[0], sub(self.points[1], self.points[0])))
        } else {
            Err(wrong())
        }
    }
    fn circle(&self) -> G<(P, P, f64)> {
        let radius = self.radius.ok_or_else(wrong)?;
        Ok((self.points[0], sub(self.points[1], self.points[0]), radius))
    }
}
#[derive(Serialize)]
pub struct Scene {
    objects: Vec<Shape>,
    values: Vec<Option<f64>>,
    #[serde(flatten)]
    assurance: crate::assurance::Assurance,
}
#[derive(Serialize)]
pub struct Table {
    #[serde(skip_serializing_if = "Option::is_none")]
    curve: Option<Shape>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    paths: Vec<Vec<P>>,
    locus: Vec<Option<P>>,
    rows: Vec<Vec<Option<f64>>>,
}

struct Figure<'a> {
    req: &'a Request,
    ids: Lookup,
    positions: Vec<P>,
    dependent_locks: bool,
    work_left: Cell<usize>,
    residual: f64,
}
impl<'a> Figure<'a> {
    fn prepare(req: &'a Request) -> G<Self> {
        if req.objects.len() > 128 || req.constraints.len() > 64 || req.measures.len() > 64 {
            return Err(invalid(
                "objects",
                "Use up to 128 objects, 64 locks, and 64 measurements.",
            ));
        }
        let mut ids = Lookup::new();
        let mut positions = vec![[0., 0.]; req.objects.len()];
        for (i, o) in req.objects.iter().enumerate() {
            if o.id.is_empty() || o.id.len() > 64 || ids.contains_key(&o.id) {
                return Err(invalid(
                    "id",
                    "Use unique non-empty identifiers up to 64 bytes.",
                ));
            }
            if o.refs.len() > 64 || o.refs.iter().any(|id| !ids.contains_key(id)) || o.branch > 1 {
                return Err(invalid(
                    "refs",
                    "References must identify earlier objects; select branch zero or one.",
                ));
            }
            if o.kind == "point" {
                let p = [o.x.ok_or_else(wrong)?, o.y.ok_or_else(wrong)?];
                if !valid(p) {
                    return Err(invalid("point", "Coordinates exceed the supported range."));
                }
                positions[i] = p;
            }
            ids.insert(o.id.clone(), i);
        }
        let mut dependent_locks = false;
        for id in req.constraints.iter().flat_map(|c| &c.refs) {
            let i = ids.get(id).copied().ok_or_else(wrong)?;
            dependent_locks |= req.objects[i].kind != "point";
        }
        let residual = if dependent_locks {
            0.
        } else {
            solver::solve(req, &ids, &mut positions)?
        };
        Ok(Self {
            req,
            ids,
            positions,
            dependent_locks,
            work_left: Cell::new(4_000_000),
            residual,
        })
    }
    fn charge(&self, units: usize) -> G<()> {
        let left=self.work_left.get().checked_sub(units).ok_or_else(||invalid("objects","This calculation exceeds the work budget; reduce objects, locks or animation samples."))?;
        self.work_left.set(left);
        Ok(())
    }
    fn shapes_at(
        &self,
        positions: &[P],
        driver: Option<(usize, f64)>,
        draw: bool,
        count: usize,
    ) -> G<Vec<Shape>> {
        self.charge(count)?;
        let mut shapes: Vec<Shape> = Vec::with_capacity(count);
        for (i, o) in self.req.objects.iter().enumerate().take(count) {
            let refs = self.refs(&o.refs, &shapes)?;
            let mut s = if refs.iter().any(|s| s.kind == "undefined") {
                Shape::missing()
            } else {
                construct::build(
                    o,
                    &refs,
                    positions[i],
                    driver.filter(|(id, _)| *id == i).map(|(_, t)| t),
                    draw,
                )?
            };
            if s.points.iter().any(|p| !valid(*p))
                || s.paths.iter().flatten().any(|p| !valid(*p))
                || s.curve.as_ref().is_some_and(|c| !c.valid_frame())
            {
                s = Shape::missing();
            }
            s.id.clone_from(&o.id);
            s.hidden = o.hidden;
            s.label.clone_from(&o.label);
            s.color.clone_from(&o.color);
            shapes.push(s);
        }
        Ok(shapes)
    }
    fn resolve(&self, driver: Option<(usize, f64)>, draw: bool) -> G<Scene> {
        self.evaluate(driver, draw, true)
    }
    fn evaluate(&self, driver: Option<(usize, f64)>, draw: bool, read_values: bool) -> G<Scene> {
        let mut projected;
        let (positions, residual) = if self.dependent_locks {
            projected = self.positions.clone();
            let residual = solver::dependent::solve(self, driver, &mut projected)?;
            (projected.as_slice(), residual)
        } else {
            (self.positions.as_slice(), self.residual)
        };
        let shapes = self.shapes_at(positions, driver, draw, self.req.objects.len())?;
        let mut values = Vec::with_capacity(self.req.measures.len());
        for m in self.req.measures.iter().take(if read_values {
            self.req.measures.len()
        } else {
            0
        }) {
            let refs = self.refs(&m.refs, &shapes)?;
            if matches!(m.kind.as_str(), "intersectionArea" | "congruent") {
                if let [a, b] = refs.as_slice() {
                    self.charge(a.points.len().saturating_mul(b.points.len()))?;
                }
            }
            let v = if refs.iter().any(|s| s.kind == "undefined") {
                None
            } else {
                measure::evaluate(m, &refs, &values)?
            };
            values.push(v.filter(|n| n.is_finite()));
        }
        let mut assurance = crate::assurance::Assurance::new("orderedEuclideanConstruction", &[
            "Display paths are sampled. Degenerate or undefined constructions have no measurement.",
        ]);
        assurance.convergence = if self.req.constraints.is_empty() {
            "not_applicable"
        } else {
            assurance.residual = Some(residual);
            "converged"
        };
        Ok(Scene {
            objects: shapes,
            values,
            assurance,
        })
    }
    fn refs<'b>(&self, ids: &[String], shapes: &'b [Shape]) -> G<Vec<&'b Shape>> {
        ids.iter()
            .map(|id| {
                self.ids
                    .get(id)
                    .and_then(|i| shapes.get(*i))
                    .ok_or_else(wrong)
            })
            .collect()
    }
}
pub fn scene(req: Request) -> G<Scene> {
    if req.animation.is_some() {
        return Err(invalid(
            "animation",
            "Use the animation operation for a motion table.",
        ));
    }
    Figure::prepare(&req)?.resolve(None, true)
}
pub fn animate(req: Request) -> G<Table> {
    let a = req
        .animation
        .as_ref()
        .ok_or_else(|| invalid("animation", "Choose a moving point and a trace point."))?;
    if !(2..=256).contains(&a.steps) {
        return Err(invalid("steps", "Use 2 to 256 samples."));
    }
    let mut fig = Figure::prepare(&req)?;
    let driver = *fig.ids.get(&a.driver).ok_or_else(wrong)?;
    let trace = *fig.ids.get(&a.trace).ok_or_else(wrong)?;
    if req.objects[driver].kind != "attached" {
        return Err(invalid("driver", "The driver must be attached to a path."));
    }
    let (start, end) = (a.start.unwrap_or(0.), a.end.unwrap_or(1.));
    if !valid([start, end]) {
        return Err(invalid("animation", "Use finite parameter bounds."));
    }
    let initial = fig.resolve(Some((driver, start)), false)?;
    let curve = locus::analytic(&fig, &initial, driver, trace, start, end)?;
    let driver_path = fig
        .ids
        .get(req.objects[driver].refs.first().ok_or_else(wrong)?)
        .ok_or_else(wrong)?;
    let path_function = initial.objects[*driver_path].curve.clone();
    // Merge the table and display parameter grids. Solving once per distinct
    // parameter in motion order preserves the branch of a constrained trace.
    // Expensive displayed measurements are only evaluated on table rows.
    let divisions = a.steps - 1;
    let mut samples: Vec<(f64, bool, bool)> = (0..=divisions)
        .map(|i| (i as f64 / divisions as f64, true, false))
        .collect();
    if curve.is_none() || fig.dependent_locks {
        let intervals = if fig.dependent_locks { 96 } else { 192 };
        let display = divisions.max(intervals);
        let draw_path = curve.is_none();
        samples.extend((0..=display).map(|i| (i as f64 / display as f64, false, draw_path)));
    }
    samples.sort_by(|a, b| a.0.total_cmp(&b.0));
    let mut locus = Vec::with_capacity(a.steps);
    let mut rows = Vec::with_capacity(a.steps);
    let mut paths = Vec::new();
    let mut run = Vec::new();
    let mut previous = None;
    let mut first = Some(initial);
    let mut iter = samples.into_iter().peekable();
    while let Some((fraction, mut table, mut display)) = iter.next() {
        if iter.peek().is_some_and(|next| next.0 == fraction) {
            if let Some((_, row, path)) = iter.next() {
                table |= row;
                display |= path;
            }
        }
        let t = if fraction == 1. {
            end
        } else {
            start + (end - start) * fraction
        };
        let frame = if let Some(frame) = first.take() {
            frame
        } else {
            fig.evaluate(Some((driver, t)), false, table)?
        };
        if fig.dependent_locks {
            for (index, obj) in req.objects.iter().enumerate() {
                if obj.kind == "point" {
                    fig.positions[index] = frame.objects[index].location()?;
                }
            }
        }
        let shape = &frame.objects[trace];
        let point = if shape.kind == "undefined" {
            None
        } else {
            Some(shape.location()?)
        };
        if display {
            let discontinuity = path_function
                .as_ref()
                .zip(previous)
                .is_some_and(|(c, prior)| c.break_between(prior, t));
            if (point.is_none() || discontinuity) && !run.is_empty() {
                paths.push(std::mem::take(&mut run));
            }
            if let Some(p) = point {
                run.push(p);
            }
            previous = Some(t);
        }
        if table {
            locus.push(point);
            let mut row = vec![Some(t)];
            row.extend(frame.values);
            rows.push(row);
        }
    }
    if !run.is_empty() {
        paths.push(run);
    }
    Ok(Table {
        curve,
        paths,
        locus,
        rows,
    })
}
