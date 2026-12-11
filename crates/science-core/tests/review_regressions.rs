// Copyright 2026 Ahmed Emara
// SPDX-License-Identifier: Apache-2.0

//! Regressions for the findings of the independent math review (Dec 11, 2026).
//! Expected values are worked out by hand from the definitions, not from this crate.
//! rev02 acceptance IDs: A4-058 (large integer exponents, exact domain checks), A4-070
//! (two-sided nonlinearity flag), A4-072 (temperature kind kept through mul/div), A4-051 (sweeps).

#![forbid(unsafe_code)]

use science_core::quantity::Quantity;
use science_core::sweep::{self, Axis, Grid, SweepRequest};
use science_core::uncertainty::{propagate, CorrelationSpec, InputSpec, PropagateRequest};
use std::time::Instant;

fn q(v: &str, u: &str) -> Quantity {
    Quantity::parse(v, u).expect("quantity")
}

fn input(name: &str, value: &str, u: &str, unit: Option<&str>) -> InputSpec {
    InputSpec {
        name: name.into(),
        value: value.into(),
        standard_uncertainty: Some(u.into()),
        unit: unit.map(str::to_string),
        ..Default::default()
    }
}

fn identity() -> Option<CorrelationSpec> {
    Some(CorrelationSpec::Named("identity".into()))
}

/// Finding 1: a temperature that went through multiply/divide has an unknown kind, and is
/// never silently treated as a difference.
#[test]
fn temperature_kind_is_not_lost() {
    let (m1, m2) = (q("1", "kg"), q("3", "kg"));
    let (t1, t2, t0) = (q("300", "K_abs"), q("339", "K_abs"), q("298.15", "K_abs"));
    let mix = m1
        .mul(&t1)
        .and_then(|a| a.add(&m2.mul(&t2)?))
        .and_then(|s| s.div(&m1.add(&m2)?))
        .expect("weighted mean");
    assert_eq!(mix.display_value_string().expect("value"), "329.25");
    assert_eq!(mix.temperature(), None);
    // absolute + (unknown) and (unknown) - absolute are refused, not guessed.
    assert_eq!(mix.add(&t0).unwrap_err().code, "temperature_kind_unknown");
    assert_eq!(mix.sub(&t0).unwrap_err().code, "temperature_kind_unknown");
    assert_eq!(t0.sub(&mix).unwrap_err().code, "temperature_kind_unknown");
    // Converting would assert a kind or apply an offset.
    for unit in ["degC_abs", "K_abs", "K_diff", "degF_diff"] {
        assert_eq!(
            mix.convert(unit).unwrap_err().code,
            "temperature_kind_unknown",
            "{unit}"
        );
    }
    assert_eq!(
        mix.convert("K")
            .expect("K")
            .display_value_string()
            .expect("value"),
        "329.25"
    );
    // A difference times length over length: unknown too, so no offset is applied.
    let d = q("10", "K_diff")
        .mul(&q("2", "m"))
        .and_then(|x| x.div(&q("1", "m")))
        .expect("d");
    assert_eq!(
        d.convert("degC_abs").unwrap_err().code,
        "temperature_kind_unknown"
    );
    // Unknown with a difference, or with another unknown, is still allowed.
    assert!(mix.add(&q("5", "K_diff")).is_ok());
    assert!(mix.sub(&d).is_ok());
    // The same rule applies inside a model.
    let req = PropagateRequest {
        model: "(m1*T1 + m2*T2)/(m1 + m2) - T0".into(),
        inputs: vec![
            input("m1", "1", "0.01", Some("kg")),
            input("T1", "300", "0.1", Some("K_abs")),
            input("m2", "3", "0.01", Some("kg")),
            input("T2", "339", "0.1", Some("K_abs")),
            input("T0", "298.15", "0.1", Some("K_abs")),
        ],
        correlation: identity(),
        ..Default::default()
    };
    assert_eq!(
        propagate(&req).unwrap_err().code,
        "temperature_kind_unknown"
    );
}

/// Finding 2: the nonlinearity check is two-sided, and a second-order total that is not
/// positive makes the result inconclusive instead of reporting a negative "variance".
#[test]
fn nonlinearity_check_is_two_sided() {
    // sin(x) at 0: f' = 1, f''' = -1, so the second-order total is u^2 - u^4.
    let req = |u: &str| PropagateRequest {
        model: "sin(x)".into(),
        inputs: vec![input("x", "0", u, None)],
        ..Default::default()
    };
    let r = propagate(&req("0.5")).expect("u=0.5");
    // 0.25 - 0.0625 = 0.1875; ratio = -0.25, |ratio| > 0.05.
    assert_eq!(r.nonlinearity.ratio.as_deref(), Some("-0.25"));
    assert_eq!(
        r.nonlinearity.gum_second_order_variance.as_deref(),
        Some("0.1875")
    );
    assert!(r.nonlinearity.flag);
    assert_eq!(r.status, "ok_with_warning");
    assert!(r.warnings.contains(&"linearization_inadequate"));
    // u = 2: 4 - 16 = -12 is not a variance.
    let r = propagate(&req("2")).expect("u=2");
    assert_eq!(r.status, "inconclusive");
    assert!(r.warnings.contains(&"second_order_estimate_not_positive"));
    assert_eq!(r.nonlinearity.gum_second_order_variance, None);
    assert_eq!(r.nonlinearity.ratio, None);
    assert!(r.nonlinearity.flag);
    // u = 0.01: ratio = -u^2 = -0.0001, inside the threshold.
    let r = propagate(&req("0.01")).expect("u=0.01");
    assert_eq!(r.nonlinearity.ratio.as_deref(), Some("-0.0001"));
    assert_eq!(r.status, "ok");
}

