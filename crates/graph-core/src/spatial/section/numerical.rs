//! Bounded contours of general equations. Topology comes from a triangulation in
//! parameter space; vertices on crossing edges are refined on the original equation.
use super::*;

#[derive(Clone, Copy)]
struct Sample {
    st: Range,
    point: Option<Point>,
}

struct Grid<'a> {
    cut: Cut,
    surface: &'a Surface,
    samples: Vec<Sample>,
    cols: usize,
    // Four stable slots per grid vertex: vertex, horizontal, vertical, descending diagonal.
    points: Vec<Option<Range>>,
    edges: Vec<Vec<usize>>,
}
impl Grid<'_> {
    fn root(&mut self, a: usize, b: usize) -> Option<usize> {
        let (lo, hi) = if a < b { (a, b) } else { (b, a) };
        let left = self.samples[lo];
        let right = self.samples[hi];
        let (p, q) = (left.point?, right.point?);
        let (f, g) = (
            p[self.cut.i] - self.cut.value,
            q[self.cut.i] - self.cut.value,
        );
        let (id, point) = if f == 0.0 {
            (4 * lo, p)
        } else if g == 0.0 {
            (4 * hi, q)
        } else {
            if f.is_sign_positive() == g.is_sign_positive() {
                return None;
            }
            let slot = if hi - lo == 1 {
                1
            } else if hi - lo == self.cols {
                2
            } else {
                3
            };
            let id = 4 * lo + slot;
            if self.points[id].is_some() {
                return Some(id);
            }
            let mut a = left.st;
            let mut b = right.st;
            let mut best = if f.abs() < g.abs() { p } else { q };
            for _ in 0..48 {
                let m = [(a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5];
                let hit = self.surface.at(m[0], m[1])?;
                let d = hit[self.cut.i] - self.cut.value;
                if d.abs() < (best[self.cut.i] - self.cut.value).abs() {
                    best = hit;
                }
                if d == 0.0 {
                    break;
                }
                if d.is_sign_positive() == f.is_sign_positive() {
                    a = m;
                } else {
                    b = m;
                }
            }
            let tolerance = 1e-12 * (1.0 + self.cut.value.abs()) + 1e-14 * f.abs().min(g.abs());
            if (best[self.cut.i] - self.cut.value).abs() > tolerance {
                return None;
            }
            (id, best)
        };
        self.points[id] = Some(self.cut.project(point));
        Some(id)
    }
    fn connect(&mut self, a: usize, b: usize) {
        if a != b && !self.edges[a].contains(&b) {
            self.edges[a].push(b);
            self.edges[b].push(a);
        }
    }
    fn triangle(&mut self, a: usize, b: usize, c: usize) {
        let mut hits = [0; 3];
        let mut n = 0;
        for (i, j) in [(a, b), (b, c), (c, a)] {
            if let Some(k) = self.root(i, j) {
                if !hits[..n].contains(&k) {
                    hits[n] = k;
                    n += 1;
                }
            }
        }
        if n == 2 {
            self.connect(hits[0], hits[1]);
        }
    }
    fn paths(mut self) -> Vec<Vec<Range>> {
        let mut paths = Vec::new();
        for start in 0..self.points.len() {
            if self.points[start].is_some() && self.edges[start].is_empty() {
                paths.push(self.points[start].into_iter().collect());
            }
        }
        for endpoints_first in [true, false] {
            for start in 0..self.points.len() {
                if endpoints_first && self.edges[start].len() == 2 {
                    continue;
                }
                while !self.edges[start].is_empty() {
                    let mut path = Vec::new();
                    let mut node = start;
                    while let Some(point) = self.points[node] {
                        path.push(point);
                        let Some(next) = self.edges[node].pop() else {
                            break;
                        };
                        if let Some(i) = self.edges[next].iter().position(|&k| k == node) {
                            self.edges[next].swap_remove(i);
                        }
                        node = next;
                        if node == start {
                            path.push(path[0]);
                            break;
                        }
                    }
                    paths.push(path);
                }
            }
        }
        paths
    }
}
pub(super) fn contours(cut: Cut, surface: &Surface) -> Section {
    let (s_range, t_range) = surface.domain(&cut.view);
    let cols = cut.nu + 1;
    let rows = if t_range.is_some() { cut.nv + 1 } else { 1 };
    let mut samples = Vec::with_capacity(cols * rows);
    for j in 0..rows {
        let t = t_range.map_or(0.0, |r| interpolate(r, j, cut.nv));
        for i in 0..cols {
            let s = interpolate(s_range, i, cut.nu);
            samples.push(Sample {
                st: [s, t],
                point: surface.at(s, t),
            });
        }
    }
    if samples
        .iter()
        .all(|v| v.point.is_some_and(|p| p[cut.i] == cut.value))
    {
        if rows == 1 {
            let path = samples
                .iter()
                .filter_map(|v| v.point.map(|p| cut.project(p)))
                .collect();
            return section("contour", vec![path]);
        }
        return section("coincident", vec![]);
    }
    let slots = 4 * cols * rows;
    let mut grid = Grid {
        cut,
        surface,
        samples,
        cols,
        points: vec![None; slots],
        edges: vec![Vec::new(); slots],
    };
    for i in 0..cut.nu {
        if rows == 1 {
            let p = grid.samples[i].point;
            let q = grid.samples[i + 1].point;
            if p.zip(q)
                .is_some_and(|(a, b)| a[cut.i] == cut.value && b[cut.i] == cut.value)
            {
                if let (Some(a), Some(b)) = (grid.root(i, i), grid.root(i + 1, i + 1)) {
                    grid.connect(a, b);
                }
            } else {
                grid.root(i, i + 1);
            }
        } else {
            for j in 0..cut.nv {
                let a = j * cols + i;
                let b = a + 1;
                let c = a + cols;
                let d = c + 1;
                grid.triangle(a, b, d);
                grid.triangle(a, c, d);
            }
        }
    }
    let paths = grid.paths();
    if paths.is_empty() {
        empty()
    } else if paths.iter().all(|p| p.len() == 1) {
        section(if paths.len() == 1 { "point" } else { "points" }, paths)
    } else {
        section("contour", paths)
    }
}
