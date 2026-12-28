//! Exact edges for histograms and frequency polygons.
//!
//! In binary64, 3 * 0.1 is 0.30000000000000004, so a typed 0.3 would land in
//! the bar before its own. Here each edge is a sum of exact decimals, and an
//! observation is compared with that sum. Only a drawn edge is rounded, once,
//! to the nearest binary64 value. No tolerance takes part.
use crate::numerical::typed_decimal::{Total, TypedDecimal};
use crate::numerical::{domain, finite, Result};

pub(super) const LIMIT: usize = 512;

/// Bars of equal width. A bar holds its left edge, and its right edge belongs
/// to the next bar. The width is `(high - low) / parts`, because a width that
/// divides the range of the data, such as 0.7 / 3, need not be a decimal.
pub(super) struct Bars {
    start: TypedDecimal,
    low: TypedDecimal,
    high: TypedDecimal,
    parts: u16,
}

impl Bars {
    pub fn of_width(start: TypedDecimal, width: TypedDecimal) -> Self {
        Self {
            start,
            low: TypedDecimal::ZERO,
            high: width,
            parts: 1,
        }
    }

    /// `parts` equal steps from `low` to `high`, laid out from `start`.
    pub fn dividing(
        start: TypedDecimal,
        low: TypedDecimal,
        high: TypedDecimal,
        parts: u16,
    ) -> Self {
        Self {
            start,
            low,
            high,
            parts,
        }
    }

    pub fn width(&self) -> f64 {
        Total::new(&[(1, self.high), (-1, self.low)]).nearest_part(self.parts)
    }

    /// The point `halves` half steps from the start. Even counts are edges
    /// and odd counts are the middles of the bars.
    fn point(&self, halves: usize) -> Result<f64> {
        let (halves, parts) = (halves as i128, i128::from(self.parts));
        let total = Total::new(&[
            (2 * parts, self.start),
            (halves, self.high),
            (-halves, self.low),
        ]);
        finite(total.nearest_part(2 * self.parts))
    }

    /// `[left, right]` of a bar, as drawn.
    pub fn edges(&self, bar: usize) -> Result<[f64; 2]> {
        let [left, right] = [self.point(2 * bar)?, self.point(2 * bar + 2)?];
        if left >= right {
            return Err(domain("Adjacent bin edges coincide at this precision."));
        }
        Ok([left, right])
    }

    pub fn middle(&self, bar: usize) -> Result<f64> {
        self.point(2 * bar + 1)
    }

    /// Whether `value` lies on the left edge of this bar or past it.
    fn reaches(&self, value: TypedDecimal, bar: usize) -> bool {
        let (bar, parts) = (bar as i128, i128::from(self.parts));
        !Total::new(&[
            (parts, self.start),
            (bar, self.high),
            (-bar, self.low),
            (-parts, value),
        ])
        .is_positive()
    }

    /// The bar of an observation: `None` before the start, and `LIMIT` for
    /// anything past the last bar that a chart can hold.
    pub fn find(&self, value: TypedDecimal) -> Option<usize> {
        if !self.reaches(value, 0) {
            return None;
        }
        // The observation has reached `from` and not `to`.
        let (mut from, mut to) = (0, LIMIT + 1);
        while to - from > 1 {
            let middle = (from + to) / 2;
            if self.reaches(value, middle) {
                from = middle;
            } else {
                to = middle;
            }
        }
        Some(from)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(text: &str) -> TypedDecimal {
        TypedDecimal::parse(text).unwrap()
    }

    #[test]
    fn every_edge_starts_its_own_bar() {
        // Tenths from -25.6 to 25.6, checked against whole numbers.
        let bars = Bars::of_width(d("-25.6"), d("0.1"));
        for k in 0..=LIMIT {
            let tenths = k as i64 - 256;
            assert_eq!(bars.find(d(&format!("{tenths}e-1"))), Some(k));
            // One unit in the 21st place below the edge.
            let below = format!("{}e-21", i128::from(tenths) * 10i128.pow(20) - 1);
            assert_eq!(bars.find(d(&below)), k.checked_sub(1), "{below}");
            let edge: f64 = format!("{tenths}e-1").parse().unwrap();
            assert_eq!(bars.edges(k).unwrap()[0], edge);
        }
        assert_eq!(bars.find(d("1e300")), Some(LIMIT));
    }

    #[test]
    fn a_step_that_no_decimal_holds_still_ends_exactly() {
        for parts in [3u16, 7, 49, 510] {
            let bars = Bars::dividing(d("0.1"), d("0.1"), d("0.8"), parts);
            let last = usize::from(parts);
            assert_eq!(bars.find(d("0.8")), Some(last));
            assert_eq!(bars.find(d("0.79999999999999999999999")), Some(last - 1));
            assert_eq!(bars.edges(last).unwrap()[0], 0.8);
        }
    }
}
