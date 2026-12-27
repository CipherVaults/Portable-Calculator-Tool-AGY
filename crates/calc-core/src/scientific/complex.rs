//! Exact complex numbers: a pair of the bounded exact values of the real evaluator.
//!
//! As there, nothing is inferred from rounded digits. A missing form only means that
//! the 34-digit result stands alone.
#![forbid(unsafe_code)]

use calc_num::{AngleUnit, Dec};

use super::exact::{special_trig, ExactVal, TrigOutcome};
use crate::fraction::Fraction;

/// The angles in degrees at which sine and cosine have an exact form.
const DIRECTIONS: [i128; 16] = [
    0, 30, 45, 60, 90, 120, 135, 150, 180, -150, -135, -120, -90, -60, -45, -30,
];

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct ExactComplex {
    re: ExactVal,
    im: ExactVal,
}

/// A factor in front of `i`, `pi` or `∠`. It needs brackets as a fraction or a sum.
fn factor(value: ExactVal) -> String {
    let text = value.render();
    if text.contains('/') || text.trim_start_matches('-').contains(['+', '-']) {
        format!("({text})")
    } else {
        text.replace('*', "")
    }
}

impl ExactComplex {
    fn real_value(re: ExactVal) -> Self {
        Self {
            re,
            im: ExactVal::default(),
        }
    }
    fn as_real(&self) -> Option<&ExactVal> {
        self.im.is_zero().then_some(&self.re)
    }
    pub(crate) fn literal(digits: &str) -> Option<Self> {
        ExactVal::from_literal(digits).map(Self::real_value)
    }
    /// A real answer with the exact text that the engine returned for it.
    pub(crate) fn answer(text: &str, dec: Dec) -> Option<Self> {
        ExactVal::reuse(text, dec).map(Self::real_value)
    }
    pub(crate) fn pi() -> Self {
        Self::real_value(ExactVal::pi())
    }
    pub(crate) fn i() -> Self {
        Self {
            re: ExactVal::default(),
            im: ExactVal::constant(1),
        }
    }
    pub(crate) fn re(&self) -> Self {
        Self::real_value(self.re.clone())
    }
    pub(crate) fn im(&self) -> Self {
        Self::real_value(self.im.clone())
    }
    pub(crate) fn zeros(&self) -> [bool; 2] {
        [self.re.is_zero(), self.im.is_zero()]
    }

    /// The decimals of both parts, using the running ones unless they have lost digits,
    /// and whether each decimal is the exact value itself.
    pub(crate) fn decimals(&self, re: Dec, im: Dec) -> [(Dec, bool); 2] {
        [(&self.re, re), (&self.im, im)].map(|(exact, dec)| {
            let dec = match exact.to_dec_exact_single() {
                Ok(Some(value)) => value,
                _ => exact.settle(dec),
            };
            let whole = exact.rational().is_some()
                && ExactVal::from_literal(&dec.to_canonical_string()).as_ref() == Some(exact);
            (dec, whole)
        })
    }
    /// How far those decimals may be off, beyond their own rounding.
    pub(crate) fn doubt(&self) -> [Dec; 2] {
        [self.re.doubt(), self.im.doubt()]
    }
    pub(crate) fn agrees_with(&self, re: Dec, im: Dec) -> bool {
        self.re.agrees_with(re) && self.im.agrees_with(im)
    }

    pub(crate) fn neg(&self) -> Option<Self> {
        Some(Self {
            re: self.re.clone().neg()?,
            im: self.im.clone().neg()?,
        })
    }
    pub(crate) fn conj(&self) -> Option<Self> {
        Some(Self {
            re: self.re.clone(),
            im: self.im.clone().neg()?,
        })
    }
    pub(crate) fn add(&self, b: &Self, sign: i128) -> Option<Self> {
        Some(Self {
            re: self.re.clone().add(b.re.clone(), sign)?,
            im: self.im.clone().add(b.im.clone(), sign)?,
        })
    }
    pub(crate) fn mul(&self, b: &Self) -> Option<Self> {
        Some(Self {
            re: self.re.mul(&b.re)?.add(self.im.mul(&b.im)?, -1)?,
            im: self.re.mul(&b.im)?.add(self.im.mul(&b.re)?, 1)?,
        })
    }
    fn square_sum(&self) -> Option<ExactVal> {
        self.re.mul(&self.re)?.add(self.im.mul(&self.im)?, 1)
    }
    pub(crate) fn div(&self, b: &Self) -> Option<Self> {
        let (top, bottom) = match b.as_real() {
            Some(re) => (self.clone(), re.clone()),
            None => (self.mul(&b.conj()?)?, b.square_sum()?),
        };
        Some(Self {
            re: top.re.div(&bottom)?,
            im: top.im.div(&bottom)?,
        })
    }
    pub(crate) fn abs(&self) -> Option<Self> {
        match (self.re.is_zero(), self.im.is_zero()) {
            (_, true) => self.re.abs_exact(),
            (true, _) => self.im.abs_exact(),
            _ => self.square_sum()?.sqrt(),
        }
        .map(Self::real_value)
    }

