// Copyright 2026 Ahmed Emara
// SPDX-License-Identifier: Apache-2.0

//! Dimension vectors, the dimensioned unit table and the unit-expression parser.
//!
//! Every unit factor is an exact rational of the coherent SI unit of its
//! dimension (SI Brochure 9th ed.; NIST SP 811 for the customary units). The
//! linear factors are cross-checked against the `units-core` catalog in tests.

use crate::error::ScienceError;
use crate::rational::Rat;
use serde::Serialize;

/// Base-dimension exponents in the order `[L, M, T, I, Theta, N, J]`.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize)]
pub struct Dim(pub [i8; 7]);

const BASE_SYMBOLS: [&str; 7] = ["m", "kg", "s", "A", "K", "mol", "cd"];

impl Dim {
    pub const NONE: Dim = Dim([0; 7]);
    pub const THETA: Dim = Dim([0, 0, 0, 0, 1, 0, 0]);

    pub fn as_array(&self) -> [i8; 7] {
        self.0
    }

    pub fn is_dimensionless(&self) -> bool {
        self.0 == [0; 7]
    }

    fn zip(self, o: Dim, f: impl Fn(i8, i8) -> Option<i8>) -> Option<Dim> {
        let mut out = [0i8; 7];
        for (i, slot) in out.iter_mut().enumerate() {
            *slot = f(self.0[i], o.0[i])?;
        }
        Some(Dim(out))
    }

    #[allow(clippy::should_implement_trait)]
    pub fn mul(self, o: Dim) -> Option<Dim> {
        self.zip(o, i8::checked_add)
    }

    #[allow(clippy::should_implement_trait)]
    pub fn div(self, o: Dim) -> Option<Dim> {
        self.zip(o, i8::checked_sub)
    }

    pub fn pow_int(self, n: i64) -> Option<Dim> {
        let n = i8::try_from(n).ok();
        let mut out = [0i8; 7];
        for (i, slot) in out.iter_mut().enumerate() {
            let e = self.0[i];
            *slot = if e == 0 { 0 } else { e.checked_mul(n?)? };
        }
        Some(Dim(out))
    }

    /// Multiply every exponent by the rational `r`; `None` unless every result is an integer.
    pub fn pow_rat(self, r: &Rat) -> Option<Dim> {
        let mut out = [0i8; 7];
        for (i, slot) in out.iter_mut().enumerate() {
            let e = self.0[i];
            if e == 0 {
                continue;
            }
            let v = Rat::from_i64(i64::from(e)).mul(r);
            *slot = i8::try_from(v.to_i64()?).ok()?;
        }
        Some(Dim(out))
    }

    /// Coherent SI rendering, using a named derived unit when one matches exactly.
    pub fn si_symbol(&self) -> String {
        if self.is_dimensionless() {
            return "1".to_string();
        }
        for (sym, d) in NAMED_DERIVED {
            if d.0 == self.0 {
                return (*sym).to_string();
            }
        }
        let mut num = Vec::new();
        let mut den = Vec::new();
        // Mass first reads more naturally ("kg*m^2/s^3").
        for &i in &[1usize, 0, 2, 3, 4, 5, 6] {
            let e = self.0[i];
            let sym = BASE_SYMBOLS[i];
            let piece = |k: i8| {
                if k == 1 {
                    sym.to_string()
                } else {
                    format!("{sym}^{k}")
                }
            };
            if e > 0 {
                num.push(piece(e));
            } else if e < 0 {
                den.push(piece(-e));
            }
        }
        let n = if num.is_empty() {
            "1".to_string()
        } else {
            num.join("*")
        };
        if den.is_empty() {
            n
        } else {
            format!("{n}/{}", den.join("*"))
        }
    }
}

/// Identity of the unit table, recorded in every result (STD-03, SA3-05).
pub const UNIT_TABLE_ID: &str = "pct-science-units";
/// Bump when any unit, factor, offset or kind changes; the digest test then needs updating.
pub const UNIT_TABLE_VERSION: &str = "1";
/// Where the factors come from. Every factor in the table is exact.
pub const UNIT_TABLE_SOURCE: &str = "SI units, prefixes and exact definitions per the SI Brochure (BIPM, 9th edition), eV from the exact elementary charge; other units by their exact international definitions (inch 0.0254 m, pound 0.45359237 kg, standard gravity 9.80665 m/s^2, thermochemical calorie 4.184 J, standard atmosphere 101325 Pa). No measured (CODATA) constants.";

