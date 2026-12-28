//! Find where a compiled curve meets a level by narrowing stretches of x.
//!
//! Each stretch is dropped when its bounds exclude zero, solved when the curve is
//! monotone there, and halved otherwise. Values that rounding cannot tell from
//! zero are gathered into one answer instead of being reported one by one.
use super::enclosure::{
    add, constant, constant_typed, enclose, enclose_centered, enclose_restart, enclose_typed,
    subtract, Bounds, Defined, Enclosure,
};
use super::DomainInterval;
use crate::CompiledProgram;
use std::cell::{Cell, RefCell};
use std::collections::VecDeque;

/// Bound evaluations for one grid cell before it waits for the rest of the grid.
const CELL_EFFORT: u32 = 448;
/// Bound evaluations spent on unfinished cells before the others get less, so a curve
/// lost in rounding everywhere does not take the longest path in every cell.
const FAIR_EFFORT: u32 = 16_000;
const LATE_CELL_EFFORT: u32 = 16;
/// Bound evaluations for all unfinished cells together.
const REST_EFFORT: u32 = 16_000;
/// Most bound evaluations times formula steps for one request. It holds the longest
/// formulas to well under a second. Reaching it marks the answer as incomplete.
const MOST_STEPS: u32 = 1_500_000;
/// Part of the window over which rounding may hide the curve unnoticed. A graph a
/// thousand pixels wide does not show it.
const HIDDEN: f64 = 1e-4;
/// Part of the window so narrow, about a thousandth of a pixel, that three samples may
/// speak for a stretch which the bounds could not decide. A wider one is reported.
const SAMPLED: f64 = 1e-6;
/// Answers kept, as in the earlier search.
const MAX_ANSWERS: usize = 128;

pub(super) struct Curve<'a> {
    f: &'a CompiledProgram,
    g: Option<&'a CompiledProgram>,
    level: f64,
    stack: RefCell<Vec<Enclosure>>,
    stacks: RefCell<[Vec<Enclosure>; 2]>,
    work: Cell<u32>,
    /// Bound evaluations, which cost several times more than plain values.
    effort: Cell<u32>,
}

impl<'a> Curve<'a> {
    pub fn new(f: &'a CompiledProgram, g: Option<&'a CompiledProgram>, level: f64) -> Self {
        Self {
            f,
            g,
            level,
            stack: RefCell::new(Vec::new()),
            stacks: RefCell::default(),
            work: Cell::new(0),
            effort: Cell::new(0),
        }
    }
    pub fn work(&self) -> u32 {
        self.work.get()
    }
    /// Bound evaluations allowed, fewer for long formulas but never below `least`.
    fn allowance(&self, usual: u32, least: u32) -> u32 {
        let steps = self.f.op_count() + self.g.map_or(0, CompiledProgram::op_count);
        let share = u32::try_from(steps / 24).unwrap_or(u32::MAX).max(1);
        (usual / share).max(least)
    }
    /// Has this request used all the work that it may cost?
    fn spent(&self) -> bool {
        let steps = self.f.op_count() + self.g.map_or(0, CompiledProgram::op_count);
        let steps = u32::try_from(steps).unwrap_or(u32::MAX);
        self.effort.get().saturating_mul(steps) >= MOST_STEPS
    }
    fn count(&self) {
        self.work.set(self.work.get().saturating_add(1));
    }
    fn value(&self, x: f64) -> f64 {
        self.count();
        self.f.eval(x) - self.g.map_or(0.0, |g| g.eval(x)) - self.level
    }
    fn bounds(&self, lo: f64, hi: f64) -> Enclosure {
        self.count();
        self.effort.set(self.effort.get().saturating_add(1));
        let mut stack = self.stack.borrow_mut();
        let stretch = Bounds::new(lo, hi);
        let mut out = enclose(self.f, stretch, &mut stack);
        if let Some(g) = self.g {
            out = subtract(&out, &enclose(g, stretch, &mut stack));
        }
        if self.level != 0.0 {
            out = add(&out, &constant(-self.level));
        }
        out
    }
    /// Does a remainder start anew in this tiny stretch, with the curve at zero there?
    /// No number need show it: mod(x+3.1, 0.3) restarts at 1.1, where x+3.1 is rounded.
    fn restarts_at_zero(&self, lo: f64, hi: f64) -> bool {
        self.count();
        self.effort.set(self.effort.get().saturating_add(1));
        let mut stack = self.stack.borrow_mut();
        let stretch = Bounds::new(lo, hi);
        let (mut out, mut any) = enclose_restart(self.f, stretch, &mut stack);
        if let Some(g) = self.g {
            let (other, restarted) = enclose_restart(g, stretch, &mut stack);
            out = subtract(&out, &other);
            any |= restarted;
        }
        if self.level != 0.0 {
            out = add(&out, &constant(-self.level));
        }
        any && out.vanishes() && out.continuous
    }
    /// Can the value at `x` be zero for the decimals as typed?
    fn vanishes_as_typed(&self, x: f64) -> bool {
        self.count();
        let mut stack = self.stack.borrow_mut();
        let at = Bounds::new(x, x);
        let mut out = enclose_typed(self.f, at, &mut stack);
        if let Some(g) = self.g {
            out = subtract(&out, &enclose_typed(g, at, &mut stack));
        }
        if self.level != 0.0 {
            out = add(&out, &constant_typed(-self.level));
        }
        out.smooth() && !out.excludes_zero()
    }
    /// Bounds over a stretch, narrowed with the slope, and at its center.
    fn tight(&self, lo: f64, hi: f64) -> [Enclosure; 2] {
        self.count();
        self.effort.set(self.effort.get().saturating_add(2));
        let mut stacks = self.stacks.borrow_mut();
        let (stretch, mid) = (Bounds::new(lo, hi), between(lo, hi));
        let mut out = enclose_centered(self.f, stretch, mid, &mut stacks);
        if let Some(g) = self.g {
            let other = enclose_centered(g, stretch, mid, &mut stacks);
            out = [0, 1].map(|i| subtract(&out[i], &other[i]));
        }
        if self.level != 0.0 {
            out = out.map(|e| add(&e, &constant(-self.level)));
        }
        let [mut whole, center] = out;
        whole.narrow(&center, stretch, Bounds::new(mid, mid));
        [whole, center]
    }
    /// Single numbers in `[lo, hi]` where the curve has no value, as 0 in x/x.
    pub fn gaps(&self, lo: f64, hi: f64) -> Vec<f64> {
        let (mut todo, mut found) = (vec![[lo, hi]], Vec::new());
        // Rounding takes the value of numbers right beside the end of a domain.
        let rim = 4.0 * f64::EPSILON * (hi - lo);
        for _ in 0..4_096 {
            let Some([l, h]) = todo.pop() else {
                break;
            };
            // The domain of a square root ends without a gap, whatever rounding shows there.
            let whole = self.bounds(l, h);
            let outside = h - lo <= rim || hi - l <= rim;
            if whole.defined == Defined::Everywhere || whole.closes() || outside {
                continue;
            }
            let mid = between(l, h);
            let beside_zero = l.abs().max(h.abs()) < 1e-300;
            if mid > l && mid < h && !beside_zero {
                todo.extend([[mid, h], [l, mid]]);
                continue;
            }
            for x in if beside_zero { [0.0; 2] } else { [l, h] } {
                let within = x >= lo && x <= hi;
                if within && !self.value(x).is_finite() && found.last() != Some(&x) {
                    found.push(x);
                }
            }
        }
        found
    }

    /// The two curves cannot coincide over this stretch: they stay apart, or their
    /// slopes do, by more than `tolerance` relative to their own size. A smaller gap
    /// can come from decimals such as 1.1*1.1 and 1.21, which are stored rounded.
    pub fn separates(&self, lo: f64, hi: f64, tolerance: f64) -> bool {
        let Some(g) = self.g else {
            return false;
        };
        let (p, q) = {
            let mut stack = self.stack.borrow_mut();
            let stretch = Bounds::new(lo, hi);
            (
                enclose(self.f, stretch, &mut stack),
                enclose(g, stretch, &mut stack),
            )
        };
        let gap = subtract(&p, &q);
        let apart = |gap: Bounds, a: Bounds, b: Bounds| {
            let least = gap.lo.max(-gap.hi);
            least > tolerance * a.magnitude().max(b.magnitude())
        };
        let underflow = p.value.magnitude().max(q.value.magnitude()) < f64::MIN_POSITIVE;
        apart(gap.value, p.value, q.value)
            || (underflow && gap.excludes_zero())
            || (gap.smooth() && apart(gap.slope, p.slope, q.slope))
    }
}

