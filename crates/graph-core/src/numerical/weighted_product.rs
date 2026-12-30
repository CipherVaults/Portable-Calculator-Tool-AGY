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

#[derive(Clone, Default)]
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

fn raw_products(
    x: &[f64],
    y: &[f64],
    frequency: Option<&[f64]>,
) -> (Expansion, Expansion, Expansion, Expansion) {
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
    (w, wx, wy, wxy)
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
    let (w, wx, wy, wxy) = raw_products(x, y, frequency);
    let centered = Expansion::determinant(&w, &wxy, &wx, &wy);
    (wxy.divided_by(1.), centered.divided_by(total))
}

// Form the centered sums before any division. This also preserves a small
// intercept when the input contains an observation far from the other rows.
#[derive(Clone)]
pub(super) struct Projection {
    denominator: Expansion,
    slope: Expansion,
    intercept: Expansion,
    scaled_denominator: (f64, f64, i32),
}

impl Expansion {
    fn determinant(a: &Self, b: &Self, c: &Self, d: &Self) -> Self {
        let mut value = Self::default();
        value.multiply_add(a, b, 1.);
        value.multiply_add(c, d, -1.);
        value
    }

    fn add_scaled(&mut self, other: &Self, factor: f64) {
        if factor == 0.0 {
            return;
        }
        let factor = Part::new(factor, 0);
        for &p in &other.0 {
            for term in p.times(factor) {
                self.add(term);
            }
        }
    }

    // Cancellation in a determinant can leave only a few bits in the
    // highest part. Renormalize the whole sum before dividing, so the
    // correction is below one unit of the leading significand.
    fn normalized(&self) -> (f64, f64, i32) {
        let mut sum = SumAccumulator::default();
        let exponent = self.0.last().map_or(0, |p| p.exponent);
        for p in self.0.iter().rev() {
            sum.add(libm::scalbn(p.fraction, p.exponent - exponent));
        }
        let (hi, lo) = super::two_sum(sum.sum, sum.correction);
        (hi, lo, exponent)
    }

    fn quotient(&self, divisor: &Self) -> f64 {
        self.divide_by_parts(divisor.normalized())
    }

    fn divide_by_parts(&self, (d, dl, de): (f64, f64, i32)) -> f64 {
        let (n, nl, ne) = self.normalized();
        let q = n / d;
        let error = libm::fma(-q, d, n) + nl - q * dl;
        libm::scalbn(q + error / d, ne - de)
    }
}

impl Projection {
    pub(super) fn fit(
        x: &[f64],
        y: &[f64],
        weights: Option<&[f64]>,
    ) -> Result<(Self, Option<f64>)> {
        let (w, wx, wy, wxy) = raw_products(x, y, weights);
        let squares = |values: &[f64]| {
            let mut sum = Expansion::default();
            for (i, &v) in values.iter().enumerate() {
                let point = Part::new(v, 0);
                let k = Part::new(weights.map_or(1.0, |f| f[i]), 0);
                for p in point.times(point) {
                    for s in p.times(k) {
                        sum.add(s);
                    }
                }
            }
            sum
        };
        let wxx = squares(x);
        let wyy = squares(y);
        let xx = Expansion::determinant(&w, &wxx, &wx, &wx);
        if xx.0.is_empty() {
            return Err(domain("Regression requires variation in x."));
        }
        let yy = Expansion::determinant(&w, &wyy, &wy, &wy);
        let xy = Expansion::determinant(&w, &wxy, &wx, &wy);
        let correlation = xy
            .divided_by(1.)
            .correlation(xx.divided_by(1.), yy.divided_by(1.))?;
        let mut line = Self {
            scaled_denominator: xx.normalized(),
            denominator: xx,
            slope: xy,
            intercept: Expansion::determinant(&wxx, &wy, &wxy, &wx),
        };
        // Read each numerator from its largest term down. The stopping
        // test in difference needs the next exponent to bound the rest.
        for sum in [&mut line.intercept, &mut line.slope, &mut line.denominator] {
            sum.0.sort_unstable_by_key(|term| term.exponent);
        }
        Ok((line, correlation))
    }

    pub(super) fn coefficients(&self) -> Result<(f64, f64)> {
        let m = self.slope.quotient(&self.denominator);
        // Preserve exactly representable subnormals but refuse to report a
        // truncated slope as flat or with only a few correct digits.
        if !m.is_finite()
            || (m.abs() < f64::MIN_POSITIVE && {
                let mut rest = self.slope.clone();
                rest.add_scaled(&self.denominator, -m);
                !rest.0.is_empty()
            })
        {
            return Err(crate::GraphError::new(
                "precision_loss",
                None,
                "The regression slope is outside the available resolution. Change units.",
                None,
            ));
        }
        Ok((m, finite(self.intercept.quotient(&self.denominator))?))
    }

    // Form m*x + b - y as a single numerator. Even the best rounded
    // prediction may otherwise hide a small but meaningful residual.
    pub(super) fn difference(&self, x: f64, y: f64) -> f64 {
        let mut terms = [
            (self.intercept.0.as_slice(), Part::new(1., 0)),
            (self.slope.0.as_slice(), Part::new(x, 0)),
            (self.denominator.0.as_slice(), Part::new(-y, 0)),
        ];
        let mut remaining = 0usize;
        for (source, factor) in &mut terms {
            if factor.fraction == 0.0 {
                *source = &[];
            }
            remaining += source.len();
        }
        let mut answer = Expansion::default();
        while remaining != 0 {
            let mut largest = i32::MIN;
            let mut index = 0;
            for (i, (source, factor)) in terms.iter().enumerate() {
                if let Some(p) = source.last() {
                    let power = p.exponent + factor.exponent;
                    if power > largest {
                        largest = power;
                        index = i;
                    }
                }
            }
            // Each unprocessed product is smaller than 2^largest. Only
            // stop when their combined upper bound lies more than 70
            // binary places below the current sum. If leading terms cancel
            // we keep going, all the way to the last part if necessary.
            if let Some(high) = answer.0.last() {
                let bound = largest + (usize::BITS - remaining.leading_zeros()) as i32;
                if high.exponent > bound + 70 {
                    let (v, _, e) = answer.normalized();
                    if v != 0. && Part::new(v, e).exponent > bound + 70 {
                        break;
                    }
                }
            }
            let (source, factor) = &mut terms[index];
            let Some((term, rest)) = source.split_last() else {
                break;
            };
            for part in term.times(*factor) {
                answer.add(part);
            }
            *source = rest;
            remaining -= 1;
        }
        answer.divide_by_parts(self.scaled_denominator)
    }
}
