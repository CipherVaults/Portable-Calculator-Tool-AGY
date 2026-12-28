//! Bounds for a compiled expression, and for its slope, over a whole stretch of x.
//!
//! One sampled value says nothing about its neighbours and may itself be a
//! rounding artefact. These bounds cover every x in the stretch and carry the
//! rounding of each step. A stretch whose bounds exclude zero cannot hold a
//! solution. Constants are the binary64 numbers the program stores, so the
//! bounds describe the curve that is plotted. This is a working tool of the root
//! search, not an interval arithmetic service: elementary functions are padded
//! by several units in the last place on top of `libm`. A result too large for
//! binary64 is infinite here as it is in the program, so 0*exp(x) has no value where
//! exp(x) overflows.
use crate::compiler::{eval_cos, eval_sin};
use crate::{AngleUnit, CompiledProgram, OpCode};
use core::f64::consts::{FRAC_PI_2, LN_10, LN_2, PI};

/// Largest magnitude below which every integer is a binary64 number.
const EXACT: f64 = 9_007_199_254_740_992.0;
/// Padding, in units of 2^-52, for one elementary function.
const PAD: f64 = 4.0;

#[derive(Clone, Copy, Debug, PartialEq)]
pub(super) struct Bounds {
    pub lo: f64,
    pub hi: f64,
}

const ZERO: Bounds = Bounds { lo: 0.0, hi: 0.0 };
const ONE: Bounds = Bounds { lo: 1.0, hi: 1.0 };
const ANY: Bounds = Bounds {
    lo: f64::NEG_INFINITY,
    hi: f64::INFINITY,
};

fn is_integer(v: f64) -> bool {
    v.abs() < EXACT && libm::trunc(v) == v
}

/// Scaling by a power of two only moves the exponent, unless the result underflows.
fn only_scales(by: f64, result: f64) -> bool {
    by.to_bits() << 12 == 0 && by.is_normal() && result.is_normal()
}

/// Rounded sum moved down unless the addition was exact.
fn sum_down(a: f64, b: f64) -> f64 {
    let s = a + b;
    if s.is_nan() || a == f64::NEG_INFINITY || b == f64::NEG_INFINITY {
        return f64::NEG_INFINITY;
    } else if s == f64::INFINITY {
        return s;
    }
    let t = s - a;
    if (a - (s - t)) + (b - t) == 0.0 {
        s
    } else {
        s.next_down()
    }
}