/// A point strictly inside when there is one. Stretches spanning several orders of
/// magnitude are halved by exponent, so tiny coordinates are reached quickly.
fn between(lo: f64, hi: f64) -> f64 {
    if lo < 0.0 && hi > 0.0 {
        return 0.0;
    }
    let (small, large) = (lo.abs().min(hi.abs()), lo.abs().max(hi.abs()));
    let mid = if small < 0.25 * large {
        let bits = small.to_bits() + (large.to_bits() - small.to_bits()) / 2;
        f64::from_bits(bits).copysign(if hi > 0.0 { 1.0 } else { -1.0 })
    } else {
        lo + (hi - lo) * 0.5
    };
    if mid == 0.0 {
        0.0
    } else {
        mid.max(lo).min(hi)
    }
}

#[derive(Clone, Copy, PartialEq)]
enum Kind {
    /// One solution, with flags for ends that rounding leaves undecided.
    Crossing { x: f64, open: [bool; 2] },
    /// Every value is within rounding of zero.
    Blurred,
    /// The search ended here with a value within rounding of zero.
    Unsettled,
    /// The curve is constant here and its value is zero, or within rounding of it.
    Flat,
    /// The value at this one number is exactly zero.
    Zero,
    /// The curve has no value at this number.
    Hole,
}
#[derive(Clone, Copy)]
struct Piece {
    lo: f64,
    hi: f64,
    kind: Kind,
}

struct Search<'a> {
    curve: &'a Curve<'a>,
    window: [f64; 2],
    pieces: Vec<Piece>,
    crossings: usize,
    /// Stretches in which rounding hides a jump that may have a value of its own.
    veils: Vec<[f64; 2]>,
    /// Something could not be decided, so the answer may be incomplete.
    doubt: bool,
    /// Samples alone had to judge a stretch wide enough to matter.
    sampled: bool,
}

/// Can this coordinate be reported? It needs a value, and that value must be
/// indistinguishable from zero. At a jump only an exact zero counts.
fn acceptable(value: f64, at: &Enclosure) -> bool {
    value.is_finite() && !at.excludes_zero() && (at.continuous || value == 0.0)
}

/// The number in `[lo, hi]` with the fewest decimals, on a scale of at most `finest`.
fn shortest(lo: f64, hi: f64, finest: f64) -> Option<f64> {
    let x = lo + (hi - lo) * 0.5;
    (0..=15)
        .map(|digits| libm::pow(10.0, f64::from(digits)))
        .take_while(|&scale| scale <= finest)
        .map(|scale| libm::round(x * scale) / scale)
        .find(|x| (lo..=hi).contains(x))
}

/// Length of the shortest decimal that reads back as this number.
fn digits(x: f64) -> usize {
    format!("{x:e}").len()
}

fn middle(b: Bounds) -> f64 {
    0.5 * b.lo + 0.5 * b.hi
}

impl<'a> Search<'a> {
    fn new(curve: &'a Curve<'a>, window: [f64; 2]) -> Self {
        Self {
            curve,
            window,
            pieces: Vec::new(),
            crossings: 0,
            veils: Vec::new(),
            doubt: false,
            sampled: false,
        }
    }
}