/// The unit table a result was computed with.
#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UnitTableRef {
    pub id: &'static str,
    pub version: &'static str,
    pub source: &'static str,
    /// `fnv1a64:` digest of every unit's symbol, dimension, factor, offset and kind.
    pub digest: String,
}

/// Digest of the unit table's content (not a security hash: it detects unrecorded changes).
pub fn table_digest() -> String {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    let mut feed = |s: &str| {
        for b in s.bytes().chain(std::iter::once(b'\n')) {
            h ^= u64::from(b);
            h = h.wrapping_mul(0x0000_0100_0000_01b3);
        }
    };
    for d in UNITS {
        let kind = match d.kind {
            Kind::Linear => "linear",
            Kind::AbsRatio => "abs_ratio",
            Kind::AbsOffset => "abs_offset",
            Kind::Diff => "diff",
            Kind::BareKelvin => "bare_kelvin",
        };
        feed(&format!(
            "{}|{:?}|{}|{}|{}",
            d.sym, d.dim, d.factor, d.offset, kind
        ));
    }
    for (sym, dim) in NAMED_DERIVED {
        feed(&format!("named|{sym}|{:?}", dim.as_array()));
    }
    format!("fnv1a64:{h:016x}")
}

pub fn table_ref() -> UnitTableRef {
    UnitTableRef {
        id: UNIT_TABLE_ID,
        version: UNIT_TABLE_VERSION,
        source: UNIT_TABLE_SOURCE,
        digest: table_digest(),
    }
}

/// Named derived units preferred when rendering a coherent SI result.
const NAMED_DERIVED: &[(&str, Dim)] = &[
    ("N", Dim([1, 1, -2, 0, 0, 0, 0])),
    ("Pa", Dim([-1, 1, -2, 0, 0, 0, 0])),
    ("J", Dim([2, 1, -2, 0, 0, 0, 0])),
    ("W", Dim([2, 1, -3, 0, 0, 0, 0])),
    ("C", Dim([0, 0, 1, 1, 0, 0, 0])),
    ("V", Dim([2, 1, -3, -1, 0, 0, 0])),
    ("F", Dim([-2, -1, 4, 2, 0, 0, 0])),
    ("ohm", Dim([2, 1, -3, -2, 0, 0, 0])),
    ("S", Dim([-2, -1, 3, 2, 0, 0, 0])),
    ("Wb", Dim([2, 1, -2, -1, 0, 0, 0])),
    ("T", Dim([0, 1, -2, -1, 0, 0, 0])),
    ("H", Dim([2, 1, -2, -2, 0, 0, 0])),
];

/// Temperature interpretation of a `Theta^1` quantity.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum TempKind {
    Absolute,
    Difference,
}

#[derive(Clone, Copy, Debug)]
enum Kind {
    /// Plain linear unit.
    Linear,
    /// Absolute temperature on a ratio scale (kelvin, rankine): zero offset.
    AbsRatio,
    /// Absolute temperature on an offset scale (Celsius, Fahrenheit).
    AbsOffset,
    /// Temperature difference.
    Diff,
    /// Bare `K`: absolute when it stands alone, a plain linear factor inside a compound unit.
    BareKelvin,
}

struct UnitDef {
    sym: &'static str,
    dim: [i8; 7],
    /// Exact factor to the coherent SI unit, as a decimal or `num/den` string.
    factor: &'static str,
    /// Exact SI value of the unit's zero point (absolute offset scales only).
    offset: &'static str,
    kind: Kind,
}

const fn u(sym: &'static str, dim: [i8; 7], factor: &'static str) -> UnitDef {
    UnitDef {
        sym,
        dim,
        factor,
        offset: "0",
        kind: Kind::Linear,
    }
}

