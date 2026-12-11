// Copyright 2026 Ahmed Emara
// SPDX-License-Identifier: Apache-2.0

//! Unit-aware quantities with exact dimension algebra and affine temperature rules.
//!
//! Values are held exactly, in coherent SI units, as rationals. The display unit
//! is kept for output only. Rendering to a 34-digit decimal rounds once.
//!
//! Temperature rules (A4-072, SA-EX-02/03):
//! - absolute + difference = absolute; absolute - absolute = difference;
//! - absolute + absolute, and difference - absolute, are refused (`affine_absolute_addition`);
//! - multiplying, dividing or raising an absolute temperature on an *offset* scale
//!   (degC_abs, degF_abs) is refused (`affine_scaling`). Absolute temperatures on a
//!   ratio scale (K_abs, degR_abs, bare K) may be scaled, as thermodynamic formulas need.
//! - converting an absolute applies the offset; a difference never does.

use crate::error::ScienceError;
use crate::jet::{derivatives, Func};
use crate::rational::Rat;
use crate::units::{parse_unit, Dim, TempKind, UnitSpec};
use calc_num::{Dec, NumError};

/// Errors are the crate-wide structured error; `code` carries the stable code.
pub type QuantityError = ScienceError;

/// The static type of a quantity or model sub-expression.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Ty {
    pub dim: Dim,
    pub temp: Option<TempKind>,
    /// Absolute temperature on an offset scale (Celsius, Fahrenheit).
    pub offset_scale: bool,
}

impl Ty {
    pub fn dimensionless() -> Self {
        Self {
            dim: Dim::NONE,
            temp: None,
            offset_scale: false,
        }
    }

    pub fn from_unit(u: &UnitSpec) -> Self {
        Self {
            dim: u.dim,
            temp: u.temp,
            offset_scale: u.offset_scale,
        }
    }

    fn is_abs(&self) -> bool {
        self.temp == Some(TempKind::Absolute)
    }

    fn is_offset_abs(&self) -> bool {
        self.is_abs() && self.offset_scale
    }

    /// A temperature whose kind (reading or difference) was lost by multiplying or
    /// dividing by another dimensioned quantity, e.g. `(m1*T1 + m2*T2)/(m1 + m2)`.
    pub fn is_unknown_temperature(&self) -> bool {
        self.dim == Dim::THETA && self.temp.is_none()
    }
}

fn unknown_kind_err() -> ScienceError {
    ScienceError::new(
        "temperature_kind_unknown",
        "",
        "This temperature came from multiplying or dividing, so it is not known whether it is a reading or a difference; it can only be combined with differences or other such results, and shown in K.",
    )
}

fn incompatible(a: &Ty, b: &Ty) -> ScienceError {
    ScienceError::new(
        "incompatible_dimensions",
        "",
        format!(
            "Cannot combine {} with {}: the dimensions differ.",
            a.dim.si_symbol(),
            b.dim.si_symbol()
        ),
    )
}

fn range_err() -> ScienceError {
    ScienceError::new("overflow", "", "A unit exponent is out of range.")
}

fn scaling_err() -> ScienceError {
    ScienceError::new(
        "affine_scaling",
        "",
        "A Celsius or Fahrenheit temperature cannot be multiplied, divided or raised to a power; convert it to K_abs first, or use a difference.",
    )
}

fn kind_after(dim: Dim, temp: Option<TempKind>) -> Option<TempKind> {
    if dim == Dim::THETA {
        temp
    } else {
        None
    }
}

pub(crate) fn ty_add(a: &Ty, b: &Ty) -> Result<Ty, ScienceError> {
    if a.dim != b.dim {
        return Err(incompatible(a, b));
    }
    if a.dim != Dim::THETA {
        return Ok(Ty {
            dim: a.dim,
            temp: None,
            offset_scale: false,
        });
    }
    if a.is_unknown_temperature() || b.is_unknown_temperature() {
        // Unknown with unknown or with a difference stays unknown; with a reading it is refused.
        if a.is_abs() || b.is_abs() {
            return Err(unknown_kind_err());
        }
        return Ok(Ty {
            dim: a.dim,
            temp: None,
            offset_scale: false,
        });
    }
    match (a.is_abs(), b.is_abs()) {
        (true, true) => Err(ScienceError::new(
            "affine_absolute_addition",
            "",
            "Two absolute temperatures cannot be added; subtract them for a difference, or add a difference to one.",
        )),
        (true, false) => Ok(a.clone()),
        (false, true) => Ok(b.clone()),
        (false, false) => Ok(Ty { dim: a.dim, temp: Some(TempKind::Difference), offset_scale: false }),
    }
}

