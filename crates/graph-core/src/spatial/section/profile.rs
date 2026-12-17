//! Sections reducible to a bounded one-parameter profile or a finite list of levels.
use super::*;
use crate::sampler::has_section_break;

fn finish(paths: &mut Vec<Vec<Range>>, path: &mut Vec<Range>) {
    if !path.is_empty() {
        paths.push(std::mem::take(path));
    }
}
fn paths(cut: Cut, r: Range, x: Option<&CompiledProgram>, y: &CompiledProgram) -> Vec<Vec<Range>> {
    let mut paths = Vec::new();
    let mut path = Vec::new();
    let mut prev = r[0];
    for i in 0..=4 * cut.n {
        let v = interpolate(r, i, 4 * cut.n);
        let p = [x.map_or(v, |x| x.eval(v)), y.eval(v)];
        if !path.is_empty()
            && (has_section_break(y, prev, v, cut.extent)
                || x.is_some_and(|f| has_section_break(f, prev, v, cut.extent)))
        {
            finish(&mut paths, &mut path);
        }
        if p.iter().all(|v| v.is_finite()) {
            path.push(p);
        } else {
            finish(&mut paths, &mut path);
        }
        prev = v;
    }
    finish(&mut paths, &mut path);
    paths
}
fn from_paths(paths: Vec<Vec<Range>>) -> Section {
    let kind = if paths.is_empty() {
        "empty"
    } else if paths.iter().all(|p| p.len() == 1) {
        if paths.len() == 1 {
            "point"
        } else {
            "points"
        }
    } else {
        "contour"
    };
    section(kind, paths)
}
pub(super) fn explicit(cut: Cut, p: &CompiledProgram) -> Section {
    let fixed = p.fix(cut.i == 0, cut.value);
    let mut out = from_paths(paths(
        cut,
        cut.view.axes[usize::from(cut.i == 0)],
        None,
        &fixed,
    ));
    if out.kind == "empty" {
        out = out.sampled();
    }
    out
}
pub(super) fn parametric(
    cut: Cut,
    p: &[CompiledProgram; 3],
    s: Range,
    t: Option<Range>,
) -> Option<Section> {
    let ranges = [s, t.unwrap_or([0., 0.])];
    let (parameter, levels) = p[cut.i].levels(ranges, cut.value)?;
    let mut lines = Vec::new();
    let had_roots = !levels.is_empty();
    for v in levels {
        if t.is_some() {
            let first = parameter == 0;
            let x = p[cut.j].fix(first, v);
            let y = p[cut.k].fix(first, v);
            lines.extend(paths(cut, ranges[1 - parameter], Some(&x), &y));
        } else {
            let coords = [p[cut.j].eval(v), p[cut.k].eval(v)];
            if coords.iter().all(|v| v.is_finite()) {
                lines.push(vec![coords]);
            }
        }
    }
    let out = from_paths(lines);
    Some(if had_roots && out.kind == "empty" {
        out.sampled()
    } else {
        out
    })
}
pub(super) fn revolve(cut: Cut, p: &CompiledProgram, r: Range, x_axis: bool) -> Section {
    // For an axial profile h=f(s) cut parallel to its axis, the other perpendicular
    // coordinate is ±sqrt(h²-cut²). The angle grid never enters this equation.
    let main_axis = usize::from(!x_axis);
    let project = |s: f64, d: f64| {
        if cut.j == main_axis {
            [s, d]
        } else {
            [d, s]
        }
    };
    let offset = cut.value.abs();
    if let Some(c) = p.constant() {
        let rad = c.abs();
        if !rad.is_finite() {
            return empty().sampled();
        }
        if offset > rad {
            return empty();
        }
        let d = libm::sqrt((rad - offset) * (rad + offset));
        let mut lines = vec![vec![project(r[0], d), project(r[1], d)]];
        if d != 0.0 {
            lines.push(vec![project(r[0], -d), project(r[1], -d)]);
        }
        return section(if d == 0. { "segment" } else { "lines" }, lines);
    }
    let mut grid: Vec<_> = (0..=4 * cut.n)
        .map(|i| (interpolate(r, i, 4 * cut.n), false))
        .collect();
    let mut certified = true;
    let mut previous_level = None;
    for level in [-offset, offset] {
        if previous_level == Some(level) {
            continue;
        }
        previous_level = Some(level);
        if let Some((_, roots)) = p.levels([r, [0., 0.]], level) {
            grid.extend(roots.iter().map(|&v| (v, true)));
        } else {
            certified = false;
        }
    }
    grid.sort_by(|a, b| a.0.total_cmp(&b.0));
    grid.dedup_by(|a, b| {
        if a.0 == b.0 {
            b.1 |= a.1;
            true
        } else {
            false
        }
    });
    // Explicitly probe intervals between boundary roots; tiny valid and invalid components
    // can both lie strictly inside a single regular grid cell.
    let mut samples = Vec::with_capacity(2 * grid.len());
    for (i, &item) in grid.iter().enumerate() {
        if i > 0 {
            samples.push(((grid[i - 1].0 + item.0) * 0.5, false));
        }
        samples.push(item);
    }
    let mut paths = Vec::new();
    let mut positive = Vec::new();
    let mut negative = Vec::new();
    let flush = |paths: &mut Vec<Vec<Range>>, pos: &mut Vec<Range>, neg: &mut Vec<Range>| {
        if pos == neg {
            neg.clear();
        }
        finish(paths, pos);
        finish(paths, neg);
    };
    let mut prev = r[0];
    for (s, boundary) in samples {
        let rad = p.eval(s).abs();
        if !positive.is_empty() && has_section_break(p, prev, s, cut.extent) {
            flush(&mut paths, &mut positive, &mut negative);
        }
        if rad.is_finite() && (rad >= offset || boundary) {
            let d = if boundary {
                0.
            } else {
                libm::sqrt((rad - offset) * (rad + offset))
            };
            positive.push(project(s, d));
            negative.push(project(s, -d));
        } else {
            flush(&mut paths, &mut positive, &mut negative);
        }
        prev = s;
    }
    flush(&mut paths, &mut positive, &mut negative);
    let out = from_paths(paths);
    if certified {
        out
    } else {
        out.sampled()
    }
}