const L: [i8; 7] = [1, 0, 0, 0, 0, 0, 0];
const M: [i8; 7] = [0, 1, 0, 0, 0, 0, 0];
const T: [i8; 7] = [0, 0, 1, 0, 0, 0, 0];
const I: [i8; 7] = [0, 0, 0, 1, 0, 0, 0];
const TH: [i8; 7] = [0, 0, 0, 0, 1, 0, 0];
const N: [i8; 7] = [0, 0, 0, 0, 0, 1, 0];
const J: [i8; 7] = [0, 0, 0, 0, 0, 0, 1];
const ONE: [i8; 7] = [0; 7];
const FREQ: [i8; 7] = [0, 0, -1, 0, 0, 0, 0];
const AREA: [i8; 7] = [2, 0, 0, 0, 0, 0, 0];
const VOL: [i8; 7] = [3, 0, 0, 0, 0, 0, 0];
const FORCE: [i8; 7] = [1, 1, -2, 0, 0, 0, 0];
const PRESS: [i8; 7] = [-1, 1, -2, 0, 0, 0, 0];
const ENERGY: [i8; 7] = [2, 1, -2, 0, 0, 0, 0];
const POWER: [i8; 7] = [2, 1, -3, 0, 0, 0, 0];
const CHARGE: [i8; 7] = [0, 0, 1, 1, 0, 0, 0];
const VOLT: [i8; 7] = [2, 1, -3, -1, 0, 0, 0];
const OHM: [i8; 7] = [2, 1, -3, -2, 0, 0, 0];
const FARAD: [i8; 7] = [-2, -1, 4, 2, 0, 0, 0];
const SIEMENS: [i8; 7] = [-2, -1, 3, 2, 0, 0, 0];
const WEBER: [i8; 7] = [2, 1, -2, -1, 0, 0, 0];
const TESLA: [i8; 7] = [0, 1, -2, -1, 0, 0, 0];
const HENRY: [i8; 7] = [2, 1, -2, -2, 0, 0, 0];
const SPEED: [i8; 7] = [1, 0, -1, 0, 0, 0, 0];

/// lbf = 0.45359237 kg * 9.80665 m/s^2 (exact); psi = lbf / in^2 (exact).
const PSI: &str = "4.4482216152605/0.00064516";

