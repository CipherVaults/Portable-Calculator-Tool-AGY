//! Principal-branch complex expressions for the Calculate worksheet.
//!
//! Every value carries an exact form where one is proven, and a bound on the rounding
//! error of each part. A part no larger than its own error cannot be told from zero, so
//! it is zero. Without that, 2∠π would lie just below the negative real axis.
//!
//! Where such a part decides a side of the cut, or would leave the answer without a part
//! that belongs to it, 34 digits are not enough. The line is then worked out again with
//! about 95, 1,240 and 11,000 digits, until the part shows its sign or counts as 0 by the
//! rule of [`Wide::is_nothing`]. If none of them settles it, the line is refused.
//!
//! Every other rounded answer is worked out once more with 95 digits as well. An answer goes
//! on as Ans or as a letter, and an error in its last digits could pick the side there.
use std::collections::BTreeMap;

use super::wide::{Ball, Mix, Point, Span, Wide, PRECISIONS};
use super::{domain, norm, Complex, Result};
use crate::assurance::Assurance;
use crate::formula::{invalid, number_end, parse_polar, Expr};
use crate::scientific::complex::ExactComplex;
use crate::scientific::ExactClaim;
use calc_num::{AngleUnit, Dec, NumError};
use serde::{Deserialize, Serialize};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Request {
    pub(super) expression: String,
    pub(super) ans: Option<String>,
    /// Values of Ans and of the letters: decimals, or a rectangular pair such as 1-2i.
    #[serde(default)]
    pub(super) bindings: BTreeMap<String, String>,
    /// As in `calc.scientific.document`: the `exact` text that came with a value.
    pub(super) exact: Option<BTreeMap<String, ExactClaim>>,
    #[serde(default = "radians", rename = "angleUnit")]
    pub angle_unit: AngleUnit,
}

fn radians() -> AngleUnit {
    AngleUnit::Rad
}

#[derive(Serialize)]
pub struct Output {
    #[serde(flatten)]
    pub(super) z: Complex,
    pub(super) value: String,
    exact: Option<String>,
    /// Absent for zero, which has no direction.
    polar: Option<Polar>,
    #[serde(rename = "methodMetadata")]
    pub assurance: Assurance,
}

/// The same answer as r∠θ in the requested unit, −half turn < θ ≤ half turn.
#[derive(Serialize)]
struct Polar {
    r: Dec,
    theta: Dec,
    value: String,
    exact: Option<String>,
}

/// The relative error of one rounded operation or kernel, with a margin.
const ROUNDING: &str = "2e-33";
/// The same for a sum of products, which is worked out with 63 digits.
const WORKING: &str = "1e-60";
/// A part has to be this many times its error bound before its sign counts as known.
const CLEAR: i64 = 1000;
/// A typed decimal this close to an exact form cancels it, as in real mode.
const SAME: &str = "1e-28";
/// Digits kept in a polar decimal. It is worked out from rounded parts, so the
/// last few digits of r and θ are not certain.
const POLAR_DIGITS: u32 = 30;
const MAX_BINDINGS: usize = 64;

/// The refusal when no precision tells on which side of the cut a value lies.
const UNDECIDED: &str =
    "This line can't be decided. A part of the number is too close to zero to tell its sign.";
fn undecided() -> NumError {
    domain(UNDECIDED)
}

fn rounding() -> Dec {
    Dec::parse(ROUNDING).unwrap_or(Dec::ZERO)
}
fn working() -> Dec {
    Dec::parse(WORKING).unwrap_or(Dec::ZERO)
}
fn least() -> Dec {
    bounded(Err(NumError::Underflow))
}
/// Error terms never fail a calculation. One outside the decimal range takes its nearest
/// end, so an error is 0 only where the decimal is the value itself.
fn bounded(term: Result<Dec>) -> Dec {
    let end = |exp| Dec::from_parts(false, 1, exp).unwrap_or(Dec::ONE);
    match term {
        Ok(value) => value,
        Err(NumError::Underflow) => end(-9999),
        Err(_) => end(9999),
    }
}
fn times(a: Dec, b: Dec) -> Dec {
    bounded(a.abs().mul(b.abs()))
}
fn over(a: Dec, b: Dec) -> Dec {
    match a.is_zero() {
        true => Dec::ZERO,
        false => bounded(a.abs().div(b.abs())),
    }
}
fn plus(a: Dec, b: Dec) -> Dec {
    bounded(a.add(b))
}
fn both(a: [Dec; 2], b: [Dec; 2]) -> [Dec; 2] {
    [plus(a[0], b[0]), plus(a[1], b[1])]
}
/// Bounds on the parts of a product, from bounds on the parts of its factors.
fn product(a: [Dec; 2], b: [Dec; 2]) -> [Dec; 2] {
    [
        plus(times(a[0], b[0]), times(a[1], b[1])),
        plus(times(a[0], b[1]), times(a[1], b[0])),
    ]
}
fn parts(z: Complex) -> [Dec; 2] {
    [z.re, z.im]
}
/// Error of a product of factors with these errors.
fn carry(a: Complex, a_err: [Dec; 2], b: Complex, b_err: [Dec; 2]) -> [Dec; 2] {
    both(
        both(product(parts(a), b_err), product(parts(b), a_err)),
        product(a_err, b_err),
    )
}
/// Error of an analytic function with these first two derivatives. `reach` compares the
/// size of the error with the distance over which the function changes. Later terms
/// repeat the pattern of the first two, so a part that stays exactly 0 has error 0.
fn spread(err: [Dec; 2], first: Complex, second: Complex, reach: Dec) -> [Dec; 2] {
    both(
        product(parts(first), err),
        product(parts(second), product(err, err)),
    )
    .map(|term| match reach < Dec::HALF {
        true => plus(term, times(term, reach.add(reach).unwrap_or(Dec::ONE))),
        false => times(term, bounded(Err(NumError::Overflow))),
    })
}

