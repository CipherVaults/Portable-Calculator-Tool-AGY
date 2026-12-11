// Copyright 2026 Ahmed Emara
// SPDX-License-Identifier: Apache-2.0

//! First-order uncertainty propagation (JCGM 100 law of propagation) with
//! sensitivities, an optional expanded uncertainty, and the GUM second-order
//! nonlinearity check.
//!
//! Method:
//! - inputs are exact rationals in coherent SI units (offsets apply to absolute
//!   temperatures; uncertainties convert as intervals, never with an offset);
//! - the model is evaluated once as a truncated Taylor jet over exact rationals,
//!   so the value and every sensitivity come from the same pass;
//! - `u_c^2 = c^T V c` with `V_ij = r_ij u_i u_j`, exact; `u_c` is rounded once;
//! - a missing uncertainty or correlation is never assumed to be zero;
//! - an invalid correlation matrix is refused with a reason and never repaired;
//! - with a coverage factor `k`, `U = k u_c` is reported with no coverage-probability claim.
//!
//! The nonlinearity check adds the GUM second-order term for independent inputs,
//! `sum_ij (f_ij^2 / 2 + f_i f_ijj) u_i^2 u_j^2`, and flags the result when
//! `|u2^2 - u1^2| / u1^2` exceeds the threshold (default 0.05, a non-blocking warning).
//! The second-order term can be negative; when the second-order total is not positive
//! it is not a variance, and the result is `inconclusive`
//! (`second_order_estimate_not_positive`): use the Monte Carlo check instead.
//!
//! `u_c^2` is exact for exact sensitivities; with elementary functions the sensitivities
//! carry the 34-digit rounding described in the crate docs. That numerical rounding is
//! separate from, and far smaller than, the uncertainty being reported.

use crate::error::ScienceError;
use crate::jet::{Jet, JetSpace};
use crate::model::Model;
use crate::quantity::Ty;
use crate::rational::Rat;
use crate::units::{parse_unit, Dim, UnitSpec};
use serde::{Deserialize, Serialize};

/// Most inputs one propagation accepts.
pub const MAX_INPUTS: usize = 32;
/// Default nonlinearity threshold on the variance ratio.
pub const DEFAULT_THRESHOLD: &str = "0.05";
/// Accepted range for a caller's threshold override.
pub const THRESHOLD_MIN: &str = "0.001";
pub const THRESHOLD_MAX: &str = "0.5";

/// One input quantity, as decimal strings.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct InputSpec {
    pub name: String,
    pub value: String,
    /// `None` (absent or JSON null) is refused with `missing_uncertainty`.
    #[serde(default)]
    pub standard_uncertainty: Option<String>,
    /// Unit expression; `None` means dimensionless.
    #[serde(default)]
    pub unit: Option<String>,
    /// Only `"normal"` is accepted; used by the Monte Carlo check.
    #[serde(default)]
    pub distribution: Option<String>,
}

/// How the inputs depend on each other.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum CorrelationSpec {
    /// The string `"identity"`: the inputs are stated to be independent.
    Named(String),
    /// A full correlation matrix of decimal strings.
    Matrix(Vec<Vec<String>>),
}

/// A propagation request (schema `uncertainty_propagate_request`).
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PropagateRequest {
    #[serde(default)]
    pub schema_version: Option<String>,
    pub model: String,
    pub inputs: Vec<InputSpec>,
    /// Required when there is more than one input; absence is never read as zero correlation.
    #[serde(default)]
    pub correlation: Option<CorrelationSpec>,
    #[serde(default)]
    pub coverage_factor: Option<String>,
    /// Defaults to on.
    #[serde(default)]
    pub nonlinearity_check: Option<bool>,
    /// Override of the 0.05 threshold, within 0.001..=0.5.
    #[serde(default)]
    pub nonlinearity_threshold: Option<String>,
}

/// The nonlinearity block of a result.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Nonlinearity {
    pub assessed: bool,
    pub gum_second_order_variance: Option<String>,
    pub ratio: Option<String>,
    pub threshold: String,
    pub flag: bool,
}