pub(crate) fn ty_sub(a: &Ty, b: &Ty) -> Result<Ty, ScienceError> {
    if a.dim != b.dim {
        return Err(incompatible(a, b));
    }
    if a.dim != Dim::THETA {
        return Ok(Ty {
            dim: a.dim,
            temp: None,
            offset_scale: false,
        });
    }
    if a.is_unknown_temperature() || b.is_unknown_temperature() {
        // Unknown with unknown or with a difference stays unknown; with a reading it is refused.
        if a.is_abs() || b.is_abs() {
            return Err(unknown_kind_err());
        }
        return Ok(Ty {
            dim: a.dim,
            temp: None,
            offset_scale: false,
        });
    }
    match (a.is_abs(), b.is_abs()) {
        (true, true) => Ok(Ty {
            dim: a.dim,
            temp: Some(TempKind::Difference),
            offset_scale: false,
        }),
        (true, false) => Ok(a.clone()),
        (false, true) => Err(ScienceError::new(
            "affine_absolute_addition",
            "",
            "Subtracting an absolute temperature from a difference has no meaning.",
        )),
        (false, false) => Ok(Ty {
            dim: a.dim,
            temp: Some(TempKind::Difference),
            offset_scale: false,
        }),
    }
}

pub(crate) fn ty_mul(a: &Ty, b: &Ty, divide: bool) -> Result<Ty, ScienceError> {
    if a.is_offset_abs() || b.is_offset_abs() {
        return Err(scaling_err());
    }
    let dim = if divide {
        a.dim.div(b.dim)
    } else {
        a.dim.mul(b.dim)
    }
    .ok_or_else(range_err)?;
    let temp = if b.dim.is_dimensionless() {
        a.temp
    } else if a.dim.is_dimensionless() && !divide {
        b.temp
    } else {
        None
    };
    Ok(Ty {
        dim,
        temp: kind_after(dim, temp),
        offset_scale: false,
    })
}

pub(crate) fn ty_pow_int(a: &Ty, n: i64) -> Result<Ty, ScienceError> {
    if n == 1 {
        return Ok(a.clone());
    }
    if a.is_offset_abs() {
        return Err(scaling_err());
    }
    let dim = a.dim.pow_int(n).ok_or_else(range_err)?;
    Ok(Ty {
        dim,
        temp: None,
        offset_scale: false,
    })
}

pub(crate) fn ty_pow_rat(a: &Ty, r: &Rat) -> Result<Ty, ScienceError> {
    if a.is_offset_abs() {
        return Err(scaling_err());
    }
    let dim = a.dim.pow_rat(r).ok_or_else(|| {
        ScienceError::new(
            "dimension_exponent_not_integral",
            "",
            format!(
                "{} raised to this power would need a fractional unit exponent.",
                a.dim.si_symbol()
            ),
        )
    })?;
    Ok(Ty {
        dim,
        temp: None,
        offset_scale: false,
    })
}

pub(crate) fn ty_func(f: Func, a: &Ty) -> Result<Ty, ScienceError> {
    match f {
        Func::Sqrt => ty_pow_rat(a, &Rat::ratio(1, 2).unwrap_or_else(Rat::one)),
        Func::Abs => {
            if a.is_offset_abs() {
                return Err(scaling_err());
            }
            Ok(a.clone())
        }
        _ => {
            if !a.dim.is_dimensionless() {
                return Err(ScienceError::new(
                    "dimensioned_function_argument",
                    "",
                    format!(
                        "{}() needs a dimensionless argument, not {}.",
                        f.name(),
                        a.dim.si_symbol()
                    ),
                ));
            }
            Ok(Ty::dimensionless())
        }
    }
}