#[derive(Clone)]
struct Val {
    z: Complex,
    /// Bounds on the absolute error of the real and the imaginary part.
    err: [Dec; 2],
    exact: Option<ExactComplex>,
    /// The same value with many digits, on a run that has them, and the sizes of the
    /// terms that its parts are the sums of.
    wide: Option<Point>,
    spans: [Span; 2],
    /// Made from terms whose exact sum is not 0 but whose decimals cancel, as in
    /// π − 3.141592653589793238462643383279503. In real mode that is 0 as well.
    cancelled: bool,
    /// A number that isn't 0 was dropped on the way to a part that counts as 0.
    dropped: bool,
    /// Made from a letter that is only known to 34 digits.
    inexact: bool,
}

impl Val {
    /// A number that stands for itself, such as a typed one.
    fn given(z: Complex, exact: Option<ExactComplex>) -> Self {
        Self {
            z,
            err: [Dec::ZERO; 2],
            exact,
            wide: None,
            spans: [Span::NONE; 2],
            cancelled: false,
            dropped: false,
            inexact: false,
        }
    }
    /// The result of an operation. `carried` is the error that its operands bring in.
    fn result(z: Complex, carried: [Dec; 2], exact: Option<ExactComplex>) -> Self {
        let proven = exact.is_some();
        let known = exact.map(|exact| (exact.decimals(z.re, z.im), exact));
        // Terms that cancel down to the last digit leave a decimal 0 for a value that is
        // not zero. That proof can't stand beside its decimal, so go on without it.
        if let Some(([re, im], exact)) =
            known.filter(|([re, im], exact)| exact.zeros() == [re.0.is_zero(), im.0.is_zero()])
        {
            let error = |(part, whole): (Dec, bool)| match whole {
                true => Dec::ZERO,
                false => times(part, rounding()),
            };
            return Self {
                err: both([error(re), error(im)], exact.doubt()),
                ..Self::given(Complex { re: re.0, im: im.0 }, Some(exact))
            };
        }
        let (mut parts, mut err, mut dropped) = ([z.re, z.im], carried, false);
        for (part, err) in parts.iter_mut().zip(&mut err) {
            *err = plus(*err, times(*part, rounding()));
            if part.cmp_abs(*err).is_le() {
                dropped |= !part.is_zero();
                *err = plus(*err, part.abs());
                *part = Dec::ZERO;
            }
        }
        let [re, im] = parts;
        Self {
            err,
            cancelled: proven,
            dropped,
            ..Self::given(Complex { re, im }, None)
        }
    }
    fn real(value: Dec, carried: Dec, exact: Option<ExactComplex>) -> Self {
        Self::result(Complex::real(value), [carried, Dec::ZERO], exact)
    }
    fn exact(
        &self,
        run: impl FnOnce(&ExactComplex) -> Option<ExactComplex>,
    ) -> Option<ExactComplex> {
        self.exact.as_ref().and_then(run)
    }
    fn exact_with(
        &self,
        other: &Self,
        run: impl FnOnce(&ExactComplex, &ExactComplex) -> Option<ExactComplex>,
    ) -> Option<ExactComplex> {
        run(self.exact.as_ref()?, other.exact.as_ref()?)
    }
    /// Is the sign of this part known, 0 included?
    fn clear(&self, part: usize) -> bool {
        let value = if part == 0 { self.z.re } else { self.z.im };
        let err = self.err.get(part).copied().unwrap_or(Dec::ZERO);
        err.is_zero() || value.cmp_abs(times(err, Dec::from_i64(CLEAR))).is_gt()
    }
    /// Did a run with many digits lose too many of them to give 34 good ones?
    fn vague(&self, run: &Wide) -> bool {
        let vague = |ball: &Ball, span| run.is_vague(ball, span, self.inexact);
        let [re, im] = self.spans;
        let wide = self.wide.as_ref().filter(|_| self.exact.is_none());
        wide.is_some_and(|z| vague(&z.re, re) || vague(&z.im, im))
    }
    /// Is the decimal the value itself, and not a rounded one?
    fn is_whole(&self) -> bool {
        self.err == [Dec::ZERO; 2]
    }
    /// The error bounds of the parts that a run with many digits left short of digits.
    fn blur(&self) -> [Dec; 2] {
        let error = |ball: &Ball| match ball.settled() && !ball.sharp() {
            true => ball.error(),
            false => Dec::ZERO,
        };
        let errors = |z: &Point| [error(&z.re), error(&z.im)];
        self.wide.as_ref().map_or([Dec::ZERO; 2], errors)
    }
    fn is_zero(&self) -> bool {
        self.z == Complex::real(Dec::ZERO)
    }
    /// How large the error is beside the value.
    fn doubt(&self) -> Result<Dec> {
        let length = norm(&[self.z.re, self.z.im])?;
        Ok(over(plus(self.err[0], self.err[1]), length))
    }