/// A successful propagation (schema `uncertainty_result`).
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UncertaintyResult {
    /// `ok`, `ok_with_warning` (nonlinearity flagged) or `inconclusive` (first order degenerate).
    pub status: &'static str,
    pub method: &'static str,
    /// The result in coherent SI units.
    pub value: String,
    pub unit: String,
    pub dimension: [i8; 7],
    /// `dy/dx_i` in coherent SI units, one per input, in input order.
    pub sensitivities: Vec<String>,
    /// Unit of each sensitivity, `unit(y)/unit(x_i)` in coherent SI.
    pub sensitivity_units: Vec<String>,
    pub variance: String,
    pub standard_uncertainty: String,
    pub coverage_factor: Option<String>,
    pub expanded_uncertainty: Option<String>,
    /// Always null: no coverage probability is claimed.
    pub coverage_claim: Option<String>,
    pub nonlinearity: Nonlinearity,
    /// True when no rounded step (pi, e, a transcendental value) entered the result before the final rounding.
    pub exact: bool,
    /// Numerical rounding of the printed numbers, stated apart from the measurement
    /// uncertainty above: `exact_then_rounded_to_34_digits` or
    /// `elementary_functions_at_34_digits` (see the crate docs for the bound).
    pub numerical_rounding: &'static str,
    pub unit_table: crate::units::UnitTableRef,
    pub warnings: Vec<&'static str>,
}

fn cov_err(detail: &str, msg: &str) -> ScienceError {
    ScienceError::new("invalid_covariance", "correlation", msg).with_detail(detail)
}

fn parse_matrix(m: &[Vec<String>], field: &str) -> Result<Vec<Vec<Rat>>, ScienceError> {
    let n = m.len();
    if n == 0 || n > MAX_INPUTS || m.iter().any(|row| row.len() != n) {
        return Err(ScienceError::new(
            "invalid_covariance",
            field,
            "The matrix must be square, 1 to 32 rows.",
        )
        .with_detail("shape"));
    }
    let mut out = Vec::with_capacity(n);
    for (i, row) in m.iter().enumerate() {
        let mut r = Vec::with_capacity(n);
        for (j, s) in row.iter().enumerate() {
            let v = Rat::parse_strict(s, true).ok_or_else(|| {
                ScienceError::new(
                    "invalid_number",
                    format!("{field}[{i}][{j}]").as_str(),
                    "Not a decimal number.",
                )
            })?;
            r.push(v);
        }
        out.push(r);
    }
    Ok(out)
}

fn at(m: &[Vec<Rat>], i: usize, j: usize) -> Rat {
    m.get(i)
        .and_then(|r| r.get(j))
        .cloned()
        .unwrap_or_else(Rat::zero)
}

/// Positive semidefinite test by exact symmetric elimination (LDL^T on rationals).
/// A zero pivot is accepted only when the rest of its column is zero, so singular
/// PSD matrices pass unchanged.
pub fn is_positive_semidefinite(m: &[Vec<Rat>]) -> bool {
    let n = m.len();
    let mut a: Vec<Vec<Rat>> = m.to_vec();
    for k in 0..n {
        let p = at(&a, k, k);
        if p.is_negative() {
            return false;
        }
        if p.is_zero() {
            if (k + 1..n).any(|i| !at(&a, i, k).is_zero()) {
                return false;
            }
            continue;
        }
        let pivot_row: Vec<Rat> = a.get(k).cloned().unwrap_or_default();
        for i in k + 1..n {
            let aik = at(&a, i, k);
            if aik.is_zero() {
                continue;
            }
            let f = aik.div(&p).unwrap_or_else(Rat::zero);
            if let Some(row) = a.get_mut(i) {
                for j in k + 1..n {
                    if let (Some(slot), Some(pk)) = (row.get_mut(j), pivot_row.get(j)) {
                        *slot = slot.sub(&f.mul(pk));
                    }
                }
            }
        }
    }
    true
}

fn check_symmetric(m: &[Vec<Rat>]) -> Result<(), ScienceError> {
    let n = m.len();
    for i in 0..n {
        for j in i + 1..n {
            if at(m, i, j) != at(m, j, i) {
                return Err(cov_err("asymmetric", "The matrix is not symmetric."));
            }
        }
    }
    Ok(())
}