static UNITS: &[UnitDef] = &[
    // Length
    u("m", L, "1"),
    u("km", L, "1000"),
    u("cm", L, "0.01"),
    u("mm", L, "0.001"),
    u("um", L, "0.000001"),
    u("µm", L, "0.000001"),
    u("nm", L, "0.000000001"),
    u("in", L, "0.0254"),
    u("ft", L, "0.3048"),
    u("yd", L, "0.9144"),
    u("mi", L, "1609.344"),
    u("nmi", L, "1852"),
    // Mass
    u("kg", M, "1"),
    u("g", M, "0.001"),
    u("mg", M, "0.000001"),
    u("ug", M, "0.000000001"),
    u("t", M, "1000"),
    u("lb", M, "0.45359237"),
    u("oz", M, "0.028349523125"),
    // Time
    u("s", T, "1"),
    u("ms", T, "0.001"),
    u("us", T, "0.000001"),
    u("µs", T, "0.000001"),
    u("ns", T, "0.000000001"),
    u("min", T, "60"),
    u("h", T, "3600"),
    u("d", T, "86400"),
    // Current, amount, luminous intensity
    u("A", I, "1"),
    u("mA", I, "0.001"),
    u("mol", N, "1"),
    u("mmol", N, "0.001"),
    u("cd", J, "1"),
    // Temperature (see the affine rules in quantity.rs)
    UnitDef {
        sym: "K",
        dim: TH,
        factor: "1",
        offset: "0",
        kind: Kind::BareKelvin,
    },
    UnitDef {
        sym: "K_abs",
        dim: TH,
        factor: "1",
        offset: "0",
        kind: Kind::AbsRatio,
    },
    UnitDef {
        sym: "K_diff",
        dim: TH,
        factor: "1",
        offset: "0",
        kind: Kind::Diff,
    },
    UnitDef {
        sym: "degC_abs",
        dim: TH,
        factor: "1",
        offset: "273.15",
        kind: Kind::AbsOffset,
    },
    UnitDef {
        sym: "degC_diff",
        dim: TH,
        factor: "1",
        offset: "0",
        kind: Kind::Diff,
    },
    UnitDef {
        sym: "degF_abs",
        dim: TH,
        factor: "5/9",
        offset: "45967/180",
        kind: Kind::AbsOffset,
    },
    UnitDef {
        sym: "degF_diff",
        dim: TH,
        factor: "5/9",
        offset: "0",
        kind: Kind::Diff,
    },
    UnitDef {
        sym: "degR_abs",
        dim: TH,
        factor: "5/9",
        offset: "0",
        kind: Kind::AbsRatio,
    },
    UnitDef {
        sym: "degR_diff",
        dim: TH,
        factor: "5/9",
        offset: "0",
        kind: Kind::Diff,
    },
    // Dimensionless
    u("1", ONE, "1"),
    u("rad", ONE, "1"),
    u("sr", ONE, "1"),
    // Area, volume, speed
    u("L", VOL, "0.001"),
    u("mL", VOL, "0.000001"),
    u("ha", AREA, "10000"),
    u("km_h", SPEED, "1000/3600"),
    // Frequency, force, pressure
    u("Hz", FREQ, "1"),
    u("kHz", FREQ, "1000"),
    u("MHz", FREQ, "1000000"),
    u("N", FORCE, "1"),
    u("kN", FORCE, "1000"),
    u("lbf", FORCE, "4.4482216152605"),
    u("Pa", PRESS, "1"),
    u("kPa", PRESS, "1000"),
    u("MPa", PRESS, "1000000"),
    u("bar", PRESS, "100000"),
    u("mbar", PRESS, "100"),
    u("atm", PRESS, "101325"),
    u("psi", PRESS, PSI),
    // Energy, power
    u("J", ENERGY, "1"),
    u("kJ", ENERGY, "1000"),
    u("MJ", ENERGY, "1000000"),
    u("Wh", ENERGY, "3600"),
    u("kWh", ENERGY, "3600000"),
    u("cal", ENERGY, "4.184"),
    u("kcal", ENERGY, "4184"),
    u("eV", ENERGY, "1.602176634e-19"),
    u("W", POWER, "1"),
    u("kW", POWER, "1000"),
    u("MW", POWER, "1000000"),
    // Electromagnetic
    u("C", CHARGE, "1"),
    u("V", VOLT, "1"),
    u("mV", VOLT, "0.001"),
    u("kV", VOLT, "1000"),
    u("ohm", OHM, "1"),
    u("Ω", OHM, "1"),
    u("kohm", OHM, "1000"),
    u("F", FARAD, "1"),
    u("uF", FARAD, "0.000001"),
    u("S", SIEMENS, "1"),
    u("Wb", WEBER, "1"),
    u("T", TESLA, "1"),
    u("H", HENRY, "1"),
];

/// Every unit symbol the quantity layer accepts (for help text and tests).
pub fn unit_symbols() -> Vec<&'static str> {
    UNITS.iter().map(|d| d.sym).collect()
}

fn parse_exact(s: &str) -> Option<Rat> {
    match s.split_once('/') {
        Some((a, b)) => Rat::parse_decimal(a)?.div(&Rat::parse_decimal(b)?),
        None => Rat::parse_decimal(s),
    }
}

/// A resolved unit expression.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct UnitSpec {
    /// The expression as written (trimmed); used as the display unit.
    pub symbol: String,
    pub dim: Dim,
    /// Exact factor: `si = value * factor + offset`.
    pub factor: Rat,
    /// Exact SI value of the zero point (non-zero only for offset absolute scales).
    pub offset: Rat,
    /// Temperature interpretation, present only for a single temperature unit.
    pub temp: Option<TempKind>,
    /// True for Celsius/Fahrenheit absolute scales (offset zero point).
    pub offset_scale: bool,
}

impl UnitSpec {
    pub fn dimensionless() -> Self {
        Self {
            symbol: "1".to_string(),
            dim: Dim::NONE,
            factor: Rat::one(),
            offset: Rat::zero(),
            temp: None,
            offset_scale: false,
        }
    }