/// A value with a unit.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Quantity {
    si: Rat,
    ty: Ty,
    unit: UnitSpec,
    exact: bool,
}

fn num_err(e: NumError) -> ScienceError {
    ScienceError::from_num(&e, "")
}

impl Quantity {
    /// `value` expressed in the unit expression `unit`.
    pub fn new(value: Dec, unit: &str) -> Result<Self, ScienceError> {
        let spec = parse_unit(unit)?;
        Ok(Self::from_spec(Rat::from_dec(value), spec))
    }

    /// Parse a decimal string and a unit.
    pub fn parse(value: &str, unit: &str) -> Result<Self, ScienceError> {
        let v = Dec::parse(value).map_err(|e| ScienceError::from_num(&e, "value"))?;
        Self::new(v, unit)
    }

    fn from_spec(value: Rat, spec: UnitSpec) -> Self {
        Self {
            si: spec.to_si(&value),
            ty: Ty::from_unit(&spec),
            unit: spec,
            exact: true,
        }
    }

    pub fn dim(&self) -> Dim {
        self.ty.dim
    }

    pub fn temperature(&self) -> Option<TempKind> {
        self.ty.temp
    }

    pub fn unit_symbol(&self) -> &str {
        &self.unit.symbol
    }

    /// False once a rounded (transcendental) step entered the value.
    pub fn is_exact(&self) -> bool {
        self.exact
    }

    pub fn si_exact(&self) -> &Rat {
        &self.si
    }

    pub fn si_value(&self) -> Result<Dec, ScienceError> {
        self.si.to_dec().map_err(num_err)
    }

    pub fn display_value(&self) -> Result<Dec, ScienceError> {
        self.unit.from_si(&self.si).to_dec().map_err(num_err)
    }

    /// The SI value as a canonical 34-digit string; an error (never an empty string) when
    /// the value is outside the 34-digit range.
    pub fn si_value_string(&self) -> Result<String, ScienceError> {
        self.si_value().map(|d| d.to_canonical_string())
    }

    /// The value in its display unit as a canonical 34-digit string, or the range error.
    pub fn display_value_string(&self) -> Result<String, ScienceError> {
        self.display_value().map(|d| d.to_canonical_string())
    }

    fn with(si: Rat, ty: Ty, unit: UnitSpec, exact: bool) -> Self {
        Self {
            si,
            ty,
            unit,
            exact,
        }
    }

    fn coherent(ty: &Ty) -> UnitSpec {
        UnitSpec::coherent(ty.dim, ty.temp)
    }

    pub fn add(&self, o: &Quantity) -> Result<Quantity, ScienceError> {
        let ty = ty_add(&self.ty, &o.ty)?;
        let unit = if o.ty.is_abs() && !self.ty.is_abs() {
            o.unit.clone()
        } else {
            self.unit.clone()
        };
        Ok(Self::with(
            self.si.add(&o.si),
            ty,
            unit,
            self.exact && o.exact,
        ))
    }

    pub fn sub(&self, o: &Quantity) -> Result<Quantity, ScienceError> {
        let ty = ty_sub(&self.ty, &o.ty)?;
        let unit = if self.ty.is_abs() && o.ty.is_abs() {
            Self::coherent(&ty)
        } else {
            self.unit.clone()
        };
        Ok(Self::with(
            self.si.sub(&o.si),
            ty,
            unit,
            self.exact && o.exact,
        ))
    }

    fn product(&self, o: &Quantity, divide: bool) -> Result<Quantity, ScienceError> {
        let ty = ty_mul(&self.ty, &o.ty, divide)?;
        let si = if divide {
            self.si
                .div(&o.si)
                .ok_or_else(|| num_err(NumError::DivideByZero))?
        } else {
            self.si.mul(&o.si)
        };
        let unit = if o.ty.dim.is_dimensionless() {
            self.unit.clone()
        } else if self.ty.dim.is_dimensionless() && !divide {
            o.unit.clone()
        } else {
            Self::coherent(&ty)
        };
        // A plain dimensionless display unit keeps a temperature result readable.
        Ok(Self::with(si, ty, unit, self.exact && o.exact))
    }

    pub fn mul(&self, o: &Quantity) -> Result<Quantity, ScienceError> {
        self.product(o, false)
    }

