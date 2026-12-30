//! Sums of weighted squares and cross products. The final standard
//! deviation can be representable even if a squared value or the variance
//! would round to zero or infinity. Keep the shared power of two separate
//! through division and square root. Frequencies can be fractional.
use super::{domain, finite, Result, SumAccumulator};

#[derive(Clone, Copy, Debug, Default)]
pub(super) struct WeightedProducts {
    terms: SumAccumulator,
    exponent: i32,
}

impl WeightedProducts {
    pub(super) fn add(&mut self, x: f64, y: f64, weight: f64) {
        if weight == 0.0 || x == 0.0 || y == 0.0 {
            return;
        }
        let (a, ax) = libm::frexp(x);
        let (b, bx) = libm::frexp(y);
        let (w, wx) = libm::frexp(weight);
        let exponent = ax + bx + wx;
        // Each nonzero term has a significand between 1/8 and 1 in
        // magnitude. Align powers before accumulating up to 4096 rows.
        if self.terms.sum == 0.0 && self.terms.correction == 0.0 {
            self.exponent = exponent;
        } else if exponent > self.exponent {
            let shift = self.exponent - exponent;
            self.terms.sum = libm::scalbn(self.terms.sum, shift);
            self.terms.correction = libm::scalbn(self.terms.correction, shift);
            self.exponent = exponent;
        }
        let shift = exponent - self.exponent;
        let product = a * b;
        let term = product * w;
        self.terms.add(libm::scalbn(term, shift));
        let tail = libm::fma(a, b, -product) * w + libm::fma(product, w, -term);
        self.terms.add(libm::scalbn(tail, shift));
    }

    fn restore(value: f64, exponent: i32) -> Result<f64> {
        let result = finite(libm::scalbn(value, exponent))?;
        if result == 0.0 && value != 0.0 {
            return Err(domain(
                "A statistic is too small to report. Rescale the data or frequencies.",
            ));
        }
        Ok(result)
    }

    pub(super) fn divided_by(self, divisor: f64) -> Result<f64> {
        let (fraction, exponent) = libm::frexp(divisor);
        Self::restore(self.terms.value() / fraction, self.exponent - exponent)
    }

    pub(super) fn deviation(self, divisor: f64) -> Result<f64> {
        let (fraction, exponent) = libm::frexp(divisor);
        let shift = self.exponent - exponent;
        let ratio = self.terms.value() / fraction;
        let adjusted = libm::scalbn(ratio, shift.rem_euclid(2));
        Self::restore(libm::sqrt(adjusted), shift.div_euclid(2))
    }

    pub(super) fn residual_fraction(self, total: Self) -> Result<Option<f64>> {
        if total.terms.value() == 0.0 {
            return Ok(None);
        }
        let fraction = finite(libm::scalbn(
            self.terms.value() / total.terms.value(),
            self.exponent - total.exponent,
        ))?;
        Ok(Some(fraction))
    }

    pub(super) fn correlation(self, xx: Self, yy: Self) -> Result<Option<f64>> {
        if xx.terms.value() == 0.0 || yy.terms.value() == 0.0 {
            return Ok(None);
        }
        let shift = xx.exponent + yy.exponent;
        let product = libm::scalbn(xx.terms.value() * yy.terms.value(), shift.rem_euclid(2));
        let r = Self::restore(
            self.terms.value() / libm::sqrt(product),
            self.exponent - shift.div_euclid(2),
        )?;
        Ok(Some(r.clamp(-1.0, 1.0)))
    }
}

// The observations can have opposite signs, and both the raw product and
// its centered sum can be many orders of magnitude smaller than the terms.
// Keep non-overlapping partials as in ExactSum, with a separate exponent
// so a large term cannot underflow a small one before it cancels.
#[derive(Clone, Copy)]
struct Part {
    fraction: f64,
    exponent: i32,
}

impl Part {
    fn new(value: f64, shift: i32) -> Self {
        let (fraction, exponent) = libm::frexp(value);
        Self {
            fraction,
            exponent: exponent + shift,
        }
    }

    fn plus(self, other: Self) -> (Self, Self) {
        let (a, b) = if self.exponent >= other.exponent {
            (self, other)
        } else {
            (other, self)
        };
        let shift = b.exponent - a.exponent;
        // The smaller term lies below the half-ulp of even a power of
        // two. Leave both partials alone instead of scaling it to zero.
        if shift < -54 {
            return (a, b);
        }
        let (hi, lo) = super::two_sum(a.fraction, libm::scalbn(b.fraction, shift));
        (Self::new(hi, a.exponent), Self::new(lo, a.exponent))
    }

    fn times(self, other: Self) -> [Self; 2] {
        let exponent = self.exponent + other.exponent;
        let p = self.fraction * other.fraction;
        let err = libm::fma(self.fraction, other.fraction, -p);
        [Self::new(p, exponent), Self::new(err, exponent)]
    }
}

#[derive(Default)]
struct Expansion(Vec<Part>);

impl Expansion {
    fn add(&mut self, mut x: Part) {
        if x.fraction == 0.0 {
            return;
        }
        let mut kept = 0;
        for i in 0..self.0.len() {
            if x.fraction == 0.0 {
                x = self.0[i];
                continue;
            }
            let (hi, lo) = x.plus(self.0[i]);
            if lo.fraction != 0.0 {
                self.0[kept] = lo;
                kept += 1;
            }
            x = hi;
        }
        self.0.truncate(kept);
        if x.fraction != 0.0 {
            self.0.push(x);
        }
    }

    fn multiply_add(&mut self, a: &Self, b: &Self, sign: f64) {
        for &u in &a.0 {
            for &v in &b.0 {
                for mut term in u.times(v) {
                    term.fraction *= sign;
                    self.add(term);
                }
            }
        }
    }

    fn divided_by(&self, divisor: f64) -> WeightedProducts {
        let Some(high) = self.0.last() else {
            return WeightedProducts::default();
        };
        let (fraction, exponent) = libm::frexp(divisor);
        let mut terms = SumAccumulator::default();
        for part in self.0.iter().rev() {
            terms.add(libm::scalbn(part.fraction, part.exponent - high.exponent));
        }
        WeightedProducts {
            terms: SumAccumulator {
                sum: terms.value() / fraction,
                correction: 0.0,
            },
            exponent: high.exponent - exponent,
        }
    }
}

// Return Σwxy and Σw(x−mean_x)(y−mean_y). Form the centered numerator
// exactly before dividing by W. In particular, subtracting the mean from
// each observation first can round away its contribution in only some rows.
pub(super) fn paired_products(
    x: &[f64],
    y: &[f64],
    frequency: Option<&[f64]>,
    total: f64,
) -> (WeightedProducts, WeightedProducts) {
    let (mut w, mut wx, mut wy, mut wxy) = (
        Expansion::default(),
        Expansion::default(),
        Expansion::default(),
        Expansion::default(),
    );
    for (i, (&xi, &yi)) in x.iter().zip(y).enumerate() {
        let weight = frequency.map_or(1.0, |f| f[i]);
        if weight == 0.0 {
            continue;
        }
        let (a, b, k) = (Part::new(xi, 0), Part::new(yi, 0), Part::new(weight, 0));
        w.add(k);
        for part in k.times(a) {
            wx.add(part);
            for term in part.times(b) {
                wxy.add(term);
            }
        }
        for part in k.times(b) {
            wy.add(part);
        }
    }
    let mut centered = Expansion::default();
    centered.multiply_add(&w, &wxy, 1.);
    centered.multiply_add(&wx, &wy, -1.);
    (wxy.divided_by(1.), centered.divided_by(total))
}