    /// Coherent SI unit of a dimension, with a temperature kind for `Theta^1`.
    pub fn coherent(dim: Dim, temp: Option<TempKind>) -> Self {
        let symbol = match (dim == Dim::THETA, temp) {
            (true, Some(TempKind::Absolute)) => "K_abs".to_string(),
            (true, Some(TempKind::Difference)) => "K_diff".to_string(),
            _ => dim.si_symbol(),
        };
        Self {
            symbol,
            dim,
            factor: Rat::one(),
            offset: Rat::zero(),
            temp: if dim == Dim::THETA { temp } else { None },
            offset_scale: false,
        }
    }

    /// Exact SI value of `value` expressed in this unit.
    pub fn to_si(&self, value: &Rat) -> Rat {
        value.mul(&self.factor).add(&self.offset)
    }

    /// Exact value in this unit of an SI value.
    pub fn from_si(&self, si: &Rat) -> Rat {
        si.sub(&self.offset)
            .div(&self.factor)
            .unwrap_or_else(Rat::zero)
    }

    /// Exact SI size of an interval (uncertainty) given in this unit: never applies the offset.
    pub fn interval_to_si(&self, value: &Rat) -> Rat {
        value.mul(&self.factor)
    }
}

/// Resolve a unit expression such as `m`, `km`, `m^2`, `m/s^2`, `kg*m^2/s^3`, `J/(kg*K)`, `1` or `degC_abs`.
pub fn parse_unit(expr: &str) -> Result<UnitSpec, ScienceError> {
    let text = expr.trim();
    if text.is_empty() {
        return Err(ScienceError::new(
            "unknown_unit",
            "unit",
            "The unit is empty.",
        ));
    }
    if text.len() > 64 {
        return Err(ScienceError::new(
            "unknown_unit",
            "unit",
            "Unit expressions are limited to 64 characters.",
        ));
    }
    // A single atom keeps its temperature meaning.
    if let Some(def) = UNITS.iter().find(|d| d.sym == text) {
        return Ok(single(def));
    }
    let mut p = UnitParser {
        s: text.as_bytes(),
        pos: 0,
        src: text,
    };
    let (dim, factor) = p.expr()?;
    if p.pos != p.s.len() {
        return Err(ScienceError::new(
            "unknown_unit",
            "unit",
            format!("Could not read the unit '{text}'."),
        ));
    }
    Ok(UnitSpec {
        symbol: text.to_string(),
        dim,
        factor,
        offset: Rat::zero(),
        temp: None,
        offset_scale: false,
    })
}

fn single(def: &UnitDef) -> UnitSpec {
    let (temp, offset_scale) = match def.kind {
        Kind::Linear => (None, false),
        Kind::AbsRatio | Kind::BareKelvin => (Some(TempKind::Absolute), false),
        Kind::AbsOffset => (Some(TempKind::Absolute), true),
        Kind::Diff => (Some(TempKind::Difference), false),
    };
    UnitSpec {
        symbol: def.sym.to_string(),
        dim: Dim(def.dim),
        factor: parse_exact(def.factor).unwrap_or_else(Rat::one),
        offset: parse_exact(def.offset).unwrap_or_else(Rat::zero),
        temp,
        offset_scale,
    }
}

struct UnitParser<'a> {
    s: &'a [u8],
    pos: usize,
    src: &'a str,
}

