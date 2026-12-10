pub(crate) fn gcd(mut a: i128, mut b: i128) -> i128 {
    while b != 0 {
        (a, b) = (b, a % b);
    }
    a
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct Fraction {
    pub(crate) num: i128,
    pub(crate) den: i128,
}

impl Fraction {
    pub(crate) fn new(num: i128, den: i128) -> Option<Self> {
        let g = gcd(num.checked_abs()?, den.checked_abs()?);
        if den == 0 {
            return None;
        }
        let sign = den.signum();
        Some(Self {
            num: num / g * sign,
            den: den / g * sign,
        })
    }
    pub(crate) fn literal(s: &str) -> Option<Self> {
        let (base, exp) = match s.split_once(['e', 'E']) {
            Some((base, e)) => (base, e.parse::<i32>().ok()?),
            None => (s, 0),
        };
        let (whole, tail) = base.split_once('.').unwrap_or((base, ""));
        let digits = format!("{whole}{tail}").parse::<i128>().ok()?;
        if digits == 0 {
            return Self::new(0, 1);
        }
        let power = exp.checked_sub(i32::try_from(tail.len()).ok()?)?;
        let scale = 10_i128.checked_pow(power.unsigned_abs())?;
        if power >= 0 {
            Self::new(digits.checked_mul(scale)?, 1)
        } else {
            Self::new(digits, scale)
        }
    }
    pub(crate) fn mul(self, b: Self) -> Option<Self> {
        let p = gcd(self.num.checked_abs()?, b.den);
        let q = gcd(b.num.checked_abs()?, self.den);
        Self::new(
            (self.num / p).checked_mul(b.num / q)?,
            (self.den / q).checked_mul(b.den / p)?,
        )
    }
    pub(crate) fn add(self, b: Self) -> Option<Self> {
        let g = gcd(self.den, b.den);
        let a = self.num.checked_mul(b.den / g)?;
        Self::new(
            a.checked_add(b.num.checked_mul(self.den / g)?)?,
            (self.den / g).checked_mul(b.den)?,
        )
    }
}
