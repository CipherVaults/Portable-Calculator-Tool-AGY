//! Convert the exact determinant ratio to a reduced, displayable fraction.
use super::Number;
use core::{cmp::Ordering, fmt::Write};

fn trim(n: &mut Vec<u32>) {
    while n.last() == Some(&0) {
        n.pop();
    }
}
fn compare(a: &[u32], b: &[u32]) -> Ordering {
    a.len()
        .cmp(&b.len())
        .then_with(|| a.iter().rev().cmp(b.iter().rev()))
}
fn subtract(a: &mut Vec<u32>, b: &[u32]) {
    let mut carry = 0i64;
    for (i, x) in a.iter_mut().enumerate() {
        let d = i64::from(*x) - i64::from(b.get(i).copied().unwrap_or(0)) + carry;
        *x = d as u32;
        carry = d >> 32;
    }
    trim(a);
}
fn odd(n: &mut Vec<u32>) -> i32 {
    let words = n.iter().position(|v| *v != 0).unwrap_or(n.len());
    n.drain(..words);
    let bits = n.first().map_or(0, |w| w.trailing_zeros());
    if bits > 0 {
        let mut high = 0;
        for word in n.iter_mut().rev() {
            let v = *word;
            *word = (v >> bits) | high;
            high = v << (32 - bits);
        }
        trim(n);
    }
    32 * words as i32 + bits as i32
}
fn gcd(mut a: Vec<u32>, mut b: Vec<u32>) -> Vec<u32> {
    // Both operands start odd. Removing powers of two from their difference
    // preserves the common odd divisor and strictly decreases the larger operand.
    loop {
        match compare(&a, &b) {
            Ordering::Equal => return a,
            Ordering::Less => {
                subtract(&mut b, &a);
                odd(&mut b);
            }
            Ordering::Greater => {
                subtract(&mut a, &b);
                odd(&mut a);
            }
        }
    }
}
fn shift(n: &mut Vec<u32>, bits: u32) {
    let words = (bits / 32) as usize;
    let bits = bits % 32;
    if bits > 0 {
        let mut carry = 0u32;
        for w in n.iter_mut() {
            let old = *w;
            *w = (old << bits) | carry;
            carry = old >> (32 - bits);
        }
        if carry != 0 {
            n.push(carry);
        }
    }
    if words != 0 {
        n.splice(..0, std::iter::repeat_n(0, words));
    }
}
fn divide(n: &mut Vec<u32>, divisor: &[u32]) {
    if divisor == [1] {
        return;
    }
    let mut rem = Vec::new();
    for w in n.iter_mut().rev() {
        let original = *w;
        *w = 0;
        for bit in (0..32).rev() {
            shift(&mut rem, 1);
            if original & (1 << bit) != 0 {
                if let Some(low) = rem.first_mut() {
                    *low |= 1;
                } else {
                    rem.push(1);
                }
            }
            if compare(&rem, divisor) != Ordering::Less {
                subtract(&mut rem, divisor);
                *w |= 1 << bit;
            }
        }
    }
    trim(n);
}
fn decimal(mut n: Vec<u32>) -> String {
    let mut chunks = Vec::new();
    while !n.is_empty() {
        let mut carry = 0u64;
        for w in n.iter_mut().rev() {
            let v = (carry << 32) | u64::from(*w);
            *w = (v / 1_000_000_000) as u32;
            carry = v % 1_000_000_000;
        }
        chunks.push(carry as u32);
        trim(&mut n);
    }
    let mut text = chunks.pop().unwrap_or(0).to_string();
    for chunk in chunks.iter().rev() {
        let _ = write!(text, "{chunk:09}");
    }
    text
}
impl Number {
    pub fn fraction(&self, b: &Self) -> String {
        if self.zero() {
            return "0".to_owned();
        }
        let mut n = self.limbs.clone();
        let mut d = b.limbs.clone();
        let power = 32 * (self.exponent - b.exponent) + odd(&mut n) - odd(&mut d);
        let divisor = gcd(n.clone(), d.clone());
        divide(&mut n, &divisor);
        divide(&mut d, &divisor);
        if power > 0 {
            shift(&mut n, power as u32);
        } else {
            shift(&mut d, (-power) as u32);
        }
        let mut text = if self.negative ^ b.negative {
            "-".to_owned()
        } else {
            String::new()
        };
        text.push_str(&decimal(n));
        if d != [1] {
            text.push('/');
            text.push_str(&decimal(d));
        }
        text
    }
}