impl UnitParser<'_> {
    fn err(&self, msg: impl Into<String>) -> ScienceError {
        ScienceError::new("unknown_unit", "unit", msg)
    }

    fn skip_ws(&mut self) {
        while self.s.get(self.pos).is_some_and(|b| *b == b' ') {
            self.pos += 1;
        }
    }

    fn expr(&mut self) -> Result<(Dim, Rat), ScienceError> {
        let (mut dim, mut f) = self.term()?;
        loop {
            self.skip_ws();
            let op = match self.s.get(self.pos) {
                Some(b'*') => b'*',
                Some(b'/') => b'/',
                _ => return Ok((dim, f)),
            };
            self.pos += 1;
            let (d2, f2) = self.term()?;
            if op == b'*' {
                dim = dim
                    .mul(d2)
                    .ok_or_else(|| self.err("Unit exponent out of range."))?;
                f = f.mul(&f2);
            } else {
                dim = dim
                    .div(d2)
                    .ok_or_else(|| self.err("Unit exponent out of range."))?;
                f = f.div(&f2).ok_or_else(|| self.err("Zero unit factor."))?;
            }
        }
    }

    fn term(&mut self) -> Result<(Dim, Rat), ScienceError> {
        self.skip_ws();
        let (dim, f) = if self.s.get(self.pos) == Some(&b'(') {
            self.pos += 1;
            let inner = self.expr()?;
            self.skip_ws();
            if self.s.get(self.pos) != Some(&b')') {
                return Err(self.err("Missing ')' in unit."));
            }
            self.pos += 1;
            inner
        } else {
            let start = self.pos;
            while let Some(b) = self.s.get(self.pos) {
                if matches!(b, b'*' | b'/' | b'^' | b'(' | b')' | b' ') {
                    break;
                }
                self.pos += 1;
            }
            let sym = self.src.get(start..self.pos).unwrap_or("");
            let def = UNITS
                .iter()
                .find(|d| d.sym == sym)
                .ok_or_else(|| self.err(format!("Unknown unit '{sym}'.")))?;
            match def.kind {
                Kind::AbsOffset => {
                    return Err(ScienceError::new(
                        "affine_scaling",
                        "unit",
                        format!("'{sym}' has an offset zero point and cannot be part of a compound unit; use K or {}.", sym.replace("_abs", "_diff")),
                    ))
                }
                Kind::Linear | Kind::AbsRatio | Kind::Diff | Kind::BareKelvin => {}
            }
            (
                Dim(def.dim),
                parse_exact(def.factor).unwrap_or_else(Rat::one),
            )
        };
        self.skip_ws();
        if self.s.get(self.pos) != Some(&b'^') {
            return Ok((dim, f));
        }
        self.pos += 1;
        self.skip_ws();
        let start = self.pos;
        if self.s.get(self.pos) == Some(&b'-') {
            self.pos += 1;
        }
        while self.s.get(self.pos).is_some_and(u8::is_ascii_digit) {
            self.pos += 1;
        }
        let n: i64 = self
            .src
            .get(start..self.pos)
            .and_then(|t| t.parse().ok())
            .ok_or_else(|| self.err("Unit exponents must be whole numbers."))?;
        // Limit exponents even on dimensionless units (km/m)^n, so the exact factor stays small.
        if !(-127..=127).contains(&n) {
            return Err(self.err("Unit exponent out of range (-127 to 127)."));
        }
        let d = dim
            .pow_int(n)
            .ok_or_else(|| self.err("Unit exponent out of range."))?;
        let fp = f
            .pow_int(n)
            .map_err(|_| self.err("Unit factor out of range."))?;
        Ok((d, fp))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_compound_units() {
        let u = parse_unit("m/s^2").unwrap();
        assert_eq!(u.dim, Dim([1, 0, -2, 0, 0, 0, 0]));
        let u = parse_unit("kg*m^2/s^3").unwrap();
        assert_eq!(u.dim.si_symbol(), "W");
        let u = parse_unit("J/(kg*K)").unwrap();
        assert_eq!(u.dim, Dim([2, 0, -2, 0, -1, 0, 0]));
        assert_eq!(u.temp, None);
        let u = parse_unit("m/m").unwrap();
        assert!(u.dim.is_dimensionless());
        assert_eq!(
            parse_unit("in*in").unwrap().factor,
            Rat::parse_decimal("0.00064516").unwrap()
        );
        assert_eq!(parse_unit("degC_abs*m").unwrap_err().code, "affine_scaling");
        assert_eq!(parse_unit("furlong").unwrap_err().code, "unknown_unit");
        assert_eq!(parse_unit("m^x").unwrap_err().code, "unknown_unit");
    }

    #[test]
    fn renders_coherent_units() {
        assert_eq!(Dim([2, 0, 0, 0, 0, 0, 0]).si_symbol(), "m^2");
        assert_eq!(Dim([1, 0, -2, 0, 0, 0, 0]).si_symbol(), "m/s^2");
        assert_eq!(Dim([2, 1, -3, 0, 0, 0, 0]).si_symbol(), "W");
        assert_eq!(Dim([0, 0, -1, 0, 0, 0, 0]).si_symbol(), "1/s");
    }
}