    fn neg(self) -> Self {
        Self {
            z: Complex {
                re: self.z.re.neg(),
                im: self.z.im.neg(),
            },
            exact: self.exact(ExactComplex::neg),
            wide: self.wide.map(Point::neg),
            ..self
        }
    }
    fn conj(self) -> Self {
        Self {
            z: Complex {
                re: self.z.re,
                im: self.z.im.neg(),
            },
            exact: self.exact(ExactComplex::conj),
            wide: self.wide.map(Point::conj),
            ..self
        }
    }
    fn add(&self, b: &Self) -> Result<Self> {
        let z = Complex {
            re: self.z.re.add(b.z.re)?,
            im: self.z.im.add(b.z.im)?,
        };
        Ok(Self::result(
            z,
            both(self.err, b.err),
            self.exact_with(b, |a, b| a.add(b, 1)),
        ))
    }
    fn mul(&self, b: &Self) -> Result<Self> {
        // Each part is a sum of two products. They are added up with 63 digits, so what is
        // left where they cancel is known to that many digits of their size.
        let own = product(parts(self.z), parts(b.z)).map(|size| times(size, working()));
        Ok(Self::result(
            self.z.mul(b.z)?,
            both(carry(self.z, self.err, b.z, b.err), own),
            self.exact_with(b, ExactComplex::mul),
        ))
    }
    fn div(&self, b: &Self) -> Result<Self> {
        if b.is_zero() && !b.is_whole() {
            // A divisor that rounding hid is not 0.
            return Err(undecided());
        }
        let z = self.z.div(b.z)?;
        let length = norm(&[b.z.re, b.z.im])?;
        // Each part is a sum of two products over |b|², so it can cancel.
        let share = |x: Dec, y: Dec| times(over(x, length), over(y, length));
        let (n, d) = (self.z, b.z);
        let own = [
            plus(share(n.re, d.re), share(n.im, d.im)),
            plus(share(n.im, d.re), share(n.re, d.im)),
        ];
        // The error of 1/b, and then that of a product. Only sizes count here, so a part
        // of 1/b outside the decimal range takes its nearest end.
        let least = |x: Dec| over(over(x, length), length);
        let inverse = Complex {
            re: least(d.re),
            im: least(d.im),
        };
        let size = |a: Complex, b: Complex| {
            let [re, im] = product(parts(a), parts(b));
            Complex { re, im }
        };
        let square = size(inverse, inverse);
        let turned = spread(b.err, square, size(square, inverse), b.doubt()?);
        Ok(Self::result(
            z,
            both(
                carry(self.z, self.err, inverse, turned),
                own.map(|part| times(part, rounding())),
            ),
            self.exact_with(b, ExactComplex::div),
        ))
    }
    fn abs(&self) -> Result<Self> {
        let length = norm(&[self.z.re, self.z.im])?;
        let (moved, doubt) = (plus(self.err[0], self.err[1]), self.doubt()?);
        let carried = if doubt < Dec::HALF {
            plus(
                plus(
                    times(over(self.z.re, length), self.err[0]),
                    times(over(self.z.im, length), self.err[1]),
                ),
                times(moved, doubt),
            )
        } else {
            moved
        };
        Ok(Self::real(length, carried, self.exact(ExactComplex::abs)))
    }
    /// The angle of a value whose side of the cut is known.
    fn arg(&self, unit: AngleUnit) -> Result<Self> {
        let angle = self.z.arg(unit)?;
        let length = norm(&[self.z.re, self.z.im])?;
        // The angle is the imaginary part of ln z, so its error is that of d/z − (d/z)²/2 …
        let one = Complex::real(Dec::ONE);
        let share = [over(self.z.re, length), over(self.z.im, length)];
        let share = product(share, self.err.map(|err| over(err, length)));
        let [_, turned] = spread(share, one, one, self.doubt()?);
        let carried = over(turned, per_radian(unit)?);
        Ok(Self::real(angle, carried, self.exact(|z| z.arg(unit))))
    }
    /// The root of a value whose side of the cut is known.
    fn sqrt(&self) -> Result<Self> {
        let z = self.z.sqrt()?;
        let length = norm(&[z.re, z.im])?;
        let carried = if length.is_zero() {
            [plus(self.err[0], self.err[1]).sqrt()?; 2]
        } else {
            // 1/√z has the parts of √z over |√z|², in size.
            let least = |x: Dec| over(over(x, length), length);
            let [re, im] = [least(z.re), least(z.im)];
            let square = product([re, im], [re, im]);
            let cube = product(square, [re, im]);
            spread(
                self.err,
                Complex { re, im },
                Complex {
                    re: cube[0],
                    im: cube[1],
                },
                self.doubt()?,
            )
        };
        Ok(Self::result(z, carried, self.exact(ExactComplex::sqrt)))
    }
    fn ln(&self) -> Result<Self> {
        let (length, angle) = (self.abs()?, self.arg(AngleUnit::Rad)?);
        if length.is_zero() && !self.is_zero() {
            // The error of one part is larger than the other part.
            return Err(undecided());
        }
        // Near |z| = 1 the logarithm is as small as the rounding of |z|.
        let one = Complex::real(Dec::ONE);
        let doubt = over(length.err[0], length.z.re);
        let [carried, _] = spread([doubt, Dec::ZERO], one, one, doubt);
        Ok(Self::result(
            Complex {
                re: length.z.re.ln()?,
                im: angle.z.re,
            },
            [carried, angle.err[0]],
            None,
        ))
    }
    fn exp(&self) -> Result<Self> {
        let z = Complex::polar(self.z.re.exp()?, self.z.im, AngleUnit::Rad)?;
        let reach = plus(self.err[0], self.err[1]);
        Ok(Self::result(z, spread(self.err, z, z, reach), None))
    }
    fn pow_int(&self, n: i64) -> Result<Self> {
        let one = Self::given(Complex::real(Dec::ONE), ExactComplex::literal("1"));
        let mut base = if n < 0 { one.div(self)? } else { self.clone() };
        let (mut power, mut out) = (n.unsigned_abs(), one);
        while power > 0 {
            if power & 1 != 0 {
                out = out.mul(&base)?;
            }
            power >>= 1;
            if power > 0 {
                base = base.mul(&base)?;
            }
        }
        Ok(out)
    }
    /// The power as a whole number of halves, if this is a real exponent of that kind.
    fn halves(&self) -> Option<i64> {
        let twice = self.z.re.mul(Dec::TWO).ok()?.to_i64_exact()?;
        let fits = self.z.re.to_i64_exact().is_some() || twice.unsigned_abs() <= 1024;
        (self.z.im.is_zero() && fits).then_some(twice)
    }
    fn pow(&self, exponent: &Self) -> Result<Self> {
        if self.is_zero() && !exponent.is_whole() && !exponent.clear(0) {
            // 0 to a power that only rounds to 0 is 0, and not 1.
            return Err(undecided());
        }
        let exact = self.exact_with(exponent, ExactComplex::pow);
        let mut out = match exponent.halves() {
            Some(twice) if twice % 2 == 0 => self.pow_int(twice / 2)?,
            Some(twice) => self.sqrt()?.pow_int(twice)?,
            None if self.is_zero() && exponent.z.im.is_zero() && exponent.z.re.is_positive() => {
                let zero = Self::given(Complex::real(Dec::ZERO), ExactComplex::literal("0"));
                if self.is_whole() {
                    return Ok(zero);
                }
                // A base that rounding hid, or one below the decimal range.
                let end = bounded(Err(NumError::Overflow));
                return Ok(Self::result(zero.z, [end; 2], None));
            }
            None => self.ln()?.mul(exponent)?.exp()?,
        };
        let unsure = plus(exponent.err[0], exponent.err[1]);
        if exponent.halves().is_some() && !unsure.is_zero() && !self.is_zero() {
            // The exponent only rounds to that number: z^(n + d) = z^n · (1 + d · ln z …).
            let size = norm(&[self.z.re, self.z.im])?.ln()?;
            let turn = times(plus(size.abs(), Dec::from_i64(4)), unsure);
            let moved = match turn < Dec::HALF {
                true => times(plus(out.z.re.abs(), out.z.im.abs()), plus(turn, turn)),
                false => bounded(Err(NumError::Overflow)),
            };
            out.err = both(out.err, [moved; 2]);
        }
        Ok(Self::result(out.z, out.err, exact))
    }
    /// r∠θ. A negative r points the other way, so −2∠30 has one meaning.
    fn polar(&self, angle: &Self, unit: AngleUnit) -> Result<Self> {
        if !(self.z.im.is_zero() && angle.z.im.is_zero()) {
            return Err(domain("The angle form needs a real number on each side."));
        }
        let (r, theta) = (self.z.re, angle.z.re);
        let turn = Complex {
            re: theta.cos(unit)?,
            im: theta.sin(unit)?,
        };
        // An angle only moves a point along the circle, so its error is imaginary.
        let moved = times(angle.err[0], per_radian(unit)?);
        let moved = spread([Dec::ZERO, moved], turn, turn, moved);
        Ok(Self::result(
            Complex {
                re: r.mul(turn.re)?,
                im: r.mul(turn.im)?,
            },
            carry(self.z, self.err, turn, moved),
            self.exact_with(angle, |r, theta| ExactComplex::polar(r, theta, unit)),
        ))
    }
    // Euler's exponential identities factor into circular functions of the real
    // part and hyperbolic functions of the imaginary part (in radians).
    fn trig(&self, name: &str, unit: AngleUnit) -> Result<Self> {
        let label = name.to_ascii_lowercase();
        let exact = match &self.exact {
            Some(exact) => exact.trig(&label, unit).map_err(domain)?,
            None => None,
        };
        let scale = per_radian(unit)?;
        let (re, imag) = (self.z.re, self.z.im.mul(scale)?);
        let err = [
            times(self.err[0], scale),
            plus(times(self.err[1], scale), times(imag, rounding())),
        ];
        let reach = plus(err[0], err[1]);
        if name == "TAN" {
            let (z, carried) = if imag.is_zero() && err[1].is_zero() {
                tangent(re.tan(unit)?, err[0])
            } else {
                complex_tangent([re.sin(unit)?, re.cos(unit)?], imag, err)?
            };
            return Ok(Self::result(z, carried, exact));
        }
        let (s, c) = (re.sin(unit)?, re.cos(unit)?);
        let (sh, ch) = (imag.sinh()?, imag.cosh()?);
        let sine = Complex {
            re: s.mul(ch)?,
            im: c.mul(sh)?,
        };
        let cosine = Complex {
            re: c.mul(ch)?,
            im: s.mul(sh)?.neg(),
        };
        let (z, slope) = if name == "SIN" {
            (sine, cosine)
        } else {
            (cosine, sine)
        };
        Ok(Self::result(z, spread(err, slope, z, reach), exact))
    }

