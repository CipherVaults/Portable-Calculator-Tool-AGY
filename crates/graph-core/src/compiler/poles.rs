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
            if nonzero && operand(i + 1).is_none_or(|d| d.may_vanish(bounds)) {
                return true;
            }
        }
        false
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