    /// The direction in whole degrees, −180 < θ ≤ 180, if it is a special one.
    fn direction(&self) -> Option<i128> {
        let radius = self.abs()?;
        if radius.zeros() == [true; 2] {
            return None;
        }
        let unit = self.div(&radius)?;
        DIRECTIONS
            .into_iter()
            .find(|&degrees| Self::unit_circle(degrees).as_ref() == Some(&unit))
    }
    fn unit_circle(degrees: i128) -> Option<Self> {
        let angle = ExactVal::constant(degrees);
        let part = |name| match special_trig(name, Some(&angle), AngleUnit::Deg) {
            TrigOutcome::Exact { exact, .. } => Some(exact),
            _ => None,
        };
        Some(Self {
            re: part("cos")?,
            im: part("sin")?,
        })
    }
    pub(crate) fn arg(&self, unit: AngleUnit) -> Option<Self> {
        let degrees = ExactVal::constant(self.direction()?);
        match unit {
            AngleUnit::Deg => Some(degrees),
            AngleUnit::Grad => degrees.mul(&ExactVal::constant(10))?.div_const(9),
            AngleUnit::Rad => degrees.mul(&ExactVal::pi())?.div_const(180),
        }
        .map(Self::real_value)
    }
    pub(crate) fn polar(radius: &Self, angle: &Self, unit: AngleUnit) -> Option<Self> {
        Some(Self {
            re: radius.mul(&angle.trig("cos", unit).ok()??)?.re,
            im: radius.mul(&angle.trig("sin", unit).ok()??)?.re,
        })
    }
    /// Sine, cosine or tangent of a real angle. The error is the message of a pole.
    pub(crate) fn trig(&self, name: &str, unit: AngleUnit) -> Result<Option<Self>, &'static str> {
        match special_trig(name, self.as_real(), unit) {
            TrigOutcome::Exact { exact, .. } => Ok(Some(Self::real_value(exact))),
            TrigOutcome::Pole(message) => Err(message),
            TrigOutcome::Approx => Ok(None),
        }
    }

    pub(crate) fn sqrt(&self) -> Option<Self> {
        if let Some(root) = self.as_real().and_then(ExactVal::sqrt) {
            return Some(Self::real_value(root));
        }
        // √z = √((|z| + x)/2) ± i √((|z| − x)/2), with the sign of y.
        let radius = self.abs()?.re;
        let half = |sign| {
            radius
                .clone()
                .add(self.re.clone(), sign)?
                .div_const(2)?
                .sqrt()
        };
        let root = Self {
            re: half(1)?,
            im: half(-1)?,
        };
        [root.clone(), root.conj()?]
            .into_iter()
            .find(|w| w.mul(w).as_ref() == Some(self))
    }
    /// Principal power with an exact real exponent.
    pub(crate) fn pow(&self, exponent: &Self) -> Option<Self> {
        let power = exponent.as_real()?.rational()?;
        if power.den == 1 {
            return self.pow_int(power.num);
        }
        if power.den == 2 {
            return self.sqrt()?.pow_int(power.num);
        }
        let turned = Fraction::new(self.direction()?, 1)?.mul(power)?;
        if turned.den != 1 {
            return None;
        }
        Self::real_value(self.abs()?.re.pow_rat(power)?).mul(&Self::unit_circle(turned.num)?)
    }
    fn pow_int(&self, n: i128) -> Option<Self> {
        if !(-128..=128).contains(&n) {
            return None;
        }
        let one = Self::real_value(ExactVal::constant(1));
        let mut base = if n < 0 { one.div(self)? } else { self.clone() };
        let (mut power, mut out) = (n.unsigned_abs(), one);
        while power > 0 {
            if power % 2 == 1 {
                out = out.mul(&base)?;
            }
            power /= 2;
            if power > 0 {
                base = base.mul(&base)?;
            }
        }
        Some(out)
    }

    /// The text of the rectangular form. A real value has the spelling of the
    /// real evaluator. An imaginary part always ends in `i`, which that
    /// evaluator refuses as an exact answer.
    pub(crate) fn text(&self) -> String {
        let real = self.re.clone().render();
        if self.im.is_zero() {
            return real;
        }
        let factor = factor(self.im.clone());
        let imaginary = match factor.as_str() {
            "1" => "i".to_owned(),
            "-1" => "-i".to_owned(),
            text if text.ends_with("pi") => format!("({text})i"),
            text => format!("{text}i"),
        };
        if self.re.is_zero() {
            imaginary
        } else if imaginary.starts_with('-') {
            real + &imaginary
        } else {
            real + "+" + &imaginary
        }
    }
    /// The same for the polar form, for a real radius and angle.
    pub(crate) fn polar_text(radius: &Self, angle: &Self, unit: AngleUnit) -> Option<String> {
        let theta = match angle.re.pi_multiple() {
            Some(turn) if unit == AngleUnit::Rad && turn.den != 1 => {
                let sign = if turn.num < 0 { "-" } else { "" };
                format!("{sign}({}/{})pi", turn.num.unsigned_abs(), turn.den)
            }
            _ => factor(angle.re.clone()),
        };
        Some(format!("{}∠{theta}", factor(radius.as_real()?.clone())))
    }
}