    fn polar_form(&self, unit: AngleUnit) -> Result<Option<Polar>> {
        if self.z == Complex::real(Dec::ZERO) {
            return Ok(None);
        }
        let (r, theta) = (self.abs()?, self.arg(unit)?);
        let exact = r.exact.as_ref().zip(theta.exact.as_ref());
        let exact = exact.and_then(|(r, theta)| ExactComplex::polar_text(r, theta, unit));
        let (r, theta) = if exact.is_some() {
            (r.z.re, theta.z.re)
        } else {
            let half = Complex::real(Dec::NEG_ONE).arg(unit)?;
            let half = half.round_significant(POLAR_DIGITS)?;
            let theta = theta.z.re.round_significant(POLAR_DIGITS)?;
            (
                r.z.re.round_significant(POLAR_DIGITS)?,
                if theta == half.neg() { half } else { theta },
            )
        };
        Ok(Some(Polar {
            r,
            theta,
            value: format!(
                "{}∠{}",
                r.to_canonical_string(),
                theta.to_canonical_string()
            ),
            exact,
        }))
    }
}

/// The tangent `t` of a real angle that has this error.
fn tangent(t: Dec, err: Dec) -> (Complex, [Dec; 2]) {
    let slope = plus(Dec::ONE, times(t, t));
    let bend = times(plus(t.abs(), t.abs()), slope);
    let reach = times(err, plus(Dec::ONE, t.abs()));
    let err = [err, Dec::ZERO];
    let carried = spread(err, Complex::real(slope), Complex::real(bend), reach);
    (Complex::real(t), carried)
}
/// tan(x + iy), from the sine and cosine of x and from y in radians, and its error.
fn complex_tangent([s, c]: [Dec; 2], y: Dec, err: [Dec; 2]) -> Result<(Complex, [Dec; 2])> {
    // (sin x·cos x/cosh²y + i·tanh y) / (cos²x + sin²x·tanh²y) adds no terms that cancel,
    // even where tanh y is 1 to all its digits.
    let t = y.tanh()?;
    let flat = s.mul(t)?;
    let size = Dec::dot_product(&[c, flat], &[c, flat])?;
    let narrow = over(Dec::ONE, bounded(y.cosh()));
    let turn = s.mul(c)?;
    let part = turn.mul(narrow).and_then(|v| v.mul(narrow));
    let z = Complex {
        re: part.clone().unwrap_or(Dec::ZERO).div(size)?,
        im: t.div(size)?,
    };
    let lost = if part == Err(NumError::Underflow) {
        least()
    } else {
        Dec::ZERO
    };
    if y.abs() > Dec::from_i64(100_000) && plus(err[1], err[1]) < y.abs() {
        // Here it is ±i to within 1e-40000, for any x.
        let known = turn.is_zero() && err[0].is_zero();
        return Ok((z, [if known { Dec::ZERO } else { least() }, least()]));
    }
    // The derivative has the size 1/(cos²x + sinh²y), and is real if z is on an axis.
    let slope = over(times(narrow, narrow), size);
    let on_axis = z.re.is_zero() || z.im.is_zero();
    let slope = Complex {
        re: slope,
        im: if on_axis { Dec::ZERO } else { slope },
    };
    let [re, im] = product(parts(slope), parts(z)).map(|part| plus(part, part));
    let near = plus(Dec::ONE, plus(z.re.abs(), z.im.abs()));
    let reach = times(plus(err[0], err[1]), near);
    let carried = spread(err, slope, Complex { re, im }, reach);
    Ok((z, both(carried, [lost, Dec::ZERO])))
}

