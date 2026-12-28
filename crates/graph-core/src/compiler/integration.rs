//! Locate possible features of an integrand before sampling it. These
//! roots guide the numerical rule, never supply an integral or a proof.
use super::{quadratic::reduce, AngleUnit, CompiledProgram, OpCode, MAX_OPS, MAX_STACK};

use std::cell::Cell;

mod rounding;

/// A changing baseline can hide an entire term rounded to zero. Record
/// visibility for each operation across the whole interval, including
/// all the subintervals that Graph splits at crossings. One vector per
/// integral, with at most MAX_OPS entries and no per-sample allocation.
pub(crate) struct Integrand {
    program: CompiledProgram,
    unseen: Vec<Cell<bool>>,
    /// Additions that form a positive part a + |a| (see `rounding`).
    halves: Vec<bool>,
    pub(crate) possible_pole: bool,
    /// The search for peaks stopped before it had looked everywhere.
    crowded: bool,
    /// How many of the landmarks come before those of periodic terms.
    pub(crate) single: usize,
}

/// Landmarks of one or two curves for a Graph area, which is a sum of
/// integrals between crossings. As in `for_integration`, the zeros of
/// periodic terms come last.
#[derive(Default)]
pub(crate) struct Landmarks {
    points: Vec<f64>,
    single: usize,
}

impl Landmarks {
    pub(crate) fn add(&mut self, curve: &CompiledProgram, bounds: [f64; 2]) -> Integrand {
        let mut points = Vec::new();
        let integrand = curve.for_integration(bounds, &mut points);
        self.points.extend(points.split_off(integrand.single));
        let count = points.len();
        self.points.splice(self.single..self.single, points);
        self.single += count;
        integrand
    }

    /// Those strictly between two crossings, and how many come before the
    /// zeros of periodic terms.
    pub(crate) fn between(&self, a: f64, b: f64) -> (Vec<f64>, usize) {
        let inside = |x: &&f64| a.min(b) < **x && **x < a.max(b);
        let (single, waves) = self.points.split_at(self.single);
        let mut points: Vec<f64> = single.iter().filter(inside).copied().collect();
        let count = points.len();
        points.extend(waves.iter().filter(inside));
        (points, count)
    }
}

/// Cells of the grid on which features are looked for.
const GRID: u32 = 256;

impl Integrand {
    pub(crate) fn eval_pair(&self, x: f64, low: f64) -> f64 {
        self.program
            .eval_observed(x, low, |i| self.unseen[i].set(false))
    }

    pub(crate) fn unresolved(&self) -> bool {
        self.possible_pole || self.crowded || self.unseen.iter().any(Cell::get)
    }
}

impl CompiledProgram {
    pub(crate) fn for_integration(&self, bounds: [f64; 2], points: &mut Vec<f64>) -> Integrand {
        // This check belongs to the original expression. The integration
        // copy may use a second variable for a coordinate's roundoff.
        let possible_pole = bounds[0] < bounds[1] && self.has_possible_pole(bounds);
        let mut periodic = Vec::new();
        let program = self.translated(bounds, points, &mut periodic);
        let crowded = bounds[0] < bounds[1]
            && (bounds[1] - bounds[0]).is_finite()
            && !self.peak_landmarks(bounds, points);
        // The rule takes landmarks in this order and may run out of room:
        // the many zeros of a periodic term come last.
        let single = points.len();
        points.append(&mut periodic);
        let unseen = program
            .ops
            .iter()
            .map(|op| {
                Cell::new(matches!(
                    op,
                    OpCode::Pow | OpCode::OddPower { .. } | OpCode::Exp
                ))
            })
            .collect();
        Integrand {
            halves: rounding::positive_parts(&program.ops),
            program,
            unseen,
            crowded,
            possible_pole,
            single,
        }
    }