/// Validate a correlation matrix: square, symmetric, unit diagonal, positive semidefinite.
/// `|r| > 1` is caught by the semidefinite test.
pub fn validate_correlation(m: &[Vec<String>]) -> Result<Vec<Vec<Rat>>, ScienceError> {
    let r = parse_matrix(m, "correlation")?;
    check_symmetric(&r)?;
    for i in 0..r.len() {
        if at(&r, i, i) != Rat::one() {
            return Err(cov_err(
                "diagonal_not_one",
                "A correlation matrix needs 1 on its diagonal.",
            ));
        }
    }
    if !is_positive_semidefinite(&r) {
        return Err(cov_err(
            "not_positive_semidefinite",
            "The correlation matrix is not positive semidefinite.",
        ));
    }
    Ok(r)
}

/// Validate a covariance matrix: square, symmetric, non-negative variances, positive semidefinite.
pub fn validate_covariance(m: &[Vec<String>]) -> Result<Vec<Vec<Rat>>, ScienceError> {
    let v = parse_matrix(m, "covariance")?;
    let field = |e: ScienceError| e.with_field("covariance");
    check_symmetric(&v).map_err(field)?;
    for i in 0..v.len() {
        if at(&v, i, i).is_negative() {
            return Err(field(cov_err(
                "negative_variance",
                "A variance on the diagonal is negative.",
            )));
        }
    }
    if !is_positive_semidefinite(&v) {
        return Err(field(cov_err(
            "not_positive_semidefinite",
            "The covariance matrix is not positive semidefinite.",
        )));
    }
    Ok(v)
}

fn render(r: &Rat, field: &str) -> Result<String, ScienceError> {
    r.to_dec()
        .map(|d| d.to_canonical_string())
        .map_err(|e| ScienceError::from_num(&e, field))
}

fn render_sqrt(r: &Rat, field: &str) -> Result<String, ScienceError> {
    r.sqrt_to_dec()
        .map(|d| d.to_canonical_string())
        .map_err(|e| ScienceError::from_num(&e, field))
}

fn valid_name(s: &str) -> bool {
    let b = s.as_bytes();
    !b.is_empty()
        && b.len() <= 32
        && b.first()
            .is_some_and(|c| c.is_ascii_alphabetic() || *c == b'_')
        && b.iter().all(|c| c.is_ascii_alphanumeric() || *c == b'_')
}

/// Inputs after validation, in coherent SI units.
#[derive(Clone, Debug)]
pub struct Prepared {
    pub model: Model,
    pub values: Vec<Rat>,
    pub uncertainties: Vec<Rat>,
    /// `None` for independent inputs.
    pub correlation: Option<Vec<Vec<Rat>>>,
    pub out_ty: Ty,
    pub in_tys: Vec<Ty>,
}

