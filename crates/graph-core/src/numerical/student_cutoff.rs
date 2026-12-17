//! Resolve the worksheet boundary where one ulp in x can change whether
//! a Student t probability is storable. Rounding the full logarithm first
//! can lose that distinction. Keep two limbs until subtracting the cutoff.
//! This path runs only within 1e-6 of -9999 ln(10), with a = df/2 >= 16.
use core::f64::consts::{LN_10, LN_2};

#[derive(Clone, Copy)]
struct Pair(f64, f64);

const LOG_TWO: Pair = Pair(LN_2, 2.319_046_813_846_299_6e-17);
const LOG_TEN: Pair = Pair(LN_10, -2.170_756_223_382_249_4e-16);
const LOG_TWO_SQRT_PI: Pair = Pair(1.265_512_123_484_645_4, 2.832_344_371_981_691e-17);

impl Pair {
    fn sum(x: f64, y: f64) -> Self {
        let s = x + y;
        let v = s - x;
        Self(s, (x - (s - v)) + (y - v))
    }

    fn add(self, y: Self) -> Self {
        let Self(s, t) = Self::sum(self.0, y.0);
        Self::sum(s, t + (self.1 + y.1))
    }

    fn times(self, y: Self) -> Self {
        let p = self.0 * y.0;
        let rest = libm::fma(self.0, y.0, -p) + (self.0 * y.1 + self.1 * y.0);
        Self::sum(p, rest)
    }

    fn scale(self, y: f64) -> Self {
        self.times(Self(y, 0.0))
    }

    fn over(self, y: Self) -> Self {
        let q = self.0 / y.0;
        let residual = libm::fma(-q, y.0, self.0) + (self.1 - q * y.1);
        Self::sum(q, residual / y.0)
    }

    // Reduce the mantissa so |s| < 0.172 in DLMF 4.6.4.
    fn log_pair(self) -> Self {
        let (mut m, mut e) = libm::frexp(self.0);
        if m < core::f64::consts::FRAC_1_SQRT_2 {
            m *= 2.0;
            e -= 1;
        }
        let y = Self(m, libm::scalbn(self.1, -e));
        let s = y.add(Self(-1.0, 0.0)).over(y.add(Self(1.0, 0.0)));
        let step = s.times(s);
        let mut term = s;
        let mut total = term;
        for k in 1..=16 {
            term = term.times(step);
            total = total.add(term.over(Self(f64::from(2 * k + 1), 0.0)));
        }
        LOG_TWO.scale(f64::from(e)).add(total.scale(2.0))
    }
}

// ln(Gamma(a+1/2) / (Gamma(a) sqrt(a))) from DLMF 5.11.8.
// The next term at a=16 is about 5.1e-20.
fn gamma_adjustment(a: f64) -> f64 {
    let t = 1.0 / (a * a);
    let mut p = -5461.0 / 425984.0;
    for c in [
        691.0 / 180224.0,
        -31.0 / 18432.0,
        17.0 / 14336.0,
        -1.0 / 640.0,
        1.0 / 192.0,
        -0.125,
    ] {
        p = libm::fma(p, t, c);
    }
    p / a
}

fn log_shape(df: f64, x: f64) -> Pair {
    let value = Pair(x, 0.0);
    let nu = Pair(df, 0.0);
    if x > 1e100 {
        value.log_pair().scale(2.0).add(nu.log_pair().scale(-1.0))
    } else {
        value.scale(x).over(nu).add(Pair(1.0, 0.0)).log_pair()
    }
}

// Both functions return ln(probability / 1e-9999).
pub(super) fn tail(df: f64, x: f64, both: bool) -> f64 {
    let a = 0.5 * df;
    let inv = (df / x) / x;
    // Expand (1 + inv * (1-t))^-1/2 in the integral for I_z, where
    // z = df/(df+x²) and the weight on [0,1] is a*t^(a-1).
    // Near the cutoff inv/(a+1) < 0.00005, including at the largest df.
    let mut term = 1.0;
    let mut correction = 0.0;
    for i in 1..=6 {
        let k = f64::from(i);
        term *= (0.5 - k) * inv / (a + k);
        correction += term;
    }
    let log = LOG_TEN
        .scale(9999.0)
        .add(log_shape(df, x).scale(-a))
        .add(LOG_TWO_SQRT_PI.scale(-1.0))
        .add(Pair(a, 0.0).log_pair().scale(-0.5))
        .add(Pair::sum(1.0, inv).log_pair().scale(0.5))
        .add(Pair::sum(gamma_adjustment(a), libm::log1p(correction)));
    if both {
        log.add(LOG_TWO).0
    } else {
        log.0
    }
}

pub(super) fn short_interval(df: f64, x: f64, width: f64, log_average: f64) -> f64 {
    let a = 0.5 * df;
    let shape = log_shape(df, x);
    LOG_TEN
        .scale(9999.0)
        .add(shape.scale(-a))
        .add(shape.scale(-0.5))
        .add(LOG_TWO_SQRT_PI.scale(-1.0))
        .add(LOG_TWO.scale(0.5))
        .add(Pair(width, 0.0).log_pair())
        .add(Pair::sum(gamma_adjustment(a), log_average))
        .0
}