    /// A peak narrower than the quadrature spacing need not come from a
    /// zero of any sum, as in exp(-k (x^4 - 0.6x^2 + 0.09)), where the
    /// exponent only touches zero. On a 257-point grid, look for an interior
    /// local maximum of each feature's log height: an exponential's
    /// argument (times ln b for a constant base b), minus k ln|base| for a
    /// negative constant power k, minus ln|denominator| or ln|argument of an
    /// absolute value| (a corner, with a second search on each side of it),
    /// and, for max or min against a constant, the other operand crossing
    /// that constant.
    /// Refine each by a golden-section search inside its two grid cells
    /// and keep it as a knot only when the refined point stands at least a
    /// factor of two above both neighbouring grid values (or crosses the
    /// constant), that is, when the feature is narrower than about two grid
    /// cells, so a broad smooth bump adds nothing. Two features in one cell, a
    /// feature next to a non-finite sample, or a feature built some other
    /// way can still be missed; every result says finite samples can miss
    /// narrow peaks. False if it ran out of searches.
    fn peak_landmarks(&self, bounds: [f64; 2], points: &mut Vec<f64>) -> bool {
        use OpCode::*;
        // One operand has at most 129 local maxima on the grid.
        const SEARCHES: usize = 512;
        let [lo, hi] = bounds;
        let at = |i: u32| {
            if i == GRID {
                hi
            } else {
                lo + (hi - lo) * (f64::from(i) / f64::from(GRID))
            }
        };
        let term = |ops: &[OpCode]| Self {
            ops: ops.to_vec(),
            angle_unit: self.angle_unit,
        };
        let mut searches = 0;
        for (i, &op) in self.ops.iter().enumerate() {
            let Some(start) = super::levels::operand_start(&self.ops, i) else {
                continue;
            };
            let first = || super::levels::operand_start(&self.ops, start);
            // (operand, how its value maps to a log height, constant to cross)
            let (part, kind, cross): (&[OpCode], Height, Option<f64>) = match op {
                Exp => (&self.ops[start..i], Height::Scaled(1.0), None),
                Div => (&self.ops[start..i], Height::Inverse(1.0), None),
                // A corner: where the argument of |.| reaches zero.
                Abs => (&self.ops[start..i], Height::Inverse(1.0), None),
                // 1/cosh(u) peaks where u is nearest zero. Its own height
                // overflows a little way from there.
                Cosh => (&self.ops[start..i], Height::Inverse(1.0), None),
                Pow | OddPower { .. } => {
                    let Some(base) = first() else { continue };
                    match (
                        term(&self.ops[base..start]).constant(),
                        term(&self.ops[start..i]).constant(),
                    ) {
                        (Some(b), None) if b > 0.0 && b != 1.0 && b.is_finite() => {
                            (&self.ops[start..i], Height::Scaled(libm::log(b)), None)
                        }
                        // A high power is a peak where |base| is largest.
                        (None, Some(k)) if (k < 0.0 || k >= 64.0) && k.is_finite() => {
                            (&self.ops[base..start], Height::Inverse(-k), None)
                        }
                        _ => continue,
                    }
                }
                Max | Min => {
                    let Some(left) = first() else { continue };
                    let (l, r) = (&self.ops[left..start], &self.ops[start..i]);
                    let (part, c) = match (term(l).constant(), term(r).constant()) {
                        (Some(c), None) => (r, c),
                        (None, Some(c)) => (l, c),
                        _ => continue,
                    };
                    let sign = if op == Max { 1.0 } else { -1.0 };
                    (part, Height::Scaled(sign), Some(sign * c))
                }
                _ => continue,
            };
            if !part.contains(&PushX) || part.contains(&PushY) {
                continue;
            }
            let f = term(part);
            let height = |x: f64| match kind {
                Height::Scaled(s) => f.eval(x) * s,
                Height::Inverse(k) => -k * libm::log(libm::fabs(f.eval(x))),
            };
            let values: Vec<f64> = (0..=GRID).map(|i| height(at(i))).collect();
            // The end cells count too: a feature between the last interior
            // grid point and an endpoint rises toward that endpoint.
            for k in 0..=GRID as usize {
                let l = if k == 0 {
                    f64::NEG_INFINITY
                } else {
                    values[k - 1]
                };
                let r = values.get(k + 1).copied().unwrap_or(f64::NEG_INFINITY);
                let m = values[k];
                let finite = |v: f64| v.is_finite() || v == f64::NEG_INFINITY;
                if !(m.is_finite() && finite(l) && finite(r)) {
                    continue;
                }
                if !(m >= l && m >= r && (m > l || m > r)) {
                    continue;
                }
                if searches == SEARCHES {
                    return false;
                }
                searches += 1;
                let left = at((k as u32).saturating_sub(1));
                let right = at((k as u32 + 1).min(GRID));
                let (x, best) = golden_max(&height, left, right);
                let near = [l, r, m]
                    .into_iter()
                    .filter(|v| v.is_finite())
                    .take(if k == 0 || k == GRID as usize { 3 } else { 2 })
                    .fold(f64::NEG_INFINITY, f64::max);
                let rises = match cross {
                    Some(c) => m <= c && best > c,
                    None => best > near + core::f64::consts::LN_2,
                };
                // A pole is no knot: sampling at it would fail outright,
                // and the pole check already flags it.
                if rises && lo < x && x < hi && self.eval(x).is_finite() {
                    points.push(x);
                    // |1 - |t|| has two corners a little apart (a triangle's
                    // feet). The argument changes sign at each: walk away
                    // from this corner, doubling the step, until the sign
                    // changes again, then bisect to the second corner.
                    if op == Abs {
                        let start = 64.0 * (libm::nextafter(x.abs(), f64::INFINITY) - x.abs());
                        for side in [-1.0, 1.0] {
                            let near = f.eval(x + side * start);
                            if !near.is_finite() || near == 0.0 {
                                continue;
                            }
                            let (mut inner, mut d) = (start, 2.0 * start);
                            while d < hi - lo {
                                let y = x + side * d;
                                if y <= lo || y >= hi {
                                    break;
                                }
                                let v = f.eval(y);
                                if !v.is_finite() {
                                    break;
                                }
                                if v.is_sign_negative() != near.is_sign_negative() {
                                    let (mut a, mut b) = (inner, d);
                                    for _ in 0..80 {
                                        let mid = 0.5 * (a + b);
                                        if mid <= a || mid >= b {
                                            break;
                                        }
                                        if f.eval(x + side * mid).is_sign_negative()
                                            == near.is_sign_negative()
                                        {
                                            a = mid;
                                        } else {
                                            b = mid;
                                        }
                                    }
                                    let y = x + side * b;
                                    if self.eval(y).is_finite() {
                                        points.push(y);
                                    }
                                    break;
                                }
                                inner = d;
                                d *= 2.0;
                            }
                        }
                    }
                }
            }
        }
        true
    }