fn per_radian(unit: AngleUnit) -> Result<Dec> {
    match unit {
        AngleUnit::Rad => Ok(Dec::ONE),
        AngleUnit::Deg => Dec::PI.div(Dec::from_i64(180)),
        AngleUnit::Grad => Dec::PI.div(Dec::from_i64(200)),
    }
}

struct Env<'a> {
    ans: Val,
    operands: &'a [Val],
    unit: AngleUnit,
    /// Set on a run with many digits.
    wide: Option<&'a Wide>,
}

/// Work out the same step `from` its operands with many digits, and let it correct the
/// decimals.
fn refine(
    wide: Option<&Wide>,
    mut out: Val,
    how: Mix,
    from: &[&Val],
    run: impl FnOnce(&Wide) -> Option<Point>,
) -> Result<Val> {
    out.cancelled |= from.iter().any(|v| v.cancelled);
    out.dropped |= from.iter().any(|v| v.dropped);
    out.inexact |= from.iter().any(|v| v.inexact);
    match wide {
        Some(wide) => correct(wide, out, how, from, run(wide)),
        None => Ok(out),
    }
}
fn correct(
    wide: &Wide,
    mut out: Val,
    how: Mix,
    from: &[&Val],
    point: Option<Point>,
) -> Result<Val> {
    let mut point = point.filter(|_| wide.may_go_on()).ok_or_else(undecided)?;
    let terms = from
        .iter()
        .filter_map(|v| Some((v.spans, v.wide.as_ref()?)));
    out.spans = Span::mix(how, &point, &terms.collect::<Vec<_>>());
    let [re_err, im_err] = &mut out.err;
    let [re_span, im_span] = &mut out.spans;
    for (part, err, ball, span) in [
        (&mut out.z.re, re_err, &mut point.re, re_span),
        (&mut out.z.im, im_err, &mut point.im, im_span),
    ] {
        // An error of 0 says that the decimal is the value itself.
        let whole = err.is_zero();
        let nothing = !ball.settled() && wide.is_nothing(ball, *span, out.inexact);
        if (whole && part.is_zero()) || (nothing && out.exact.is_none()) {
            // Proven by an exact form, or by operands that have no such part, or 0 to as
            // many digits as it takes.
            *ball = Ball::zero();
        }
        // 0 brings no terms to a later sum.
        *span = match ball.is_zero() {
            true => Span::NONE,
            false => span.with(ball),
        };
        if whole || (out.exact.is_some() && !ball.settled()) {
            continue;
        }
        *part = match ball.settled().then(|| ball.to_dec()) {
            None | Some(Err(NumError::Underflow)) => Dec::ZERO,
            Some(value) => value?,
        };
        *err = match wide.is_exactly(ball, *part) {
            true => Dec::ZERO,
            false => plus(ball.error(), times(*part, rounding())).max(least()),
        };
    }
    out.wide = Some(point);
    Ok(out)
}
impl Env<'_> {
    /// Stop unless it is known whether this part is zero, and what its sign is.
    fn decide(&self, v: &Val, part: usize) -> Result<()> {
        let known = match v.wide.as_ref().zip(self.wide) {
            Some((point, wide)) => {
                let ball = if part == 0 { &point.re } else { &point.im };
                let known = wide.is_known(ball, v.inexact);
                if !known && wide.is_lost(ball, v.spans[part], v.inexact) {
                    wide.give_up();
                }
                known
            }
            None => v.clear(part),
        };
        match known {
            true => Ok(()),
            false => Err(undecided()),
        }
    }
    /// Make sure of the side of the cut, the negative real axis, before a function that
    /// jumps there.
    fn placed(&self, v: Val) -> Result<Val> {
        if v.clear(0) && v.z.re.is_positive() {
            return Ok(v);
        }
        self.directed(v)
    }
    /// The same for an angle, whose own sign counts on the positive side too.
    fn directed(&self, v: Val) -> Result<Val> {
        self.decide(&v, 1)?;
        if v.z.im.is_zero() {
            self.decide(&v, 0)?;
        }
        Ok(v)
    }
    fn pow(&self, a: Val, b: &Val, base_is_e: bool) -> Result<Val> {
        if base_is_e {
            return refine(self.wide, b.exp()?, Mix::Exp, &[b], |w| {
                w.power_of_e(b.wide.as_ref()?)
            });
        }
        // An exponent that only rounds to a whole number of halves is not one.
        let known = b.is_whole();
        let halves = b.halves();
        let whole = halves.filter(|n| n % 2 == 0).map(|n| n / 2);
        let a = match whole.filter(|_| known || self.wide.is_none()) {
            Some(_) => a,
            None => self.placed(a)?,
        };
        let how = match (whole, halves) {
            (Some(n), _) if known => Mix::WholePower(n),
            (_, Some(n)) if known => Mix::Root(n.saturating_abs()),
            _ => Mix::Power,
        };
        refine(self.wide, a.pow(b)?, how, &[&a, b], |w| {
            let (z, exponent) = (a.wide.as_ref()?, b.wide.as_ref()?);
            match (whole, halves) {
                (Some(n), _) if known => w.whole_power(z, n),
                // A power of 0 that has a value is 0.
                _ if z.is_zero() => Some(Point::real(Ball::zero())),
                (_, Some(n)) if known => w.whole_power(&w.root(z)?, n),
                _ => w.power_of_e(&w.times(&w.log(z)?, exponent)),
            }
        })
    }
    fn mul(&self, a: &Val, b: &Val) -> Result<Val> {
        refine(self.wide, a.mul(b)?, Mix::Product, &[a, b], |w| {
            Some(w.times(a.wide.as_ref()?, b.wide.as_ref()?))
        })
    }
    /// A constant, or a value that an exact form or its own digits give in full.
    fn leaf(&self, v: Val, ball: impl FnOnce(&Wide) -> Option<Ball>) -> Result<Val> {
        refine(self.wide, v, Mix::Leaf, &[], |w| ball(w).map(Point::real))
    }
}