impl Search<'_> {
    fn push(&mut self, lo: f64, hi: f64, kind: Kind) {
        self.pieces.push(Piece { lo, hi, kind });
    }

    /// Can `x` be reported? Next to a jump that starts at zero, as in mod(x-0.2, 0.3),
    /// rounding may put the number just beyond the jump. A branch that only tends to
    /// zero at a jump, as mod(x, 3)-3 does before x = 3, never gets there.
    fn counts(&self, x: f64) -> bool {
        let (v, at) = (self.curve.value(x), self.curve.bounds(x, x));
        if at.excludes_zero() || self.only_tends(x, &at) {
            return false;
        }
        if v.is_finite() && !at.continuous && self.curve.restarts_at_zero(x, x) {
            return true;
        }
        if v == 0.0 || !v.is_finite() || at.slope.contains_zero() {
            return acceptable(v, &at);
        }
        // Follow the branch to where it would reach zero.
        let right = (v > 0.0) == (at.slope.hi < 0.0);
        let far = 4.0 * (x.abs().next_up() - x.abs()) * if right { 1.0 } else { -1.0 };
        let ahead = self.curve.bounds(x.min(x + far), x.max(x + far));
        if ahead.attained != 0 && !ahead.pole {
            return self.starts(x, ahead.attained);
        }
        acceptable(v, &at)
    }

    /// Would the branch through `x` reach zero only at a jump that does not belong to
    /// it? Rounding cannot tell x+floor(x)-7 just below x = 4 from zero.
    fn only_tends(&self, x: f64, at: &Enclosure) -> bool {
        let slope = at.slope.lo.abs().min(at.slope.hi.abs());
        if at.slope.contains_zero() || !at.continuous {
            return false;
        }
        let spacing = x.abs().next_up() - x.abs();
        let reach = 2.0 * (at.value.magnitude() / slope + spacing);
        at.at_edge(1, reach).is_some_and(Bounds::contains_zero)
    }

    /// Is the value at the jump beside `x` zero? `side` is where its branch goes on. The
    /// value is worked out from a number a little farther along that branch, where
    /// rounding does not blur which branch it is.
    fn starts(&self, x: f64, side: i8) -> bool {
        let spacing = x.abs().next_up() - x.abs();
        let limit = SAMPLED * (self.window[1] - self.window[0]);
        let mut away = 16.0 * spacing;
        // An argument such as x-3.8 has wider steps than a small x.
        while away <= limit {
            let clear = x + away * f64::from(side);
            let at = self.curve.bounds(clear, clear);
            let start = at.at_edge(0, 2.0 * away);
            if let Some(value) = start.filter(|_| at.continuous && !at.pole) {
                return value.contains_zero();
            }
            // Next to zero the numbers lie very close together.
            away *= if away < 1e-20 * limit { 1e16 } else { 16.0 };
        }
        false
    }

    /// Record a solution unless its height or residual overflows.
    fn cross(&mut self, lo: f64, hi: f64, x: f64, open: [bool; 2]) {
        if self.curve.value(x).is_finite() && self.curve.f.eval(x).is_finite() {
            self.crossings += 1;
            self.push(lo, hi, Kind::Crossing { x, open });
        } else {
            self.doubt = true;
        }
    }

    /// Sign of the curve at x, preferring bounds when the value underflows.
    fn sign(&self, x: f64) -> i8 {
        let v = self.curve.value(x);
        if v > 0.0 {
            1
        } else if v < 0.0 {
            -1
        } else {
            self.curve.bounds(x, x).sign()
        }
    }

    /// Narrow a sign change to neighbouring numbers and keep the smaller residual.
    /// `None` when an overflow stands in for the sign change.
    fn bisect(&self, mut lo: f64, mut hi: f64, left: i8) -> Option<f64> {
        loop {
            let mid = between(lo, hi);
            if mid <= lo || mid >= hi {
                break;
            }
            match self.sign(mid) {
                0 => return Some(mid),
                s if s == left => lo = mid,
                _ => hi = mid,
            }
        }
        let (p, q) = (self.curve.value(lo).abs(), self.curve.value(hi).abs());
        (p.is_finite() && q.is_finite()).then_some(if q < p { hi } else { lo })
    }

    /// Handle one stretch. Returns false when it must be halved.
    fn settle(&mut self, lo: f64, hi: f64) -> bool {
        let [whole, center] = self.curve.tight(lo, hi);
        let mid = between(lo, hi);
        let level = whole.smooth() && whole.slope.is_zero();
        if whole.excludes_zero() {
            // A sum such as 0.9 + 2.1 - 3 is zero, but its stored decimals leave a trace.
            if level && self.curve.vanishes_as_typed(mid) {
                self.push(lo, hi, Kind::Flat);
            }
            return true;
        }
        let adjacent = mid <= lo || mid >= hi;
        if level {
            if acceptable(self.curve.value(mid), &center) {
                self.push(lo, hi, Kind::Flat);
            }
            return true;
        }
        if whole.smooth() && !whole.slope.contains_zero() {
            self.monotone(lo, hi, whole.slope.lo > 0.0);
            return true;
        }
        if adjacent {
            self.neighbours(lo, hi, &whole);
            return true;
        }
        // Rounding already hides at every single number here on which side of a jump or
        // of the end of the domain it lies. Close to zero there are countless of them.
        let veiled = |x: f64| {
            let at = self.curve.bounds(x, x);
            !at.smooth() && !at.excludes_zero() && (!at.pole || whole.slope.is_zero())
        };
        if (whole.attained != 0 || whole.slope.is_zero()) && [lo, mid, hi].into_iter().all(veiled) {
            if [lo, mid, hi]
                .into_iter()
                .any(|x| self.curve.value(x) == 0.0)
                || (whole.attained != 0
                    && (self.curve.restarts_at_zero(lo, hi)
                        || self.counts(if whole.attained > 0 { hi } else { lo })))
            {
                self.push(lo, hi, Kind::Blurred);
            } else if whole.attained == 0 && !whole.continuous && !whole.pole {
                self.veils.push([lo, hi]);
            }
            return true;
        }
        // Halving a stretch that already sits at rounding level tells nothing more.
        let noise = center.value.magnitude();
        // The ends have to agree: sin(1/x) is lost in rounding only close to zero.
        let agrees = |x: f64| {
            let at = self.curve.bounds(x, x);
            whole.value.magnitude() <= 64.0 * at.value.width()
                && (whole.smooth() || !at.excludes_zero())
        };
        if (noise > 0.0 || whole.closes())
            && whole.value.magnitude() <= 16.0 * noise
            && !center.excludes_zero()
            && agrees(lo)
            && agrees(hi)
        {
            self.push(lo, hi, Kind::Blurred);
            return true;
        }
        false
    }

    fn monotone(&mut self, lo: f64, hi: f64, rising: bool) {
        let (at_lo, at_hi) = (self.curve.bounds(lo, lo), self.curve.bounds(hi, hi));
        let (a, b) = (at_lo.sign(), at_hi.sign());
        let (below, above) = if rising { (-1, 1) } else { (1, -1) };
        // The curve is already past zero at the left end, or not there yet at the right.
        if a == above || b == below {
            return;
        }
        for (x, at) in [(lo, at_lo), (hi, at_hi)] {
            if at.vanishes() {
                self.push(x, x, Kind::Zero);
            }
        }
        if a == 0 && b == 0 {
            return self.push(lo, hi, Kind::Blurred);
        }
        if at_lo.vanishes() || at_hi.vanishes() {
            return;
        }
        let x = if a == 0 && at_lo.value.is_finite() && self.sign(lo) != below {
            // An undecided end can lie beside a jump that keeps the curve from zero.
            if !self.counts(lo) {
                return;
            }
            Some(lo)
        } else if b == 0 && at_hi.value.is_finite() && self.sign(hi) != above {
            if !self.counts(hi) {
                return;
            }
            Some(hi)
        } else {
            self.bisect(lo, hi, below).map(|x| {
                // Rounding can move a root off the end where it belongs: tan(x+45)-1
                // in degrees is zero at 0, where its rounded value is just below.
                let round = |end: f64| {
                    let (l, h) = (end.min(x), end.max(x));
                    l < h && shortest(l, h, 1e-3 / (h - l)) == Some(end) && self.counts(end)
                };
                if a == 0 && round(lo) {
                    lo
                } else if b == 0 && round(hi) {
                    hi
                } else {
                    x
                }
            })
        };
        match x {
            Some(x) => self.cross(lo, hi, x, [a == 0, b == 0]),
            None => self.doubt = true,
        }
    }

    /// Do the values shrink toward `x`, as they do at a solution, instead of keeping
    /// their size, as they do at a jump? `away` leads to a number farther out.
    fn approached(&self, x: f64, away: f64) -> bool {
        let far = self.curve.value(x + away).abs();
        far.is_finite() && self.curve.value(x).abs() <= 0.6 * far
    }

    /// The closest number with a value, a few steps outside two that have none, if the
    /// curve ends on zero there.
    fn nearest_value(&self, lo: f64, hi: f64) -> Option<f64> {
        let far = f64::from(1 << 20) * (hi.abs().next_up() - hi.abs());
        let (mut l, mut h) = (lo, hi);
        for _ in 0..16 {
            (l, h) = (l.next_down(), h.next_up());
            for (x, away) in [(l, -far), (h, far)] {
                let within = x >= self.window[0] && x <= self.window[1];
                if within && self.curve.value(x).is_finite() {
                    return self.approached(x, away).then_some(x);
                }
            }
        }
        None
    }

    /// Two adjacent numbers. A solution of the real curve can still lie between them.
    fn neighbours(&mut self, lo: f64, hi: f64, whole: &Enclosure) {
        let ends = [lo, hi].map(|x| (self.curve.value(x), self.curve.bounds(x, x)));
        let good = [lo, hi].map(|x| self.counts(x));
        let missing = ends.map(|(v, at)| {
            at.defined == Defined::Nowhere || (!v.is_finite() && at.defined != Defined::Everywhere)
        });
        for (i, x) in [lo, hi].into_iter().enumerate() {
            if good[i] {
                let exact = ends[i].1.vanishes();
                self.push(x, x, if exact { Kind::Zero } else { Kind::Blurred });
            } else if missing[i] && !ends[i].1.closes() {
                self.push(x, x, Kind::Hole);
            }
        }
        if good != [false; 2] {
            if good == [true; 2] {
                self.push(lo, hi, Kind::Blurred);
            }
            return;
        }
        let gap = hi - lo;
        let [(p, at_lo), (q, at_hi)] = ends;
        let x = if q.abs() < p.abs() { hi } else { lo };
        let found = if missing != [false; 2] {
            // The domain ends in the gap, as for sqrt(2-x^2), and the curve ends on zero.
            let far = gap * f64::from(1 << 20);
            let end = match missing {
                _ if !whole.closes() => None,
                [false, _] => self.approached(lo, -far).then_some(lo),
                [_, false] => self.approached(hi, far).then_some(hi),
                // Rounding can take the value of the last few numbers in the domain.
                _ => self.nearest_value(lo, hi),
            };
            // Several gaps can lead to this number, with rounded holes between them.
            if let Some(x) = end {
                self.cross(x, x, x, [true; 2]);
            } else if self.curve.restarts_at_zero(lo, hi) {
                self.push(lo, hi, Kind::Blurred);
            }
            return;
        } else if whole.smooth() && (p < 0.0) != (q < 0.0) {
            Some(x)
        } else if whole.smooth() {
            // A curve can touch zero in the gap: at both ends it may head there steeply
            // enough to arrive before the other end.
            let least = |b: Bounds| b.lo.max(-b.hi).max(0.0);
            let steepest = |b: Bounds, toward: f64| (b.lo * toward).max(b.hi * toward);
            let inward = p.signum();
            (least(at_lo.value) <= steepest(at_lo.slope, -inward) * gap
                && least(at_hi.value) <= steepest(at_hi.slope, inward) * gap
                && self.approached(lo, -64.0 * gap)
                && self.approached(hi, 64.0 * gap))
            .then_some(x)
        } else if whole.attained != 0 {
            let (x, side) = if whole.attained > 0 {
                (hi, 1)
            } else {
                (lo, -1)
            };
            (self.starts(x, side) || self.curve.restarts_at_zero(lo, hi)).then_some(x)
        } else {
            None
        };
        if let Some(x) = found {
            self.cross(lo, hi, x, [false; 2]);
        } else if missing == [false; 2] && !whole.continuous && !whole.pole && whole.attained == 0 {
            // Between these numbers the jump may have a value of its own, as sign(t) has
            // at t = 0. It could be zero, unless one of them is the jump itself.
            let met = |at: &Enclosure| at.edges[0].contains_zero();
            self.doubt |= !(met(&at_lo) || met(&at_hi));
        }
    }

    /// Work through a cell until its allowance is used. The stretches are ordered from
    /// left to right; `leftward` picks the end to work from.
    fn advance(&mut self, todo: &mut VecDeque<[f64; 2]>, effort: u32, leftward: bool) {
        let limit = self.curve.effort.get().saturating_add(effort);
        while self.curve.effort.get() < limit && !self.curve.spent() {
            let next = if leftward {
                todo.pop_back()
            } else {
                todo.pop_front()
            };
            let Some([l, h]) = next else {
                return;
            };
            if !self.settle(l, h) {
                let mid = between(l, h);
                if leftward {
                    todo.extend([[l, mid], [mid, h]]);
                } else {
                    todo.push_front([mid, h]);
                    todo.push_front([l, mid]);
                }
            }
        }
    }

    /// Follow the size of the curve down to its lowest value in `[lo, hi]`.
    fn lowest(&self, mut lo: f64, mut hi: f64) -> f64 {
        let size = |x: f64| {
            let v = self.curve.value(x).abs();
            // Rounding can push the argument of a square root below zero.
            if v.is_nan() {
                0.0
            } else {
                v
            }
        };
        loop {
            let third = (hi - lo) / 3.0;
            let (p, q) = (lo + third, hi - third);
            if p <= lo || q >= hi || p >= q {
                return lo + (hi - lo) * 0.5;
            }
            if size(p) <= size(q) {
                hi = q;
            } else {
                lo = p;
            }
        }
    }

    /// Farthest number from `x` toward `end` whose value rounding still hides.
    fn undecided_until(&self, x: f64, end: f64) -> f64 {
        let mut last = x;
        let mut d = 4.0 * f64::EPSILON * x.abs();
        while d > 0.0 && d < (end - x).abs() {
            let next = if end > x { x + d } else { x - d };
            if self.curve.bounds(next, next).excludes_zero() {
                break;
            }
            last = next;
            d *= 2.0;
        }
        last
    }

    /// A stretch left over when the budget is used up. Keep a crossing that its ends
    /// still prove, and mark values at rounding level so that they are judged together.
    fn leave(&mut self, l: f64, h: f64) {
        if self.doubt {
            // The answer is known to be incomplete. Jumps and poles would add nothing.
            let whole = self.curve.bounds(l, h);
            if !(whole.smooth() || whole.closes()) {
                return;
            }
        }
        let spots = [l, between(l, h), h];
        let found = spots.map(|x| (x, self.curve.value(x), self.curve.bounds(x, x)));
        let mut blurred = false;
        for (x, v, at) in &found {
            if acceptable(*v, at) {
                blurred = true;
                if at.vanishes() {
                    self.push(*x, *x, Kind::Zero);
                }
            } else if at.defined == Defined::Nowhere {
                self.push(*x, *x, Kind::Hole);
            } else if at.closes() && !at.excludes_zero() {
                blurred = true;
            }
        }
        if blurred {
            self.push(l, h, Kind::Unsettled);
            return;
        }
        // Beside a coordinate without a value, look at the curve close to it instead.
        let [mut first, mid, mut last] = found;
        for end in [&mut first, &mut last] {
            if end.2.defined == Defined::Nowhere {
                let toward = |x: f64| between(x.min(end.0), x.max(end.0));
                let near = toward(toward(mid.0));
                *end = (near, self.curve.value(near), self.curve.bounds(near, near));
            }
        }
        let found = [first, mid, last];
        let (p, q) = (found[0].2.sign(), found[2].2.sign());
        if p * q < 0 && self.crossings <= 2 * MAX_ANSWERS && self.curve.bounds(l, h).smooth() {
            if let Some(x) = self.bisect(l, h, p) {
                self.cross(l, h, x, [false; 2]);
            }
            self.doubt = true;
            return;
        }
        let wide = h - l > SAMPLED * (self.window[1] - self.window[0]);
        let same = p != 0 && found.iter().all(|(_, _, at)| at.sign() == p);
        let slopes = [found[0].2.slope, found[2].2.slope].map(|b| middle(b) * f64::from(p));
        if same && slopes[0] < 0.0 && slopes[1] > 0.0 {
            // The curve turns around in here. Judge the place where it is smallest.
            let x = self.lowest(l, h);
            if self.curve.bounds(x, x).excludes_zero() {
                self.sampled |= wide;
                self.doubt |= !self.curve.bounds(l, h).continuous;
            } else {
                let [from, to] = [l, h].map(|end| self.undecided_until(x, end));
                self.push(from, to, Kind::Blurred);
            }
            return;
        }
        // Three proven values of one sign, in order or of similar size, leave little room
        // for a solution within a stretch that is too narrow to see.
        let [first, mid, last] = found.map(|(_, v, _)| v.abs());
        let (least, most) = (first.min(last), first.max(last));
        let steady =
            same && ((least..=most).contains(&mid) || least.min(mid) * 4.0 >= most.max(mid));
        self.sampled |= wide;
        self.doubt |= !steady;
    }
}

