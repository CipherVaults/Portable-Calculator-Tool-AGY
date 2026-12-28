//! Bounded checks before open quadrature. Known poles can disqualify
//! an interval even when a tiny multiplier hides them from the samples.
//! Absence of a detected pole never establishes convergence.
use super::{quadratic::reduce, CompiledProgram, OpCode};

impl CompiledProgram {
    // A bounded offset can hide even the last sampled values of a
    // very small pole. If just one branch is non-finite, discard outer
    // translations and nonzero scales for this check only. A polynomial
    // denominator with a zero and a nonzero numerator is at least as
    // singular as 1/distance. Roots and removable ratios stay numerical.
    fn exposed_pole(&self, x: f64) -> bool {
        use OpCode::*;
        if self.eval(x).is_finite() {
            return false;
        }
        let mut ops = self.ops.as_slice();
        while let Some((op, args)) = ops.split_last() {
            if matches!(op, Neg | Abs) {
                ops = args;
                continue;
            }
            if !matches!(op, Add | Sub | Mul | Div | Pow | OddPower { .. }) {
                break;
            }
            let Some(right) = super::levels::operand_start(args, args.len()) else {
                break;
            };
            let (l, r) = args.split_at(right);
            let term = |part: &[OpCode]| Self {
                ops: part.to_vec(),
                angle_unit: self.angle_unit,
            };
            let (a, b) = (term(l).eval(x), term(r).eval(x));
            if matches!(op, Pow | OddPower { .. }) {
                return a == 0.0
                    && b <= -1.0
                    && term(r).constant().is_some()
                    && reduce(l).is_some();
            }
            if *op == Div && b == 0.0 {
                return a.is_finite() && a != 0.0 && reduce(r).is_some();
            }
            let sum = matches!(op, Add | Sub);
            if !a.is_finite() && b.is_finite() && (sum || b != 0.0) {
                ops = l;
            } else if a.is_finite() && !b.is_finite() && (sum || (*op == Mul && a != 0.0)) {
                ops = r;
            } else {
                break;
            }
        }
        false
    }

    /// Work backwards through the postfix expression. Inspect denominators
    /// before multiplication, absolute values or powers can hide a sign
    /// change. A small numerator must never be evidence of convergence.
    pub(crate) fn has_possible_pole(&self, bounds: [f64; 2]) -> bool {
        use OpCode::*;
        let operand = |end: usize| {
            let start = super::levels::operand_start(&self.ops, end)?;
            Some(Self {
                ops: self.ops[start..end].to_vec(),
                angle_unit: self.angle_unit,
            })
        };
        if bounds.into_iter().any(|x| self.exposed_pole(x)) {
            return true;
        }
        let mut required = vec![false];
        for (i, &op) in self.ops.iter().enumerate().rev() {
            let Some(nonzero) = required.pop() else {
                return true;
            };
            match op {
                Mul | Div => {
                    required.extend([nonzero, nonzero || op == Div]);
                    continue;
                }
                Pow | OddPower { .. } => {
                    let Some(exponent) = operand(i) else {
                        return true;
                    };
                    if let Some(v) = exponent.constant() {
                        required.extend([v < 0.0 || (nonzero && v > 0.0), false]);
                        continue;
                    }
                    required.extend([false, false]);
                }
                Sq | Cube | Abs | Neg | Sqrt | Cbrt => {
                    required.push(nonzero);
                    continue;
                }
                Tan => {
                    let Some(mut cosine) = operand(i) else {
                        return true;
                    };
                    cosine.ops.push(Cos);
                    if cosine.may_vanish(bounds) {
                        return true;
                    }
                    required.push(false);
                }
                PushX | PushY | PushConst(_) => {}
                Add | Sub | Min | Max | Mod => required.extend([false, op == Mod]),
                _ => required.push(false),
            }
            // cosh is at least 1, also where it overflows and no root search
            // could finish.
            if nonzero && op != Cosh {
                // A zero of a required-nonzero operand is a pole unless it is
                // a removable point of the integrand.
                let Some(roots) = operand(i + 1).and_then(|d| {
                    d.vanishing_roots(bounds)
                        .or_else(|| d.sampled_roots(bounds, 32))
                }) else {
                    return true;
                };
                if !roots.into_iter().all(|r| self.removable_at(r)) {
                    return true;
                }
            }
        }
        false
    }

    /// Zeros found by the level solver where the operand vanishes or
    /// changes sign; `None` when the solver does not support the form.
    fn vanishing_roots(&self, bounds: [f64; 2]) -> Option<Vec<f64>> {
        let [lo, hi] = bounds;
        let (_, roots) = self.levels([bounds; 2], 0.0)?;
        Some(
            roots
                .into_iter()
                .filter(|&r| {
                    let zero = self.eval(r) == 0.0;
                    if (r == lo || r == hi) && zero {
                        return false;
                    }
                    zero || self.eval(r.next_down()).is_sign_negative()
                        != self.eval(r.next_up()).is_sign_negative()
                })
                .collect(),
        )
    }

