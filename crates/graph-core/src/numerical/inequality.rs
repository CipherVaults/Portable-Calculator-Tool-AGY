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
}

pub fn solve(req: Request) -> Result<Solution> {
    solve_within(req, DIP_WORK)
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
    let left_value = fa;
    let mut scale = fa.abs();
    let mut cuts = vec![a];
    // Cuts at a jump, with whether the relation holds there.
    let mut jumps: Vec<(f64, bool)> = Vec::new();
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
        Ok(Some(best.0))
    };
    // From `from` toward `to`, in steps that double from `first` (at least
    // one spacing), the value keeps the sign `side` and grows with every
    // step. Next to a real root the values grow with the distance; rounding
    // noise of an expanded square (x^2-x+0.25 near 0.5) scatters or repeats.
    // Subnormal values may repeat: near 0 they are coarse (x*(x-1e-6)).
    let rising = |from: f64, to: f64, side: f64, first: f64| -> Result<bool> {
        let way = if to > from {
            f64::INFINITY
        } else {
            f64::NEG_INFINITY
        };
        let reach = (to - from).abs();
        let mut step = (libm::nextafter(from, way) - from).abs().max(first);
        let mut last = 0.0_f64;
        while step < reach {
            let v = side * raw(from + step.copysign(to - from))?;
            let grows = v > last || (v > 0.0 && v == last && v < f64::MIN_POSITIVE);
            if !grows {
                return Ok(false);
            }
            last = v;
            step *= 2.0;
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
    let neighbour = |zero: f64, far: f64, far_value: f64, size: f64| -> Result<Option<f64>> {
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
        let real = between > 1e-7 * size
            || (rising(zero, middle, side, gap)? && rising(inside, middle, side, 0.0)?);
        Ok(real.then_some(second))
    };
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
        scale = scale.max(fb.abs());
        let root = if fa != 0.0 && fb != 0.0 && fa.is_sign_negative() != fb.is_sign_negative() {
            match crossing(a, fa, b, fb)? {
                Some(x) => Some(x),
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
            let beyond = raw(other)?;
            if beyond.abs() < f64::MIN_POSITIVE && other.abs() >= f64::MIN_POSITIVE {
                // The value just past the edge is subnormal at an ordinary x,
                // so the zeros before it are underflow (x^3 or 1e-200*x^3
                // near 0), not a stretch: keep the sampled zero. max(0, x)
                // reaches subnormal values only at subnormal x.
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
                if let Some(second) = neighbour(zero_end, far, far_value, fa.abs().max(fb.abs()))? {
                    cuts.push(second);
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
                        if let Some(second) = neighbour(x, far, far_value, size)? {
                            cuts.push(second);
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
    let mut incomplete = false;
    {
        let start = work.get();
        for (lo, hi) in dips {
            if work.get() - start >= dip_work {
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
                Dip::Range(first, last) => cuts.extend([first, last]),
                Dip::Zero(x)
                    if !super::spurious_zero(&p, x, super::rounding_steps(largest_end)) =>
                {
                    cuts.push(x);
                }
                _ => {}
            }
        }
    }
    cuts.sort_by(f64::total_cmp);
    cuts.dedup();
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
    for pair in cuts.windows(2) {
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
    Ok(Solution {
        intervals,
        points,
        coverage: if incomplete {
            "sampledSignChangesInWindowDipSearchIncomplete"
        } else {
            "sampledSignChangesInWindow"
        },
        work: work.get(),
        incomplete,
    })
}

/// The dips together get at most this many evaluations, about 20 ms here
/// (sin(pi*x)^2-1e-9 with 511 dips takes about a third of it).
const DIP_WORK: u32 = 300_000;

enum Dip {
    /// The function crosses zero twice, at these two numbers.
    Range(f64, f64),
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
                    return Ok(Dip::Range(first, last));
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
