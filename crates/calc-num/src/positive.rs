//! Positive roots of a real polynomial, expressed as offsets from one.
//!
//! For P(g) in descending powers, a positive root gives an offset r=g−1.
//! Use P(1+t) for g>1, and (1+t)^n P(1/(1+t)) for 0<g<1. This puts
//! changes close to zero directly in the variable being solved.
#![forbid(unsafe_code)]

mod terms;

use crate::work::WorkDec;
use crate::{Dec, NumError};
use terms::{shift, Budget, Term, MAX_WORDS};

type Result<T> = core::result::Result<T, NumError>;

fn limit() -> NumError {
    NumError::Domain(
        "Positive roots could not be separated within the work or precision limit.".into(),
    )
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Offset {
    pub value: Dec,
    pub repeated: bool,
}

fn changes(a: &[Term]) -> usize {
    let mut previous = 0;
    let mut count = 0;
    for s in a.iter().map(Term::sign).filter(|s| *s != 0) {
        if previous != 0 && s != previous {
            count += 1;
        }
        previous = s;
    }
    count
}

// A cell represents y=t/(1+t) in (k/span,(k+1)/span), with positive
// local coordinate z such that y=(k+(k+1)z)/(span*(1+z)).
#[derive(Clone, Copy)]
struct Cell {
    k: i128,
    span: i128,
    negative: bool,
}

impl Cell {
    fn offset(self, z: WorkDec, reciprocal: bool) -> Result<Dec> {
        let linear = |mut a, mut b| {
            if reciprocal {
                core::mem::swap(&mut a, &mut b);
            }
            WorkDec::from_i128(a).add(WorkDec::from_i128(b).mul(z)?)
        };
        let numerator = linear(self.k, self.k + 1)?;
        // r=-y for growth below one. Otherwise r=y/(1-y).
        let rate = if self.negative {
            numerator.neg().div(linear(self.span, self.span)?)?
        } else {
            numerator.div(linear(self.span - self.k, self.span - self.k - 1)?)?
        };
        let value = rate.to_dec()?;
        if value.is_zero() || value <= Dec::ONE.neg() {
            return Err(limit());
        }
        Ok(value)
    }
}

fn evaluate(a: &[WorkDec], z: WorkDec) -> Result<WorkDec> {
    a.iter()
        .rev()
        .try_fold(WorkDec::ZERO, |v, c| v.mul(z)?.add(*c))
}

// Descartes has already proved there is precisely one simple positive
// zero. The two sign groups contain disjoint ordered powers, so their
// ratio is strictly monotone. Use guarded arithmetic only for refinement.
fn refine(terms: &[Term], cell: Cell, budget: &mut Budget) -> Result<Dec> {
    budget.charge(terms.len() * 190)?;
    let mut a = terms
        .iter()
        .map(Term::working)
        .collect::<Result<Vec<_>>>()?;
    let at_one = evaluate(&a, WorkDec::ONE)?;
    if at_one.is_zero() {
        return cell.offset(WorkDec::ONE, false);
    }
    let constant = a.iter().find(|c| !c.is_zero()).ok_or_else(limit)?;
    let reciprocal = at_one.neg == constant.neg;
    if reciprocal {
        a.reverse();
    }
    // Find the decade before bisecting, so small changes are resolved as
    // accurately as ordinary ones. Keep the local variable at or below one.
    let mut upper = 0;
    let mut lower = (9 * MAX_WORDS) as i32 + 2;
    while lower - upper > 1 {
        let power = (lower + upper) / 2;
        let x = WorkDec::ONE.mul_pow10(-power)?;
        let value = evaluate(&a, x)?;
        if value.is_zero() {
            return cell.offset(x, reciprocal);
        }
        if value.neg == at_one.neg {
            upper = power;
        } else {
            lower = power;
        }
    }
    let mut lo = WorkDec::ONE.mul_pow10(-lower)?;
    let mut hi = WorkDec::ONE.mul_pow10(-upper)?;
    for _ in 0..152 {
        let mid = lo.add(hi)?.div_u32(2)?;
        let value = evaluate(&a, mid)?;
        if value.is_zero() {
            return cell.offset(mid, reciprocal);
        }
        if value.neg == at_one.neg {
            hi = mid;
        } else {
            lo = mid;
        }
    }
    cell.offset(lo.add(hi)?.div_u32(2)?, reciprocal)
}

fn multiplicity(a: &[Term]) -> usize {
    a.iter().take_while(|c| c.sign() == 0).count()
}

/// Returns all distinct positive growth roots as r=g−1. Every listed
/// interval has one sign variation, or the root was found exactly at a
/// split. A cluster that cannot be separated invalidates the entire call.
/// For multiple roots divide out repeated factors first when possible.
pub fn offsets(coefficients: &[Dec]) -> Result<Vec<Offset>> {
    if !(2..=255).contains(&coefficients.len()) {
        return Err(limit());
    }
    let exponent = coefficients
        .iter()
        .filter(|c| !c.is_zero())
        .map(|c| c.exp_raw())
        .min()
        .ok_or_else(limit)?;
    let p = coefficients
        .iter()
        .map(|c| Term::read(*c, exponent))
        .collect::<Result<Vec<_>>>()?;
    if changes(&p) == 0 {
        return Ok(Vec::new());
    }
    let mut results = Vec::new();
    let mut budget = Budget::new();
    let mut stack = Vec::new();
    for negative in [false, true] {
        let mut a = p.clone();
        if !negative {
            a.reverse();
        }
        shift(&mut a, false, &mut budget)?;
        if !negative {
            let count = multiplicity(&a);
            if count > 0 {
                results.push(Offset {
                    value: Dec::ZERO,
                    repeated: count > 1,
                });
            }
        }
        stack.push((
            a,
            Cell {
                k: 0,
                span: 1,
                negative,
            },
        ));
        while let Some((mut right, cell)) = stack.pop() {
            match changes(&right) {
                0 => continue,
                1 => {
                    results.push(Offset {
                        value: refine(&right, cell, &mut budget)?,
                        repeated: false,
                    });
                    continue;
                }
                _ => {}
            }
            if cell.span >= 1_i128 << 112 {
                return Err(limit());
            }
            // Split at z=1. Relative to the parent polynomial A, the
            // right child is A(1+2z). The left is the same transform
            // with the order of the coefficients reversed on both sides.
            let mut left = right.clone();
            shift(&mut right, true, &mut budget)?;
            let at_mid = multiplicity(&right);
            if at_mid > 0 {
                results.push(Offset {
                    value: cell.offset(WorkDec::ONE, false)?,
                    repeated: at_mid > 1,
                });
            }
            left.reverse();
            shift(&mut left, true, &mut budget)?;
            left.reverse();
            let span = cell.span * 2;
            stack.push((
                right,
                Cell {
                    k: cell.k * 2 + 1,
                    span,
                    negative,
                },
            ));
            stack.push((
                left,
                Cell {
                    k: cell.k * 2,
                    span,
                    negative,
                },
            ));
        }
    }
    results.sort_by_key(|root| root.value);
    if results.windows(2).any(|w| w[0].value == w[1].value) {
        return Err(limit());
    }
    Ok(results)
}

/// Evaluate P(1+r)/(1+r)^n with guards and check the residual against
/// the sum of absolute terms at the actual rounded rate. Include padding.
pub fn discounted_residual(coefficients: &[Dec], rate: Dec) -> Result<Dec> {
    if !(2..=255).contains(&coefficients.len()) || rate <= Dec::ONE.neg() {
        return Err(limit());
    }
    let g = WorkDec::ONE.add(WorkDec::from_dec(rate))?;
    let mut p = WorkDec::ZERO;
    let mut scale = WorkDec::ZERO;
    for c in coefficients {
        let term = WorkDec::from_dec(*c);
        p = p.mul(g)?.add(term)?;
        scale = scale.mul(g)?.add(term.abs())?;
    }
    if scale.is_zero() || p.cmp_abs(scale.mul_pow10(-27)?).is_gt() {
        return Err(limit());
    }
    p.div(g.pow_i64(coefficients.len() as i64 - 1)?)?.to_dec()
}