fn eval(expr: &Expr, env: &Env) -> Result<Val> {
    let wide = env.wide;
    match expr {
        Expr::Literal(n) => {
            let text = n.to_canonical_string();
            let value = Val::given(Complex::real(*n), ExactComplex::literal(&text));
            env.leaf(value, |w| w.decimal(&text))
        }
        Expr::Name(n) => match n.as_str() {
            "I" => {
                let (re, im) = (Dec::ZERO, Dec::ONE);
                let i = Val::given(Complex { re, im }, Some(ExactComplex::i()));
                refine(wide, i, Mix::Leaf, &[], |_| {
                    Some(Point {
                        re: Ball::zero(),
                        im: Ball::one(),
                    })
                })
            }
            "PI" => env.leaf(pi(), |w| Some(w.pi())),
            "E" => env.leaf(Val::real(Dec::E, Dec::ZERO, None), |w| w.exp(&Ball::one())),
            "ANS" => Ok(env.ans.clone()),
            _ => n
                .strip_prefix('_')
                .and_then(|n| env.operands.get(n.parse::<usize>().ok()?))
                .cloned()
                .ok_or_else(|| domain("Unknown complex expression symbol.")),
        },
        Expr::Unary(a) => Ok(eval(a, env)?.neg()),
        Expr::Binary(op, lhs, rhs) => {
            let (a, b) = (eval(lhs, env)?, eval(rhs, env)?);
            let add = |a: &Val, b: &Val| {
                refine(wide, a.add(b)?, Mix::Sum, &[a, b], |w| {
                    Some(w.plus(a.wide.as_ref()?, b.wide.as_ref()?))
                })
            };
            match op {
                b'+' => add(&a, &b),
                b'-' => add(&a, &b.neg()),
                b'*' => env.mul(&a, &b),
                b'/' => refine(wide, a.div(&b)?, Mix::Quotient, &[&a, &b], |w| {
                    w.ratio(a.wide.as_ref()?, b.wide.as_ref()?)
                }),
                b'^' => {
                    // Other numbers can round to the same digits as e.
                    let base_is_e = matches!(lhs.as_ref(), Expr::Name(name) if name == "E");
                    env.pow(a, &b, base_is_e)
                }
                b'@' => {
                    // Both sides have to be real numbers.
                    env.decide(&a, 1)?;
                    env.decide(&b, 1)?;
                    refine(wide, a.polar(&b, env.unit)?, Mix::Polar, &[&a, &b], |w| {
                        let angle = w.radians(&b.wide.as_ref()?.re, env.unit)?;
                        let (im, re) = w.sin_cos(&angle)?;
                        Some(w.times(a.wide.as_ref()?, &Point { re, im }))
                    })
                }
                b'~' if b.z.im.is_zero() && b.z.re.is_integer() => {
                    let ten = Val::given(Complex::real(Dec::TEN), ExactComplex::literal("10"));
                    let ten = env.leaf(ten, |w| w.decimal("10"))?;
                    env.mul(&a, &env.pow(ten, &b, false)?)
                }
                b'~' => Err(domain("Scientific notation requires an integer exponent.")),
                _ => Err(domain("Unsupported complex operator.")),
            }
        }
        Expr::Call(name, args) if args.len() == 1 => {
            let v = eval(&args[0], env)?;
            let unit = env.unit;
            match name.as_str() {
                "SQRT" => {
                    let v = env.placed(v)?;
                    refine(wide, v.sqrt()?, Mix::Root(2), &[&v], |w| {
                        w.root(v.wide.as_ref()?)
                    })
                }
                "EXP" => refine(wide, v.exp()?, Mix::Exp, &[&v], |w| {
                    w.power_of_e(v.wide.as_ref()?)
                }),
                "ABS" => refine(wide, v.abs()?, Mix::Root(2), &[&v], |w| {
                    w.size(v.wide.as_ref()?).map(Point::real)
                }),
                "ARG" => {
                    let v = env.directed(v)?;
                    let angle = refine(wide, v.arg(unit)?, Mix::Log, &[&v], |w| {
                        w.direction(v.wide.as_ref()?, unit).map(Point::real)
                    })?;
                    env.decide(&angle, 0)?;
                    Ok(angle)
                }
                "REP" | "IMP" => {
                    let real = name == "REP";
                    let (part, err, exact) = if real {
                        (v.z.re, v.err[0], v.exact.as_ref().map(ExactComplex::re))
                    } else {
                        (v.z.im, v.err[1], v.exact.as_ref().map(ExactComplex::im))
                    };
                    Ok(Val {
                        z: Complex::real(part),
                        err: [err, Dec::ZERO],
                        exact,
                        spans: [v.spans[usize::from(!real)], Span::NONE],
                        cancelled: v.cancelled,
                        dropped: v.dropped,
                        inexact: v.inexact,
                        wide: v.wide.map(|z| Point::real(if real { z.re } else { z.im })),
                    })
                }
                "SIN" | "COS" | "TAN" => {
                    let how = if name == "TAN" {
                        Mix::Tangent
                    } else {
                        Mix::Wave
                    };
                    refine(wide, v.trig(name, unit)?, how, &[&v], |w| {
                        let z = v.wide.as_ref()?;
                        let (re, im) = (w.radians(&z.re, unit)?, w.radians(&z.im, unit)?);
                        w.wave(name, &Point { re, im })
                    })
                }
                "LN" => {
                    let v = env.directed(v)?;
                    refine(wide, v.ln()?, Mix::Log, &[&v], |w| w.log(v.wide.as_ref()?))
                }
                "CONJ" | "CONJG" => Ok(v.conj()),
                _ => Err(domain("Unsupported complex function.")),
            }
        }
        _ => Err(domain("Invalid complex expression.")),
    }
}
fn pi() -> Val {
    Val::real(Dec::PI, Dec::ZERO, Some(ExactComplex::pi()))
}

