//! Finite-window sign chart for continuous user-entered expressions.
use super::{domain, finite, AngleUnit, Result};
use crate::compile;
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Relation {
    Lt,
    Le,
    Gt,
    Ge,
}
impl Relation {
    fn holds(self, x: f64) -> bool {
        match self {
            Self::Lt => x < 0.0,
            Self::Le => x <= 0.0,
            Self::Gt => x > 0.0,
            Self::Ge => x >= 0.0,
        }
    }
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Request {
    expression: String,
    x_min: f64,
    x_max: f64,
    relation: Relation,
    #[serde(default)]
    angle_unit: AngleUnit,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Interval {
    lo: f64,
    hi: f64,
    lo_closed: bool,
    hi_closed: bool,
}
#[derive(Serialize)]
pub struct Solution {
    intervals: Vec<Interval>,
    points: Vec<f64>,
    coverage: &'static str,
    work: u32,
    /// Present, and true, only when some dips between samples were not
    /// searched because the work limit ran out: the set may miss narrow
    /// ranges or touching points there.
    #[serde(skip_serializing_if = "core::ops::Not::not")]
    incomplete: bool,
    /// Present only when some stretch between two neighbouring cuts,
    /// narrower than a millionth of the window, has values next to its cuts
    /// that are not small against the values inside it (or is 0
    /// throughout): its edges, or the stretch itself, may come from rounding
    /// (an expanded square such as x^2-x+0.25 near 0.5). Each entry is
    /// [lo, hi]. Nothing is removed from the answer because of it.
    #[serde(rename = "uncertainEdges", skip_serializing_if = "Vec::is_empty")]
    uncertain_edges: Vec<[f64; 2]>,
}

pub fn solve(req: Request) -> Result<Solution> {
    solve_within(req, DIP_WORK)
}

/// How many doubles lie between `a` and `b`, counting `b` but not `a`
/// (adjacent numbers give 1, also across 0).
fn numbers_between(a: f64, b: f64) -> u64 {
    let key = |x: f64| {
        let bits = x.to_bits() as i64;
        if bits < 0 {
            i64::MIN - bits
        } else {
            bits
        }
    };
    key(a).abs_diff(key(b))
}

/// A dip search can converge to one zero of a product and miss its neighbour
/// when both only touch the axis. In a product of explicit (x - c) factors,
/// the bytecode already carries the candidate cuts. Follow only operations
/// that preserve these zeros. In particular a sum of products, or a divisor
/// that might itself vanish, invalidates this shortcut for the whole input.
fn factor_zeros(ops: &[crate::OpCode]) -> Option<Vec<f64>> {
    use crate::OpCode::*;
    enum Term {
        Scalar(f64),
        Variable(f64),
        Product,
    }
    use Term::*;
    let mut terms = Vec::new();
    let mut zeros = Vec::new();
    fn record(zeros: &mut Vec<f64>, term: Term) -> Option<()> {
        match term {
            Variable(_) => zeros.push(0.0),
            Scalar(0.0) => return None,
            _ => {}
        }
        Some(())
    }
    for &op in ops {
        let value = match op {
            PushConst(c) if c.is_finite() => Scalar(c),
            PushX => Variable(1.0),
            Neg => match terms.pop()? {
                Scalar(c) => Scalar(-c),
                Variable(sign) => Variable(-sign),
                Product => Product,
            },
            Add | Sub => {
                let right = terms.pop()?;
                let left = terms.pop()?;
                let root = match (left, right) {
                    (Variable(sign), Scalar(c)) | (Scalar(c), Variable(sign)) => {
                        if op == Add {
                            -sign * c
                        } else {
                            sign * c
                        }
                    }
                    _ => return None,
                };
                zeros.push(root);
                Product
            }
            Mul => {
                record(&mut zeros, terms.pop()?)?;
                record(&mut zeros, terms.pop()?)?;
                Product
            }
            Sq | Cube | Abs | Pow => {
                if op == Pow && !matches!(terms.pop()?, Scalar(n) if n >= 1.0 && n.fract() == 0.0) {
                    return None;
                }
                record(&mut zeros, terms.pop()?)?;
                Product
            }
            _ => return None,
        };
        terms.push(value);
    }
    record(&mut zeros, terms.pop()?)?;
    terms.is_empty().then_some(zeros)
}

/// `solve` with the dip search limited to `dip_work` evaluations.
fn solve_within(req: Request, dip_work: u32) -> Result<Solution> {
    const COUNT: u32 = 1024;
    let span = finite(req.x_max - req.x_min)?;
    if span <= 0.0 {
        return Err(domain("Choose an increasing finite interval."));
    }
    let p = compile(&req.expression, req.angle_unit)?;
    let largest_end = req.x_min.abs().max(req.x_max.abs());
    let work = core::cell::Cell::new(0_u32);
    let raw = |x: f64| {
        work.set(work.get() + 1);
        finite(p.eval(x))
    };
    // A sampled 0 that only comes from an underflowed exponential or power,
    // with no sign change beside it, leaves the sign unknown (exp(x) on
    // [-800, -740]). Searches between samples use the raw values.
    let eval = |x: f64| {
        let v = raw(x)?;
        if v == 0.0 && super::spurious_zero(&p, x, super::rounding_steps(largest_end)) {
            return Err(domain(
                "The function underflows to zero in this interval, so its sign cannot be determined.",
            ));
        }
        Ok(v)
    };
    // An end of the window counts as a zero when its value is at rounding
    // level for the window (at most 1e-7 of the largest sampled value) and
    // the function reaches 0, or changes sign at rounding level, within four
    // floating-point spacings of the larger end: sin(4*pi*x) at 3.75 is
    // 1.8e-15 only because pi is rounded, and sin(8*pi*(x+0.375)) at 0 is
    // 3.7e-16 for the same reason. A pole just past the end
    // (1/(x - 1.0000000000000004) at 1) is huge there, so it is not a zero.
    let spacing = libm::nextafter(largest_end, f64::INFINITY) - largest_end;
    let rounding_zero = |x: f64, v: f64, scale: f64| {
        if v == 0.0 {
            return true;
        }
        let small = |w: f64| w.abs() <= 1e-7 * scale;
        small(v)
            && (1..=4).any(|j| {
                [-1.0, 1.0].iter().any(|&side| {
                    let w = p.eval(x + side * f64::from(j) * spacing);
                    w.is_finite()
                        && small(w)
                        && (w == 0.0 || w.is_sign_negative() != v.is_sign_negative())
                })
            })
    };
    let mut a = req.x_min;
    let mut fa = eval(a)?;
    // Every sample, for the check below that the samples follow the function.
    let mut samples: Vec<(f64, f64)> = vec![(a, fa)];
    let left_value = fa;
    let mut scale = fa.abs();
    let mut cuts = vec![a];
    // Cuts at a jump, with whether the relation holds there.
    let mut jumps: Vec<(f64, bool)> = Vec::new();
    // A root at 0 seen through underflow: next to 0 the values of
    // x*(x-1e-9)*(x-2e-6), or of 1e-200*x*..., round to 0, so a bisection
    // stops at 1.2e-309 or 6.2e-111. When the function is exactly 0 at 0
    // without underflow, and 0 only through underflow at the point found and
    // half way back to 0, the root is 0.
    let snap = |x: f64| -> Result<f64> {
        let hidden =
            |y: f64| -> Result<bool> { Ok(raw(y)? == 0.0 && p.zero_depends_on_underflow(y)) };
        Ok(
            if x != 0.0
                && hidden(x)?
                && hidden(x * 0.5)?
                && raw(0.0)? == 0.0
                && !p.zero_depends_on_underflow(0.0)
            {
                0.0
            } else {
                x
            },
        )
    };
    // A sign change between a (value fa) and b (value fb), bisected to
    // neighbouring floats; None when it does not resolve to a root (a pole
    // or a jump between the two numbers).
    let crossing = |a: f64, fa: f64, b: f64, fb: f64| -> Result<Option<f64>> {
        let (mut lo, mut hi) = (a, b);
        let mut best = if fa.abs() < fb.abs() {
            (a, fa)
        } else {
            (b, fb)
        };
        // Bisect to neighbouring floats: a root at 0 needs far more than
        // 64 halvings (sin(4*pi*x) stopped at 1e-22).
        for _ in 0..1100 {
            let m = lo + (hi - lo) * 0.5;
            if m == lo || m == hi {
                break;
            }
            // A 0 from underflow keeps its sign, so a triple root such
            // as x^3*(x-1) at 0 is bisected to 0, not to 1e-108.
            let fm = match raw(m)? {
                0.0 => {
                    let signed = p.eval_nudged(m);
                    if signed.is_finite() {
                        signed
                    } else {
                        0.0
                    }
                }
                v => v,
            };
            if fm.abs() < best.1.abs() {
                best = (m, fm);
            }
            if fm == 0.0 {
                break;
            }
            if fm.is_sign_negative() == fa.is_sign_negative() {
                lo = m;
            } else {
                hi = m;
            }
        }
        // A root whose neighbouring floats both sit at rounding level is a
        // crossing even when a grid point already lies on it (sin(4*pi*x)
        // at 0.25 is 1.2e-16); a pole keeps large values on both sides.
        let rounding_level = libm::nextafter(lo, hi) == hi && {
            let scale = fa.abs().max(fb.abs()) * 1e-7;
            raw(lo)?.abs() <= scale && raw(hi)?.abs() <= scale
        };
        if best.1.abs() > fa.abs().min(fb.abs()) * 1e-7 && !rounding_level {
            return Ok(None);
        }
        Ok(Some(snap(best.0)?))
    };
    // From `from` toward `to`, in steps that double from `first` (at least
    // one spacing), the value keeps the sign `side` and grows with every
    // step. Next to a real root the values grow with the distance; rounding
    // noise of an expanded square (x^2-x+0.25 near 0.5) scatters or repeats.
    // Subnormal values may repeat: near 0 they are coarse (x*(x-1e-6)).
    // Leading values that underflow to 0 are skipped.
    let rising = |from: f64, to: f64, side: f64, first: f64| -> Result<bool> {
        let way = if to > from {
            f64::INFINITY
        } else {
            f64::NEG_INFINITY
        };
        let reach = (to - from).abs();
        let mut step = (libm::nextafter(from, way) - from).abs().max(first);
        let mut last = 0.0_f64;
        let mut checks = 0;
        while step < reach {
            let x = from + step.copysign(to - from);
            let v = side * raw(x)?;
            // Next to a root at 0 the first values can underflow to 0
            // ((x-0)*(x-1e-8)*(x-6e-8)): skip those, they prove nothing
            // either way.
            if v == 0.0 && last == 0.0 && p.zero_depends_on_underflow(x) {
                step *= 2.0;
                continue;
            }
            let grows = v > last || (v > 0.0 && v == last && v < f64::MIN_POSITIVE);
            if !grows {
                return Ok(false);
            }
            last = v;
            step *= 2.0;
            checks += 1;
        }
        // A stretch of a few spacings proves nothing: noise can fake it.
        Ok(checks >= 2)
    };
    // Rounding noise can hold one sign at a few chosen points (the middle,
    // doubling steps from the roots) by chance: an expanded (x-9.29)^3 near
    // 9.29 gave a sliver 40 spacings wide. A real stretch between two roots
    // is at least 64 spacings wide and has its sign at 16 evenly spaced
    // points inside too; noise there flips from one number to the next.
    let settled = |s1: f64, s2: f64, side: f64| -> Result<bool> {
        let (lo, hi) = (s1.min(s2), s1.max(s2));
        let big = lo.abs().max(hi.abs());
        if hi - lo < 64.0 * (libm::nextafter(big, f64::INFINITY) - big) {
            return Ok(false);
        }
        for k in 1..=16 {
            if side * raw(lo + (hi - lo) * (f64::from(k) / 17.0))? <= 0.0 {
                return Ok(false);
            }
        }
        Ok(true)
    };
    // A root exactly at `zero` (a sample, or a short number in a dip) can
    // hide a second one between it and the sample `far`: (x-0.5)*(x-0.501)
    // is 0 at 0.5 and negative up to 0.501. If the value just past the zero
    // has the other sign from `far`, the crossing between them is a second
    // root when it resolves and the function between the two roots is real,
    // not rounding noise: clearly away from 0 (more than 1e-7 of `size`), or
    // rising steadily from both roots toward the middle ((x-1.5)*(x-1.500001)
    // is only 2.5e-13 deep there).
    // Next to a root at 0 the values underflow to 0 for a while
    // (x*(x-0.001) at 5e-324), so step outward in doubling steps, up to half
    // way to `far`, to the first value that is not 0.
    // On success it also gives the number just past the zero and its value.
    let neighbour =
        |zero: f64, far: f64, far_value: f64, size: f64| -> Result<Option<(f64, f64, f64)>> {
            let mut next = libm::nextafter(zero, far);
            let mut gap = (next - zero).abs();
            let mut beyond = raw(next)?;
            while beyond == 0.0 && gap < (far - zero).abs() * 0.5 {
                gap *= 2.0;
                next = zero + gap.copysign(far - zero);
                beyond = raw(next)?;
            }
            if beyond == 0.0
                || far_value == 0.0
                || beyond.is_sign_negative() == far_value.is_sign_negative()
            {
                return Ok(None);
            }
            let Some(second) = crossing(next, beyond, far, far_value)? else {
                return Ok(None);
            };
            let side = if beyond < 0.0 { -1.0 } else { 1.0 };
            let middle = zero + (second - zero) * 0.5;
            let between = side * raw(middle)?;
            if between <= 0.0 {
                return Ok(None);
            }
            let inside = if side * raw(second)? > 0.0 {
                second
            } else {
                libm::nextafter(second, zero)
            };
            // The steady rise is checked over the eighth of the stretch next
            // to each root: the far side of the peak can be closer to one
            // root than the middle is (x^3*(x-1e-6) peaks at 0.75e-6).
            let eighth = (second - zero) * 0.125;
            let real = settled(zero, second, side)?
                && (between > 1e-7 * size
                    || (rising(zero, zero + eighth, side, gap)?
                        && rising(inside, inside - eighth, side, 0.0)?));
            Ok(real.then_some((second, next, beyond)))
        };
    // Two roots `s1` and `s2` with the sign `side` between them: real when
    // the middle has that sign and is clearly away from 0 (more than 1e-7 of
    // `size`) or the values rise steadily from both roots toward it.
    let real_between = |s1: f64, s2: f64, side: f64, size: f64| -> Result<bool> {
        if !settled(s1, s2, side)? {
            return Ok(false);
        }
        let middle = s1 + (s2 - s1) * 0.5;
        let between = side * raw(middle)?;
        if between <= 0.0 {
            return Ok(false);
        }
        let inside = |s: f64, toward: f64| -> Result<f64> {
            Ok(if side * raw(s)? > 0.0 {
                s
            } else {
                libm::nextafter(s, toward)
            })
        };
        let (i1, i2) = (inside(s1, s2)?, inside(s2, s1)?);
        let eighth = (s2 - s1) * 0.125;
        Ok(between > 1e-7 * size
            || (rising(i1, i1 + eighth, side, 0.0)? && rising(i2, i2 - eighth, side, 0.0)?))
    };
    // Evaluations spent by `walk`, out of the same budget as the dip search.
    let walked = core::cell::Cell::new(0_u32);
    // From a root `r` toward the sample `end` (value `end_value`), with no
    // root between them the values keep the sign of `end_value` and grow.
    // Read them in doubling steps from one spacing: a step with the other
    // sign means two more roots ((x+1)*(x+0.999)*(x+0.997) seen from -1:
    // negative at -0.998), found by bisection and kept when real; a value
    // that dips and grows again (to under half of the one before) marks a
    // dip to search. Steps double, so a pair is seen at once when the far
    // root is at least twice as far from `r` as the near one. The second
    // flag is true when the walk was cut short by the work limit.
    type Walk = (Vec<f64>, Option<(f64, f64)>, bool);
    // The walk goes on past `end` to the samples in `past` (up to two grid
    // steps, inside the window) while their values have the same sign: a
    // pair of roots in the next steps, beside the one with the root
    // ((x+1.6)*(x+1.599)*(x+1.594) on [-2, 2]), is seen too.
    let walk_raw =
        |r: f64, end: f64, end_value: f64, past: [f64; 2], size: f64, dips: bool| -> Result<Walk> {
            let mut found = Vec::new();
            if end_value == 0.0 || r == end {
                return Ok((found, None, false));
            }
            let start = work.get();
            let way = if end > r {
                f64::INFINITY
            } else {
                f64::NEG_INFINITY
            };
            let good = |v: f64| v != 0.0 && v.is_sign_negative() == end_value.is_sign_negative();
            let mut last = (end, end_value);
            let mut samples = Vec::new();
            for x in past {
                if x == last.0 {
                    break;
                }
                let v = raw(x)?;
                if !good(v) {
                    break;
                }
                samples.push(last);
                last = (x, v);
            }
            let reach = (last.0 - r).abs();
            let mut step = (libm::nextafter(r, way) - r).abs();
            let mut points: Vec<(f64, f64)> = Vec::new();
            let mut cut_short = false;
            while step < reach {
                if walked.get() + (work.get() - start) >= dip_work {
                    cut_short = true;
                    break;
                }
                let x = r + step.copysign(end - r);
                points.push((x, raw(x)?));
                step *= 2.0;
            }
            if !cut_short && !samples.is_empty() {
                points.extend(samples);
                points.sort_by(|p, q| (p.0 - r).abs().total_cmp(&(q.0 - r).abs()));
            }
            points.push(last);
            // The first step can sit at rounding level or across the root itself.
            let first = points
                .iter()
                .position(|&(_, v)| good(v))
                .unwrap_or(points.len());
            // Or an odd number of roots lies beyond `r`: then the walk starts
            // with the other sign, and the crossing back is one more root when
            // the stretch from `r` to it is real (four roots in one step).
            if first > 0 && first < points.len() && points[..first].iter().all(|&(_, v)| v != 0.0) {
                let (p, q) = (points[first - 1], points[first]);
                if let Some(s2) = crossing(p.0, p.1, q.0, q.1)? {
                    if real_between(r, s2, -end_value.signum(), size)? {
                        found.push(s2);
                    }
                }
            }
            let mut k = first + 1;
            while k < points.len() {
                if good(points[k].1) {
                    k += 1;
                    continue;
                }
                let mut j = k;
                while !good(points[j].1) {
                    j += 1;
                }
                // A 0 on the walk is not taken as a root: a rounded difference
                // can be exactly 0 where the function is not (exp(x)-1-x at
                // -1.1e-16). Such a stretch is left alone.
                if points[k..j].iter().all(|&(_, v)| v != 0.0) {
                    let (p, q) = (points[k - 1], points[k]);
                    let (u, w) = (points[j - 1], points[j]);
                    if let (Some(s1), Some(s2)) =
                        (crossing(p.0, p.1, q.0, q.1)?, crossing(u.0, u.1, w.0, w.1)?)
                    {
                        let side = -end_value.signum();
                        if real_between(s1, s2, side, size)? {
                            found.extend([s1, s2]);
                        }
                    }
                }
                k = j + 1;
            }
            let mut dip = None;
            if dips && found.is_empty() {
                // A value lower than both its neighbours on the walk marks a dip
                // to search ((x+1.6)*(x+1.599)*(x+1.594) from -1.594: 1.1e-8 at
                // the sample -1.5977, 9e-9 at -1.5979, 3.2e-8 at -1.6016). Values
                // within 2^-24 of the walk's length from the root are left out:
                // there they can be rounding noise.
                let trusted = reach / f64::from(1_u32 << 24);
                let m = |i: usize| points[i].1.abs();
                for k in first + 1..points.len().saturating_sub(1) {
                    // Both ends keep the walk's sign, and the low value too
                    // unless it is 0 (a step can land on a root): a dip search
                    // needs ends of one sign (sin(50/x) near 0 changes sign
                    // between steps, and a dip across that gave ends that are
                    // not roots).
                    let signs = good(points[k - 1].1)
                        && (good(points[k].1) || points[k].1 == 0.0)
                        && good(points[k + 1].1);
                    if signs
                        && (points[k - 1].0 - r).abs() >= trusted
                        && m(k) < m(k - 1)
                        && m(k) < m(k + 1)
                    {
                        let (x0, x1) = (points[k - 1].0, points[k + 1].0);
                        dip = Some((x0.min(x1), x0.max(x1)));
                        break;
                    }
                }
            }
            walked.set(walked.get() + (work.get() - start));
            Ok((found, dip, cut_short))
        };
    // A walk step can land exactly on a point where the function is not
    // finite (sin(50/(x+0.6)) at -0.6), which the samples stepped over. That
    // walk then stops with what it found so far and the reply says the
    // search is incomplete, instead of refusing the whole request.
    let walk =
        |r: f64, end: f64, end_value: f64, past: [f64; 2], size: f64, dips: bool| -> Result<Walk> {
            Ok(walk_raw(r, end, end_value, past, size, dips).unwrap_or((Vec::new(), None, true)))
        };
    let mut incomplete = false;
    // The sample before `a`, to spot a dip between samples of one sign.
    let mut before: Option<(f64, f64)> = None;
    // Dips whose minimum lies strictly between samples, searched below.
    let mut dips: Vec<(f64, f64)> = Vec::new();
    // The first sample after the window's left end.
    let mut second: Option<(f64, f64)> = None;
    for i in 1..=COUNT {
        let b = if i == COUNT {
            req.x_max
        } else {
            req.x_min + span * (f64::from(i) / f64::from(COUNT))
        };
        let fb = eval(b)?;
        samples.push((b, fb));
        scale = scale.max(fb.abs());
        let root = if fa != 0.0 && fb != 0.0 && fa.is_sign_negative() != fb.is_sign_negative() {
            match crossing(a, fa, b, fb)? {
                Some(x) => {
                    // Two more roots can hide on either side of this one.
                    let h = span / f64::from(COUNT);
                    let left = [(a - h).max(req.x_min), (a - 2.0 * h).max(req.x_min)];
                    let right = [(b + h).min(req.x_max), (b + 2.0 * h).min(req.x_max)];
                    let ends = [(a, fa, left), (b, fb, right)];
                    for (end, end_value, past) in ends {
                        let (found, dip, cut_short) =
                            walk(x, end, end_value, past, fa.abs().max(fb.abs()), true)?;
                        cuts.extend(found);
                        dips.extend(dip);
                        incomplete |= cut_short;
                    }
                    Some(x)
                }
                None => {
                    return Err(domain(
                        "A discontinuity or unresolved crossing lies in the interval.",
                    ))
                }
            }
        } else if (fa == 0.0) != (fb == 0.0) {
            // One end is an exact zero: find where the zero stretch (or the
            // isolated zero) meets the nonzero values to the last float, so
            // max(0, x - 0.3) changes at 0.3 and not at a grid point.
            let (mut zero_end, mut other) = if fa == 0.0 { (a, b) } else { (b, a) };
            let sampled = zero_end;
            for _ in 0..1100 {
                let m = zero_end + (other - zero_end) * 0.5;
                if m == zero_end || m == other {
                    break;
                }
                if raw(m)? == 0.0 {
                    zero_end = m;
                } else {
                    other = m;
                }
            }
            // Zeros past a sampled 0 that exist only because a product or
            // power underflowed are not a stretch: x*(x-1e-6) is 0 out to
            // 2.5e-318 that way, but its root is 0 itself. A true stretch
            // (max(0, x-1e-310)) is 0 without underflow and keeps its edge.
            let beyond = raw(other)?;
            // The same when the value just past the edge is subnormal at an
            // ordinary x (x^3 or 1e-200*x^3 near 0); max(0, x) reaches
            // subnormal values only at subnormal x. The search for a root
            // beside it still runs (1e-200*x*(x-1e-6) is below 0 up to 1e-6).
            if zero_end != sampled
                && (p.zero_depends_on_underflow(zero_end)
                    || (beyond.abs() < f64::MIN_POSITIVE && other.abs() >= f64::MIN_POSITIVE))
            {
                zero_end = sampled;
            }
            if zero_end == sampled
                && beyond.abs() < f64::MIN_POSITIVE
                && other.abs() >= f64::MIN_POSITIVE
            {
                // Nothing to classify as a jump: the edge is underflow.
                let (far, far_value) = if fa == 0.0 { (b, fb) } else { (a, fa) };
                let size = fa.abs().max(fb.abs());
                if let Some((second, next, beyond)) = neighbour(zero_end, far, far_value, size)? {
                    cuts.push(second);
                    let (found, _, cut_short) =
                        walk(second, next, beyond, [next, next], size, false)?;
                    cuts.extend(found);
                    incomplete |= cut_short;
                } else {
                    // Or a pair of roots beyond it (1e-200*x^2*(x-1e-4)*
                    // (x-0.002) at the sample 0).
                    let (found, dip, cut_short) =
                        walk(zero_end, far, far_value, [far, far], size, true)?;
                    cuts.extend(found);
                    dips.extend(dip);
                    incomplete |= cut_short;
                }
                Some(sampled)
            } else if beyond.abs() > fa.abs().max(fb.abs()) * 1e-7 {
                // A jump between two neighbouring numbers: cut at the simpler
                // one (fewer binary digits), which is where the jump really
                // is, and close it by its own value. floor(x) - 1 jumps at 2
                // (value 1), ceil(x) - 1 at 1 (value 0).
                let simpler =
                    if zero_end.to_bits().trailing_zeros() >= other.to_bits().trailing_zeros() {
                        zero_end
                    } else {
                        other
                    };
                let value = if simpler == other { beyond } else { 0.0 };
                jumps.push((simpler, req.relation.holds(value)));
                Some(simpler)
            } else {
                // A root exactly on a sample can hide a second one in the
                // same step (see `neighbour`).
                let (far, far_value) = if fa == 0.0 { (b, fb) } else { (a, fa) };
                let size = fa.abs().max(fb.abs());
                if let Some((second, next, beyond)) = neighbour(zero_end, far, far_value, size)? {
                    cuts.push(second);
                    // A pair of roots can lie between the two as well.
                    let (found, _, cut_short) =
                        walk(second, next, beyond, [next, next], size, false)?;
                    cuts.extend(found);
                    incomplete |= cut_short;
                } else {
                    // Or two more roots beyond it ((x+1)*(x+0.999)*(x+0.997)
                    // at the sample -1); see `walk`.
                    let h = span / f64::from(COUNT);
                    let past = if far > zero_end {
                        [(far + h).min(req.x_max), (far + 2.0 * h).min(req.x_max)]
                    } else {
                        [(far - h).max(req.x_min), (far - 2.0 * h).max(req.x_min)]
                    };
                    let (found, dip, cut_short) = walk(zero_end, far, far_value, past, size, true)?;
                    cuts.extend(found);
                    dips.extend(dip);
                    incomplete |= cut_short;
                }
                Some(zero_end)
            }
        } else if fb == 0.0 {
            Some(b)
        } else {
            None
        };
        if let Some(x) = root {
            if cuts.last() != Some(&x) {
                cuts.push(x);
            }
        }
        // A touching root between samples of one sign (x^2*(x+1) at 0) has
        // no sign change. Where |f| dips, test the simplest number in the
        // dip (0, an integer, a short binary fraction): if the function is
        // exactly 0 there, without underflow, it is a zero of the set.
        if let Some((w, fw)) = before {
            let same = |u: f64, v: f64| {
                u != 0.0 && v != 0.0 && u.is_sign_negative() == v.is_sign_negative()
            };
            if same(fw, fa) && same(fa, fb) && fa.abs() <= fw.abs() && fa.abs() <= fb.abs() {
                let x = simplest_between(w, b);
                if x > w
                    && x < b
                    && raw(x)? == 0.0
                    && !super::spurious_zero(&p, x, super::rounding_steps(largest_end))
                {
                    cuts.push(x);
                    // A zero at a short number that the function crosses
                    // hides a second root on that side ((x-1.5)*(x-1.501)).
                    let size = fw.abs().max(fb.abs());
                    for (far, far_value) in [(w, fw), (b, fb)] {
                        if let Some((second, next, beyond)) = neighbour(x, far, far_value, size)? {
                            cuts.push(second);
                            let (found, _, cut_short) =
                                walk(second, next, beyond, [next, next], size, false)?;
                            cuts.extend(found);
                            incomplete |= cut_short;
                        } else {
                            let (found, dip, cut_short) =
                                walk(x, far, far_value, [far, far], size, true)?;
                            cuts.extend(found);
                            dips.extend(dip);
                            incomplete |= cut_short;
                        }
                    }
                } else if fa.abs() < fb.abs() || i == COUNT {
                    // Equal samples belong to the next step, if there is one.
                    dips.push((w, b));
                }
            }
        }
        before = Some((a, fa));
        a = b;
        fa = fb;
        if i == 1 {
            second = Some((a, fa));
        }
    }
    // A dip in the first or last step has no sample beyond the window end,
    // so the end itself is the lowest sample: (x-c)^2-1e-8 with c a quarter
    // step inside either end. Search those steps too.
    let same =
        |u: f64, v: f64| u != 0.0 && v != 0.0 && u.is_sign_negative() == v.is_sign_negative();
    if let Some((x1, f1)) = second {
        if same(left_value, f1) && left_value.abs() < f1.abs() {
            dips.push((req.x_min, x1));
        }
    }
    if let Some((x_last, f_last)) = before {
        if x_last != req.x_min && same(fa, f_last) && fa.abs() < f_last.abs() {
            dips.push((x_last, req.x_max));
        }
    }
    // Search every dip. A dip needs three samples, so there are at most
    // COUNT / 2 of them; the work is bounded by DIP_WORK evaluations. If that
    // runs out, the remaining dips are not searched and the reply says so
    // (incomplete: true, its own coverage value) instead of looking complete.
    {
        let start = work.get();
        let walked_before = walked.get();
        let mut dips = dips;
        while let Some((lo, hi)) = dips.pop() {
            if work.get() - start + walked_before >= dip_work {
                incomplete = true;
                break;
            }
            let value = |x: f64| {
                work.set(work.get() + 1);
                p.eval(x)
            };
            let nudged = |x: f64| {
                work.set(work.get() + 1);
                p.eval_nudged(x)
            };
            match search_dip(&value, &nudged, lo, hi)? {
                Dip::Range(first, last, x) => {
                    cuts.extend([snap(first)?, snap(last)?]);
                    // Four roots in one dip ((x-0.8)*(x-0.8000001)*
                    // (x-0.8000002)*(x-0.8000005)): from the lowest point
                    // out to both crossings the values keep its sign unless
                    // a pair of roots lies between; see `walk`.
                    let low = raw(x)?;
                    let (f_lo, f_hi) = (raw(lo)?, raw(hi)?);
                    let size = f_lo.abs().max(f_hi.abs());
                    // The walk ends a 2^-20 share short of each crossing,
                    // at a point that has the dip's sign, so its values are
                    // all real and a dip in |f| on the way shows too.
                    for end in [first, last] {
                        let near = end + (x - end) / f64::from(1_u32 << 20);
                        let near_value = raw(near)?;
                        if near_value.is_sign_negative() != low.is_sign_negative()
                            || near_value == 0.0
                        {
                            continue;
                        }
                        let (found, dip, cut_short) =
                            walk(x, near, near_value, [near, near], size, true)?;
                        cuts.extend(found);
                        dips.extend(dip);
                        incomplete |= cut_short;
                    }
                    // And a second range in the same dip, beyond either one
                    // ((x-0.8)*(x-0.8000001)*(x-0.8000002)*(x-0.8000005) is
                    // below 0 on two stretches): walk out to the dip's ends.
                    for (root, end, end_value) in [(first, lo, f_lo), (last, hi, f_hi)] {
                        let (found, dip, cut_short) =
                            walk(root, end, end_value, [end, end], size, true)?;
                        cuts.extend(found);
                        dips.extend(dip);
                        incomplete |= cut_short;
                    }
                }
                Dip::Zero(x)
                    if !super::spurious_zero(&p, x, super::rounding_steps(largest_end)) =>
                {
                    cuts.push(x);
                }
                _ => {}
            }
        }
    }
    if let Some(roots) = factor_zeros(p.ops()) {
        for x in roots {
            if req.x_min < x && x < req.x_max && eval(x)? == 0.0 {
                cuts.push(x);
            }
        }
    }
    cuts.sort_by(f64::total_cmp);
    cuts.dedup();
    // Two searches can reach the same root from either side and stop one or
    // two numbers apart (sin(1600*x) on [-2, 1]: 43 pieces one spacing wide).
    // Cuts at most four numbers after the cut before them are that same root
    // (counted number by number, so -1 and the eighth number above it, where
    // the spacing halves, stay two roots).
    // No stretch that narrow can be shown real (see `settled`).
    // Cuts at a jump are always kept: a jump's two sides can be one number
    // apart and differ (mod(x, 0.3) jumps to 0 at 0.3, and is 0 there).
    let is_jump = |c: f64| jumps.iter().any(|&(x, _)| x == c);
    let mut merged: Vec<f64> = Vec::with_capacity(cuts.len());
    for c in cuts {
        let same_root = merged.last().is_some_and(|&last: &f64| {
            !is_jump(last) && !is_jump(c) && numbers_between(last, c) <= 4
        });
        if !same_root {
            merged.push(c);
        }
    }
    let mut cuts = merged;
    let left_zero = rounding_zero(req.x_min, left_value, scale);
    let right_zero = rounding_zero(req.x_max, fa, scale);
    // A crossing within four units in the last place of a rounding-zero
    // endpoint is that endpoint's own zero, not a separate cut.
    let within = |c: f64, end: f64| (c - end).abs() <= 4.0 * spacing;
    cuts.retain(|&c| {
        c == req.x_min
            || c == req.x_max
            || !((left_zero && within(c, req.x_min)) || (right_zero && within(c, req.x_max)))
    });
    if cuts.last() != Some(&req.x_max) {
        cuts.push(req.x_max);
    }
    // The samples may not follow the function: when it turns faster than
    // they are spaced (cos(2374*x) on [-2, 1]: a half period is 0.45 of a
    // step), whole ranges fall between two samples of one sign. Look inside
    // each such pair with no cut between them: a value of the other sign
    // there is a range the answer missed, so the reply says it is incomplete
    // (the ranges it does give are still right). The point looked at moves
    // from pair to pair (a quarter to three quarters of the way, by the
    // golden ratio), because a fixed point can fall a whole number of
    // periods from the samples every time.
    let mut too_fast = false;
    for (k, pair) in (0u32..).zip(samples.windows(2)) {
        let [(x0, f0), (x1, f1)] = [pair[0], pair[1]];
        if f0 == 0.0 || f1 == 0.0 || f0.is_sign_negative() != f1.is_sign_negative() {
            continue;
        }
        let first = cuts.partition_point(|&c| c <= x0);
        if cuts.get(first).is_some_and(|&c| c < x1) {
            continue;
        }
        work.set(work.get() + 1);
        let t = 0.25 + 0.5 * (f64::from(k) * 0.618_033_988_749_894_9).fract();
        let fm = p.eval(x0 + (x1 - x0) * t);
        if fm.is_finite()
            && fm.abs() > 1e-8 * f0.abs().max(f1.abs())
            && fm.is_sign_negative() != f0.is_sign_negative()
        {
            too_fast = true;
            break;
        }
    }
    let zero = req.relation.holds(0.0);
    let at_cut = |c: f64| {
        jumps
            .iter()
            .find(|&&(x, _)| x == c)
            .map_or(zero, |&(_, holds)| holds)
    };
    let left = req.relation.holds(if left_zero { 0.0 } else { left_value });
    let right = req.relation.holds(if right_zero { 0.0 } else { fa });
    let mut selected = Vec::new();
    let mut intervals: Vec<Interval> = Vec::new();
    let mut points = Vec::new();
    // A stretch narrower than a millionth of the window between two cuts
    // (not a window end, not a jump: the value there is not small by
    // nature) is uncertain when the values at and next to its cuts are more
    // than EDGE_SHARE of the largest value at 31 points inside, or it is 0
    // inside (main chat's criterion, dip-candidate/follow-up/FINDINGS.md
    // item 4).
    let mut uncertain_edges = Vec::new();
    let size = |x: f64| {
        work.set(work.get() + 1);
        let v = p.eval(x);
        if v.is_finite() {
            v.abs()
        } else {
            f64::INFINITY
        }
    };
    for pair in cuts.windows(2) {
        let (lo, hi) = (pair[0], pair[1]);
        let ends = lo == req.x_min || hi == req.x_max;
        let jump = jumps.iter().any(|&(x, _)| x == lo || x == hi);
        if hi - lo < span * 1e-6 && !ends && !jump {
            let near = |c: f64| {
                [
                    libm::nextafter(c, f64::NEG_INFINITY),
                    c,
                    libm::nextafter(c, f64::INFINITY),
                ]
            };
            let edge = near(lo)
                .into_iter()
                .chain(near(hi))
                .map(size)
                .fold(0.0, f64::max);
            let inside = (1..32)
                .map(|k| size(lo + (hi - lo) * (f64::from(k) / 32.0)))
                .fold(0.0, f64::max);
            if inside == 0.0 || edge > EDGE_SHARE * inside {
                uncertain_edges.push([lo, hi]);
            }
        }
    }
    for (piece, pair) in (0u32..).zip(cuts.windows(2)) {
        let (lo, hi) = (pair[0], pair[1]);
        // Classify the piece by a point where the function is not 0: the
        // midpoint can land on a touching root (x^2*(x+1) on (-1, 1) at 0).
        let mut value = 0.0;
        for t in [0.5, 0.25, 0.75, 0.375, 0.625] {
            value = eval(lo + (hi - lo) * t)?;
            if value != 0.0 {
                break;
            }
        }
        // Three more looks inside the piece, a third of it apart, at points
        // that move from piece to piece: the other sign at one of them,
        // clearly above rounding noise for the nearby samples, is a range
        // the samples stepped over (several ranges can fall between two
        // samples next to a cut).
        if !too_fast && value != 0.0 && hi - lo > 4.0 * spacing {
            let base = (f64::from(piece) * 0.618_033_988_749_894_9).fract();
            for third in [0.0, 1.0 / 3.0, 2.0 / 3.0] {
                let x = lo + (hi - lo) * (0.05 + 0.9 * (base + third).fract());
                work.set(work.get() + 1);
                let fx = p.eval(x);
                let step = ((x - req.x_min) / span * f64::from(COUNT)) as usize;
                let near = samples[step.min(samples.len() - 2)..]
                    .iter()
                    .take(2)
                    .fold(0.0_f64, |m, &(_, v)| m.max(v.abs()));
                if fx.is_finite()
                    && fx.abs() > 1e-8 * near
                    && fx.is_sign_negative() != value.is_sign_negative()
                {
                    too_fast = true;
                    break;
                }
            }
        }
        let yes = req.relation.holds(value);
        selected.push(yes);
        if !yes {
            continue;
        }
        let lo_closed = if lo == req.x_min { left } else { at_cut(lo) };
        let hi_closed = if hi == req.x_max { right } else { at_cut(hi) };
        if let Some(last) = intervals.last_mut() {
            if last.hi == lo && lo_closed {
                last.hi = hi;
                last.hi_closed = hi_closed;
                continue;
            }
        }
        intervals.push(Interval {
            lo,
            hi,
            lo_closed,
            hi_closed,
        });
    }
    for (i, &c) in cuts.iter().enumerate() {
        let holds = if i == 0 {
            left
        } else if i + 1 == cuts.len() {
            right
        } else {
            at_cut(c)
        };
        if holds
            && !i
                .checked_sub(1)
                .and_then(|j| selected.get(j))
                .copied()
                .unwrap_or(false)
            && !selected.get(i).copied().unwrap_or(false)
        {
            points.push(c);
        }
    }
    incomplete |= too_fast;
    Ok(Solution {
        intervals,
        points,
        coverage: if too_fast {
            "sampledSignChangesInWindowTooFastForSamples"
        } else if incomplete {
            "sampledSignChangesInWindowDipSearchIncomplete"
        } else {
            "sampledSignChangesInWindow"
        },
        work: work.get(),
        incomplete,
        uncertain_edges,
    })
}

/// The dips together get at most this many evaluations, about 20 ms here
/// (sin(pi*x)^2-1e-9 with 511 dips takes about a third of it).
const DIP_WORK: u32 = 300_000;
/// See `uncertain_edges` in `solve_within`.
const EDGE_SHARE: f64 = 0.1;

enum Dip {
    /// The function crosses zero twice, at the first two numbers; the third
    /// is the lowest point found between them.
    Range(f64, f64, f64),
    /// The function is exactly 0 at this number.
    Zero(f64),
    Nothing,
}

/// The function has one sign at both ends of [lo, hi] and at a sample
/// between them that is closer to zero. Narrow the interval on the smallest
/// value, then accept only what the function's own values prove: two
/// crossings, or an exact 0 at a short number. A value that is not finite
/// anywhere in the search means the function is undefined or infinite inside
/// the window, and the request is refused as when a sample meets one.
fn search_dip(
    value: &impl Fn(f64) -> f64,
    nudged: &impl Fn(f64) -> f64,
    lo: f64,
    hi: f64,
) -> Result<Dip> {
    const GOLDEN: f64 = 0.618_033_988_749_894_9;
    let sign = if value(lo).is_sign_negative() {
        -1.0
    } else {
        1.0
    };
    let height = |x: f64| finite(sign * value(x));
    // From `from` toward `to`, in steps that double from one spacing: the
    // height keeps the sign `side` and its size never shrinks.
    let steady = |from: f64, to: f64, side: f64| -> Result<bool> {
        let way = if to > from {
            f64::INFINITY
        } else {
            f64::NEG_INFINITY
        };
        let reach = (to - from).abs();
        let mut step = (libm::nextafter(from, way) - from).abs();
        let mut last = 0.0_f64;
        while step < reach {
            let h = side * height(from + step.copysign(to - from))?;
            if !(h > 0.0 && h >= last) {
                return Ok(false);
            }
            last = h;
            step *= 2.0;
        }
        Ok(true)
    };
    let (mut a, mut b) = (lo, hi);
    let (mut c, mut d) = (b - GOLDEN * (b - a), a + GOLDEN * (b - a));
    let (mut fc, mut fd) = (height(c)?, height(d)?);
    for tolerance in [2e-7, 2e-12] {
        let reach = |a: f64, b: f64| a.abs().max(b.abs()) * tolerance;
        for _ in 0..64 {
            if b - a <= reach(a, b) || c <= a || d >= b || c >= d {
                break;
            }
            if fc <= fd {
                (b, d, fd) = (d, c, fc);
                c = b - GOLDEN * (b - a);
                fc = height(c)?;
            } else {
                (a, c, fc) = (c, d, fd);
                d = a + GOLDEN * (b - a);
                fd = height(d)?;
            }
        }
        let (x, depth) = if fc <= fd { (c, fc) } else { (d, fd) };
        if depth < 0.0 {
            // Both crossings must be resolved as a crossing between samples
            // is: next to them the values are at most 1e-7 of the depth.
            // Rounding noise of an expanded (x - 0.7)^2 fails this.
            let mut ends = [None, None];
            for (slot, end) in ends.iter_mut().zip([lo, hi]) {
                let (mut outside, mut inside) = (end, x);
                for _ in 0..1100 {
                    let m = outside + (inside - outside) * 0.5;
                    if m == outside || m == inside {
                        break;
                    }
                    if height(m)? < 0.0 {
                        inside = m;
                    } else {
                        outside = m;
                    }
                }
                let (out, within) = (height(outside)?.abs(), height(inside)?.abs());
                // A narrow range has small depth, so its crossings can miss
                // the 1e-7 share although they are clean: ((x-0.7)^2-1e-20)
                // has values about 2e-6 of its depth next to them. Accept
                // those too when the values move steadily away from 0 in
                // doubling steps on both sides (outward to the end of the dip,
                // inward to its lowest point); rounding noise does not.
                let resolved = out.max(within) <= 1e-7 * depth.abs()
                    || (steady(outside, end, 1.0)? && steady(inside, x, -1.0)?);
                *slot = resolved.then_some(if out <= within { outside } else { inside });
            }
            if let [Some(first), Some(last)] = ends {
                if first < last {
                    return Ok(Dip::Range(first, last, x));
                }
            }
            // The first, coarse pass can stop beside the lowest point of a
            // narrow range ((x-1.3)^2-1e-16: depth 1.3e-17 of 1e-16), where
            // the far crossing does not look clean from there. Narrow
            // further before giving up.
            if tolerance > 2e-12 {
                continue;
            }
            return Ok(Dip::Nothing);
        }
        let margin = (b - a) + reach(a, b);
        let (from, to) = ((a - margin).max(lo), (b + margin).min(hi));
        // Around a real touching root the values keep the sign of the dip and
        // grow with every doubling of the distance, from the next number on.
        // A rounded sum is 0 on a stretch, and an expanded square scatters.
        let clean = |x: f64, way: f64| -> Result<bool> {
            let reach = if way < 0.0 { x - lo } else { hi - x };
            let mut step = (libm::nextafter(x, way) - x).abs();
            let mut last = 0.0;
            while step < reach {
                let next = finite(sign * nudged(x + step.copysign(way)))?;
                if !(next > 0.0 && next >= last) {
                    return Ok(false);
                }
                last = next;
                step *= 2.0;
            }
            Ok(true)
        };
        let exact = |x: f64| -> Result<bool> {
            Ok(x > lo
                && x < hi
                && height(x)? == 0.0
                && clean(x, f64::NEG_INFINITY)?
                && clean(x, f64::INFINITY)?)
        };
        let short = simplest_between(from, to);
        if exact(short)? {
            return Ok(Dip::Zero(short));
        }
        let mut tried = 0;
        let mut power = 1.0;
        for _ in 0..16 {
            let mut n = libm::ceil(from * power);
            while n <= libm::floor(to * power) && tried < 24 {
                tried += 1;
                if exact(n / power)? {
                    return Ok(Dip::Zero(n / power));
                }
                n += 1.0;
            }
            power *= 10.0;
        }
    }
    Ok(Dip::Nothing)
}

/// The number in [lo, hi] with the fewest binary digits: 0 if the range
/// holds it, else the multiple of the largest fitting power of two whose
/// binary form ends in the most zeros.
fn simplest_between(lo: f64, hi: f64) -> f64 {
    if lo <= 0.0 && hi >= 0.0 {
        return 0.0;
    }
    let mut step = libm::exp2(libm::floor(libm::log2(hi - lo)) + 1.0);
    for _ in 0..1100 {
        let first = libm::ceil(lo / step) * step;
        if first <= hi {
            let second = first + step;
            return if second <= hi
                && second.to_bits().trailing_zeros() > first.to_bits().trailing_zeros()
            {
                second
            } else {
                first
            };
        }
        step *= 0.5;
    }
    lo
}

#[cfg(test)]
mod nonfinite_dips {
    //! Synthetic functions: a dip with a value that is not finite inside it
    //! must refuse, never pass for a range or a zero.
    use super::{search_dip, Dip};

    fn found(f: impl Fn(f64) -> f64) -> Option<bool> {
        match search_dip(&f, &f, -1.0, 1.0) {
            Ok(Dip::Range(..) | Dip::Zero(_)) => Some(true),
            Ok(Dip::Nothing) => Some(false),
            Err(_) => None,
        }
    }

    #[test]
    fn a_value_that_is_not_finite_in_a_dip_refuses() {
        // Bisection away from the crossings, beside a crossing, and on the
        // doubling steps around an exact 0.
        let bisect = |bad: f64| {
            move |x: f64| {
                if (x.abs() - 0.5).abs() < 0.01 {
                    bad
                } else {
                    x * x - 0.01
                }
            }
        };
        let beside = |bad: f64| {
            move |x: f64| {
                if (0.1..0.101).contains(&x.abs()) {
                    bad
                } else {
                    x * x - 0.01
                }
            }
        };
        let clean = |bad: f64| {
            move |x: f64| {
                if (x.abs() - 0.5).abs() < 0.01 {
                    bad
                } else {
                    x.abs()
                }
            }
        };
        // Without the bad value each is found, so the checks below can fail.
        assert_eq!(found(bisect(0.25)), Some(true));
        assert_eq!(found(|x: f64| x * x - 0.01), Some(true));
        assert_eq!(found(|x: f64| x.abs()), Some(true));
        for bad in [f64::NAN, f64::INFINITY, f64::NEG_INFINITY] {
            assert_eq!(found(bisect(bad)), None, "bisection, {bad}");
            assert_eq!(found(beside(bad)), None, "beside the crossing, {bad}");
            assert_eq!(found(clean(bad)), None, "doubling steps, {bad}");
        }
    }
}

#[cfg(test)]
mod dip_work_limit {
    use super::{solve_within, Relation, Request, DIP_WORK};
    use crate::AngleUnit;

    fn ask(dip_work: u32) -> super::Solution {
        let req = Request {
            expression: "sin(pi*x)^2-1e-9".into(),
            x_min: 0.4871,
            x_max: 129.4871,
            relation: Relation::Lt,
            angle_unit: AngleUnit::Rad,
        };
        solve_within(req, dip_work).unwrap()
    }

    #[test]
    fn a_dip_search_cut_short_says_so() {
        // 129 narrow ranges, one per integer, none of them on a sample.
        let full = ask(DIP_WORK);
        assert_eq!((full.intervals.len(), full.incomplete), (129, false));
        assert_eq!(full.coverage, "sampledSignChangesInWindow");
        let short = ask(1000);
        assert!(short.incomplete && short.intervals.len() < 129);
        assert_eq!(
            short.coverage,
            "sampledSignChangesInWindowDipSearchIncomplete"
        );
    }
}
