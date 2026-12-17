//! Locate possible features of an integrand before sampling it. These
//! roots guide the numerical rule, never supply an integral or a proof.
use super::{quadratic::reduce, AngleUnit, CompiledProgram, OpCode, MAX_OPS, MAX_STACK};

use std::cell::Cell;

/// A changing baseline can hide an entire term rounded to zero. Record
/// visibility for each operation across the whole interval, including
/// all the subintervals that Graph splits at crossings. One vector per
/// integral, with at most MAX_OPS entries and no per-sample allocation.
pub(crate) struct Integrand {
    program: CompiledProgram,
    unseen: Vec<Cell<bool>>,
    pub(crate) possible_pole: bool,
}

impl Integrand {
    pub(crate) fn eval_pair(&self, x: f64, low: f64) -> f64 {
        self.program
            .eval_observed(x, low, |i| self.unseen[i].set(false))
    }

    pub(crate) fn unresolved(&self) -> bool {
        self.possible_pole || self.unseen.iter().any(Cell::get)
    }
}

impl CompiledProgram {
    pub(crate) fn for_integration(&self, bounds: [f64; 2], points: &mut Vec<f64>) -> Integrand {
        // This check belongs to the original expression. The integration
        // copy may use a second variable for a coordinate's roundoff.
        let possible_pole = bounds[0] < bounds[1] && self.has_possible_pole(bounds);
        let program = self.translated(bounds, points);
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
            program,
            unseen,
            possible_pole,
        }
    }

    pub(crate) fn may_have_flat_tail(&self) -> bool {
        self.ops.contains(&OpCode::PushX) && self.ops.contains(&OpCode::Exp)
    }

    /// A peak may fall entirely between quadrature points. Find zeroes
    /// of translated subexpressions, including inside nested functions.
    /// Only the integration copy uses the otherwise unused second slot
    /// for the low part of a quadrature coordinate.
    fn translated(&self, bounds: [f64; 2], points: &mut Vec<f64>) -> Self {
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
                    let from = points.len();
                    if let Some((_, roots)) = term(expr).levels([bounds; 2], 0.0) {
                        points.extend(roots);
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
                                        points.extend(roots);
                                    }
                                }
                            }
                        }
                    }
                    // In a small neighbourhood a subtraction of two almost
                    // equal elementary values can dominate the whole error.
                    let roots = &points[from..];
                    if let Some(&root) = roots.first().filter(|_| starts.len() + 3 <= MAX_STACK) {
                        let small = roots.len() == 1 && hi.abs().max(lo.abs()) <= 4.0;
                        if let Some(replacement) =
                            centered_difference(expr, root, self.angle_unit, small)
                        {
                            ops.truncate(output);
                            ops.extend(replacement);
                        }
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
