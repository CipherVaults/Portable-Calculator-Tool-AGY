use super::*;
use crate::assurance::Assurance;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RelateRequest {
    pub first: Object,
    pub second: Object,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IntersectionLine {
    pub point: Point,
    pub direction: Point,
    pub exact_point: [String; 3],
    pub exact_direction: [String; 3],
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Relationship {
    #[serde(flatten)]
    assurance: Assurance,
    pub classification: &'static str,
    pub angle_degrees: f64,
    pub distance: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub point: Option<Point>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub exact_point: Option<[String; 3]>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub line: Option<IntersectionLine>,
}

mod dyadic;
use dyadic::{cross as wedge, dot as inner, sub as delta, vector, Number, Vector};

// Complete the square before rounding. Small radii survive a large translation.
fn expanded_square(q: [f64; 4], cut: Option<(usize, f64)>) -> Number {
    let mut square = Number::new(-q[3]);
    for (i, &v) in q[..3].iter().enumerate() {
        let a = Number::new(v);
        if let Some((_, level)) = cut.filter(|(axis, _)| *axis == i) {
            let level = Number::new(level);
            square = square.sub(&level.mul(&level.add(&a)));
        } else {
            square = square.add(&a.mul(&a).mul(&Number::new(0.25)));
        }
    }
    square
}
pub(super) fn expanded_radius(q: [f64; 4]) -> G<f64> {
    let square = expanded_square(q, None);
    if square.negative() || square.zero() {
        return Err(invalid(
            "coefficients",
            "The expanded equation must define a sphere of positive radius.",
        ));
    }
    Ok(square.root_ratio(&Number::new(1.)))
}
pub(super) fn sphere_section(
    form: SphereForm,
    radius: f64,
    center: f64,
    axis: usize,
    level: f64,
) -> Option<(f64, String)> {
    let square = match form {
        SphereForm::Expanded(q) => expanded_square(q, Some((axis, level))),
        SphereForm::CenterRadius => {
            let r = Number::new(radius);
            let d = Number::new(level).sub(&Number::new(center));
            r.mul(&r).sub(&d.mul(&d))
        }
    };
    let one = Number::new(1.);
    (!square.negative()).then(|| {
        (
            square.root_ratio(&one),
            format!("{}*pi", square.fraction(&one)),
        )
    })
}

enum Geometry {
    Line { p: Vector, u: Vector },
    Plane { n: Vector, d: Number },
}
impl Geometry {
    fn direction(&self) -> &Vector {
        match self {
            Self::Line { u, .. } => u,
            Self::Plane { n, .. } => n,
        }
    }
    fn from(o: &Object) -> G<Self> {
        let g = match *o {
            Object::Line { point, direction } | Object::LineSymmetric { point, direction } => {
                Self::Line {
                    p: vector(check_point(point)?),
                    u: vector(check_point(direction)?),
                }
            }
            Object::LinePoints { a, b } => {
                let p = vector(check_point(a)?);
                let u = delta(&vector(check_point(b)?), &p);
                Self::Line { p, u }
            }
            Object::Plane { normal, offset } if valid(offset) => Self::Plane {
                n: vector(check_point(normal)?),
                d: Number::new(offset),
            },
            Object::PlanePoints { a, b, c } => {
                let p = vector(check_point(a)?);
                let n = wedge(
                    &delta(&vector(check_point(b)?), &p),
                    &delta(&vector(check_point(c)?), &p),
                );
                let d = inner(&p, &n);
                Self::Plane { n, d }
            }
            Object::PlaneVectors { point, u, v } => {
                let n = wedge(&vector(check_point(u)?), &vector(check_point(v)?));
                let d = inner(&vector(check_point(point)?), &n);
                Self::Plane { n, d }
            }
            _ => return Err(invalid("object", "Select valid lines or planes.")),
        };
        if g.direction().iter().all(Number::zero) {
            return Err(invalid("object", "Degenerate line or plane."));
        }
        Ok(g)
    }
}
impl Relationship {
    fn point_at(&mut self, p: &Vector, u: &Vector, numerator: &Number, denominator: &Number) {
        let pos: Vector = std::array::from_fn(|i| p[i].mul(denominator).add(&u[i].mul(numerator)));
        self.exact_point = Some(std::array::from_fn(|i| pos[i].fraction(denominator)));
        self.point = Some(pos.map(|v| v.ratio(denominator)));
    }
}
fn separation(numerator: &Number, denominator_squared: &Number) -> f64 {
    numerator.mul(numerator).root_ratio(denominator_squared)
}
fn between(a: &Geometry, b: &Geometry) -> Relationship {
    use Geometry::{Line, Plane};
    let u = a.direction();
    let v = b.direction();
    let w = wedge(u, v);
    let dot = inner(u, v);
    let sin2 = inner(&w, &w);
    let cos2 = dot.mul(&dot);
    let mixed = matches!(
        (a, b),
        (Line { .. }, Plane { .. }) | (Plane { .. }, Line { .. })
    );
    let (sin, cos) = if mixed {
        (&cos2, &sin2)
    } else {
        (&sin2, &cos2)
    };
    let angle = if cos.zero() {
        90.0
    } else {
        libm::atan(sin.root_ratio(cos)).to_degrees()
    };
    let mut out = Relationship {
        assurance: Assurance {
            arithmetic_tier: "mixed",
            convergence: "not_applicable",
            ..Assurance::new("dyadic_incidence", &["Incidence uses exact binary input coordinates. Angles and distances are rounded."])
        },
        classification: if cos.zero() {
            "ORTHOGONAL"
        } else {
            "INTERSECT"
        },
        angle_degrees: angle,
        distance: 0.0,
        line: None,
        point: None,
        exact_point: None,
    };
    match (a, b) {
        (Line { p, .. }, Line { p: q, .. }) => {
            let d = delta(q, p);
            if sin2.zero() {
                let offset = wedge(&d, u);
                let off2 = inner(&offset, &offset);
                out.classification = if off2.zero() {
                    "COINCIDENT"
                } else {
                    "PARALLEL"
                };
                out.distance = off2.root_ratio(&inner(u, u));
            } else {
                let h = inner(&d, &w);
                if h.zero() {
                    out.point_at(p, u, &inner(&wedge(&d, v), &w), &sin2);
                } else {
                    out.classification = "SKEW LINES";
                    out.distance = separation(&h, &sin2);
                }
            }
        }
        (Line { p, .. }, Plane { d, .. }) => {
            let gap = d.sub(&inner(p, v));
            if dot.zero() {
                out.classification = if gap.zero() {
                    "ON THE PLANE"
                } else {
                    "PARALLEL"
                };
                out.distance = separation(&gap, &inner(v, v));
            } else {
                out.point_at(p, u, &gap, &dot);
            }
        }
        (Plane { .. }, Line { .. }) => return between(b, a),
        (Plane { d, .. }, Plane { d: e, .. }) => {
            let diff: Vector = std::array::from_fn(|i| d.mul(&v[i]).sub(&e.mul(&u[i])));
            if sin2.zero() {
                out.classification = if diff.iter().all(Number::zero) {
                    "COINCIDENT"
                } else {
                    "PARALLEL"
                };
                out.distance = inner(&diff, &diff).root_ratio(&inner(u, u).mul(&inner(v, v)));
            } else {
                let pos = wedge(&diff, &w);
                let direction = std::array::from_fn(|i| {
                    let component = separation(&w[i], &sin2);
                    if w[i].negative() {
                        -component
                    } else {
                        component
                    }
                });
                out.line = Some(IntersectionLine {
                    exact_point: std::array::from_fn(|i| pos[i].fraction(&sin2)),
                    exact_direction: std::array::from_fn(|i| w[i].fraction(&Number::new(1.0))),
                    point: pos.map(|v| v.ratio(&sin2)),
                    direction,
                });
            }
        }
    }
    out
}
pub fn relate(r: RelateRequest) -> G<Relationship> {
    let out = between(&Geometry::from(&r.first)?, &Geometry::from(&r.second)?);
    if !out.distance.is_finite()
        || out
            .point
            .iter()
            .chain(out.line.iter().map(|l| &l.point))
            .flatten()
            .any(|x| !x.is_finite())
    {
        return Err(invalid(
            "intersection",
            "The result exceeds the numerical display range.",
        ));
    }
    Ok(out)
}