    /// Two zeros inside one grid cell, or a graph that only just touches
    /// zero, leave the sign alone: x sin(8x) - 3.32 near x = 3.34.
    /// Look where the size has a local minimum on the grid.
    fn close_roots(&self, [lo, hi]: [f64; 2], roots: &mut Vec<f64>) {
        let at = |i: u32| lo + (hi - lo) * (f64::from(i) / f64::from(GRID));
        let values: Vec<f64> = (0..=GRID).map(|i| self.eval(at(i))).collect();
        for (i, near) in (1..GRID).zip(values.windows(3)) {
            let (l, m, r) = (near[0], near[1], near[2]);
            let sign = if m < 0.0 { 1.0 } else { -1.0 };
            let least = (l * sign).max(r * sign);
            if !(m != 0.0 && l.is_finite() && least < 0.0 && m * sign >= least) {
                continue;
            }
            let (x, top) = golden_max(&|x| sign * self.eval(x), at(i - 1), at(i + 1));
            if top > 0.0 {
                for mut far in [at(i - 1), at(i + 1)] {
                    let mut near = x;
                    loop {
                        let mid = near + 0.5 * (far - near);
                        if mid == near || mid == far {
                            break;
                        }
                        if sign * self.eval(mid) > 0.0 {
                            near = mid;
                        } else {
                            far = mid;
                        }
                    }
                    roots.push(near);
                }
            } else if top >= 1e-3 * least {
                roots.push(x);
            }
        }
    }

    pub(crate) fn may_have_flat_tail(&self) -> bool {
        self.ops.contains(&OpCode::PushX) && self.ops.contains(&OpCode::Exp)
    }