pub(super) struct Found {
    pub points: Vec<f64>,
    pub flats: Vec<DomainInterval>,
    pub work: u32,
    pub truncated: bool,
}

/// Place the ends of stretches where two curves agree by proof instead of by samples,
/// where the bounds can tell.
pub(super) fn settle_ends(curve: &Curve<'_>, window: [f64; 2], flats: &mut [DomainInterval]) {
    let search = Search::new(curve, window);
    for flat in flats {
        let (start, end) = (flat.start, flat.end);
        let mid = middle(Bounds::new(start, end));
        if let Some((x, inclusive)) = search.flat_end(mid, start, window[0]) {
            (flat.start, flat.start_inclusive) = (x + 0.0, inclusive);
        }
        if let Some((x, inclusive)) = search.flat_end(mid, end, window[1]) {
            (flat.end, flat.end_inclusive) = (x + 0.0, inclusive);
        }
    }
}

/// Search `[a, b]` with `cells` equal starting stretches.
pub(super) fn solve(curve: &Curve<'_>, a: f64, b: f64, cells: u32) -> Found {
    let mut search = Search::new(curve, [a, b]);
    let step = (b - a) / f64::from(cells);
    let mut fruitless = 0;
    let mut waiting = Vec::new();
    let mut lo = a;
    for i in 1..=cells {
        let hi = if i == cells {
            b
        } else {
            (a + f64::from(i) * step).max(lo).min(b)
        };
        if hi <= lo {
            continue;
        }
        let effort = if fruitless < curve.allowance(FAIR_EFFORT, 4_096) {
            curve.allowance(CELL_EFFORT, 16)
        } else {
            curve.allowance(LATE_CELL_EFFORT, 8)
        };
        let mut todo = VecDeque::from([[lo, hi]]);
        search.advance(&mut todo, effort, true);
        if !todo.is_empty() {
            fruitless += effort;
            waiting.push(todo);
        }
        lo = hi;
        // The leftmost answers are kept, so the rest need no search. A
        // solution on a cell boundary can be met twice.
        if search.crossings > 2 * MAX_ANSWERS + 2 {
            search.doubt = true;
            break;
        }
    }
    // Share the rest between the unfinished cells, from both sides of each, so one
    // spot that cannot be resolved does not use up the others' part.
    let rest = curve.effort.get() + curve.allowance(REST_EFFORT, 2_048);
    while !waiting.is_empty() && curve.effort.get() < rest && !curve.spent() {
        let count = u32::try_from(waiting.len()).unwrap_or(u32::MAX);
        let share = ((rest - curve.effort.get()) / (2 * count)).max(8);
        for todo in &mut waiting {
            for leftward in [true, false] {
                if curve.effort.get() < rest {
                    search.advance(todo, share, leftward);
                }
            }
        }
        waiting.retain(|todo| !todo.is_empty());
    }
    for [l, h] in waiting.into_iter().flatten() {
        if curve.spent() {
            search.doubt = true;
            break;
        }
        search.leave(l, h);
    }
    let (points, flats) = search.collect(step);
    let truncated = search.doubt || search.sampled || points.len().max(flats.len()) > MAX_ANSWERS;
    let mut found = Found {
        points,
        flats,
        work: curve.work(),
        truncated,
    };
    found.points.truncate(MAX_ANSWERS);
    found.flats.truncate(MAX_ANSWERS);
    found
}

/// Pieces that touch, or that rounding cannot separate.
struct Group {
    lo: f64,
    hi: f64,
    blurred: bool,
    unsettled: bool,
    flats: Vec<[f64; 2]>,
    zeros: Vec<f64>,
    crossing: Option<f64>,
    /// The sign is proven on both sides of the crossing.
    proven: bool,
    open_right: bool,
    holes: Vec<f64>,
}

impl Group {
    fn new(p: Piece) -> Self {
        let (crossing, open) = match p.kind {
            Kind::Crossing { x, open } => (Some(x), open),
            _ => (None, [true; 2]),
        };
        let only = |kind| {
            if p.kind == kind {
                vec![p.lo]
            } else {
                Vec::new()
            }
        };
        Self {
            lo: p.lo,
            hi: p.hi,
            blurred: matches!(p.kind, Kind::Blurred | Kind::Unsettled),
            unsettled: p.kind == Kind::Unsettled,
            flats: if p.kind == Kind::Flat {
                vec![[p.lo, p.hi]]
            } else {
                Vec::new()
            },
            zeros: only(Kind::Zero),
            crossing,
            proven: crossing.is_some() && open == [false; 2],
            open_right: open[1],
            holes: only(Kind::Hole),
        }
    }
    /// The coordinates that the answer can take.
    fn range(&self) -> [f64; 2] {
        match self.crossing {
            Some(x) if !self.blurred && self.flats.is_empty() && self.zeros.is_empty() => [x, x],
            _ => [self.lo, self.hi],
        }
    }
    fn settled(&self) -> bool {
        !(self.flats.is_empty() && self.zeros.is_empty())
    }
    fn absorb(&mut self, next: Group, residual: impl Fn(f64) -> f64) {
        let ([lo, mut hi], [next_lo, next_hi]) = (self.range(), next.range());
        // A decided crossing keeps its place when a blurred neighbour joins it.
        hi = hi.max(next_hi);
        (self.lo, self.hi) = (lo.min(next_lo), hi);
        self.blurred |= next.blurred;
        self.unsettled |= next.unsettled;
        for [l, h] in next.flats {
            match self.flats.last_mut() {
                Some(last) if l <= last[1].next_up() => last[1] = last[1].max(h),
                _ => self.flats.push([l, h]),
            }
        }
        for x in next.zeros {
            if self.zeros.last() != Some(&x) {
                self.zeros.push(x);
            }
        }
        self.crossing = match (self.crossing, next.crossing) {
            (Some(p), Some(q)) if residual(q) < residual(p) => Some(q),
            (p, q) => p.or(q),
        };
        self.proven |= next.proven;
        self.open_right = next.open_right;
        self.holes.extend(next.holes);
    }
}

