use super::*;
mod numerical;
mod profile;

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Axis {
    X,
    Y,
    Z,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SliceRequest {
    pub objects: Vec<Object>,
    pub axis: Axis,
    pub value: f64,
    #[serde(default = "default_extent")]
    pub extent: f64,
    #[serde(default = "default_resolution")]
    pub resolution: usize,
    #[serde(default, rename = "angleUnit")]
    pub angle_unit: AngleUnit,
}
#[derive(Serialize)]
pub struct Sections {
    pub extent: f64,
    pub resolution: usize,
    pub sections: Vec<Section>,
}
#[derive(Serialize)]
pub struct Section {
    pub kind: &'static str,
    pub method: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub equation: Option<String>,
    pub polylines: Vec<Vec<Range>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub center: Option<Range>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub radius: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub coefficients: Option<[f64; 6]>,
}
impl Section {
    fn sampled(mut self) -> Self {
        self.method = "sampled";
        if self.kind == "empty" {
            self.kind = "unresolved";
        }
        self
    }
}
fn section(kind: &'static str, polylines: Vec<Vec<Range>>) -> Section {
    Section {
        kind,
        method: "analytic",
        equation: None,
        polylines,
        center: None,
        radius: None,
        coefficients: None,
    }
}
fn empty() -> Section {
    section("empty", vec![])
}
#[derive(Clone, Copy)]
struct Cut {
    i: usize,
    j: usize,
    k: usize,
    value: f64,
    extent: f64,
    n: usize,
}
impl Cut {
    fn project(self, p: Point) -> Range {
        [p[self.j], p[self.k]]
    }
    fn point(self, p: Point) -> Section {
        section("point", vec![vec![self.project(p)]])
    }
    fn circle(self, c: Point, r: f64) -> Section {
        let [x, y] = self.project(c);
        let count = 4 * self.n;
        let mut ring = Vec::with_capacity(count + 1);
        for i in 0..count {
            let a = TAU * (i as f64 / count as f64);
            ring.push([x + r * libm::cos(a), y + r * libm::sin(a)]);
        }
        if let Some(first) = ring.first().copied() {
            ring.push(first);
        }
        let mut out = if r == 0.0 {
            self.point(c)
        } else {
            section("circle", vec![ring])
        };
        out.center = Some([x, y]);
        out.radius = Some(r);
        out.coefficients = Some([1.0, 0.0, 1.0, -2.0 * x, -2.0 * y, x * x + y * y - r * r]);
        out
    }
    fn line(self, p: Point, d: Point) -> Section {
        let [a, b] = self.project(d);
        let [x, y] = self.project(p);
        let extent = self.extent;
        let mut range = [f64::NEG_INFINITY, f64::INFINITY];
        for (origin, dir) in [(x, a), (y, b)] {
            if dir == 0.0 {
                if origin.abs() > extent {
                    range = [1.0, 0.0];
                    break;
                }
            } else {
                let l = (-extent - origin) / dir;
                let h = (extent - origin) / dir;
                range = [range[0].max(l.min(h)), range[1].min(l.max(h))];
            }
        }
        let paths = if range[0] <= range[1] {
            vec![range.map(|t| [x + t * a, y + t * b]).to_vec()]
        } else {
            vec![]
        };
        let mut out = section("line", paths);
        out.coefficients = Some([0.0, 0.0, 0.0, b, -a, a * y - b * x]);
        out
    }
    fn flat(self, f: Flat) -> Section {
        let i = self.i;
        match f {
            Flat::Line { origin, direction } => {
                let delta = self.value - origin[i];
                if direction[i] == 0.0 {
                    if delta == 0.0 {
                        self.line(origin, direction)
                    } else {
                        empty()
                    }
                } else {
                    self.point(add(origin, scale(direction, delta / direction[i])))
                }
            }
            Flat::Plane { origin, normal } => {
                let [a, b] = self.project(normal);
                let size = libm::hypot(a, b);
                let d =
                    normal[i] * (origin[i] - self.value) + a * origin[self.j] + b * origin[self.k];
                if size == 0.0 {
                    if d == 0.0 {
                        let e = self.extent;
                        section(
                            "coincident",
                            vec![vec![[-e, -e], [e, -e], [e, e], [-e, e], [-e, -e]]],
                        )
                    } else {
                        empty()
                    }
                } else {
                    let mut p = [0.0; 3];
                    p[self.j] = (a / size) * (d / size);
                    p[self.k] = (b / size) * (d / size);
                    let mut dir = [0.0; 3];
                    dir[self.j] = -b / size;
                    dir[self.k] = a / size;
                    self.line(p, dir)
                }
            }
        }
    }
    fn axial(self, a: Axial) -> Section {
        let delta = self.value - a.origin[self.i];
        let axial = a.axis[self.i];
        let transverse = libm::hypot(a.axis[self.j], a.axis[self.k]);
        let [mut lo, mut hi] = a.heights();
        if transverse == 0.0 {
            let h = delta / axial;
            if h < lo || h > hi {
                return empty();
            }
            return self.circle(add(a.origin, scale(a.axis, h)), a.radius_at(h));
        }
        // In the plane perpendicular to the solid axis, e and f span each circular ring.
        // Intersect that ring with the slicing plane: displacement along e is a known scalar,
        // so the remaining component is ±sqrt(r²-u²). Two linear inequalities clip height
        // against both rims exactly, even when the section grazes an edge or the cone apex.
        let mut e = scale(a.axis, -axial);
        e[self.i] = transverse * transverse;
        e = scale(e, 1.0 / transverse);
        let f = cross(a.axis, e);
        let base = if a.cone { 0.0 } else { a.radius };
        let slope = if a.cone { a.radius / a.height } else { 0.0 };
        for sign in [-1.0, 1.0] {
            let p = transverse * base + sign * delta;
            let q = transverse * slope - sign * axial;
            if q > 0.0 {
                lo = lo.max(-p / q);
            } else if q < 0.0 {
                hi = hi.min(-p / q);
            } else if p < 0.0 {
                return empty();
            }
        }
        if hi < lo {
            return empty();
        }
        let n = 2 * self.n;
        let mut left = Vec::with_capacity(n + 1);
        let mut right = Vec::with_capacity(n + 1);
        for k in 0..=n {
            let h = interpolate([lo, hi], k, n);
            let u = (delta - axial * h) / transverse;
            let r = a.radius_at(h);
            let v = libm::sqrt(((r - u.abs()) * (r + u.abs())).max(0.0));
            let middle = add(a.origin, add(scale(a.axis, h), scale(e, u)));
            left.push(self.project(add(middle, scale(f, v))));
            right.push(self.project(sub(middle, scale(f, v))));
        }
        if lo == hi {
            let l = left[0];
            let r = right[0];
            return if l == r {
                section("point", vec![vec![l]])
            } else {
                section("segment", vec![vec![l, r]])
            };
        }
        let mut out = if left == right {
            section("segment", vec![vec![left[0], left[n]]])
        } else {
            // End chords complete the boundary where the slicing plane meets an end cap.
            right.reverse();
            left.append(&mut right);
            left.push(left[0]);
            section("conic", vec![left])
        };
        // Restrict ||w||² - (axis·w)² - radius(h)² = 0 to the slice coordinates.
        let [aj, ak] = self.project(a.axis);
        let [oj, ok] = self.project(a.origin);
        let h0 = axial * delta - aj * oj - ak * ok;
        let factor = 1.0 + slope * slope;
        out.coefficients = Some([
            1.0 - factor * aj * aj,
            -2.0 * factor * aj * ak,
            1.0 - factor * ak * ak,
            -2.0 * (oj + factor * h0 * aj),
            -2.0 * (ok + factor * h0 * ak),
            delta * delta + oj * oj + ok * ok - factor * h0 * h0 - base * base,
        ]);
        out
    }
    fn surface(self, s: &Surface) -> Section {
        match s {
            Surface::Flat(f) => self.flat(*f),
            Surface::Sphere(c, r) => {
                let d = (self.value - c[self.i]).abs();
                if d > *r {
                    empty()
                } else {
                    self.circle(*c, libm::sqrt((r - d) * (r + d)))
                }
            }
            Surface::Axial(a) => self.axial(*a),
            Surface::Revolution(p, r, x_axis) if self.i == usize::from(!x_axis) => {
                if !(r[0]..=r[1]).contains(&self.value) {
                    return empty();
                }
                let radius = p.eval(self.value).abs();
                if radius.is_finite() {
                    self.circle([0.0; 3], radius)
                } else {
                    empty()
                }
            }
            Surface::Explicit(p) if self.i != 2 => profile::explicit(self, p),
            Surface::Explicit(p) => self
                .quadratic(p)
                .unwrap_or_else(|| numerical::contours(self, s).sampled()),
            Surface::Parametric(p, s_range, t_range) => {
                profile::parametric(self, p, *s_range, *t_range)
                    .unwrap_or_else(|| numerical::contours(self, s).sampled())
            }
            Surface::Revolution(p, r, x_axis) => profile::revolve(self, p, *r, *x_axis),
        }
    }
    fn quadratic(self, p: &CompiledProgram) -> Option<Section> {
        let [f, d, e, a, b, c] = p.quadratic()?;
        let coeff = [a, b, c, d, e, f - self.value];
        let mut out = if [a, b, c] == [0.; 3] {
            let n = libm::hypot(d, e);
            if n == 0. {
                self.flat(Flat::Plane {
                    origin: [0., 0., f],
                    normal: [0., 0., 1.],
                })
            } else {
                self.line(
                    [d / n * (-coeff[5] / n), e / n * (-coeff[5] / n), 0.],
                    [-e / n, d / n, 0.],
                )
            }
        } else {
            let conic = crate::conic::section(coeff, self.extent, (4 * self.n) as u32)?;
            let kind = conic.kind;
            let center = conic.features.center;
            let mut out = section(
                match kind {
                    "empty" | "circle" | "point" | "line" => kind,
                    "parallelLines" | "intersectingLines" => "lines",
                    _ => "conic",
                },
                conic.segments,
            );
            out.center = center;
            if kind == "circle" {
                if let Some(([x, y], p)) = center.zip(out.polylines.first().and_then(|p| p.first()))
                {
                    out.radius = Some(libm::hypot(p[0] - x, p[1] - y));
                }
            }
            out
        };
        out.coefficients = Some(coeff);
        Some(out)
    }
}
pub fn slice(r: SliceRequest) -> G<Sections> {
    sampling(&r.objects, r.extent, r.resolution)?;
    if !valid(r.value) {
        return Err(invalid("value", "Specify a finite slice coordinate."));
    }
    let (i, j, k) = match r.axis {
        Axis::X => (0, 1, 2),
        Axis::Y => (1, 0, 2),
        Axis::Z => (2, 0, 1),
    };
    let cut = Cut {
        i,
        j,
        k,
        value: r.value,
        extent: r.extent,
        n: r.resolution,
    };
    let sections = r
        .objects
        .iter()
        .map(|o| {
            let mut out = cut.surface(&o.prepare(r.angle_unit)?);
            let v = cut.value;
            let axis = ["X", "Y", "Z"][cut.i];
            let rhs = |f: &String| f.split_once('=').map_or(f.as_str(), |(_, r)| r).to_owned();
            match o {
                Object::Explicit { z } => {
                    let domain = match cut.i {
                        0 => "Y",
                        1 => "X",
                        _ => "X,Y",
                    };
                    let mut equation=format!("Z = {}, {axis} = {v}",rhs(z));
                    if cut.i!=2 || out.method=="sampled" {
                        let e=cut.extent;
                        equation.push_str(&format!(", {domain} ∈ [{}, {e}]",-e));
                    }
                    out.equation=Some(equation);
                }
                Object::Parametric {
                    x,
                    y,
                    z,
                    s_range,
                    t_range,
                } => {
                    let mut equation = format!(
                        "(X,Y,Z) = ({}, {}, {}), {axis} = {v}, S ∈ [{}, {}]",
                        rhs(x),
                        rhs(y),
                        rhs(z),
                        s_range[0],
                        s_range[1]
                    );
                    if let Some(t) = t_range {
                        equation.push_str(&format!(", T ∈ [{}, {}]", t[0], t[1]));
                    } else {
                        equation.push_str(", T = S");
                    }
                    out.equation = Some(equation);
                }
                Object::RevolveX { expression, range } | Object::RevolveY { expression, range } => {
                    let x = matches!(o, Object::RevolveX { .. });
                    let (other, var) = if x { ("Y", "X") } else { ("X", "Y") };
                    out.equation = Some(format!(
                        "{other}² + Z² = ({})², {axis} = {v}, {var} ∈ [{}, {}]",
                        rhs(expression),
                        range[0],
                        range[1]
                    ));
                }
                Object::Cone{apex:origin,axis:n,height,..} |
                Object::Cylinder{center:origin,axis:n,height,..} if out.kind=="conic" => {
                    let [a,b,c]=n;let [x,y,z]=origin;
                    let [lo,hi]=if matches!(o,Object::Cone{..}){[0.,*height]}else{[-height/2.,height/2.]};
                    out.equation=Some(format!(
                        "{axis} = {v}, h = ((X,Y,Z) − ({x},{y},{z})) · ({a},{b},{c}) / ‖({a},{b},{c})‖, Q = Au²+Buv+Cv²+Du+Ev+F, (Q = 0 ∧ {lo} ≤ h ≤ {hi}) ∨ (Q ≤ 0 ∧ h ∈ {{{lo},{hi}}})"
                    ));
                }
                _ => {}
            }
            if out
                .coefficients
                .iter()
                .flatten()
                .chain(out.center.iter().flatten())
                .chain(out.radius.iter())
                .chain(out.polylines.iter().flatten().flatten())
                .any(|v| !v.is_finite())
            {
                return Err(invalid(
                    "slice",
                    "The section exceeds the numerical display range.",
                ));
            }
            Ok(out)
        })
        .collect::<G<Vec<_>>>()?;
    Ok(Sections {
        sections,
        extent: r.extent,
        resolution: r.resolution,
    })
}