    /// A peak may fall entirely between quadrature points. Find zeroes
    /// of translated subexpressions, including inside nested functions.
    /// Only the integration copy uses the otherwise unused second slot
    /// for the low part of a quadrature coordinate.
    fn translated(&self, bounds: [f64; 2], points: &mut Vec<f64>, periodic: &mut Vec<f64>) -> Self {
        use OpCode::*;
        if self.ops.contains(&PushY) {
            return self.fix(false, 0.0);
        }
        let mut ops = Vec::with_capacity(self.ops.len());
        // The start of each operand in the original and rewritten code.
        let mut starts = Vec::new();
        let [lo, hi] = bounds;
        if lo < 0.0 && hi > 0.0 && self.ops.contains(&PushX) {
            points.push(0.0);
        }
        for (i, &op) in self.ops.iter().enumerate() {
            ops.push(op);
            match op {
                PushX | PushConst(_) | PushY => starts.push((i, ops.len() - 1)),
                Mul | Div | Min | Max | Mod | Pow | OddPower { .. } => {
                    starts.pop();
                }
                Add | Sub => {
                    let Some((right, _)) = starts.pop() else {
                        return self.clone();
                    };
                    let Some(&(start, output)) = starts.last() else {
                        return self.clone();
                    };
                    let expr = &self.ops[start..=i];
                    if let Some([b, a, _, 0.0, _, _]) = reduce(expr) {
                        if a == 0.0 {
                            continue;
                        }
                        let center = -b / a;
                        if !(lo <= center && center <= hi) {
                            continue;
                        }
                        points.push(center);
                        // Preserve x-c before scaling. Adding the coordinate
                        // remainder to x first would round it away. The last
                        // residual accounts for rounding the root itself.
                        let residual = libm::fma(a, center, b);
                        ops.truncate(output);
                        ops.extend([PushX, PushConst(center), Sub, PushY, Add]);
                        if a != 1.0 {
                            ops.extend([PushConst(a), Mul]);
                        }
                        if residual != 0.0 {
                            ops.extend([PushConst(residual), Add]);
                        }
                        continue;
                    }
                    // Reuse the existing level solver for quadratic and
                    // trigonometric terms. No fitting from samples.
                    let term = |ops: &[OpCode]| Self {
                        ops: ops.to_vec(),
                        angle_unit: self.angle_unit,
                    };
                    let mut found: Vec<f64> = Vec::new();
                    if let Some((_, roots)) = term(expr).levels([bounds; 2], 0.0) {
                        found.extend(roots);
                    } else {
                        let left_ops = &self.ops[start..right];
                        let right_ops = &self.ops[right..i];
                        for (variable, constant) in [(left_ops, right_ops), (right_ops, left_ops)] {
                            let Some((&Exp, arg)) = variable.split_last() else {
                                continue;
                            };
                            if let Some(value) = term(constant).constant() {
                                let target = if op == Sub { value } else { -value };
                                if target > 0.0 && target.is_finite() {
                                    if let Some((_, roots)) =
                                        term(arg).levels([bounds; 2], libm::log(target))
                                    {
                                        found.extend(roots);
                                    }
                                }
                            }
                        }
                    }
                    // In a small neighbourhood a subtraction of two almost
                    // equal elementary values can dominate the whole error.
                    // Only the solver's roots qualify for that rewrite.
                    let roots = &found;
                    if let Some(&root) = roots.first().filter(|_| starts.len() + 3 <= MAX_STACK) {
                        let small = roots.len() == 1 && hi.abs().max(lo.abs()) <= 4.0;
                        if let Some(replacement) =
                            centered_difference(expr, root, self.angle_unit, small)
                        {
                            ops.truncate(output);
                            ops.extend(replacement);
                        }
                    }
                    // A form the solver does not support, such as x^3 - c
                    // inside exp(-b^2 (x^3 - c)^2), can still centre a peak
                    // far narrower than any panel. Sign changes on a fixed
                    // grid, refined by bisection, place a knot there. Like
                    // every knot it only guides the samples.
                    if found.is_empty() && expr.contains(&PushX) {
                        if let Some(mut roots) = term(expr).sampled_roots(bounds, GRID) {
                            term(expr).close_roots(bounds, &mut roots);
                            // A run of exact zeros, as in (a + |a|)/2 wherever
                            // a < 0, marks no single point: skip a zero whose
                            // grid neighbours are zero too.
                            let sum = term(expr);
                            let step = (hi - lo) / f64::from(GRID);
                            found.extend(roots.into_iter().filter(|&r| {
                                let flat = sum.eval(r) == 0.0
                                    && sum.eval(r - step) == 0.0
                                    && sum.eval(r + step) == 0.0;
                                !flat && (self.eval(r).is_finite() || self.removable_at(r))
                            }));
                        }
                        // With one such root, evaluate a constant power minus
                        // a constant relative to it. A plain x^k - c rounds to
                        // noise near the root, which a steep peak magnifies.
                        if let [root] = found[..] {
                            let (left, right) = (&self.ops[start..right], &self.ops[right..i]);
                            if starts.len() + 5 <= MAX_STACK {
                                if let Some(code) = power_difference(left, right, op, root, bounds)
                                {
                                    ops.truncate(output);
                                    ops.extend(code);
                                }
                            }
                        }
                    }
                    if found.len() > 4 {
                        periodic.extend(found);
                    } else {
                        points.extend(found);
                    }
                }
                _ => {}
            }
        }
        if ops.len() > MAX_OPS {
            return self.clone();
        }
        Self {
            ops,
            angle_unit: self.angle_unit,
        }
    }
}