    /// Bounded on both sides of `r`: no non-finite value and no growth
    /// beyond a factor of 1.25 as the distance shrinks from 2^-12 to 2^-36
    /// of max(1, |r|). Growth is relative, so a tiny multiplier cannot hide
    /// a pole, but an added constant can, so `removable_at` also checks
    /// each quotient. A log singularity grows too, and stays refused.
    pub(crate) fn bounded_near(&self, r: f64) -> bool {
        let scale = r.abs().max(1.0);
        for side in [-1.0, 1.0] {
            let mut previous: Option<f64> = None;
            for k in [12, 24, 36] {
                let v = self.eval(r + side * libm::scalbn(scale, -k));
                if !v.is_finite() {
                    return false;
                }
                if previous.is_some_and(|p| v.abs() > 1.25 * p.abs() + f64::MIN_POSITIVE) {
                    return false;
                }
                previous = Some(v);
            }
        }
        true
    }

    /// Zeros of a form the level solver does not support (such as
    /// exp(x) - 1): exact zeros on a grid of `cells` and sign changes between
    /// neighbours, each refined by bisection. `None` when a sample is not
    /// finite. Like `may_vanish`, the grid can miss a pair of close zeros.
    pub(super) fn sampled_roots(&self, bounds: [f64; 2], cells: u32) -> Option<Vec<f64>> {
        let [lo, hi] = bounds;
        let at = |i: u32| {
            if i == cells {
                hi
            } else {
                lo + (hi - lo) * (f64::from(i) / f64::from(cells))
            }
        };
        let mut roots = Vec::new();
        let mut last: Option<(f64, f64)> = None;
        for i in 0..=cells {
            let x = at(i);
            let v = self.eval(x);
            if !v.is_finite() {
                if x > lo && x < hi {
                    return None;
                }
                continue;
            }
            if v == 0.0 {
                if x > lo && x < hi {
                    roots.push(x);
                }
                last = None;
                continue;
            }
            if let Some((px, pv)) = last {
                if pv.is_sign_negative() != v.is_sign_negative() {
                    let (mut a, mut b) = (px, x);
                    for _ in 0..200 {
                        let m = a + (b - a) * 0.5;
                        if m <= a || m >= b {
                            break;
                        }
                        let mv = self.eval(m);
                        if !mv.is_finite() {
                            return None;
                        }
                        if mv == 0.0 {
                            a = m;
                            b = m;
                            break;
                        }
                        if mv.is_sign_negative() == pv.is_sign_negative() {
                            a = m;
                        } else {
                            b = m;
                        }
                    }
                    roots.push(if self.eval(a).abs() <= self.eval(b).abs() {
                        a
                    } else {
                        b
                    });
                }
            }
            last = Some((x, v));
        }
        Some(roots)
    }

    /// A point where the integrand has no value but a limit: every
    /// division, negative power and modulo stays bounded on both sides of
    /// it, and so does the whole integrand (sin(x)/x at 0, x*ln|x| at 0).
    /// A pole hidden under an added constant, as in 1 + 1e-30/(x-0.3)^2,
    /// fails on its quotient.
    pub(crate) fn removable_at(&self, x: f64) -> bool {
        use OpCode::*;
        for (i, &op) in self.ops.iter().enumerate() {
            let quotient = match op {
                Div | Mod => true,
                Pow | OddPower { .. } => super::levels::operand_start(&self.ops, i)
                    .map(|s| Self {
                        ops: self.ops[s..i].to_vec(),
                        angle_unit: self.angle_unit,
                    })
                    .and_then(|e| e.constant())
                    .is_none_or(|v| v < 0.0),
                _ => false,
            };
            if !quotient {
                continue;
            }
            let Some(start) = super::levels::operand_start(&self.ops, i + 1) else {
                return false;
            };
            let node = Self {
                ops: self.ops[start..=i].to_vec(),
                angle_unit: self.angle_unit,
            };
            if !node.bounded_near(x) {
                return false;
            }
        }
        self.bounded_near(x)
    }

    fn may_vanish(&self, bounds: [f64; 2]) -> bool {
        let [lo, hi] = bounds;
        if let Some((_, roots)) = self.levels([bounds; 2], 0.0) {
            // A translated quadratic may have a spurious root after
            // expansion. Check it against the original operand. Exact
            // endpoint zeros are left to the one-sided tail test.
            return roots.into_iter().any(|r| {
                let zero = self.eval(r) == 0.0;
                if (r == lo || r == hi) && zero {
                    return false;
                }
                zero || self.eval(r.next_down()).is_sign_negative()
                    != self.eval(r.next_up()).is_sign_negative()
            });
        }
        // For unsupported forms such as cubics, look for sign changes
        // without scaling by the integrand or the requested tolerance.
        let mut sign = None;
        for i in 0..=32 {
            let x = if i == 32 {
                hi
            } else {
                lo + (hi - lo) * (f64::from(i) / 32.0)
            };
            let v = self.eval(x);
            if x > lo && x < hi && (!v.is_finite() || v == 0.0) {
                return true;
            }
            if v.is_finite() && v != 0.0 {
                let negative = v.is_sign_negative();
                if sign.replace(negative).is_some_and(|last| last != negative) {
                    return true;
                }
            }
        }
        false
    }
}