impl Search<'_> {
    /// A hidden jump mostly lies at a round number, whose own value can be looked up:
    /// sign(sin(x)) is zero at 180 degrees. Otherwise the answer may be incomplete.
    fn lift_veils(&mut self) {
        let mut veils = std::mem::take(&mut self.veils);
        veils.sort_by(|p, q| p[0].total_cmp(&q[0]));
        veils.dedup_by(|next, last| {
            let joined = next[0] <= last[1].next_up();
            last[1] = if joined {
                last[1].max(next[1])
            } else {
                last[1]
            };
            joined
        });
        for [lo, hi] in veils {
            let (lo, hi) = (lo.next_down(), hi.next_up());
            let round = shortest(lo, hi, 1e-3 / (hi - lo));
            match round.map(|x| (x, self.curve.bounds(x, x))) {
                Some((x, at)) if at.vanishes() => self.push(x, x, Kind::Zero),
                Some((_, at)) if at.edges[0].contains_zero() => {}
                _ => self.doubt = true,
            }
        }
    }

    fn collect(&mut self, step: f64) -> (Vec<f64>, Vec<DomainInterval>) {
        self.lift_veils();
        let mut pieces = std::mem::take(&mut self.pieces);
        pieces.sort_by(|p, q| p.lo.total_cmp(&q.lo).then(p.hi.total_cmp(&q.hi)));
        let residual = |x: f64| self.curve.value(x).abs();
        let mut groups: Vec<Group> = Vec::new();
        for p in pieces {
            let next = Group::new(p);
            let left_open = !matches!(p.kind, Kind::Crossing { open, .. } if !open[0]);
            if let Some(g) = groups.last_mut() {
                let near = 4.0 * f64::EPSILON * p.lo.abs().max(g.hi.abs()) + 1e-320;
                let touching = p.lo <= g.hi && g.open_right && left_open;
                // The same solution met from two sides.
                let same = match (g.crossing, next.crossing) {
                    (Some(old), Some(x)) => {
                        x == old || ((g.open_right || left_open) && (x - old).abs() <= near)
                    }
                    (Some(old), None) => p.kind != Kind::Hole && p.lo - old <= near,
                    (None, Some(x)) => (g.blurred || g.settled()) && x - g.hi <= near,
                    _ => false,
                };
                if touching || same {
                    g.absorb(next, residual);
                    continue;
                }
            }
            groups.push(next);
        }
        let mut groups = self.join_chains(groups);
        // The search need not have met a gap exactly. It mostly lies at a round number in
        // the blurred stretch or right beside it.
        for g in groups.iter_mut().filter(|g| g.blurred) {
            let width = (g.hi - g.lo).max(4.0 * f64::EPSILON * g.hi.abs());
            let (lo, hi) = (g.lo - width, g.hi + width);
            let zero = (lo <= 0.0 && hi >= 0.0).then_some(0.0);
            let round = shortest(lo, hi, 1e-3 / width);
            let missing = |x: &f64| {
                !self.curve.value(*x).is_finite()
                    || self.curve.bounds(*x, *x).defined == Defined::Nowhere
            };
            g.holes
                .extend(zero.into_iter().chain(round).filter(missing));
        }
        let (mut points, mut flats, mut doubt) = (Vec::new(), Vec::new(), false);
        let hidden = HIDDEN * (self.window[1] - self.window[0]);
        let slack = 1e-12 * (self.window[1] - self.window[0]);
        let mut unseen = Vec::new();
        let gaps: Vec<f64> = groups
            .iter()
            .flat_map(|g| g.holes.iter().copied())
            .filter(|&x| self.curve.bounds(x.next_down(), x.next_up()).pole)
            .collect();
        for (i, g) in groups.iter().enumerate() {
            let inside = |x: f64| {
                let near = |p: f64, q: f64| p <= q.next_up() && q <= p.next_up();
                g.flats
                    .iter()
                    .any(|&[l, h]| (x >= l && x <= h) || near(x, l) || near(x, h))
            };
            for (k, &[from, to]) in g.flats.iter().enumerate() {
                let (mut l, mut h) = (from, to);
                for &x in &g.zeros {
                    if x == l.next_down() {
                        l = x;
                    } else if x == h.next_up() {
                        h = x;
                    }
                }
                // Rounding beside the stretch leaves its end open by a few numbers.
                if k == 0 && g.lo < l && l - g.lo <= slack {
                    l = shortest(g.lo, l, 1e15).unwrap_or(l);
                }
                if k + 1 == g.flats.len() && h < g.hi && g.hi - h <= slack {
                    h = shortest(h, g.hi, 1e15).unwrap_or(h);
                }
                (l, h) = (self.up_to_jump(l, false), self.up_to_jump(h, true));
                let mut flat = self.flat_interval(l, h);
                if let Some((x, inclusive)) =
                    self.flat_end(middle(Bounds::new(from, to)), from, self.window[0])
                {
                    (flat.start, flat.start_inclusive) = (x + 0.0, inclusive);
                }
                if let Some((x, inclusive)) =
                    self.flat_end(middle(Bounds::new(from, to)), to, self.window[1])
                {
                    (flat.end, flat.end_inclusive) = (x + 0.0, inclusive);
                }
                flats.push(flat);
            }
            points.extend(g.zeros.iter().filter(|&&x| !inside(x)).map(|&x| (x, true)));
            if g.blurred && g.flats.is_empty() && g.hi - g.lo > step && self.cancels(g) {
                let mut start = self.last_zero(g.lo + (g.hi - g.lo) / 64.0, g.lo);
                let end = self.last_zero(g.hi - (g.hi - g.lo) / 64.0, g.hi);
                for x in self.curve.gaps(start, end) {
                    if x > start {
                        flats.push(self.flat_interval(start, x.next_down()));
                    }
                    start = x.next_up();
                }
                if end > start {
                    flats.push(self.flat_interval(start, end));
                }
            } else if g.settled() {
                // Rounding hides whether the solutions go on beside these.
                let [first, last] = [g.zeros.first(), g.zeros.last()].map(|z| z.copied());
                let lo = g
                    .flats
                    .iter()
                    .map(|f| f[0])
                    .chain(first)
                    .fold(g.hi, f64::min);
                let hi = g
                    .flats
                    .iter()
                    .map(|f| f[1])
                    .chain(last)
                    .fold(g.lo, f64::max);
                doubt |= g.blurred && (lo - g.lo).max(g.hi - hi) > hidden;
            } else if g.blurred {
                // Rounding may hide the curve over a visible part of the window. Then
                // a coordinate needs proof of a crossing or a turning point.
                let wide = g.hi - g.lo > if g.unsettled { hidden } else { step };
                doubt |= wide;
                if gaps.iter().any(|&gap| self.leads_to(gap, g)) {
                    points.extend(self.round_zero(g).map(|x| (x, false)));
                    continue;
                }
                let choices = if wide || g.unsettled {
                    let left = i.checked_sub(1).map_or(self.window[0], |k| groups[k].hi);
                    let right = groups.get(i + 1).map_or(self.window[1], |next| next.lo);
                    self.proven_within(g, left, right)
                } else {
                    None
                };
                if choices.is_some() || !wide {
                    let chosen = self.choose(g, self.touching(g, choices));
                    // A solution that no number shows, as sqrt(mod(x-0.9, 2.8)) has at -7.5.
                    let hidden = chosen.is_none() && self.curve.restarts_at_zero(g.lo, g.hi);
                    if hidden {
                        unseen.push([g.lo - slack, g.hi + slack]);
                    }
                    doubt |= chosen.is_none()
                        && !hidden
                        && !self.beside_gap(g)
                        && !self.stays_away(g)
                        && ![g.lo, g.hi]
                            .into_iter()
                            .any(|x| self.only_tends(x, &self.curve.bounds(x, x)));
                    points.extend(chosen.filter(|&x| self.vanishes(x, g)).map(|x| (x, false)));
                }
            } else if let Some(x) = g.crossing {
                points.push((x, true));
            }
        }
        // A number at the top of a jump is not a solution, however close the jump is.
        points = points
            .into_iter()
            .filter_map(|(x, proven)| match self.at_the_start(x) {
                Some(moved) => Some((moved, proven && moved == x)),
                None => {
                    unseen.push([x - slack, x + slack]);
                    None
                }
            })
            .collect();
        // Rounding can split a stretch close to its end.
        flats.sort_by(|p: &DomainInterval, q| p.start.total_cmp(&q.start));
        let speck = 1e-2 * slack;
        flats.dedup_by(|next, last| {
            // A few numbers cut off at a jump that rounding blurs belong to the stretch.
            if next.start - last.end <= speck {
                if next.end - next.start <= speck {
                    return true;
                } else if last.end - last.start <= speck {
                    *last = *next;
                    return true;
                }
            }
            let meet = next.start < last.end
                || (next.start == last.end && (next.start_inclusive || last.end_inclusive));
            if meet && next.end == last.end {
                last.end_inclusive |= next.end_inclusive;
            } else if meet && next.end > last.end {
                (last.end, last.end_inclusive) = (next.end, next.end_inclusive);
            }
            if meet && next.start == last.start {
                last.start_inclusive |= next.start_inclusive;
            }
            meet
        });
        // Rounding can leave a few solutions just outside the end of an interval.
        points.retain(|(x, _)| {
            let near = 4.0 * f64::EPSILON * x.abs();
            !flats.iter().any(|f| {
                (*x >= f.start - near && *x <= f.end + near)
                    || (*x < f.start && self.one_jump(*x, f.start))
                    || (*x > f.end && self.one_jump(f.end, *x))
            })
        });
        // Rounding can show one solution twice, a few numbers apart. Two that are proven
        // stay, except where the domain ends on zero.
        points.sort_by(|p: &(f64, bool), q| p.0.total_cmp(&q.0));
        points.dedup_by(|(y, y_proven), (x, x_proven)| {
            let near = *y - *x <= 32.0 * f64::EPSILON * y.abs().max(x.abs());
            let whole = || self.curve.bounds(x.next_down(), y.next_up());
            let same =
                near && (!(*x_proven && *y_proven) || whole().closes()) || self.one_jump(*x, *y);
            let ranks = |proven: bool, q: f64| (proven, residual(q), digits(q));
            if same && ranks(*y_proven, *x) > ranks(*x_proven, *y) {
                *x = *y;
            }
            *x_proven |= same && *y_proven;
            same
        });
        let mut points: Vec<f64> = points.into_iter().map(|(x, _)| x).collect();
        // The numbers next to zero are the same solution as zero itself.
        if points.contains(&0.0) {
            points.retain(|&x| x == 0.0 || x.abs() > 1e-320);
        }
        doubt |= unseen
            .iter()
            .any(|&[lo, hi]| !points.iter().any(|x| (lo..=hi).contains(x)));
        self.doubt |= doubt;
        let usable = points.len();
        points.retain(|&x| self.curve.f.eval(x).is_finite());
        self.doubt |= points.len() < usable;
        (points, flats)
    }

    /// The number itself, or the closest one on that side of a jump beside it where the
    /// curve starts at zero. 1.4 lies beside the root of mod(x-0.5, 0.3), but rounding puts
    /// it at the end of the period before, almost 0.3 high. `None` if the window holds no
    /// such number.
    fn at_the_start(&self, x: f64) -> Option<f64> {
        let size = |x: f64| self.curve.value(x).abs();
        let beside = self.curve.bounds(x.next_down(), x.next_up());
        if size(x) == 0.0 || beside.continuous || beside.pole || beside.attained == 0 {
            return Some(x);
        }
        let side = f64::from(beside.attained);
        let spacing = x.abs().next_up() - x.abs();
        let limit = SAMPLED * (self.window[1] - self.window[0]);
        // Go along the branch that starts here until rounding hides neither the jump nor
        // the sign. The curve is closer to zero before that than there.
        let mut away = 4.0 * spacing;
        let clear = loop {
            let clear = x + away * side;
            let at = self.curve.bounds(clear, clear);
            // A number still before the jump has the start of its own period far behind.
            let past = at.edges[0].magnitude() <= 2.0 * away;
            if past && at.smooth() && at.excludes_zero() {
                break clear;
            } else if away > limit {
                return None;
            }
            away *= 4.0;
        };
        let most = size(clear);
        let starts = |x: f64| size(x) <= most;
        let found = if starts(x) {
            x
        } else {
            self.turn(clear, x, starts)[0]
        };
        (self.window[0]..=self.window[1])
            .contains(&found)
            .then_some(found)
    }

    /// Does rounding hide a single jump all the way from `x` to `y`?
    fn one_jump(&self, x: f64, y: f64) -> bool {
        let hides = |x: f64| {
            let at = self.curve.bounds(x, x);
            !at.excludes_zero() && !at.pole
        };
        let tiny = 1e-12 * (self.window[1] - self.window[0]);
        if y - x > tiny || !hides(x) || !hides(y) {
            return false;
        }
        let restarts = |x: f64| self.curve.restarts_at_zero(x, x);
        let starts = |x: f64| self.curve.bounds(x, x).edges[0].magnitude() <= tiny;
        if self.curve.bounds(x, y).continuous {
            // The jump lies right before one of them.
            hides(between(x, y)) && (starts(x) || starts(y))
        } else {
            hides(between(x, y)) || (restarts(x) && restarts(y))
        }
    }

    /// First coordinate with a proven sign beyond one end of a blurred stretch,
    /// looking ever farther, and that sign.
    fn beyond(&self, from: f64, width: f64, limit: f64) -> (f64, i8) {
        let mut d = width.max(4.0 * f64::EPSILON * from.abs());
        for _ in 0..24 {
            let x = if limit > from { from + d } else { from - d };
            if (x - limit) * (limit - from) >= 0.0 {
                break;
            }
            let s = self.curve.bounds(x, x).sign();
            if s != 0 {
                return (x, s);
            }
            d *= 2.0;
        }
        (from, 0)
    }

    /// Near a repeated root the rounded values clear zero here and there, which
    /// splits one answer into several groups. Within such a chain keep the groups
    /// where the proven sign changes. Without one, treat the chain as one stretch.
    fn join_chains(&self, groups: Vec<Group>) -> Vec<Group> {
        let residual = |x: f64| self.curve.value(x).abs();
        let mut chains: Vec<Vec<Group>> = Vec::new();
        for g in groups {
            match chains.last_mut() {
                Some(chain) if chain.last().is_some_and(|p| self.linked(p, &g)) => chain.push(g),
                _ => chains.push(vec![g]),
            }
        }
        let ends: Vec<[f64; 2]> = chains
            .iter()
            .map(|c| [c[0].range()[0], c[c.len() - 1].range()[1]])
            .collect();
        let mut out = Vec::new();
        for (i, chain) in chains.into_iter().enumerate() {
            if chain.len() == 1 {
                out.extend(chain);
                continue;
            }
            let [first, last] = ends[i];
            let left = i.checked_sub(1).map_or(self.window[0], |k| ends[k][1]);
            let right = ends.get(i + 1).map_or(self.window[1], |next| next[0]);
            let mut signs = vec![self.beyond(first, last - first, left).1];
            let mut parts: Vec<Group> = Vec::new();
            for g in chain {
                if let Some(p) = parts.last_mut() {
                    let mid = p.range()[1] + (g.range()[0] - p.range()[1]) * 0.5;
                    match self.curve.bounds(mid, mid).sign() {
                        // An undecided gap separates nothing.
                        0 => {
                            p.absorb(g, residual);
                            continue;
                        }
                        s => signs.push(s),
                    }
                }
                parts.push(g);
            }
            signs.push(self.beyond(last, last - first, right).1);
            let keep: Vec<bool> = parts
                .iter()
                .zip(signs.windows(2))
                .map(|(g, s)| g.settled() || s[0] * s[1] < 0)
                .collect();
            if keep.contains(&true) {
                let kept = parts.into_iter().zip(keep);
                out.extend(kept.filter_map(|(g, k)| k.then_some(g)));
            } else {
                out.extend(parts.into_iter().reduce(|mut a, b| {
                    a.absorb(b, residual);
                    a
                }));
            }
        }
        out
    }

    /// Does the curve stay at rounding level between two groups?
    fn linked(&self, p: &Group, q: &Group) -> bool {
        if !(p.blurred && (q.blurred || q.crossing.is_some()) || q.blurred && p.crossing.is_some())
        {
            return false;
        }
        let (lo, hi) = (p.range()[1], q.range()[0]);
        let noise = |at: Enclosure| at.value.width();
        // A few numbers apart, one of them can happen to be evaluated without rounding.
        let whole = self.curve.bounds(lo, hi);
        let near = hi - lo <= 4.0 * f64::EPSILON * lo.abs().max(hi.abs());
        let shared = if near && (whole.smooth() || whole.closes()) {
            noise(self.curve.bounds(lo, lo)).max(noise(self.curve.bounds(hi, hi)))
        } else {
            0.0
        };
        (1..8).all(|i| {
            let x = lo + (hi - lo) * f64::from(i) / 8.0;
            let (v, at) = (self.curve.value(x), self.curve.bounds(x, x));
            let level = 8.0 * noise(at).max(shared);
            // Rounding can hide a value. A place clearly outside the domain separates.
            level.is_finite() && (v.abs() <= level || (v.is_nan() && at.closes()))
        })
    }

    fn slope(&self, x: f64) -> Bounds {
        self.curve.bounds(x, x).slope
    }

    /// Where the slope changes sign: a maximum or minimum that touches zero.
    fn turning_point(&self, mut lo: f64, mut hi: f64) -> f64 {
        let left = middle(self.slope(lo)) > 0.0;
        loop {
            let mid = between(lo, hi);
            if mid <= lo || mid >= hi {
                break;
            }
            let s = middle(self.slope(mid));
            if s == 0.0 {
                return mid;
            } else if (s > 0.0) == left {
                lo = mid;
            } else {
                hi = mid;
            }
        }
        lo
    }

    /// A crossing or turning point that is proven to lie in a wide blurred stretch.
    fn proven_within(&self, g: &Group, left: f64, right: f64) -> Option<f64> {
        if g.proven {
            return g.crossing;
        }
        let width = g.hi - g.lo;
        let ((lo, p), (hi, q)) = (
            self.beyond(g.lo, width, left),
            self.beyond(g.hi, width, right),
        );
        if p * q < 0 {
            return self.bisect(lo, hi, p);
        }
        let (a, b) = (self.slope(g.lo), self.slope(g.hi));
        ((a.hi < 0.0 && b.lo > 0.0) || (a.lo > 0.0 && b.hi < 0.0))
            .then(|| self.turning_point(g.lo, g.hi))
    }

    /// Do the terms of the curve cancel out over this whole stretch, as in x/x-1?
    /// Every sampled value is exactly zero, and no slope says that this is rounding.
    fn cancels(&self, g: &Group) -> bool {
        (1..64).all(|i| {
            let x = g.lo + (g.hi - g.lo) * (f64::from(i) / 64.0);
            let at = self.curve.bounds(x, x);
            g.holes.contains(&x)
                || (self.curve.value(x) == 0.0
                    && !at.excludes_zero()
                    && (at.slope.is_zero() || (at.slope.lo < 0.0 && at.slope.hi > 0.0)))
        })
    }

    /// Move the end of a flat stretch over the last few zeros before a jump, where
    /// the bounds cannot tell any more on which side a number lies.
    fn up_to_jump(&self, end: f64, up: bool) -> f64 {
        let step = |x: f64| if up { x.next_up() } else { x.next_down() };
        let mut x = end;
        for _ in 0..8 {
            let next = step(x);
            if next < self.window[0] || next > self.window[1] {
                break;
            } else if self.curve.value(next) != 0.0 {
                let jump = !self.curve.bounds(x.min(next), x.max(next)).continuous;
                return if jump { x } else { end };
            }
            x = next;
        }
        end
    }

    /// Narrow the end of a stretch of zeros, from a zero inside toward `end`.
    fn last_zero(&self, mut inside: f64, mut end: f64) -> f64 {
        let zero = |x: f64| self.curve.value(x) == 0.0;
        if zero(end) {
            return end;
        }
        loop {
            let mid = inside + (end - inside) * 0.5;
            if mid == inside || mid == end {
                return inside;
            } else if zero(mid) {
                inside = mid;
            } else {
                end = mid;
            }
        }
    }

    /// Coordinates worth trying in a blurred stretch, with one that is proven to lie
    /// there. The first list is in order of trust, the second is told apart by residual.
    fn touching(&self, g: &Group, proven: Option<f64>) -> [Vec<f64>; 2] {
        let within = |x: &f64| (g.lo..=g.hi).contains(x);
        let width = g.hi - g.lo;
        // The stretch may begin right at a jump to zero. ln(1+mod(x-2.9,3.7)^2) stays at
        // rounding level for a while after 6.6, where its solution lies.
        let pad = 4.0 * f64::EPSILON * self.window[0].abs().max(self.window[1].abs());
        let jump = [(g.lo - pad, g.lo), (g.hi, g.hi + pad)]
            .into_iter()
            .zip([g.lo, g.hi])
            .find(|&((l, h), _)| self.curve.restarts_at_zero(l, h))
            .and_then(|(_, x)| self.at_the_start(x))
            .filter(|&x| !self.curve.bounds(x, x).excludes_zero());
        // A number with a few decimals is hardly ever this close by chance.
        let mut trusted: Vec<f64> = (width <= 1e-3 * (self.window[1] - self.window[0]))
            .then_some(0.0)
            .into_iter()
            .chain(shortest(g.lo, g.hi, 1e-3 / width))
            .filter(within)
            .collect();
        if let Some(x) = jump.filter(|_| width > 64.0 * f64::EPSILON * g.lo.abs().max(g.hi.abs())) {
            trusted.insert(0, x);
        }
        if proven.is_some() {
            trusted.extend(proven);
            return [trusted, Vec::new()];
        }
        let mut others: Vec<f64> = self.window.into_iter().filter(within).collect();
        let (a, b) = (self.slope(g.lo), self.slope(g.hi));
        if a.is_finite() && b.is_finite() && middle(a) * middle(b) < 0.0 {
            trusted.push(self.turning_point(g.lo, g.hi));
        } else {
            let (p, q) = (self.sign(g.lo), self.sign(g.hi));
            if p * q < 0 {
                others.extend(self.bisect(g.lo, g.hi, p));
            }
        }
        others.extend(g.crossing);
        others.extend([between(g.lo, g.hi), g.lo, g.hi]);
        [trusted, others]
    }

    /// Does the curve keep its size, or grow, toward a division by nearly zero in this
    /// group from both sides? Then it is a pole or a gap that rounding left undecided.
    fn stays_away(&self, g: &Group) -> bool {
        let pad = (g.hi - g.lo).max(4.0 * f64::EPSILON * g.hi.abs());
        self.curve.bounds(g.lo - pad, g.hi + pad).pole
            && [(g.lo, -pad), (g.hi, pad)].into_iter().all(|(end, pad)| {
                let (near, far) = (end + 16.0 * pad, end + 4096.0 * pad);
                if far < self.window[0] || far > self.window[1] {
                    return true;
                }
                let (p, q) = (self.curve.value(near).abs(), self.curve.value(far).abs());
                p >= 0.75 * q && self.curve.bounds(far, far).excludes_zero()
            })
    }

    /// Is a number without a value a gap in the curve? Where the domain ends on a value,
    /// rounding alone leaves such numbers.
    fn is_gap(&self, x: f64) -> bool {
        !self.curve.bounds(x.next_down(), x.next_up()).closes()
    }

    /// Does rounding hide the curve all the way from a gap to this group? Then the curve
    /// may only tend to zero at the gap, as ln(1+x)/x-1 does at 0.
    fn leads_to(&self, gap: f64, g: &Group) -> bool {
        let end = if g.hi < gap { g.hi } else { g.lo };
        let step = end - gap;
        (g.hi < gap || g.lo > gap)
            && (1..=8).all(|i| {
                let x = gap + step * libm::pow(0.5, f64::from(i));
                self.curve.bounds(x, x).sign() == 0
            })
    }

    /// The curve only approaches zero toward a coordinate where it has no value.
    fn beside_gap(&self, g: &Group) -> bool {
        g.holes
            .iter()
            .any(|&x| x > g.lo && x < g.hi && self.is_gap(x))
            || self.curve.bounds(g.lo.next_down(), g.hi.next_up()).pole
    }

    /// The first trusted coordinate, or else the one with the smallest residual, if
    /// the group holds one that counts.
    fn choose(&self, g: &Group, [trusted, others]: [Vec<f64>; 2]) -> Option<f64> {
        let counts = |x: &f64| self.counts(*x);
        if self.beside_gap(g) {
            return self.round_zero(g);
        }
        let residual = |x: &f64| self.curve.value(*x).abs();
        // Under a square root, rounding can leave a number without a value.
        let nearest = |x: f64| {
            let (mut l, mut h) = (x, x);
            (0..64).find_map(|_| {
                (l, h) = (l.next_down(), h.next_up());
                [l, h]
                    .into_iter()
                    .find(|x| (g.lo..=g.hi).contains(x) && counts(x))
            })
        };
        let first = trusted.first().copied();
        // Of the numbers around a hidden jump, take one on the side that starts at zero.
        let whole = self.curve.bounds(g.lo, g.hi);
        let low = |x: &f64| residual(x) <= 1e-3 * whole.value.magnitude();
        if whole.attained != 0 && !whole.continuous {
            let near = |x: f64| {
                let (mut l, mut h) = (x, x);
                (0..64).find_map(|_| {
                    (l, h) = (l.next_down(), h.next_up());
                    let within = |x: &f64| (g.lo..=g.hi).contains(x);
                    [l, h]
                        .into_iter()
                        .find(|x| within(x) && low(x) && counts(x))
                })
            };
            let start = first.unwrap_or(between(g.lo, g.hi));
            let start = Some(start).filter(|x| low(x) && counts(x));
            let found = start.or_else(|| near(first.unwrap_or(between(g.lo, g.hi))));
            if found.is_some() {
                return found;
            }
        }
        trusted
            .into_iter()
            .find(counts)
            .or_else(|| first.and_then(nearest))
            .or_else(|| {
                others
                    .into_iter()
                    .filter(counts)
                    .min_by(|p, q| residual(p).total_cmp(&residual(q)))
            })
            .or_else(|| nearest(between(g.lo, g.hi)))
            .or_else(|| {
                // The curve ends on zero here, but no number with a value shows it.
                let hidden = |x: &f64| {
                    !self.curve.value(*x).is_finite() && self.curve.bounds(*x, *x).closes()
                };
                let x = [g.lo, g.hi].into_iter().find(hidden)?;
                self.nearest_value(x, x)
            })
    }

    /// Beside a gap a round number can still have the value zero itself, as 0 has in
    /// x^x-1.
    fn round_zero(&self, g: &Group) -> Option<f64> {
        let [trusted, _] = self.touching(g, None);
        let x = trusted.first().copied()?;
        (self.curve.value(x) == 0.0 && self.counts(x)).then_some(x)
    }

    /// Next to a division by nearly zero, one rounded quotient can be zero while
    /// the curve tends to something else. A solution must also be approached.
    fn vanishes(&self, x: f64, g: &Group) -> bool {
        let spacing = x.abs().next_up() - x.abs();
        let pad = (g.hi - g.lo).max(4.0 * spacing);
        // Numbers next to zero carry few digits, so look at zero itself with them.
        let toward = |x: f64| if x.abs() < 1e-290 { 0.0 } else { x };
        let (lo, hi) = (g.lo.min(toward(g.lo)), g.hi.max(toward(g.hi)));
        if !self.curve.bounds(lo - pad, hi + pad).pole {
            return true;
        }
        let here = self.curve.value(x).abs();
        [-4.0, 4.0].iter().any(|near| {
            let (p, q) = (x + near * pad, x + near * pad * 256.0);
            if q < self.window[0] || q > self.window[1] || self.curve.bounds(q, q).sign() == 0 {
                return false;
            }
            let (p, q) = (self.curve.value(p).abs(), self.curve.value(q).abs());
            q.is_finite() && p <= 0.9 * q && here <= 0.5 * q
        })
    }

    /// Is `x` a solution within a flat stretch (1), proven not to be one (-1), or lost in
    /// rounding (0)?
    fn standing(&self, x: f64) -> i8 {
        let (v, at) = (self.curve.value(x), self.curve.bounds(x, x));
        let flat = at.smooth() && at.slope.is_zero();
        if at.vanishes() || (flat && acceptable(v, &at)) {
            1
        } else if !at.excludes_zero() {
            0
        } else if self.curve.vanishes_as_typed(x) {
            // Beside the end of the stretch, stored decimals leave a trace as well.
            i8::from(flat)
        } else {
            -1
        }
    }

    /// Bisect to two neighbouring numbers, the first of which is still `inside`.
    fn turn(&self, mut inside: f64, mut outside: f64, test: impl Fn(f64) -> bool) -> [f64; 2] {
        loop {
            let mid = between(inside.min(outside), inside.max(outside));
            if mid == inside || mid == outside {
                return [inside, outside];
            } else if test(mid) {
                inside = mid;
            } else {
                outside = mid;
            }
        }
    }

    /// Where a flat stretch of solutions around `start` ends, going on from `from` toward
    /// `limit`, and whether that end is a solution. `None` when nothing is proven there.
    ///
    /// Between the last proven solution and the first number proven to be none, rounding
    /// hides the jump. It mostly lies at a round number, as floor((x+0.5)/0.5) jumps at 0.
    fn flat_end(&self, start: f64, from: f64, limit: f64) -> Option<(f64, bool)> {
        if self.curve.spent() {
            return None;
        }
        // The last numbers of the stretch can be rounded out of the domain.
        let (mut last, mut hidden) = (from, false);
        if self.standing(from) != 1 {
            if self.standing(start) != 1 {
                return None;
            }
            hidden = true;
            last = self.turn(start, from, |x| self.standing(x) == 1)[0];
        } else if from == limit {
            return Some((from, true));
        }
        let toward = if limit > from { 1.0 } else { -1.0 };
        let farthest = 1e-12 * (self.window[1] - self.window[0]);
        let mut away = from.abs().next_up() - from.abs();
        let mut growth = 1i32;
        let beyond = loop {
            let x = from + toward * away;
            let x = if toward > 0.0 {
                x.min(limit)
            } else {
                x.max(limit)
            };
            match self.standing(x) {
                1 if !hidden => last = x,
                0 => hidden = true,
                // A solution behind numbers that rounding hides belongs to another stretch.
                _ => break x,
            }
            if x == limit {
                return (!hidden).then_some((x, true));
            } else if away > farthest {
                return None;
            }
            // Next to zero the numbers lie very close together.
            away *= libm::exp2(f64::from(growth));
            growth = (growth + growth / 4 + i32::from(away < 1e-20)).min(64);
        };
        let [inner, _] = self.turn(last, beyond, |x| self.standing(x) == 1);
        let outer = if self.standing(beyond) == 1 {
            beyond
        } else {
            self.turn(beyond, inner, |x| self.standing(x) == -1)[0]
        };
        let (lo, hi) = (inner.min(outer), inner.max(outer));
        let whole = self.curve.bounds(lo, hi);
        // The zeros of a curve without jumps or poles include their last one.
        let closed = whole.continuous && !whole.pole;
        let neighbour = |x: f64| x == lo.next_up() || x == lo;
        let solves = |x: f64| self.standing(x) == 1 || self.curve.value(x) == 0.0;
        if !neighbour(hi) {
            if let Some(x) = shortest(lo, hi, 1e-3 / (hi - lo)) {
                let (at, v) = (self.curve.bounds(x, x), self.curve.value(x));
                if solves(x) || acceptable(v, &at) || self.curve.vanishes_as_typed(x) {
                    return Some((x, true));
                } else if !closed {
                    return Some((x, false));
                }
            }
        }
        // Show the last solution or the next number, whichever is the shorter decimal, so
        // floor(x) = 0 reads [0, 1).
        let [inner, outer] = self.turn(inner, outer, solves);
        // The quotient 1/x overflows shortly before its pole at 0. Show the pole.
        if inner.abs() < 1e-300 && inner * toward < 0.0 && !solves(0.0) {
            return Some((0.0, false));
        }
        Some(if closed || digits(inner) <= digits(outer) {
            (inner, true)
        } else {
            (outer, false)
        })
    }

    /// The ends of a stretch of zeros that rounding does not prove, as in x/x-1.
    fn flat_interval(&self, lo: f64, hi: f64) -> DomainInterval {
        let end = |x: f64, outside: f64, limit: f64| {
            let smooth = || self.curve.bounds(x.min(outside), x.max(outside)).continuous;
            if x == limit || digits(x) <= digits(outside) || smooth() {
                (x, true)
            } else {
                (outside, false)
            }
        };
        let [first, last] = self.window;
        let (start, start_inclusive) = end(lo, lo.next_down(), first);
        let (stop, end_inclusive) = end(hi, hi.next_up(), last);
        DomainInterval {
            start: start + 0.0,
            end: stop + 0.0,
            start_inclusive,
            end_inclusive,
        }
    }
}