/// How a feature's operand maps to a log height for `peak_landmarks`:
/// a scaled exponent, or minus a multiple of the log of its size.
#[derive(Clone, Copy)]
enum Height {
    Scaled(f64),
    Inverse(f64),
}

/// Golden-section search for the largest value of `f` in [a, b], for a
/// single peak or corner. Non-finite values count as lowest. At most 90
/// steps, which narrows any finite bracket to adjacent floats.
fn golden_max(f: &impl Fn(f64) -> f64, mut a: f64, mut b: f64) -> (f64, f64) {
    const R: f64 = 0.618_033_988_749_894_8;
    let score = |x: f64| {
        let v = f(x);
        if v.is_nan() {
            f64::NEG_INFINITY
        } else {
            v
        }
    };
    let mut c = b - R * (b - a);
    let mut d = a + R * (b - a);
    let (mut fc, mut fd) = (score(c), score(d));
    for _ in 0..90 {
        if !(a < c && c < d && d < b) {
            break;
        }
        if fc >= fd {
            b = d;
            d = c;
            fd = fc;
            c = b - R * (b - a);
            fc = score(c);
        } else {
            a = c;
            c = d;
            fc = fd;
            d = a + R * (b - a);
            fd = score(d);
        }
    }
    if fc >= fd {
        (c, fc)
    } else {
        (d, fd)
    }
}

/// B^k - c with B linear in x, rewritten around the root r where B = m:
/// B^k - m^k = m^k expm1(k ln(B/m)), ln(B/m) = 2 atanh(D/(D + 2m)) with
/// D = B - m formed from (x - r) plus the coordinate remainder, and
/// expm1(z) = tanh(z/2) (1 + e^z), which stays exact at B = 0 (z = -inf).
/// Only where B stays in [0, 16m] on the interval and |k| <= 32, so the
/// rewrite costs at most a few hundred units of rounding away from the
/// root and gains full relative accuracy next to it.
fn power_difference(
    left: &[OpCode],
    right: &[OpCode],
    op: OpCode,
    root: f64,
    bounds: [f64; 2],
) -> Option<Vec<OpCode>> {
    use OpCode::*;
    let (power, constant, negate) = match (left, right, op) {
        (_, [PushConst(c)], Sub) => (left, *c, false),
        (_, [PushConst(c)], Add) => (left, -*c, false),
        ([PushConst(c)], _, Sub) => (right, *c, true),
        _ => return None,
    };
    let (base, k) = match power {
        [base @ .., PushConst(k), Pow | OddPower { .. }] => (base, *k),
        [base @ .., Cube] => (base, 3.0),
        _ => return None,
    };
    let [beta, alpha, 0.0, 0.0, 0.0, 0.0] = reduce(base)? else {
        return None;
    };
    if !(k.is_finite() && k != 0.0 && k.abs() <= 32.0 && alpha != 0.0 && alpha.is_finite()) {
        return None;
    }
    let m = libm::fma(alpha, root, beta);
    let ends = bounds.map(|x| libm::fma(alpha, x, beta));
    if !(m > 0.0 && ends.iter().all(|&b| b >= 0.0 && b <= 16.0 * m)) {
        return None;
    }
    let scale = libm::pow(m, k);
    if !(scale.is_finite() && scale != 0.0) {
        return None;
    }
    let mut difference = vec![PushX, PushConst(root), Sub, PushY, Add];
    if alpha != 1.0 {
        difference.extend([PushConst(alpha), Mul]);
    }
    let mut ratio = difference.clone();
    ratio.extend(&difference);
    ratio.extend([PushConst(2.0 * m), Add, Div, Atanh]);
    let mut code = ratio.clone();
    code.extend([PushConst(k), Mul, Tanh]);
    code.extend(ratio);
    code.extend([
        PushConst(2.0 * k),
        Mul,
        Exp,
        PushConst(1.0),
        Add,
        Mul,
        PushConst(scale),
        Mul,
    ]);
    let residual = scale - constant;
    if residual != 0.0 {
        code.extend([PushConst(residual), Add]);
    }
    if negate {
        code.push(Neg);
    }
    Some(code)
}