impl Bounds {
    pub fn new(lo: f64, hi: f64) -> Self {
        Self { lo, hi }
    }
    fn point(v: f64) -> Self {
        Self::new(v, v)
    }
    pub fn contains_zero(self) -> bool {
        self.lo <= 0.0 && self.hi >= 0.0
    }
    pub fn magnitude(self) -> f64 {
        self.lo.abs().max(self.hi.abs())
    }
    pub fn width(self) -> f64 {
        self.hi - self.lo
    }
    pub fn is_zero(self) -> bool {
        self.lo == 0.0 && self.hi == 0.0
    }
    pub fn is_finite(self) -> bool {
        self.lo.is_finite() && self.hi.is_finite()
    }
    /// Is every value here too large for binary64?
    fn overflows(self) -> bool {
        self.lo == f64::INFINITY || self.hi == f64::NEG_INFINITY
    }
    fn hull(self, o: Self) -> Self {
        Self::new(self.lo.min(o.lo), self.hi.max(o.hi))
    }
    pub fn intersect(self, o: Self) -> Self {
        let both = Self::new(self.lo.max(o.lo), self.hi.min(o.hi));
        if both.lo <= both.hi {
            both
        } else {
            self
        }
    }
    fn neg(self) -> Self {
        Self::new(-self.hi, -self.lo)
    }
    pub fn add(self, o: Self) -> Self {
        Self::new(sum_down(self.lo, o.lo), -sum_down(-self.hi, -o.hi))
    }
    pub fn sub(self, o: Self) -> Self {
        self.add(o.neg())
    }
    /// Combine the four corners. `exact` tells whether one corner needs no padding.
    fn corners(self, o: Self, value: impl Fn(f64, f64) -> (f64, bool)) -> Self {
        let mut out = Self::new(f64::INFINITY, f64::NEG_INFINITY);
        let (mut below, mut above) = (false, false);
        for a in [self.lo, self.hi] {
            for b in [o.lo, o.hi] {
                let (v, exact) = value(a, b);
                below |= v < 0.0 || ((a < 0.0) != (b < 0.0) && a != 0.0 && b != 0.0);
                above |= v > 0.0 || ((a < 0.0) == (b < 0.0) && a != 0.0 && b != 0.0);
                out.lo = out.lo.min(if exact { v } else { v.next_down() });
                out.hi = out.hi.max(if exact { v } else { v.next_up() });
            }
        }
        // Rounding outward must not carry a one-signed result past zero.
        if !below {
            out.lo = out.lo.max(0.0);
        }
        if !above {
            out.hi = out.hi.min(0.0);
        }
        out
    }
    pub fn mul(self, o: Self) -> Self {
        self.corners(o, |a, b| {
            if a == 0.0 || b == 0.0 {
                return (0.0, true);
            }
            let p = a * b;
            let exact = a.abs() == 1.0
                || b.abs() == 1.0
                || only_scales(a, p)
                || only_scales(b, p)
                || p.is_infinite()
                || is_integer(p) && is_integer(a) && is_integer(b);
            (p, exact)
        })
    }
    /// Divide by a stretch that does not cross zero. An end at zero stands for
    /// the one-sided limit.
    fn div_one_signed(self, o: Self) -> Self {
        let (n, d) = if o.hi <= 0.0 {
            (self.neg(), o.neg())
        } else {
            (self, o)
        };
        n.corners(d, |a, b| {
            if a == 0.0 || b == f64::INFINITY {
                (0.0, a == 0.0)
            } else if b == 0.0 {
                (a.signum() * f64::INFINITY, true)
            } else {
                let q = a / b;
                (
                    q,
                    b == 1.0
                        || only_scales(b, q)
                        || q.is_infinite()
                        || is_integer(q) && is_integer(a) && is_integer(b) && q * b == a,
                )
            }
        })
    }
    pub fn div(self, o: Self) -> Self {
        if o.lo < 0.0 && o.hi > 0.0 || o.is_zero() {
            ANY
        } else {
            self.div_one_signed(o)
        }
    }
    /// Pad by `units` last places and an absolute amount.
    fn pad(self, units: f64, absolute: f64) -> Self {
        let w = |v: f64| {
            if v.is_finite() {
                v.abs() * (units * f64::EPSILON) + absolute
            } else {
                0.0
            }
        };
        Self::new(
            (self.lo - w(self.lo)).next_down(),
            (self.hi + w(self.hi)).next_up(),
        )
    }
    fn clamp(self, lo: f64, hi: f64) -> Self {
        Self::new(self.lo.max(lo).min(hi), self.hi.min(hi).max(lo))
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub(super) enum Defined {
    Nowhere,
    Partly,
    Everywhere,
}
use Defined::{Everywhere, Nowhere, Partly};

#[derive(Clone, Copy, Debug)]
pub(super) struct Enclosure {
    pub value: Bounds,
    pub slope: Bounds,
    pub defined: Defined,
    /// Free of jumps and poles wherever it is defined.
    pub continuous: bool,
    /// The curve may leave its domain toward a coordinate where it has no value: a
    /// division by something that may vanish, or a logarithm reaching zero.
    pub pole: bool,
    /// The side of every jump that its own value belongs to: 1 for the right, as for
    /// floor(x), -1 for the left, 0 when that is unknown.
    pub attained: i8,
    /// How far away along x the nearest jump lies whose value belongs to this branch,
    /// and the nearest one that this branch only tends to.
    pub edges: [Bounds; 2],
    /// The true value is never zero, even if it underflows to zero here.
    nonzero: bool,
}

impl Enclosure {
    fn exact(v: Bounds) -> Self {
        Self {
            value: v,
            slope: ZERO,
            defined: Everywhere,
            continuous: true,
            pole: false,
            attained: 0,
            edges: NO_EDGES,
            nonzero: false,
        }
    }
    pub fn excludes_zero(&self) -> bool {
        self.nonzero || !self.value.contains_zero() || self.defined == Nowhere
    }
    /// Is the curve zero wherever it was looked at, with a value everywhere?
    pub fn vanishes(&self) -> bool {
        self.value.is_zero() && self.defined == Everywhere
    }
    /// Sign shared by the whole stretch, or 0 when it cannot be settled.
    pub fn sign(&self) -> i8 {
        if self.defined != Everywhere || !self.excludes_zero() {
            0
        } else if self.value.lo >= 0.0 {
            1
        } else if self.value.hi <= 0.0 {
            -1
        } else {
            0
        }
    }
    /// Value that the branch through this point has, or tends to, at one of its jumps,
    /// if that jump is within `reach`.
    pub fn at_edge(&self, which: usize, reach: f64) -> Option<Bounds> {
        let away = self.edges[which];
        (away.magnitude() <= reach && self.slope.is_finite())
            .then(|| self.value.add(self.slope.mul(away)))
    }
    pub fn smooth(&self) -> bool {
        self.defined == Everywhere && self.continuous
    }
    /// Mean value theorem: a smooth curve strays from its value at the center by no
    /// more than its slope allows.
    pub fn narrow(&mut self, center: &Enclosure, stretch: Bounds, at: Bounds) {
        if self.smooth()
            && self.slope.is_finite()
            && center.value.is_finite()
            && self.value.lo < self.value.hi
        {
            let line = center.value.add(self.slope.mul(stretch.sub(at)));
            self.value = self.value.intersect(line);
        }
    }
    /// Does the domain end here with the curve still having a finite limit?
    pub fn closes(&self) -> bool {
        self.defined == Partly && self.continuous && !self.pole
    }
    fn with(self, value: Bounds, slope: Bounds, nonzero: bool) -> Self {
        Self {
            value,
            slope: if self.slope.is_zero() { ZERO } else { slope },
            nonzero,
            ..self
        }
    }
    /// Restrict the argument of a function to its domain.
    fn within(mut self, lo: f64, hi: f64, open_lo: bool) -> Self {
        let v = self.value;
        let below = v.hi < lo || (open_lo && v.hi <= lo && !self.nonzero);
        if below || v.lo > hi {
            self.defined = Nowhere;
        } else if v.lo < lo || v.hi > hi || (open_lo && v.lo <= lo && !self.nonzero) {
            self.defined = self.defined.min(Partly);
        }
        self.value = v.clamp(lo, hi);
        self
    }
}

const NO_EDGES: [Bounds; 2] = [Bounds {
    lo: f64::INFINITY,
    hi: f64::INFINITY,
}; 2];

fn nearer(a: Bounds, b: Bounds) -> Bounds {
    if a.magnitude() <= b.magnitude() {
        a
    } else {
        b
    }
}

/// Distance along x from a point to where the argument `a` reaches `edge`.
fn distance(a: &Enclosure, edge: Bounds) -> Bounds {
    if a.smooth() && a.slope.is_finite() && !a.slope.contains_zero() {
        edge.sub(a.value).div(a.slope)
    } else {
        NO_EDGES[0]
    }
}

/// Two operands, such as 0 and an infinite one in a product, have no result together.
/// That is `possible` somewhere in the stretch, or `certain` all over it.
fn without_value(out: &mut Enclosure, possible: bool, certain: bool) {
    if possible {
        out.defined = out.defined.min(if certain { Nowhere } else { Partly });
        out.continuous = false;
        out.pole = true;
    }
}

/// Join the properties of two operands. The caller sets value and slope.
fn join(a: &Enclosure, b: &Enclosure) -> Enclosure {
    Enclosure {
        value: ANY,
        slope: ANY,
        defined: a.defined.min(b.defined),
        continuous: a.continuous && b.continuous,
        pole: a.pole || b.pole,
        attained: match (a.continuous, b.continuous) {
            (true, _) => b.attained,
            (_, true) => a.attained,
            _ if a.attained == b.attained => a.attained,
            _ => 0,
        },
        edges: [0, 1].map(|i| nearer(a.edges[i], b.edges[i])),
        nonzero: false,
    }
}

/// An increasing elementary function. The value at `fixed` is exact.
fn increasing(v: Bounds, fixed: f64, f: impl Fn(f64) -> f64) -> Bounds {
    let end = |x: f64| {
        let y = Bounds::point(f(x));
        if x == fixed || y.lo.is_infinite() {
            y
        } else {
            y.pad(PAD, 0.0)
        }
    };
    let (lo, hi) = (end(v.lo).lo, end(v.hi).hi);
    // Padding never crosses the exact point.
    let at = f(fixed);
    Bounds::new(
        if v.lo >= fixed { lo.max(at) } else { lo },
        if v.hi <= fixed { hi.min(at) } else { hi },
    )
}

fn quarter_turn(unit: AngleUnit) -> f64 {
    match unit {
        AngleUnit::Rad => FRAC_PI_2,
        AngleUnit::Deg => 90.0,
        AngleUnit::Grad => 100.0,
    }
}
/// Radians per unit of the selected angle.
fn turn_scale(unit: AngleUnit) -> Bounds {
    match unit {
        AngleUnit::Rad => ONE,
        AngleUnit::Deg => Bounds::point(PI / 180.0).pad(2.0, 0.0),
        AngleUnit::Grad => Bounds::point(PI / 200.0).pad(2.0, 0.0),
    }
}

/// Whole quarter turns that may lie in `v`, or `None` when there are too many.
fn quarters(v: Bounds, unit: AngleUnit) -> Option<core::ops::RangeInclusive<i64>> {
    let q = quarter_turn(unit);
    let (lo, hi) = (v.lo / q, v.hi / q);
    if !(hi - lo < 4.0 && lo.abs().max(hi.abs()) < 1e9) {
        return None;
    }
    let margin = 1e-9 + 1e-15 * lo.abs().max(hi.abs());
    Some(libm::ceil(lo - margin) as i64..=libm::floor(hi + margin) as i64)
}

/// Sine for `phase` 1 and cosine for `phase` 0: a peak lies on each quarter
/// turn congruent to `phase` modulo 4, a trough two quarters later.
fn wave(v: Bounds, unit: AngleUnit, phase: i64) -> Bounds {
    let f = if phase == 1 { eval_sin } else { eval_cos };
    let full = Bounds::new(-1.0, 1.0);
    let end = |x: f64| {
        let y = f(x, unit);
        let whole_turns = || libm::fmod(x, quarter_turn(unit)) == 0.0;
        if x == 0.0 || (unit != AngleUnit::Rad && y == 0.0 && whole_turns()) {
            Bounds::point(y)
        } else if unit == AngleUnit::Rad {
            Bounds::point(y).pad(PAD, 0.0)
        } else {
            Bounds::point(y).pad(PAD, 4e-15)
        }
    };
    if !v.is_finite() {
        return full;
    }
    let mut out = end(v.lo).hull(end(v.hi));
    if v.lo != v.hi {
        let Some(range) = quarters(v, unit) else {
            return full;
        };
        for k in range {
            match (k - phase).rem_euclid(4) {
                0 => out.hi = 1.0,
                2 => out.lo = -1.0,
                _ => {}
            }
        }
    }
    out.clamp(-1.0, 1.0)
}

/// `|x|^y` for nonnegative bases. It is monotone in each argument, so the
/// corners bound it. A power of a positive number that rounds to zero stays above it.
fn power_corners(base: Bounds, exponent: Bounds) -> Bounds {
    if exponent.lo == exponent.hi && [1.0, 2.0, 3.0, 4.0].contains(&exponent.lo) {
        return small_power(base, exponent.lo as u32);
    }
    let mut out = Bounds::new(f64::INFINITY, 0.0);
    for x in [base.lo, base.hi] {
        for y in [exponent.lo, exponent.hi] {
            let end = if x == 0.0 {
                Bounds::point(if y > 0.0 {
                    0.0
                } else if y < 0.0 {
                    f64::INFINITY
                } else {
                    1.0
                })
            } else {
                let v = libm::pow(x, y);
                let whole = y >= 0.0 && is_integer(x) && is_integer(y) && is_integer(v);
                if x == 1.0 || y == 0.0 || v.is_infinite() || x.is_infinite() || whole {
                    Bounds::point(v)
                } else {
                    Bounds::point(v).pad(1.0, 0.0)
                }
            };
            out = Bounds::new(out.lo.min(end.lo.max(0.0)), out.hi.max(end.hi));
        }
    }
    out
}

/// `power_corners` for a small whole exponent, by multiplication.
fn small_power(base: Bounds, n: u32) -> Bounds {
    let end = |x: f64, step: fn(f64) -> f64| {
        let mut p = x;
        for _ in 1..n {
            let q = p * x;
            let exact = p == 0.0
                || x == 1.0
                || q.is_infinite()
                || is_integer(p) && is_integer(x) && is_integer(q);
            p = if exact { q } else { step(q) };
        }
        p
    };
    Bounds::new(
        end(base.lo, f64::next_down).max(0.0),
        end(base.hi, f64::next_up),
    )
}

fn magnitude_range(v: Bounds) -> Bounds {
    if v.lo >= 0.0 {
        v
    } else if v.hi <= 0.0 {
        v.neg()
    } else {
        Bounds::new(0.0, v.magnitude())
    }
}

/// Signed power for exponents with a real branch on both sides of zero.
fn signed_power(v: Bounds, exponent: Bounds, odd: bool) -> Bounds {
    if !odd {
        return power_corners(magnitude_range(v), exponent);
    }
    let side = |b: Bounds| power_corners(b, exponent);
    if v.lo >= 0.0 {
        side(v)
    } else if v.hi <= 0.0 {
        side(v.neg()).neg()
    } else if exponent.lo > 0.0 {
        Bounds::new(-side(Bounds::point(-v.lo)).hi, side(Bounds::point(v.hi)).hi)
    } else {
        ANY
    }
}

fn power(op: OpCode, a: &Enclosure, b: &Enclosure) -> Enclosure {
    let (v, e) = (a.value, b.value);
    let nonzero = a.excludes_zero();
    let mut out = join(a, b);
    // A constant such as 0.1*30 is meant, and evaluated, as the whole number 3.
    let near = libm::round(e.lo);
    let e = if b.slope.is_zero()
        && near != 0.0
        && e.lo < e.hi
        && e.lo <= near
        && near <= e.hi
        && e.width() <= 8.0 * f64::EPSILON * near.abs()
    {
        Bounds::point(near)
    } else {
        e
    };
    let whole = b.slope.is_zero() && e.lo == e.hi && is_integer(e.lo);
    if whole && e.lo == 0.0 {
        return Enclosure {
            value: ONE,
            slope: ZERO,
            ..out
        };
    }
    let branch = match op {
        OpCode::OddPower { odd_numerator } => Some(odd_numerator),
        _ if whole => Some(libm::fmod(e.lo, 2.0) != 0.0),
        _ => None,
    };
    if let Some(odd) = branch {
        out.value = signed_power(v, e, odd);
        // The slope e*x^(e-1) has the opposite parity.
        let reduced = if whole {
            Bounds::point(e.lo - 1.0)
        } else {
            e.sub(ONE)
        };
        let lift = if reduced.is_zero() {
            ONE
        } else {
            signed_power(v, reduced, !odd)
        };
        out = Enclosure {
            nonzero,
            ..out.with(out.value, e.mul(lift).mul(a.slope), nonzero)
        };
        if a.slope.is_zero() {
            out.slope = ZERO;
        }
        if e.lo < 0.0 && !nonzero {
            out.defined = out.defined.min(if v.is_zero() { Nowhere } else { Partly });
            out.continuous = false;
            out.pole = true;
        }
        return out;
    }
    let holds_integer = libm::ceil(e.lo) <= libm::floor(e.hi);
    if v.lo < 0.0 && holds_integer {
        // Defined only where a varying exponent happens to be whole.
        let m = power_corners(magnitude_range(v), e).hi;
        return Enclosure {
            value: Bounds::new(-m, m),
            slope: ANY,
            defined: out.defined.min(Partly),
            continuous: false,
            pole: out.pole || e.lo <= 0.0,
            attained: 0,
            edges: NO_EDGES,
            nonzero,
        };
    }
    let base = a.within(0.0, f64::INFINITY, false);
    out.defined = base.defined.min(b.defined);
    let x = base.value;
    out.value = if x.lo == 0.0 && e.lo <= 0.0 {
        Bounds::new(0.0, f64::INFINITY)
    } else {
        power_corners(x, e)
    };
    out.nonzero = nonzero;
    if e.lo <= 0.0 && !nonzero {
        out.defined = out.defined.min(Partly);
        out.continuous = false;
        out.pole = true;
    }
    out.slope = if a.slope.is_zero() && b.slope.is_zero() {
        ZERO
    } else if b.slope.is_zero() {
        let r = e.sub(ONE);
        let lift = if x.lo == 0.0 && r.lo <= 0.0 && r.hi >= 0.0 {
            Bounds::new(0.0, f64::INFINITY)
        } else {
            power_corners(x, r)
        };
        e.mul(lift).mul(a.slope)
    } else if x.lo > 0.0 {
        let log = increasing(x, 1.0, libm::log);
        let inner = b.slope.mul(log).add(e.mul(a.slope).div(x));
        out.value.mul(inner)
    } else {
        ANY
    };
    out
}

fn divide(a: &Enclosure, b: &Enclosure) -> Enclosure {
    let mut out = join(a, b);
    // An infinite divisor does not make a quotient zero: 1/tan(x) has no value there.
    out.nonzero = a.excludes_zero();
    let crosses = b.value.lo < 0.0 && b.value.hi > 0.0;
    out.value = if b.value.is_zero() || crosses {
        ANY
    } else {
        a.value.div(b.value)
    };
    if !b.excludes_zero() {
        out.defined = out
            .defined
            .min(if b.value.is_zero() { Nowhere } else { Partly });
        out.continuous = false;
        out.pole = true;
    } else {
        out.slope = if a.slope.is_zero() && b.slope.is_zero() {
            ZERO
        } else {
            a.slope.sub(out.value.mul(b.slope)).div(b.value)
        };
    }
    without_value(
        &mut out,
        !a.value.is_finite() && !b.value.is_finite(),
        a.value.overflows() && b.value.overflows(),
    );
    out
}

fn extreme(a: &Enclosure, b: &Enclosure, largest: bool) -> Enclosure {
    let mut out = join(a, b);
    // libm::fmin and fmax return the defined operand when the other is not. After a
    // division by zero the other operand is infinite instead and may win.
    for (one, other) in [(a, b), (b, a)] {
        if one.defined == Nowhere {
            if one.pole && other.defined != Nowhere {
                out.defined = Partly;
                out.continuous = false;
                return out;
            }
            return *other;
        }
    }
    let beats = |p: &Enclosure, q: &Enclosure| {
        p.defined == Everywhere
            && if largest {
                p.value.lo > q.value.hi
            } else {
                p.value.hi < q.value.lo
            }
    };
    if beats(a, b) {
        return *a;
    }
    if beats(b, a) {
        return *b;
    }
    let pick = |p: f64, q: f64| if largest { p.max(q) } else { p.min(q) };
    out.value = Bounds::new(pick(a.value.lo, b.value.lo), pick(a.value.hi, b.value.hi));
    out.slope = a.slope.hull(b.slope);
    out.nonzero = a.sign() != 0 && a.sign() == b.sign();
    for (one, other) in [(a, b), (b, a)] {
        if one.defined == Partly {
            out.value = out.value.hull(other.value);
            out.continuous = false;
            out.nonzero = false;
        }
    }
    out.defined = a.defined.max(b.defined);
    out
}

fn remainder(a: &Enclosure, b: &Enclosure) -> Enclosure {
    let mut out = join(a, b);
    let (v, d) = (a.value, magnitude_range(b.value));
    if b.value.is_zero() {
        out.defined = Nowhere;
        return out;
    }
    out.value = if v.lo >= 0.0 {
        Bounds::new(0.0, v.hi.min(d.hi))
    } else if v.hi <= 0.0 {
        Bounds::new(v.lo.max(-d.hi), 0.0)
    } else {
        Bounds::new(-d.hi, d.hi)
    };
    out.continuous = false;
    if !b.excludes_zero() {
        out.defined = out.defined.min(Partly);
        return out;
    }
    if b.slope.is_zero() && b.continuous && a.continuous {
        // Each period starts at zero on the side where the argument is smaller.
        out.slope = a.slope;
        out.attained = direction(a) * i8::from(v.lo > 0.0) - direction(a) * i8::from(v.hi < 0.0);
    }
    if v.magnitude() < d.lo && b.defined == Everywhere {
        // An argument smaller than the divisor is its own remainder.
        let ends = [distance(a, d), distance(a, d.neg())];
        return Enclosure {
            pole: out.pole,
            edges: [a.edges[0], nearer(a.edges[1], nearer(ends[0], ends[1]))],
            ..*a
        };
    }
    let step = 0.5 * (d.lo + d.hi);
    let turns = libm::trunc(v.lo / step);
    if (v.lo >= 0.0 || v.hi <= 0.0)
        && turns.abs() < 1e15
        && libm::trunc(v.hi / step) == turns
        && b.slope.is_zero()
        && b.continuous
    {
        // Within one period the remainder is a shifted copy of the argument.
        let r = v.sub(Bounds::point(turns).mul(d));
        if r.lo >= -d.lo
            && r.hi <= d.lo
            && (r.lo >= 0.0 && v.lo >= 0.0 || r.hi <= 0.0 && v.hi <= 0.0)
        {
            out.value = r;
            out.slope = a.slope;
            out.continuous = a.continuous;
            let end = if v.lo >= 0.0 { d } else { d.neg() };
            let within = Enclosure { value: r, ..*a };
            let zero = Bounds::point(0.0);
            out.edges = [
                nearer(out.edges[0], distance(&within, zero)),
                nearer(out.edges[1], distance(&within, end)),
            ];
        }
    }
    out
}

/// 1 for an increasing curve, -1 for a decreasing one, 0 when that is not settled.
fn direction(a: &Enclosure) -> i8 {
    i8::from(a.slope.lo > 0.0) - i8::from(a.slope.hi < 0.0)
}

/// A step function with the value at each jump taken from the larger argument when
/// `side` is 1, from the smaller one when it is -1.
/// `around` gives the arguments between which the step `n` lies, each with a flag for
/// an end whose own value is `n`.
fn stepped(
    a: &Enclosure,
    side: i8,
    f: impl Fn(f64) -> f64,
    around: impl Fn(f64) -> [(f64, bool); 2],
) -> Enclosure {
    let value = Bounds::new(f(a.value.lo), f(a.value.hi));
    let flat = value.lo == value.hi && value.is_finite();
    let mut edges = a.edges;
    if flat {
        for (edge, owned) in around(value.lo) {
            let slot = &mut edges[usize::from(!owned)];
            *slot = nearer(*slot, distance(a, Bounds::point(edge)));
        }
    }
    Enclosure {
        value,
        slope: ZERO,
        edges,
        continuous: a.continuous && flat,
        attained: if a.continuous { side * direction(a) } else { 0 },
        nonzero: false,
        ..*a
    }
}

fn unary(op: OpCode, a: Enclosure, unit: AngleUnit) -> Enclosure {
    let v = a.value;
    let nz = a.excludes_zero();
    let chain = |value: Bounds, derivative: Bounds, nonzero: bool| {
        a.with(value, derivative.mul(a.slope), nonzero)
    };
    let to_unit = |b: Bounds| {
        if unit == AngleUnit::Rad {
            b
        } else {
            b.div(turn_scale(unit))
        }
    };
    match op {
        OpCode::Neg => a.with(v.neg(), a.slope.neg(), nz),
        OpCode::Sq => {
            let m = magnitude_range(v);
            chain(m.mul(m), Bounds::point(2.0).mul(v), nz)
        }
        OpCode::Cube => {
            let m = magnitude_range(v);
            let cube = |b: Bounds| b.mul(b).mul(b);
            let value = Bounds::new(cube(Bounds::point(v.lo)).lo, cube(Bounds::point(v.hi)).hi);
            chain(value, Bounds::point(3.0).mul(m.mul(m)), nz)
        }
        OpCode::Abs => {
            let slope = if v.lo >= 0.0 {
                a.slope
            } else if v.hi <= 0.0 {
                a.slope.neg()
            } else {
                a.slope.hull(a.slope.neg())
            };
            a.with(magnitude_range(v), slope, nz)
        }
        OpCode::Sin | OpCode::Cos => {
            let phase = i64::from(op == OpCode::Sin);
            let other = wave(v, unit, 1 - phase);
            let slope = if phase == 1 { other } else { other.neg() };
            let mut out = chain(wave(v, unit, phase), slope.mul(turn_scale(unit)), false);
            without_value(&mut out, !v.is_finite(), v.overflows());
            out
        }
        OpCode::Tan => {
            let range = quarters(v, unit).filter(|_| v.is_finite());
            let odd = range.clone().is_none_or(|mut r| r.any(|k| k % 2 != 0));
            let even = range.is_none_or(|mut r| r.any(|k| k % 2 == 0));
            let (s, c) = (wave(v, unit, 1), wave(v, unit, 0));
            if odd && c.contains_zero() {
                return Enclosure {
                    value: ANY,
                    slope: ANY,
                    defined: a.defined.min(Partly),
                    continuous: false,
                    pole: true,
                    attained: 0,
                    edges: NO_EDGES,
                    nonzero: !even,
                };
            }
            let end = |x: f64| wave(Bounds::point(x), unit, 1).div(wave(Bounds::point(x), unit, 0));
            let value = if odd {
                s.div(c)
            } else {
                Bounds::new(end(v.lo).lo, end(v.hi).hi)
            };
            let square = magnitude_range(value);
            chain(
                value,
                ONE.add(square.mul(square)).mul(turn_scale(unit)),
                !even,
            )
        }
        OpCode::Asin | OpCode::Acos => {
            let a = a.within(-1.0, 1.0, false);
            let v = a.value;
            let m = magnitude_range(v);
            let root = ONE.sub(m.mul(m)).clamp(0.0, 1.0);
            let slope = ONE.div(increasing(root, 0.0, libm::sqrt));
            let (value, slope) = if op == OpCode::Asin {
                (increasing(v, 0.0, libm::asin), slope)
            } else {
                (increasing(v.neg(), -1.0, |x| libm::acos(-x)), slope.neg())
            };
            let nonzero = if op == OpCode::Asin { nz } else { v.hi < 1.0 };
            a.with(to_unit(value), to_unit(slope).mul(a.slope), nonzero)
        }
        OpCode::Atan => {
            let m = magnitude_range(v);
            chain(
                to_unit(increasing(v, 0.0, libm::atan)),
                to_unit(ONE.div(ONE.add(m.mul(m)))),
                nz,
            )
        }
        OpCode::Sinh | OpCode::Cosh => {
            let m = magnitude_range(v);
            let cosh = increasing(m, 0.0, libm::cosh);
            let sinh = increasing(v, 0.0, libm::sinh);
            if op == OpCode::Sinh {
                chain(sinh, cosh, nz)
            } else {
                chain(cosh, sinh, true)
            }
        }
        OpCode::Tanh => {
            let value = increasing(v, 0.0, libm::tanh).clamp(-1.0, 1.0);
            let m = increasing(magnitude_range(v), 0.0, libm::cosh);
            chain(value, ONE.div(m.mul(m)), nz)
        }
        OpCode::Asinh => {
            let m = magnitude_range(v);
            let root = increasing(ONE.add(m.mul(m)), 1.0, libm::sqrt);
            chain(increasing(v, 0.0, libm::asinh), ONE.div(root), nz)
        }
        OpCode::Acosh => {
            let a = a.within(1.0, f64::INFINITY, false);
            let v = a.value;
            let root = increasing(v.mul(v).sub(ONE).clamp(0.0, f64::INFINITY), 0.0, libm::sqrt);
            let slope = ONE.div(root).mul(a.slope);
            a.with(increasing(v, 1.0, libm::acosh), slope, v.lo > 1.0)
        }
        OpCode::Atanh => {
            let a = a.within(-1.0, 1.0, false);
            let v = a.value;
            let edge = v.lo <= -1.0 || v.hi >= 1.0;
            let m = magnitude_range(v);
            let slope = ONE.div(ONE.sub(m.mul(m)).clamp(0.0, 1.0)).mul(a.slope);
            let mut out = a.with(increasing(v, 0.0, libm::atanh), slope, nz);
            if edge {
                out.pole |= out.defined != Nowhere;
                out.defined = out.defined.min(Partly);
            }
            out
        }
        OpCode::Ln | OpCode::Log10 | OpCode::Log2 => {
            let a = a.within(0.0, f64::INFINITY, true);
            let (f, base): (fn(f64) -> f64, f64) = match op {
                OpCode::Ln => (libm::log, 1.0),
                OpCode::Log10 => (libm::log10, LN_10),
                _ => (libm::log2, LN_2),
            };
            let f = |x: f64| if x <= 0.0 { f64::NEG_INFINITY } else { f(x) };
            let mut value = increasing(a.value, 1.0, f);
            let mut a = a;
            if a.value.lo <= 0.0 {
                value.lo = f64::NEG_INFINITY;
                a.pole |= a.defined == Partly;
            }
            let scale = if base == 1.0 {
                ONE
            } else {
                Bounds::point(base).pad(1.0, 0.0)
            };
            let slope = ONE.div(a.value.clamp(0.0, f64::INFINITY)).div(scale);
            a.with(value, slope.mul(a.slope), false)
        }
        OpCode::Exp => {
            let value = increasing(v, 0.0, libm::exp).clamp(0.0, f64::INFINITY);
            chain(value, value, true)
        }
        OpCode::Sqrt => {
            let a = a.within(0.0, f64::INFINITY, false);
            let value = increasing(a.value, 0.0, |x| libm::sqrt(x.max(0.0)));
            let slope = ONE.div(value.add(value)).mul(a.slope);
            a.with(value, slope, nz)
        }
        OpCode::Cbrt => {
            let value = increasing(v, 0.0, libm::cbrt);
            let m = magnitude_range(value);
            chain(value, ONE.div(Bounds::point(3.0).mul(m.mul(m))), nz)
        }
        OpCode::Floor => stepped(&a, 1, libm::floor, |n| [(n, true), (n + 1.0, false)]),
        OpCode::Ceil => stepped(&a, -1, libm::ceil, |n| [(n - 1.0, false), (n, true)]),
        OpCode::Round => {
            // Halves are rounded away from zero.
            let side = i8::from(v.lo > 0.0) - i8::from(v.hi < 0.0);
            stepped(&a, side, libm::round, |n| {
                [(n - 0.5, n > 0.0), (n + 0.5, n < 0.0)]
            })
        }
        OpCode::Sign => {
            let mut out = stepped(
                &a,
                0,
                |x| if x == 0.0 { 0.0 } else { x.signum() },
                // The value at the jump itself is 0 and belongs to neither side.
                |n| [(0.0, n == 0.0); 2],
            );
            if nz && v.contains_zero() {
                // The argument only underflowed. Its sign may still be known.
                out.value = if v.lo >= 0.0 {
                    ONE
                } else if v.hi <= 0.0 {
                    ONE.neg()
                } else {
                    out.value
                };
                out.nonzero = true;
            }
            out
        }
        _ => Enclosure {
            defined: Partly,
            continuous: false,
            value: ANY,
            slope: ANY,
            ..a
        },
    }
}

/// Bounds of the program over `[lo, hi]`. The stack is reused between calls.
pub(super) fn enclose(
    program: &CompiledProgram,
    stretch: Bounds,
    stack: &mut Vec<Enclosure>,
) -> Enclosure {
    enclose_with(program, stretch, stack, Bounds::point)
}

/// `enclose` for the decimals as typed. The stored number is only the nearest one.
pub(super) fn enclose_typed(
    program: &CompiledProgram,
    stretch: Bounds,
    stack: &mut Vec<Enclosure>,
) -> Enclosure {
    enclose_with(program, stretch, stack, typed)
}

/// The numbers that a stored constant can stand for.
fn typed(v: f64) -> Bounds {
    if is_integer(v * 1024.0) {
        Bounds::point(v)
    } else {
        Bounds::new(v.next_down(), v.next_up())
    }
}

/// A curve of which nothing is known.
const UNKNOWN: Enclosure = Enclosure {
    value: ANY,
    slope: ANY,
    defined: Partly,
    continuous: false,
    pole: false,
    attained: 0,
    edges: NO_EDGES,
    nonzero: false,
};

fn enclose_with(
    program: &CompiledProgram,
    stretch: Bounds,
    stack: &mut Vec<Enclosure>,
    constant: fn(f64) -> Bounds,
) -> Enclosure {
    stack.clear();
    for &op in program.ops() {
        if !step(op, stretch, stack, program.angle_unit(), constant) {
            return UNKNOWN;
        }
    }
    stack.pop().unwrap_or(UNKNOWN)
}

/// Bounds at a jump that rounding hides somewhere in a tiny `stretch`: each remainder
/// that starts anew there takes its own value at that place, which is zero. The flag
/// tells whether there was one.
pub(super) fn enclose_restart(
    program: &CompiledProgram,
    stretch: Bounds,
    stack: &mut Vec<Enclosure>,
) -> (Enclosure, bool) {
    stack.clear();
    let mut restarted = false;
    for &op in program.ops() {
        let whole = match (op, &stack[..]) {
            (OpCode::Mod, [.., a, b]) if a.smooth() && b.smooth() => a.defined,
            _ => Partly,
        };
        if !step(op, stretch, stack, program.angle_unit(), Bounds::point) {
            return (UNKNOWN, false);
        }
        if let Some(top) = stack.last_mut().filter(|e| {
            whole == Everywhere && e.defined == Everywhere && !e.continuous && e.attained != 0
        }) {
            *top = Enclosure::exact(ZERO);
            restarted = true;
        }
    }
    (stack.pop().unwrap_or(UNKNOWN), restarted)
}

/// Bounds over `[lo, hi]` and at `mid`, worked out together. Wherever a part of the
/// formula is smooth, the value at `mid` and the slope narrow its bounds, so the next
/// part starts from less. This keeps sqrt(x^2-6*x+9) defined close to its root.
pub(super) fn enclose_centered(
    program: &CompiledProgram,
    stretch: Bounds,
    mid: f64,
    stacks: &mut [Vec<Enclosure>; 2],
) -> [Enclosure; 2] {
    let [whole, center] = stacks;
    whole.clear();
    center.clear();
    let (unit, at) = (program.angle_unit(), Bounds::point(mid));
    for &op in program.ops() {
        if !step(op, stretch, whole, unit, Bounds::point)
            || !step(op, at, center, unit, Bounds::point)
        {
            return [UNKNOWN; 2];
        }
        if let (Some(w), Some(c)) = (whole.last_mut(), center.last()) {
            w.narrow(c, stretch, at);
        }
    }
    [whole, center].map(|stack| stack.pop().unwrap_or(UNKNOWN))
}

/// Apply one operation to the stack. Returns false when an operand is missing.
fn step(
    op: OpCode,
    stretch: Bounds,
    stack: &mut Vec<Enclosure>,
    unit: AngleUnit,
    constant: fn(f64) -> Bounds,
) -> bool {
    let next = match op {
        OpCode::PushConst(v) if v.is_finite() => Enclosure::exact(constant(v)),
        OpCode::PushConst(_) => UNKNOWN,
        OpCode::PushX => Enclosure {
            slope: ONE,
            ..Enclosure::exact(stretch)
        },
        OpCode::PushY => Enclosure::exact(ZERO),
        OpCode::Add
        | OpCode::Sub
        | OpCode::Mul
        | OpCode::Div
        | OpCode::Pow
        | OpCode::OddPower { .. }
        | OpCode::Mod
        | OpCode::Min
        | OpCode::Max => {
            let (Some(b), Some(a)) = (stack.pop(), stack.pop()) else {
                return false;
            };
            let mut out = match op {
                OpCode::Add => add(&a, &b),
                OpCode::Sub => subtract(&a, &b),
                OpCode::Mul => {
                    let mut out = join(&a, &b);
                    out.value = a.value.mul(b.value);
                    let (p, q) = (a.value.lo, b.value.lo);
                    if out.value.lo != out.value.hi && a.value.hi == p && b.value.hi == q {
                        // Two single numbers: ask whether the product was rounded.
                        let v = p * q;
                        if v.abs() > 1e-290 && libm::fma(p, q, -v) == 0.0 {
                            out.value = Bounds::point(v);
                        }
                    }
                    out.slope = a.slope.mul(b.value).add(a.value.mul(b.slope));
                    out.nonzero = a.excludes_zero() && b.excludes_zero();
                    let (p, q) = (a.value, b.value);
                    without_value(
                        &mut out,
                        p.contains_zero() && !q.is_finite() || q.contains_zero() && !p.is_finite(),
                        p.is_zero() && q.overflows() || q.is_zero() && p.overflows(),
                    );
                    out
                }
                OpCode::Div => divide(&a, &b),
                OpCode::Mod => remainder(&a, &b),
                OpCode::Min | OpCode::Max => extreme(&a, &b, op == OpCode::Max),
                _ => power(op, &a, &b),
            };
            if out.defined == Nowhere {
                out.nonzero = false;
            }
            out
        }
        _ => {
            let Some(a) = stack.pop() else {
                return false;
            };
            unary(op, a, unit)
        }
    };
    stack.push(next);
    true
}

pub(super) fn add(a: &Enclosure, b: &Enclosure) -> Enclosure {
    let mut out = join(a, b);
    out.value = a.value.add(b.value);
    out.slope = a.slope.add(b.slope);
    // Two terms of one sign cannot cancel, even if one of them underflows.
    let same = |p: fn(&Bounds) -> bool| p(&a.value) && p(&b.value);
    out.nonzero = (a.excludes_zero() || b.excludes_zero())
        && (same(|v| v.lo >= 0.0) || same(|v| v.hi <= 0.0));
    let (p, q) = (a.value, b.value);
    let apart = |p: Bounds, q: Bounds| p.hi == f64::INFINITY && q.lo == f64::NEG_INFINITY;
    without_value(
        &mut out,
        apart(p, q) || apart(q, p),
        p.overflows() && q.overflows(),
    );
    out
}

pub(super) fn subtract(a: &Enclosure, b: &Enclosure) -> Enclosure {
    let flipped = Enclosure {
        value: b.value.neg(),
        slope: b.slope.neg(),
        ..*b
    };
    add(a, &flipped)
}

/// A number supplied with the request, such as the target of X-Cal.
pub(super) fn constant(v: f64) -> Enclosure {
    Enclosure::exact(Bounds::point(v))
}
pub(super) fn constant_typed(v: f64) -> Enclosure {
    Enclosure::exact(typed(v))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::compile;

    struct Draws(u64);
    impl Draws {
        fn next(&mut self) -> u64 {
            self.0 ^= self.0 << 13;
            self.0 ^= self.0 >> 7;
            self.0 ^= self.0 << 17;
            self.0
        }
        fn pick<'a>(&mut self, choices: &[&'a str]) -> &'a str {
            choices[(self.next() % choices.len() as u64) as usize]
        }
        fn unit(&mut self) -> f64 {
            (self.next() >> 11) as f64 / EXACT
        }
        fn formula(&mut self, depth: u32) -> String {
            if depth == 0 {
                return self
                    .pick(&["x", "x", "x", "0.3", "2", "1.7", "-0.9", "3", "0.1", "1e-9"])
                    .to_owned();
            }
            let a = self.formula(depth - 1);
            match self.next() % 10 {
                0..=4 => {
                    let b = self.formula(depth - 1);
                    let op = self.pick(&["+", "-", "*", "/", "*", "-"]);
                    format!("(({a}){op}({b}))")
                }
                5 => {
                    let b = self.formula(depth - 1);
                    format!("{}({a},{b})", self.pick(&["min", "max", "mod"]))
                }
                6 => {
                    let n = self.pick(&[
                        "2", "3", "5", "0.5", "(-1)", "(-2)", "(1/3)", "(2/3)", "(-1/3)", "1.7",
                        "x",
                    ]);
                    format!("(({a})^{n})")
                }
                _ => format!(
                    "{}({a})",
                    self.pick(&[
                        "sin", "cos", "tan", "asin", "acos", "atan", "sinh", "cosh", "tanh",
                        "asinh", "acosh", "atanh", "ln", "log", "log2", "exp", "sqrt", "cbrt",
                        "abs", "floor", "ceil", "round", "sign",
                    ])
                ),
            }
        }
    }

    /// Seed 20261222. Every claim made for a stretch must hold at sampled points.
    /// Ordinary evaluation has rounding of its own, so a value may leave the bounds
    /// by the width that the bounds of that single point show.
    #[test]
    fn stretch_bounds_agree_with_every_sampled_value() {
        let mut draws = Draws(20_261_222);
        let mut stack = Vec::new();
        let (mut values, mut signs, mut slopes) = (0u32, 0u32, 0u32);
        for round in 0..6_000 {
            let formula = draws.formula(1 + round % 3);
            let unit = [AngleUnit::Rad, AngleUnit::Deg, AngleUnit::Grad][round as usize % 3];
            let program = compile(&formula, unit).unwrap();
            let center = (draws.unit() - 0.5) * 12.0;
            let width = libm::pow(10.0, -9.0 * draws.unit());
            let (lo, hi) = (center, center + width);
            let whole = enclose(&program, Bounds::new(lo, hi), &mut stack);
            let mut previous: Option<(f64, f64, f64)> = None;
            for i in 0..=16 {
                let x = if i == 16 {
                    hi
                } else {
                    lo + width * f64::from(i) / 16.0
                };
                let value = program.eval(x);
                let at = enclose(&program, Bounds::point(x), &mut stack);
                assert!(
                    whole.defined != Nowhere || !value.is_finite() || at.pole,
                    "{formula} at {x} has the value {value}"
                );
                if !value.is_finite() || !at.value.is_finite() {
                    previous = None;
                    continue;
                }
                let noise = at.value.width();
                assert!(
                    value >= whole.value.lo - noise && value <= whole.value.hi + noise,
                    "{formula} at {x}: {value} outside {:?}",
                    whole.value
                );
                assert!(value >= at.value.lo - noise && value <= at.value.hi + noise);
                values += 1;
                if whole.sign() != 0 && value != 0.0 {
                    assert_eq!(whole.sign() as f64, value.signum(), "{formula} at {x}");
                    signs += 1;
                }
                if let Some((p, v, e)) = previous.filter(|_| whole.smooth()) {
                    // The mean slope between two points is a slope somewhere between them.
                    let (least, most) = (whole.slope.lo * (x - p), whole.slope.hi * (x - p));
                    let spare = 2.0 * (noise + e) + 1e-12 * (least.abs() + most.abs());
                    assert!(
                        value - v >= least - spare && value - v <= most + spare,
                        "{formula} near {x}: {:?}",
                        whole.slope
                    );
                    slopes += u32::from(!whole.slope.contains_zero());
                }
                previous = Some((x, value, noise));
            }
        }
        assert!(
            values > 50_000 && signs > 25_000 && slopes > 15_000,
            "{values} {signs} {slopes}"
        );
    }

    #[test]
    fn a_rounded_value_never_claims_to_be_exact() {
        let mut stack = Vec::new();
        for name in [
            "sin", "cos", "tan", "atan", "sinh", "cosh", "tanh", "asinh", "ln", "log", "log2",
            "exp", "sqrt", "cbrt",
        ] {
            let p = compile(&format!("{name}(x)"), AngleUnit::Rad).unwrap();
            let e = enclose(&p, Bounds::point(1.7), &mut stack).value;
            let v = p.eval(1.7);
            // Only the square root is correctly rounded. The others may be a few places off.
            let spare = if name == "sqrt" {
                0.0
            } else {
                f64::EPSILON * v.abs()
            };
            assert!(e.lo < v - spare && v + spare < e.hi, "{name}: {e:?}");
        }
        // Quarter turns are exact in degrees and gradians, their neighbours are not.
        for (unit, quarter) in [(AngleUnit::Deg, 90.0), (AngleUnit::Grad, 100.0)] {
            let p = compile("cos(x)", unit).unwrap();
            let mut at = |x| enclose(&p, Bounds::point(x), &mut stack);
            assert!(at(quarter).value.is_zero() && at(3.0 * quarter).value.is_zero());
            assert_eq!(at(quarter - 1e-9).sign(), 1);
            assert_eq!(at(quarter + 1e-9).sign(), -1);
            let p = compile("sin(x)", unit).unwrap();
            assert!(!enclose(&p, Bounds::point(1e-320), &mut stack)
                .value
                .is_zero());
        }
    }

    #[test]
    fn underflow_is_not_a_zero() {
        let mut stack = Vec::new();
        for (formula, lo, hi, sign) in [
            ("exp(x)", -830.0, -746.0, 1),
            ("-exp(x)", -830.0, -746.0, -1),
            ("(1e-200*x)^2", 0.1, 1.0, 1),
            ("1e-200*x*1e-200*(x-2)", 0.1, 1.0, -1),
            ("1e-300/(1+x^2)^40", 5.0, 10.0, 1),
            ("(1e200*x)^(-2)", 0.1, 1.0, 1),
            ("(1e200*x)^(-1.9)", 0.1, 1.0, 1),
            ("mod(x,3)-1", 6.5, 6.9, -1),
            ("mod(x,3)-1", 7.1, 8.9, 1),
        ] {
            let p = compile(formula, AngleUnit::Rad).unwrap();
            let e = enclose(&p, Bounds::new(lo, hi), &mut stack);
            assert_eq!(e.sign(), sign, "{formula}");
        }
        let p = compile("(1e-200*x)^2", AngleUnit::Rad).unwrap();
        assert!(!enclose(&p, Bounds::new(-0.1, 0.1), &mut stack).excludes_zero());
    }
}