    pub fn div(&self, o: &Quantity) -> Result<Quantity, ScienceError> {
        self.product(o, true)
    }

    /// Raise to a dimensionless exponent.
    pub fn pow(&self, exponent: &Quantity) -> Result<Quantity, ScienceError> {
        if !exponent.ty.dim.is_dimensionless() {
            return Err(ScienceError::new(
                "dimensioned_function_argument",
                "",
                "An exponent must be dimensionless.",
            ));
        }
        let r = exponent.si.clone();
        if let Some(n) = r.to_i64() {
            let ty = ty_pow_int(&self.ty, n)?;
            if n == 0 && self.si.is_zero() {
                return Err(num_err(NumError::Domain("0^0 is undefined.".to_string())));
            }
            let si = self.si.pow_int(n).map_err(num_err)?;
            let unit = if n == 1 {
                self.unit.clone()
            } else {
                Self::coherent(&ty)
            };
            return Ok(Self::with(si, ty, unit, self.exact && exponent.exact));
        }
        let ty = ty_pow_rat(&self.ty, &r)?;
        if self.si.is_negative() {
            return Err(num_err(NumError::Domain(
                "A negative base needs a whole-number exponent.".to_string(),
            )));
        }
        // Exact when the exponent is 1/2 and the value is a perfect square.
        let half = Rat::ratio(1, 2).unwrap_or_else(Rat::one);
        let (si, exact) = if r == half {
            let s = Rat::from_dec(self.si.sqrt_to_dec().map_err(num_err)?);
            let ex = s.mul(&s) == self.si;
            (s, ex)
        } else {
            let p = self
                .si
                .to_dec()
                .map_err(num_err)?
                .pow(r.to_dec().map_err(num_err)?)
                .map_err(num_err)?;
            (Rat::from_dec(p), false)
        };
        Ok(Self::with(
            si,
            ty.clone(),
            Self::coherent(&ty),
            self.exact && exponent.exact && exact,
        ))
    }

    pub fn sqrt(&self) -> Result<Quantity, ScienceError> {
        let half = Self::from_spec(
            Rat::ratio(1, 2).unwrap_or_else(Rat::one),
            UnitSpec::dimensionless(),
        );
        self.pow(&half)
    }

    /// Apply an elementary function (angles in radians).
    pub fn apply(&self, f: Func) -> Result<Quantity, ScienceError> {
        if f == Func::Sqrt {
            return self.sqrt();
        }
        let ty = ty_func(f, &self.ty)?;
        let (ds, exact) = derivatives(f, &self.si, 0)
            .map_err(|e| ScienceError::new(e.code(), "", e.message()))?;
        let v = ds.into_iter().next().unwrap_or_else(Rat::zero);
        let unit = if f == Func::Abs {
            self.unit.clone()
        } else {
            UnitSpec::dimensionless()
        };
        Ok(Self::with(v, ty, unit, self.exact && exact))
    }

    /// Express in another unit of the same dimension (offsets apply to absolute temperatures only).
    pub fn convert(&self, unit: &str) -> Result<Quantity, ScienceError> {
        let mut spec = parse_unit(unit)?;
        if spec.dim != self.ty.dim {
            return Err(incompatible(&self.ty, &Ty::from_unit(&spec)));
        }
        if spec.symbol == "K" {
            // Bare K takes the kind of the quantity it receives.
            spec.temp = self.ty.temp;
        }
        if self.ty.is_unknown_temperature() && (spec.temp.is_some() || spec.offset_scale) {
            // Converting would assert a kind (and maybe apply an offset) that is not known.
            return Err(unknown_kind_err().with_field("unit"));
        }
        if let (Some(a), Some(b)) = (self.ty.temp, spec.temp) {
            if a != b {
                return Err(ScienceError::new(
                    "temperature_kind_mismatch",
                    "unit",
                    "An absolute temperature and a temperature difference cannot be converted into each other.",
                ));
            }
        }
        let ty = Ty {
            dim: self.ty.dim,
            temp: self.ty.temp.or(spec.temp),
            offset_scale: spec.offset_scale,
        };
        Ok(Self::with(self.si.clone(), ty, spec, self.exact))
    }
}