/// Rewrite a source in the characters of the grammar. π, bound letters, and numbers with
/// more digits than a decimal holds, become `(_0)`, `(_1)` and so on. Their values never
/// return to the text, so they cannot change its structure.
fn prepare(
    source: &str,
    bindings: &BTreeMap<String, Val>,
    wide: Option<&Wide>,
) -> Result<(String, Vec<Val>)> {
    let source = source
        .replace('√', "sqrt")
        .replace('−', "-")
        .replace(['×', '·'], "*")
        .replace('÷', "/");
    let bytes = source.as_bytes();
    let (mut text, mut operands) = (String::with_capacity(source.len()), Vec::new());
    let mut hold = |text: &mut String, value: Val| {
        text.push_str(&format!("(_{})", operands.len()));
        operands.push(value);
    };
    let mut at = 0;
    while let Some(ch) = source.get(at..).and_then(|rest| rest.chars().next()) {
        let start = at;
        if ch.is_ascii_digit() || ch == '.' {
            at = number_end(bytes, at);
            let raw = &source[start..at];
            let mantissa = raw.split(['e', 'E']).next().unwrap_or(raw);
            let digits = mantissa.bytes().filter(u8::is_ascii_digit);
            if digits.skip_while(|d| *d == b'0').count() > 34 {
                let value = Val::real(Dec::parse(raw)?, Dec::ZERO, ExactComplex::literal(raw));
                let value = refine(wide, value, Mix::Leaf, &[], |w| {
                    w.decimal(raw).map(Point::real)
                })?;
                hold(&mut text, value);
            } else {
                text.push_str(raw);
            }
        } else if ch.is_ascii_alphabetic() {
            while bytes
                .get(at)
                .is_some_and(|b| b.is_ascii_alphanumeric() || *b == b'_')
            {
                at += 1;
            }
            match bindings.get(&source[start..at]) {
                Some(value) => hold(&mut text, value.clone()),
                None => text.push_str(&source[start..at]),
            }
        } else {
            at += ch.len_utf8();
            match ch {
                'π' => {
                    let pi = refine(wide, pi(), Mix::Leaf, &[], |w| Some(Point::real(w.pi())))?;
                    hold(&mut text, pi);
                }
                '∠' => text.push('@'),
                'ᴇ' => text.push('~'),
                '@' | '~' | '_' => return Err(invalid("Unexpected token in formula.")),
                _ => text.push(ch),
            }
        }
    }
    Ok((text, operands))
}

/// What a run of a line starts from: the values of its letters, and its precision.
struct Run<'a> {
    bindings: BTreeMap<String, Val>,
    ans: Val,
    unit: AngleUnit,
    wide: Option<&'a Wide>,
}
impl<'a> Run<'a> {
    fn plain(wide: Option<&'a Wide>) -> Self {
        let zero = Val::given(Complex::real(Dec::ZERO), ExactComplex::literal("0"));
        let point = || Point::real(Ball::zero());
        Self {
            bindings: BTreeMap::new(),
            ans: Val {
                wide: wide.map(|_| point()),
                ..zero
            },
            unit: AngleUnit::Rad,
            wide,
        }
    }
    fn value(&self, source: &str) -> Result<Val> {
        let (text, operands) = prepare(source, &self.bindings, self.wide)?;
        let expr = parse_polar(&text, &|name| matches!(name, "I" | "PI" | "E" | "ANS"))?;
        let env = Env {
            ans: self.ans.clone(),
            operands: &operands,
            unit: self.unit,
            wide: self.wide,
        };
        let out = eval(&expr, &env)?;
        // A part that rounding hid still belongs to the answer, and to what is made from
        // it later. One below the decimal range can't be shown.
        let same = self.wide.is_none() && out.is_zero() && out.cancelled && !out.dropped;
        let small = if same { Dec::parse(SAME)? } else { least() };
        for (part, err) in out.err.iter().enumerate() {
            if *err > small {
                env.decide(&out, part)?;
            }
        }
        Ok(out)
    }
}

/// Read back an exact complex text that [`ExactComplex::text`] wrote, next to its value.
/// Only the engine's own spelling of a value that agrees with the decimals counts.
fn reuse(text: &str, z: Complex) -> Option<ExactComplex> {
    let plain = |b: u8| b.is_ascii_digit() || b"+-*/()sqrtpi".contains(&b);
    if text.len() > 256 || !text.bytes().all(plain) {
        return None;
    }
    let value = Run::plain(None).value(text).ok()?;
    value
        .exact
        .filter(|e| e.text() == text && e.agrees_with(z.re, z.im))
}