/// Validate a request in the documented order: input shape and names, the correlation
/// matrix, missing uncertainties, missing correlation, numbers, units, the model, dimensions.
pub fn prepare(req: &PropagateRequest) -> Result<Prepared, ScienceError> {
    let n = req.inputs.len();
    if n == 0 || n > MAX_INPUTS {
        return Err(ScienceError::new(
            "invalid_input",
            "inputs",
            "Give between 1 and 32 inputs.",
        ));
    }
    let mut names: Vec<String> = Vec::with_capacity(n);
    for (i, inp) in req.inputs.iter().enumerate() {
        if !valid_name(&inp.name) || names.contains(&inp.name) {
            return Err(ScienceError::new(
                "invalid_input",
                format!("inputs[{i}].name").as_str(),
                "Each input needs a unique name of letters, digits and _ (up to 32).",
            ));
        }
        if inp.distribution.as_deref().is_some_and(|d| d != "normal") {
            return Err(ScienceError::new(
                "invalid_input",
                format!("inputs[{i}].distribution").as_str(),
                "Only the normal distribution is supported.",
            ));
        }
        names.push(inp.name.clone());
    }
    // The correlation matrix is checked before anything else so its reason is always reported.
    let corr = match &req.correlation {
        Some(CorrelationSpec::Matrix(m)) => {
            let r = validate_correlation(m)?;
            if r.len() != n {
                return Err(cov_err(
                    "shape",
                    "The correlation matrix must have one row per input.",
                ));
            }
            let independent = (0..n).all(|i| (0..n).all(|j| i == j || at(&r, i, j).is_zero()));
            Some(if independent { None } else { Some(r) })
        }
        Some(CorrelationSpec::Named(s)) if s == "identity" => Some(None),
        Some(CorrelationSpec::Named(_)) => {
            return Err(cov_err(
                "shape",
                "Correlation must be \"identity\" or a matrix.",
            ));
        }
        None => None,
    };
    for (i, inp) in req.inputs.iter().enumerate() {
        if inp.standard_uncertainty.is_none() {
            return Err(ScienceError::new(
                "missing_uncertainty",
                format!("inputs[{i}].standardUncertainty").as_str(),
                format!(
                    "{} has no standard uncertainty; it is never assumed to be zero.",
                    inp.name
                ),
            ));
        }
    }
    let correlation = match corr {
        Some(c) => c,
        None if n == 1 => None,
        None => {
            return Err(ScienceError::new(
                "missing_correlation",
                "correlation",
                "Say how the inputs are correlated; send \"identity\" if they are independent.",
            ));
        }
    };
    let mut values = Vec::with_capacity(n);
    let mut uncertainties = Vec::with_capacity(n);
    let mut in_tys = Vec::with_capacity(n);
    for (i, inp) in req.inputs.iter().enumerate() {
        let v = Rat::parse_strict(&inp.value, true).ok_or_else(|| {
            ScienceError::new(
                "invalid_number",
                format!("inputs[{i}].value").as_str(),
                "Not a decimal number.",
            )
        })?;
        let su = inp.standard_uncertainty.as_deref().unwrap_or_default();
        let u = Rat::parse_strict(su, false).ok_or_else(|| {
            ScienceError::new(
                "invalid_uncertainty",
                format!("inputs[{i}].standardUncertainty").as_str(),
                "A standard uncertainty must be a non-negative decimal number.",
            )
        })?;
        let spec = match inp.unit.as_deref() {
            None | Some("") => UnitSpec::dimensionless(),
            Some(u) => parse_unit(u).map_err(|e| e.with_field(format!("inputs[{i}].unit")))?,
        };
        values.push(spec.to_si(&v));
        uncertainties.push(spec.interval_to_si(&u));
        in_tys.push(Ty::from_unit(&spec));
    }
    let model = Model::parse(&req.model, &names)?;
    let out_ty = model.type_of(&in_tys)?;
    Ok(Prepared {
        model,
        values,
        uncertainties,
        correlation,
        out_ty,
        in_tys,
    })
}

fn unit_symbol(ty: &Ty) -> String {
    UnitSpec::coherent(ty.dim, ty.temp).symbol
}

fn sensitivity_unit(out: &Ty, input: &Ty) -> String {
    match out.dim.div(input.dim) {
        // d(output)/d(dimensionless) has the output's dimension but is a change, never a
        // reading: an absolute temperature output gives plain K, not K_abs.
        Some(d) if d == out.dim && input.dim.is_dimensionless() => {
            UnitSpec::coherent(d, None).symbol
        }
        Some(d) => UnitSpec::coherent(d, None).symbol,
        None => String::new(),
    }
}

fn parse_threshold(t: Option<&str>) -> Result<Rat, ScienceError> {
    let s = t.unwrap_or(DEFAULT_THRESHOLD);
    let v = Rat::parse_strict(s, false);
    let lo = Rat::parse_decimal(THRESHOLD_MIN).unwrap_or_else(Rat::zero);
    let hi = Rat::parse_decimal(THRESHOLD_MAX).unwrap_or_else(Rat::one);
    match v {
        Some(v) if v >= lo && v <= hi => Ok(v),
        _ => Err(ScienceError::new(
            "invalid_threshold",
            "nonlinearityThreshold",
            "The nonlinearity threshold must be between 0.001 and 0.5.",
        )),
    }
}