/// Finding 4: exponents are bounded, so a request cannot stall the engine.
#[test]
fn huge_exponents_are_refused_quickly() {
    let start = Instant::now();
    assert!(Quantity::parse("1", "(km/m)^200000").is_err());
    assert!(Quantity::parse("1", "(km/m)^999999999999").is_err());
    let base = q("1.000000000000000000000000000000001", "1");
    assert_eq!(base.pow(&q("4000", "1")).unwrap_err().code, "overflow");
    assert_eq!(
        q("2", "1").pow(&q("300000", "1")).unwrap_err().code,
        "overflow"
    );
    // Big but showable powers are not refused (modern hardware, Dec 11 direction):
    // 2^20000 to 34 digits, from Python's decimal module (prec 34, half-even).
    let big = q("2", "1").pow(&q("20000", "1")).expect("2^20000");
    assert_eq!(
        big.display_value_string().expect("fits Decimal34"),
        "3.980276840337966592354307206191202e+6020"
    );
    assert!(Quantity::parse("1", "(km/m)^3").is_ok());
    let limit = if cfg!(debug_assertions) { 60 } else { 5 };
    assert!(
        start.elapsed().as_secs() < limit,
        "took {:?}",
        start.elapsed()
    );
}

/// Finding 5: asin/acos check the exact argument, before any rounding.
#[test]
fn asin_acos_domain_is_checked_exactly() {
    let just_over = "3.0000000000000000000000000000000000000001";
    let req = |m: &str| PropagateRequest {
        model: m.into(),
        inputs: vec![input("x", just_over, "0", None)],
        ..Default::default()
    };
    for m in ["asin(x/3)", "acos(x/3)"] {
        let e = propagate(&req(m)).unwrap_err();
        assert_eq!(e.code, "domain_error", "{m}");
        assert!(e.message.contains("-1 to 1"), "{m}: {}", e.message);
    }
    let sweep_req = SweepRequest {
        model: "asin(x/3)".into(),
        axes: vec![Axis {
            name: "x".into(),
            grid: Grid::List {
                values: vec!["3".into(), just_over.into()],
            },
            unit: None,
        }],
        ..Default::default()
    };
    let res = sweep::run(&sweep_req, &mut |_, _| true).expect("sweep");
    assert_eq!(res.rows.len(), 2);
    assert_eq!(res.rows[0].status, "ok");
    assert_eq!(res.rows[1].status, "domain_error");
    assert_eq!(res.rows[1].y, None);
}

/// Finding 6: very wide log10 grids work and stay fast.
#[test]
fn wide_log10_grids() {
    let start = Instant::now();
    let g = Grid::Log10 {
        start: "1e-5000".into(),
        stop: "1e5000".into(),
        count: 61,
    };
    let pts = sweep::grid_points(&g, "axes[0].grid").expect("points");
    assert_eq!(pts.len(), 61);
    // i/60 of 10000 decades is a whole number of decades when 60 | 10000 i, i.e. every 3rd.
    let p3 = pts[3].value.to_dec().expect("dec").to_canonical_string();
    assert_eq!(p3, "1e-4500");
    assert!(pts[3].exact);
    let g = Grid::Log10 {
        start: "1e-4999".into(),
        stop: "1e4999".into(),
        count: 61,
    };
    assert_eq!(
        sweep::grid_points(&g, "axes[0].grid")
            .expect("points")
            .len(),
        61
    );
    // Release builds take well under a second; unoptimized test builds are far slower.
    let limit = if cfg!(debug_assertions) { 120 } else { 5 };
    assert!(
        start.elapsed().as_secs() < limit,
        "took {:?}",
        start.elapsed()
    );
}

/// Finding 9: the sensitivity of an absolute temperature to a dimensionless factor is a
/// change in temperature, shown as plain K.
#[test]
fn sensitivity_unit_has_no_temperature_kind() {
    let req = PropagateRequest {
        model: "T*k".into(),
        inputs: vec![
            input("T", "300", "0.1", Some("K_abs")),
            input("k", "2", "0.01", None),
        ],
        correlation: identity(),
        ..Default::default()
    };
    let r = propagate(&req).expect("propagate");
    assert_eq!(r.unit, "K_abs");
    assert_eq!(r.sensitivity_units, vec!["1".to_string(), "K".to_string()]);
}