// Compensated summation for the small residual f(r) - c at a rounded
// zero. Only used for sine, cosine and exp, once per translation, |r|<=4.
// Even the exp series tail beyond degree 56 is below 2e-41 on this range.
fn series_residual(function: OpCode, r: f64, target: f64) -> f64 {
    let (mut term, mut tail) = (1.0, 0.0);
    let (mut sum, mut correction) = (-target, 0.0);
    for i in 0..=56 {
        let sign = match function {
            OpCode::Sin => [0.0, 1.0, 0.0, -1.0][i % 4],
            OpCode::Cos => [1.0, 0.0, -1.0, 0.0][i % 4],
            _ => 1.0,
        };
        let value = term * sign;
        let next = sum + value;
        let a = next - sum;
        correction += (sum - (next - a)) + (value - a) + tail * sign;
        sum = next;
        // Retain both the multiplication and division remainders.
        let n = (i + 1) as f64;
        let product = term * r;
        let rem = libm::fma(term, r, -product) + tail * r;
        term = product / n;
        tail = (libm::fma(-term, n, product) + rem) / n;
    }
    sum + correction
}

// One factorization resolves both roots of c-x². The trigonometric
// and exponential identities need a single root in the series range.
fn centered_difference(
    ops: &[OpCode],
    root: f64,
    unit: AngleUnit,
    small: bool,
) -> Option<Vec<OpCode>> {
    use OpCode::*;
    let (f, c, negate) = match *ops {
        [PushX, f, PushConst(c), Sub] => (f, c, false),
        [PushConst(c), PushX, f, Sub] => (f, c, true),
        [PushX, PushConst(2.0), Pow, PushConst(c), Sub]
        | [PushX, PushX, Mul, PushConst(c), Sub] => (Sq, c, false),
        [PushConst(c), PushX, PushConst(2.0), Pow, Sub]
        | [PushConst(c), PushX, PushX, Mul, Sub] => (Sq, c, true),
        _ => return None,
    };
    let mut code = vec![PushX, PushConst(root), Sub, PushY, Add];
    let sum = [PushX, PushConst(root), Add, PushY, Add];
    let residual = match f {
        Sq => {
            // (x-r)(x+r) + (r²-c)
            code.extend(sum);
            code.push(Mul);
            libm::fma(root, root, -c)
        }
        Exp | Sin | Cos if small && (f == Exp || unit == AngleUnit::Rad) => {
            // Sum-to-product identities. The small factor is evaluated
            // directly at (x-r)/2 instead of subtracting rounded values.
            let (first, second, scale) = match f {
                Sin => (Sin, Cos, 2.0),
                Cos => (Sin, Sin, -2.0),
                _ => (Sinh, Exp, 2.0),
            };
            code.extend([PushConst(0.5), Mul, first]);
            code.extend(sum);
            code.extend([PushConst(0.5), Mul, second, Mul, PushConst(scale), Mul]);
            series_residual(f, root, c)
        }
        _ => return None,
    };
    if residual != 0.0 {
        code.extend([PushConst(residual), Add]);
    }
    if negate {
        code.push(Neg);
    }
    Some(code)
}
