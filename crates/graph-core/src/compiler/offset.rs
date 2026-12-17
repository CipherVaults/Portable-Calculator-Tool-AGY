//! Remove exactly paired translations before a binary64 sample can lose
//! the quantity between them, e.g. (1e20 + x) - 1e20. No sample-time work.
use super::{OpCode, MAX_OPS};

// Even MAX_OPS offsets this large sum to less than half the spacing at
// f64::MAX (2^970). They cannot turn overflow into a finite result when
// added to a single arbitrary term. Never cross a second arbitrary term.
const MAX_OFFSET: f64 = 1e280;

struct Group {
    start: usize,
    first: usize,
    has_term: bool,
}

pub(super) fn cancel_offsets(ops: &mut [OpCode]) {
    use OpCode::*;
    if ops
        .iter()
        .filter(|op| matches!(op, Add | Sub))
        .nth(1)
        .is_none()
    {
        return;
    }
    let mut stack = Vec::<Group>::new();
    // Live signed constants from each operand occupy consecutive ranges.
    // A search only compares two different operands of an addition or
    // subtraction. Each pair can meet at most once in a bounded program.
    let mut offsets = Vec::<(usize, f64)>::new();
    let mut cancelled = [false; MAX_OPS];
    for (index, &op) in ops.iter().enumerate() {
        let group = match op {
            PushConst(_) | PushX | PushY => {
                let first = offsets.len();
                if let PushConst(value) = op {
                    if value.abs() <= MAX_OFFSET {
                        offsets.push((index, value));
                    }
                }
                Group {
                    start: index,
                    first,
                    has_term: offsets.len() == first,
                }
            }
            Neg => {
                let Some(top) = stack.last() else { return };
                for (_, value) in &mut offsets[top.first..] {
                    *value = -*value;
                }
                continue;
            }
            Add | Sub | Mul | Div | Pow | OddPower { .. } | Mod | Min | Max => {
                let (Some(rhs), Some(mut lhs)) = (stack.pop(), stack.pop()) else {
                    return;
                };
                if matches!(op, Add | Sub) && !(lhs.has_term && rhs.has_term) {
                    let (left, right) = offsets.split_at_mut(rhs.first);
                    let left = &mut left[lhs.first..];
                    for (j, b) in right {
                        if *b == 0.0 {
                            continue;
                        }
                        if op == Sub {
                            *b = -*b;
                        }
                        if let Some((i, a)) = left.iter_mut().find(|(_, a)| *a == -*b) {
                            cancelled[*i] = true;
                            cancelled[*j] = true;
                            *a = 0.;
                            *b = 0.;
                        }
                    }
                    lhs.has_term |= rhs.has_term;
                } else {
                    if matches!(op, OddPower { .. }) {
                        // Exponents::track proved the written ratio against
                        // the original evaluation of this entire exponent.
                        cancelled[rhs.start..index].fill(false);
                    }
                    offsets.truncate(lhs.first);
                    lhs.has_term = true;
                }
                lhs
            }
            _ => {
                let Some(mut arg) = stack.pop() else { return };
                offsets.truncate(arg.first);
                arg.has_term = true;
                arg
            }
        };
        stack.push(group);
    }
    // Preserve operation counts, source limits and every other evaluation,
    // including undefined values, gradients and underflow observations.
    for (op, remove) in ops.iter_mut().zip(cancelled) {
        if remove {
            *op = PushConst(0.);
        }
    }
}