/// Taylor coefficient of the monomial with exponents given as (variable, power) pairs.
fn coef(j: &Jet, sp: &JetSpace, parts: &[(usize, u8)]) -> Rat {
    let mut alpha = vec![0u8; sp.vars()];
    for &(i, p) in parts {
        if let Some(a) = alpha.get_mut(i) {
            *a += p;
        }
    }
    sp.index_of(&alpha)
        .map(|k| j.coeff(k).clone())
        .unwrap_or_else(Rat::zero)
}

/// Variance of the GUM second-order term for independent inputs, from an order-3 jet.
fn second_order_term(j: &Jet, sp: &JetSpace, u2: &[Rat]) -> Rat {
    let n = sp.vars();
    let half = Rat::ratio(1, 2).unwrap_or_else(Rat::one);
    let mut sum = Rat::zero();
    for i in 0..n {
        let ui = u2.get(i).cloned().unwrap_or_else(Rat::zero);
        if ui.is_zero() {
            continue;
        }
        let fi = coef(j, sp, &[(i, 1)]);
        for jx in 0..n {
            let uj = u2.get(jx).cloned().unwrap_or_else(Rat::zero);
            if uj.is_zero() {
                continue;
            }
            let (fij, fijj) = if i == jx {
                (
                    coef(j, sp, &[(i, 2)]).mul(&Rat::from_i64(2)),
                    coef(j, sp, &[(i, 3)]).mul(&Rat::from_i64(6)),
                )
            } else {
                (
                    coef(j, sp, &[(i, 1), (jx, 1)]),
                    coef(j, sp, &[(i, 1), (jx, 2)]).mul(&Rat::from_i64(2)),
                )
            };
            let t = half.mul(&fij.mul(&fij)).add(&fi.mul(&fijj));
            sum = sum.add(&t.mul(&ui).mul(&uj));
        }
    }
    sum
}