/// Ans or a letter, with the same meaning of `exact` as in `calc.scientific.document`.
fn answer(value: &str, claim: &ExactClaim, wide: Option<&Wide>) -> Result<Val> {
    let typed = Run::plain(wide).value(value)?;
    let exact = match claim {
        ExactClaim::Unstated => return Ok(typed),
        ExactClaim::Text(text) if typed.z.im.is_zero() => ExactComplex::answer(text, typed.z.re),
        ExactClaim::Text(text) => reuse(text, typed.z),
        ExactClaim::Unproven(_) => None,
    };
    let full = exact.as_ref().map(ExactComplex::text);
    let mut out = Val::result(typed.z, [Dec::ZERO; 2], exact);
    out.inexact = full.is_none();
    refine(wide, out, Mix::Sum, &[&typed], |w| match full {
        Some(text) => Run::plain(Some(w)).value(&text).ok()?.wide,
        // More digits than these were lost when the answer was stored.
        None => typed.wide.clone().map(Point::rounded),
    })
}

/// Work out a request with 34 digits, or with the digits of `wide` beside them.
fn attempt(req: &Request, wide: Option<&Wide>) -> Result<Val> {
    let claim = |name: &str| match &req.exact {
        None => &ExactClaim::Unstated,
        Some(claims) => claims
            .get(name)
            .unwrap_or(&ExactClaim::Unproven(serde::de::IgnoredAny)),
    };
    let mut run = Run {
        unit: req.angle_unit,
        ..Run::plain(wide)
    };
    let mut bindings = BTreeMap::new();
    // The first run has checked every letter. More digits only matter for those in the line.
    let line = req.expression.to_ascii_uppercase();
    let used = |name: &str| wide.is_none() || line.contains(&name.to_ascii_uppercase());
    for (name, value) in req.bindings.iter().filter(|(name, _)| used(name)) {
        bindings.insert(name.clone(), answer(value, claim(name), wide)?);
    }
    if let Some(value) = bindings.get("Ans") {
        run.ans = value.clone();
    } else if let Some(value) = &req.ans {
        run.ans = answer(value, claim("Ans"), wide)?;
    }
    run.bindings = bindings;
    run.value(&req.expression)
}

/// The line with more and more digits, until its parts show their signs and enough digits.
fn decided(req: &Request) -> Result<Val> {
    for limbs in PRECISIONS {
        let wide = Wide::new(limbs);
        match attempt(req, Some(&wide)) {
            Ok(v) if v.vague(&wide) => {}
            Err(error) if error == undecided() && !wide.is_hopeless() => {}
            result => return result,
        }
    }
    Err(undecided())
}

pub fn evaluate(req: Request) -> Result<Output> {
    if req.bindings.len() > MAX_BINDINGS {
        return Err(invalid("Invalid document version or bindings."));
    }
    let first = attempt(&req, None);
    let result = match &first {
        Err(error) if *error == undecided() => decided(&req),
        // From here on every digit of the answer counts as right, in Ans or in a letter. The
        // first run only promises the first few of them.
        Ok(v) if !v.is_zero() && !v.is_whole() => {
            let surer = |w: &Val| w.blur().into_iter().zip(v.err).all(|(now, was)| now <= was);
            let more = attempt(&req, Some(&Wide::new(PRECISIONS[0])));
            more.ok().filter(surer).map_or(first.clone(), Ok)
        }
        _ => first,
    };
    let result = result?;
    let z = result.z;
    let value = if z.im.is_zero() {
        z.re.to_canonical_string()
    } else {
        let mut s = if z.re.is_zero() {
            String::new()
        } else {
            z.re.to_canonical_string()
        };
        if z.im.is_negative() {
            s.push('-')
        } else if !s.is_empty() {
            s.push('+')
        }
        if z.im.abs() != Dec::ONE {
            s.push_str(&z.im.abs().to_canonical_string())
        }
        s.push('i');
        s
    };
    let domain = "Complex decimal arithmetic with principal arguments, roots and logarithms.";
    Ok(Output {
        z,
        value,
        polar: result.polar_form(req.angle_unit)?,
        assurance: if result.exact.is_some() {
            Assurance::exact("principal_complex_expression", domain)
        } else {
            Assurance::decimal("principal_complex_expression", domain)
        },
        exact: result.exact.as_ref().map(ExactComplex::text),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn principal_argument_projections_and_trigonometry() {
        for (expr, unit, expected) in [
            ("Arg(i)", AngleUnit::Deg, "90"),
            ("arg(-1-i)", AngleUnit::Grad, "-150"),
            ("ReP(2+3i)", AngleUnit::Rad, "2"),
            ("ImP(2+3i)", AngleUnit::Rad, "3"),
            ("ConJg(2+3i)", AngleUnit::Deg, "2-3i"),
            ("conj(2+3i)", AngleUnit::Rad, "2-3i"),
            ("sin(30)", AngleUnit::Deg, "0.5"),
            ("Cos(100)", AngleUnit::Grad, "0"),
            ("Tan(45)", AngleUnit::Deg, "1"),
        ] {
            let out = evaluate(Request {
                expression: expr.into(),
                ans: None,
                bindings: BTreeMap::new(),
                exact: None,
                angle_unit: unit,
            })
            .unwrap();
            assert_eq!(out.value, expected, "{expr}");
        }
        let parse = |source: &str, unit| {
            let run = Run {
                unit,
                ..Run::plain(None)
            };
            run.value(source).map(|v| v.z)
        };
        for (expr, expected) in [
            ("sin(i)", Dec::ONE.sinh().unwrap()),
            ("tan(i)", Dec::ONE.tanh().unwrap()),
        ] {
            let z = parse(expr, AngleUnit::Rad).unwrap();
            assert_eq!((z.re, z.im), (Dec::ZERO, expected));
        }
        let z = parse("cos(i)", AngleUnit::Rad).unwrap();
        assert_eq!((z.re, z.im), (Dec::ONE.cosh().unwrap(), Dec::ZERO));
        assert!(parse("tan(90)", AngleUnit::Deg).is_err());
        assert!(parse("arg(0)", AngleUnit::Rad).is_err());
        assert!(parse("rep(i,i)", AngleUnit::Rad).is_err());
    }
}
