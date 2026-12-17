//! Exact signed coefficients for Descartes subdivision. A common power
//! of ten cancels from all terms. The only operations needed after input
//! are addition, sign comparison and multiplication by a power of two.
use super::{limit, Result};
use crate::work::{WorkDec, BASE};
use crate::Dec;
use core::cmp::Ordering;

pub(super) const MAX_WORDS: usize = 160;

// Charge the size of the operands before each operation. A failed bound
// abandons the entire solve, never a single branch of it.
pub(super) struct Budget {
    remaining: usize,
}

impl Budget {
    pub(super) fn new() -> Self {
        Self {
            remaining: 6_000_000,
        }
    }

    pub(super) fn charge(&mut self, words: usize) -> Result<()> {
        self.remaining = self.remaining.checked_sub(words).ok_or_else(limit)?;
        Ok(())
    }
}

#[derive(Clone)]
pub(super) struct Term {
    negative: bool,
    // Base 10^9, least significant first. Zero has no limbs.
    words: Vec<u32>,
}

impl Term {
    pub(super) fn read(c: Dec, exponent: i32) -> Result<Self> {
        let mut term = Term {
            negative: c.is_negative(),
            words: Vec::new(),
        };
        let mut n = c.coeff_raw();
        if n == 0 {
            return Ok(term);
        }
        let places = usize::try_from(c.exp_raw() - exponent).map_err(|_| limit())?;
        if places / 9 >= MAX_WORDS {
            return Err(limit());
        }
        term.words.resize(places / 9, 0);
        while n != 0 {
            term.words.push((n % u128::from(BASE)) as u32);
            n /= u128::from(BASE);
        }
        term.scale(10_u64.pow((places % 9) as u32))?;
        Ok(term)
    }

    pub(super) fn sign(&self) -> i8 {
        if self.words.is_empty() {
            0
        } else if self.negative {
            -1
        } else {
            1
        }
    }

    fn scale(&mut self, factor: u64) -> Result<()> {
        // factor <= 2^30, digits and carry < 2^30.
        let mut carry = 0;
        for word in &mut self.words {
            let n = u64::from(*word) * factor + carry;
            *word = (n % BASE) as u32;
            carry = n / BASE;
        }
        while carry > 0 {
            self.words.push((carry % BASE) as u32);
            carry /= BASE;
        }
        if self.words.len() > MAX_WORDS {
            return Err(limit());
        }
        Ok(())
    }

    fn add(&mut self, other: &Term, budget: &mut Budget) -> Result<()> {
        let size = self.words.len().max(other.words.len());
        budget.charge(size + 1)?;
        if other.words.is_empty() {
            return Ok(());
        }
        let same = self.negative == other.negative;
        let swap = !same
            && self
                .words
                .len()
                .cmp(&other.words.len())
                .then_with(|| self.words.iter().rev().cmp(other.words.iter().rev()))
                == Ordering::Less;
        if swap {
            self.negative = other.negative;
        }
        self.words.resize(size, 0);
        let mut carry = 0_i64;
        for (i, a) in self.words.iter_mut().enumerate() {
            let x = i64::from(*a);
            let y = other.words.get(i).copied().map_or(0, i64::from);
            let v = carry
                + if same {
                    x + y
                } else if swap {
                    y - x
                } else {
                    x - y
                };
            *a = v.rem_euclid(BASE as i64) as u32;
            carry = v.div_euclid(BASE as i64);
        }
        if carry > 0 {
            self.words.push(carry as u32);
        }
        if carry < 0 || self.words.len() > MAX_WORDS {
            return Err(limit());
        }
        while self.words.last() == Some(&0) {
            self.words.pop();
        }
        Ok(())
    }

    // Convert only after a single positive root has been isolated. Eight
    // limbs retain at least 64 leading digits, including one guard digit.
    pub(super) fn working(&self) -> Result<WorkDec> {
        let skip = self.words.len().saturating_sub(8);
        let mut a = WorkDec::ZERO;
        for &word in self.words[skip..].iter().rev() {
            a = a.mul_pow10(9)?.add(WorkDec::from_u64(u64::from(word)))?;
        }
        a = a.mul_pow10((skip * 9) as i32)?;
        Ok(if self.negative { a.neg() } else { a })
    }
}

// From ascending coefficients of P(x) to those of P(1+x) or P(1+2x).
pub(super) fn shift(a: &mut [Term], double: bool, budget: &mut Budget) -> Result<()> {
    for bottom in 1..a.len() {
        for j in (bottom..a.len()).rev() {
            let (left, right) = a.split_at_mut(j);
            left[j - 1].add(&right[0], budget)?;
        }
    }
    if double {
        for (mut bits, term) in a.iter_mut().enumerate() {
            while bits > 0 {
                let part = bits.min(30);
                budget.charge(term.words.len() + 1)?;
                term.scale(1_u64 << part)?;
                bits -= part;
            }
        }
    }
    Ok(())
}
