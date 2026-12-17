//! A focus and directrix determine the parabola algebraically. Recognize the
//! construction by its dependencies, never by fitting sampled coordinates.
use super::super::*;
type Pair<'a> = (&'a str, &'a str);
fn same(a: Pair, b: Pair) -> bool {
    a == b || a.0 == b.1 && a.1 == b.0
}
fn pair(o: &Object) -> Option<Pair<'_>> {
    match o.refs.as_slice() {
        [a, b] => Some((a, b)),
        _ => None,
    }
}
fn endpoint<'a>(pair: Pair<'a>, id: &str) -> Option<&'a str> {
    if pair.0 == id {
        Some(pair.1)
    } else if pair.1 == id {
        Some(pair.0)
    } else {
        None
    }
}
fn graph_focus<'a>(
    fig: &'a Figure,
    driver: usize,
    trace: &Object,
    path: &Object,
) -> Option<&'a str> {
    if fig.dependent_locks || trace.kind != "intersection" {
        return None;
    }
    let object = |id: &str| fig.ids.get(id).map(|&i| &fig.req.objects[i]);
    let (a, b) = pair(trace)?;
    let (mut normal, mut bisector) = (object(a)?, object(b)?);
    if normal.kind != "perpendicular" {
        std::mem::swap(&mut normal, &mut bisector);
    }
    if normal.kind != "perpendicular" || bisector.kind != "perpendicularBisector" {
        return None;
    }
    let (line, foot) = pair(normal)?;
    let moving = &fig.req.objects[driver].id;
    if foot != moving {
        return None;
    }
    let axis = object(line)?;
    if line != path.id
        && (!matches!(axis.kind.as_str(), "segment" | "ray" | "line" | "vector")
            || !same(pair(axis)?, pair(path)?))
    {
        return None;
    }
    let focus = endpoint(pair(bisector)?, moving)?;
    // A focus constructed after the driver may itself move with it.
    let mut moving_objects = vec![false; fig.req.objects.len()];
    for (i, o) in fig.req.objects.iter().enumerate() {
        moving_objects[i] = i == driver || o.refs.iter().any(|id| moving_objects[fig.ids[id]]);
    }
    (!moving_objects[fig.ids[focus]]).then_some(focus)
}
fn locked_focus<'a>(
    fig: &'a Figure,
    moving: &str,
    trace: &Object,
    path: &Object,
) -> Option<&'a str> {
    if trace.kind != "point" {
        return None;
    }
    let ground = pair(path)?;
    let normal = (trace.id.as_str(), moving);
    let mut perpendicular = false;
    let mut focus = None;
    let mut pins = BTreeMap::new();
    for lock in &fig.req.constraints {
        match (lock.kind.as_str(), lock.refs.as_slice()) {
            ("x" | "y", [id]) => {
                *pins.entry(id.as_str()).or_insert(0_u8) |= if lock.kind == "x" { 1 } else { 2 };
            }
            ("perpendicular", [a, b, c, d]) => {
                let (u, v) = ((a.as_str(), b.as_str()), (c.as_str(), d.as_str()));
                if !(same(u, normal) && same(v, ground) || same(v, normal) && same(u, ground)) {
                    return None;
                }
                perpendicular = true;
            }
            ("congruent", [a, b, c, d]) => {
                let (u, v) = ((a.as_str(), b.as_str()), (c.as_str(), d.as_str()));
                let other = if same(u, normal) {
                    v
                } else if same(v, normal) {
                    u
                } else {
                    return None;
                };
                let id = endpoint(other, &trace.id)?;
                if focus.is_some_and(|old| old != id) {
                    return None;
                }
                focus = Some(id);
            }
            _ => return None,
        }
    }
    let f = focus?;
    if !perpendicular
        || pins.len() != 3
        || [ground.0, ground.1, f]
            .iter()
            .any(|id| pins.get(id) != Some(&3))
    {
        return None;
    }
    Some(f)
}
pub(super) fn recognize(
    fig: &Figure,
    frame: &Scene,
    driver: usize,
    trace: usize,
    start: f64,
    end: f64,
) -> Option<Shape> {
    let moving = &fig.req.objects[driver];
    let traced = &fig.req.objects[trace];
    let path_index = *fig.ids.get(moving.refs.first()?)?;
    let path = &fig.req.objects[path_index];
    if !matches!(path.kind.as_str(), "line" | "segment" | "vector" | "ray") {
        return None;
    }
    let focus = graph_focus(fig, driver, traced, path)
        .or_else(|| locked_focus(fig, &moving.id, traced, path))?;
    let f = frame.objects[fig.ids[focus]].location().ok()?;
    let axis = &frame.objects[path_index];
    let (origin, d) = axis.axis().ok()?;
    let u = unit(d)?;
    let n = perp(u);
    let h = dot(sub(f, origin), n);
    if h == 0. {
        return None;
    }
    let at = |t| -> Option<(P, f64)> {
        let e = construct::path_point(axis, t).ok()??;
        let offset = dot(sub(e, f), u);
        Some((add(e, scale(n, 0.5 * (h + offset * offset / h))), offset))
    };
    // For E on the directrix, D = E + n*(h^2+offset^2)/(2h).
    // The Bezier control is the initial point plus half the initial
    // derivative over the requested interval. Reversing t works unchanged.
    let (a, s) = at(start)?;
    let (b, _) = at(end)?;
    let control = add(
        a,
        scale(add(u, scale(n, s / h)), 0.5 * (end - start) * norm(d)),
    );
    [a, control, b]
        .iter()
        .all(|&p| valid(p))
        .then(|| Shape::new("quadratic", vec![a, control, b]))
}