/// Propagate the standard uncertainty of the inputs through the model.
pub fn propagate(req: &PropagateRequest) -> Result<UncertaintyResult, ScienceError> {
    let p = prepare(req)?;
    let check = req.nonlinearity_check.unwrap_or(true);
    let threshold = parse_threshold(req.nonlinearity_threshold.as_deref())?;
    let coverage = match req.coverage_factor.as_deref() {
        None => None,
        Some(s) => match Rat::parse_strict(s, false) {
            Some(k) if !k.is_zero() => Some(k),
            _ => {
                return Err(ScienceError::new(
                    "invalid_coverage_factor",
                    "coverageFactor",
                    "A coverage factor must be a positive decimal number.",
                ))
            }
        },
    };
    let n = p.values.len();
    let assess = check && p.correlation.is_none();
    let sp = JetSpace::new(n, if assess { 3 } else { 1 });
    let jet = p
        .model
        .eval_jet(&sp, &p.values)
        .map_err(|e| ScienceError::new(e.code(), "model", e.message()))?;
    let sens: Vec<Rat> = (0..n).map(|i| coef(&jet, &sp, &[(i, 1)])).collect();
    // c_i u_i, then c^T V c
    let cu: Vec<Rat> = sens
        .iter()
        .zip(&p.uncertainties)
        .map(|(c, u)| c.mul(u))
        .collect();
    let mut var = Rat::zero();
    for i in 0..n {
        let a = cu.get(i).cloned().unwrap_or_else(Rat::zero);
        if a.is_zero() {
            continue;
        }
        match &p.correlation {
            None => var = var.add(&a.mul(&a)),
            Some(r) => {
                for j in 0..n {
                    let rij = at(r, i, j);
                    if rij.is_zero() {
                        continue;
                    }
                    let b = cu.get(j).cloned().unwrap_or_else(Rat::zero);
                    var = var.add(&a.mul(&b).mul(&rij));
                }
            }
        }
    }
    let mut warnings = Vec::new();
    let mut status = "ok";
    let nonlinearity = if assess {
        let u2: Vec<Rat> = p.uncertainties.iter().map(|u| u.mul(u)).collect();
        let total = var.add(&second_order_term(&jet, &sp, &u2));
        // The second-order terms can be negative (f_i * f_ijj < 0, e.g. sin(x) at 0), so
        // the check is two-sided: |ratio| > threshold. A total that is not positive is
        // not a variance at all: the first-order answer cannot be judged this way.
        let not_positive = !var.is_zero() && (total.is_zero() || total.is_negative());
        let (ratio, flag) = if var.is_zero() {
            (None, !total.is_zero())
        } else if not_positive {
            (None, true)
        } else {
            let r = total.sub(&var).div(&var).unwrap_or_else(Rat::zero);
            let flag = r.abs() > threshold;
            (Some(render(&r, "nonlinearity.ratio")?), flag)
        };
        if not_positive {
            status = "inconclusive";
            warnings.push("second_order_estimate_not_positive");
        } else if var.is_zero() && flag {
            status = "inconclusive";
            warnings.push("first_order_degenerate_zero_sensitivity");
        } else if flag {
            status = "ok_with_warning";
            warnings.push("linearization_inadequate");
        }
        Nonlinearity {
            assessed: true,
            gum_second_order_variance: if not_positive {
                None
            } else {
                Some(render(&total, "nonlinearity.gumSecondOrderVariance")?)
            },
            ratio,
            threshold: render(&threshold, "nonlinearityThreshold")?,
            flag,
        }
    } else {
        if check {
            warnings.push("not_assessed_correlated");
        }
        Nonlinearity {
            assessed: false,
            gum_second_order_variance: None,
            ratio: None,
            threshold: render(&threshold, "nonlinearityThreshold")?,
            flag: false,
        }
    };
    let (coverage_factor, expanded) = match &coverage {
        Some(k) => {
            warnings.push("coverage_probability_not_established");
            (
                Some(render(k, "coverageFactor")?),
                Some(render_sqrt(&k.mul(k).mul(&var), "expandedUncertainty")?),
            )
        }
        None => (None, None),
    };
    let dim: Dim = p.out_ty.dim;
    Ok(UncertaintyResult {
        status,
        method: "first_order_gum_law_of_propagation",
        value: render(jet.value(), "value")?,
        unit: unit_symbol(&p.out_ty),
        dimension: dim.as_array(),
        sensitivities: sens
            .iter()
            .map(|s| render(s, "sensitivities"))
            .collect::<Result<_, _>>()?,
        sensitivity_units: p
            .in_tys
            .iter()
            .map(|t| sensitivity_unit(&p.out_ty, t))
            .collect(),
        variance: render(&var, "variance")?,
        standard_uncertainty: render_sqrt(&var, "standardUncertainty")?,
        coverage_factor,
        expanded_uncertainty: expanded,
        coverage_claim: None,
        nonlinearity,
        exact: jet.exact,
        numerical_rounding: if jet.exact {
            "exact_then_rounded_to_34_digits"
        } else {
            "elementary_functions_at_34_digits"
        },
        unit_table: crate::units::table_ref(),
        warnings,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn input(name: &str, v: &str, u: &str, unit: &str) -> InputSpec {
        InputSpec {
            name: name.into(),
            value: v.into(),
            standard_uncertainty: Some(u.into()),
            unit: Some(unit.into()),
            distribution: None,
        }
    }

    fn m(rows: &[&[&str]]) -> Vec<Vec<String>> {
        rows.iter()
            .map(|r| r.iter().map(|s| (*s).to_string()).collect())
            .collect()
    }

    #[test]
    fn product_of_lengths() {
        let req = PropagateRequest {
            model: "L*W".into(),
            inputs: vec![input("L", "2", "0.01", "m"), input("W", "3", "0.02", "m")],
            correlation: Some(CorrelationSpec::Named("identity".into())),
            ..Default::default()
        };
        let r = propagate(&req).unwrap();
        assert_eq!((r.value.as_str(), r.unit.as_str()), ("6", "m^2"));
        assert_eq!(r.sensitivities, ["3", "2"]);
        assert_eq!(r.sensitivity_units, ["m", "m"]);
        assert_eq!(
            (r.variance.as_str(), r.standard_uncertainty.as_str()),
            ("0.0025", "0.05")
        );
        assert_eq!(r.status, "ok");
        assert!(r.nonlinearity.assessed && !r.nonlinearity.flag);
    }

    #[test]
    fn psd_cases() {
        let ok = validate_correlation(&m(&[&["1", "1"], &["1", "1"]]));
        assert!(ok.is_ok(), "singular PSD must pass unchanged");
        let e = validate_correlation(&m(&[
            &["1", "0.9", "0.9"],
            &["0.9", "1", "-0.9"],
            &["0.9", "-0.9", "1"],
        ]))
        .unwrap_err();
        assert_eq!(e.detail.as_deref(), Some("not_positive_semidefinite"));
        let e = validate_covariance(&m(&[&["0", "1"], &["1", "4"]])).unwrap_err();
        assert_eq!(e.detail.as_deref(), Some("not_positive_semidefinite"));
        assert!(validate_covariance(&m(&[&["0", "0"], &["0", "4"]])).is_ok());
        let e = validate_correlation(&m(&[&["1", "0"], &["0"]])).unwrap_err();
        assert_eq!(e.detail.as_deref(), Some("shape"));
        let e = validate_correlation(&m(&[&["1", "0"], &["0", "0.5"]])).unwrap_err();
        assert_eq!(e.detail.as_deref(), Some("diagonal_not_one"));
    }

    #[test]
    fn threshold_override_and_bounds() {
        let base = PropagateRequest {
            model: "x^2".into(),
            inputs: vec![input("x", "1", "0.2", "1")],
            ..Default::default()
        };
        // u1 = (2*0.2)^2 = 0.16, second-order term = 2*0.04^2 = 0.0032, ratio 0.02.
        let r = propagate(&base).unwrap();
        assert_eq!(r.nonlinearity.ratio.as_deref(), Some("0.02"));
        assert!(!r.nonlinearity.flag);
        let tight = PropagateRequest {
            nonlinearity_threshold: Some("0.01".into()),
            ..base.clone()
        };
        let r = propagate(&tight).unwrap();
        assert!(r.nonlinearity.flag);
        assert_eq!(r.status, "ok_with_warning");
        for bad in ["0.0009", "0.6", "-0.1", "x"] {
            let req = PropagateRequest {
                nonlinearity_threshold: Some(bad.into()),
                ..base.clone()
            };
            assert_eq!(
                propagate(&req).unwrap_err().code,
                "invalid_threshold",
                "{bad}"
            );
        }
    }

    #[test]
    fn temperature_inputs_convert_with_offset_but_uncertainty_without() {
        let req = PropagateRequest {
            model: "T".into(),
            inputs: vec![input("T", "20", "0.5", "degC_abs")],
            ..Default::default()
        };
        let r = propagate(&req).unwrap();
        assert_eq!((r.value.as_str(), r.unit.as_str()), ("293.15", "K_abs"));
        assert_eq!(r.standard_uncertainty, "0.5");
        let req = PropagateRequest {
            model: "T".into(),
            inputs: vec![input("T", "68", "0.9", "degF_abs")],
            ..Default::default()
        };
        let r = propagate(&req).unwrap();
        assert_eq!(
            (r.value.as_str(), r.standard_uncertainty.as_str()),
            ("293.15", "0.5")
        );
        let req = PropagateRequest {
            model: "2*T".into(),
            inputs: vec![input("T", "20", "0.5", "degC_abs")],
            ..Default::default()
        };
        assert_eq!(propagate(&req).unwrap_err().code, "affine_scaling");
    }

    #[test]
    fn correlated_inputs_skip_the_second_order_check() {
        let req = PropagateRequest {
            model: "x*y".into(),
            inputs: vec![input("x", "1", "0.1", "1"), input("y", "2", "0.1", "1")],
            correlation: Some(CorrelationSpec::Matrix(m(&[&["1", "0.5"], &["0.5", "1"]]))),
            ..Default::default()
        };
        let r = propagate(&req).unwrap();
        assert!(!r.nonlinearity.assessed);
        assert_eq!(r.warnings, ["not_assessed_correlated"]);
        assert_eq!(r.status, "ok");
        // var = (2*0.1)^2 + (1*0.1)^2 + 2*0.5*0.02*0.01... = 0.04 + 0.01 + 0.02 = 0.07
        assert_eq!(r.variance, "0.07");
    }
}
