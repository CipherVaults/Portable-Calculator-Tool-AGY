// Copyright 2026 Ahmed Emara
// SPDX-License-Identifier: Apache-2.0

//! rev02 scientific-assurance examples (Scientific_Assurance_Example_Vectors.json,
//! copied byte-for-byte into tests/vectors/scientific_assurance_examples_rev02.json)
//! for the families this lane owns: units (SA-EX-01..03), uncertainty (SA-EX-06..08)
//! and quantities (SA-EX-09). Also pins the unit-table record (STD-03, SA3-05).
//!
//! Acceptance IDs (v4_acceptance_tests_rev02.csv): SA-EX-01..03 -> A4-060 (SI unit part
//! only; no CODATA constants here) and A4-072; SA-EX-06 -> A4-068; SA-EX-07 -> A4-069;
//! SA-EX-08 -> A4-050 and A4-070; SA-EX-09 -> A4-070 and A4-072; the unit table record ->
//! A4-060 (STD-03, SA3-05). The vector file names units `degC_absolute`/`K_difference`;
//! this engine spells them `degC_abs`/`K_diff`, mapped below.

#![forbid(unsafe_code)]

use science_core::quantity::Quantity;
use science_core::rational::Rat;
use science_core::sweep::{self, Axis, Grid, SweepRequest};
use science_core::uncertainty::{
    propagate, validate_covariance, CorrelationSpec, InputSpec, PropagateRequest,
};
use science_core::units::{table_digest, table_ref, UNIT_TABLE_VERSION};
use serde_json::Value;

fn case(id: &str) -> Value {
    let p = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("tests/vectors/scientific_assurance_examples_rev02.json");
    let v: Value = serde_json::from_str(&std::fs::read_to_string(p).expect("file")).expect("json");
    v["cases"]
        .as_array()
        .expect("cases")
        .iter()
        .find(|c| c["id"] == id)
        .cloned()
        .expect(id)
}

fn s(v: &Value) -> &str {
    v.as_str().expect("string")
}

fn unit_name(u: &str) -> String {
    u.replace("_absolute", "_abs")
        .replace("_difference", "_diff")
}

#[test]
fn units_sa_ex_01_to_03() {
    for id in ["SA-EX-01", "SA-EX-02", "SA-EX-03"] {
        let c = case(id);
        let (inp, exp) = (&c["input"], &c["expected"]);
        let q = Quantity::parse(s(&inp["magnitude"]), &unit_name(s(&inp["from"]))).expect(id);
        let out = q.convert(&unit_name(s(&inp["to"]))).expect(id);
        assert_eq!(
            out.display_value_string().expect(id),
            s(&exp["value"]),
            "{id}"
        );
        // The vectors name the kelvin plainly; the kind is carried separately here.
        let unit = out
            .unit_symbol()
            .trim_end_matches("_abs")
            .trim_end_matches("_diff");
        assert_eq!(unit, s(&exp["unit"]), "{id}");
        assert_eq!(
            out.is_exact(),
            exp["exact"].as_bool().expect("exact"),
            "{id}"
        );
    }
}

fn area_request(c: &Value) -> PropagateRequest {
    let inp = &c["input"];
    let q = |n: &str| InputSpec {
        name: n.into(),
        value: s(&inp[n]["value"]).into(),
        standard_uncertainty: Some(s(&inp[n]["u"]).into()),
        unit: Some(s(&inp[n]["unit"]).into()),
        ..Default::default()
    };
    let rho = s(&inp["rho"]).to_string();
    PropagateRequest {
        model: s(&inp["model"]).into(),
        inputs: vec![q("L"), q("W")],
        correlation: Some(CorrelationSpec::Matrix(vec![
            vec!["1".into(), rho.clone()],
            vec![rho, "1".into()],
        ])),
        ..Default::default()
    }
}

#[test]
fn uncertainty_sa_ex_06_07() {
    let c = case("SA-EX-06");
    let r = propagate(&area_request(&c)).expect("06");
    let e = &c["expected"];
    assert_eq!(r.value, s(&e["value"]));
    assert_eq!(r.unit.replace("m2", "m^2"), s(&e["unit"]));
    assert_eq!(r.variance, s(&e["variance"]));
    assert_eq!(r.standard_uncertainty, s(&e["standardUncertainty"]));
    assert_eq!(r.coverage_claim, None);
    assert!(e["coverageClaim"].is_null());

    let c = case("SA-EX-07");
    let r = propagate(&area_request(&c)).expect("07");
    let e = &c["expected"];
    assert_eq!(r.variance, s(&e["variance"]));
    // sqrt(0.0037) correctly rounded to 34 digits from the 70-digit reference.
    let reference = s(&e["standardUncertaintyReference70digits"]);
    let want = Rat::parse_decimal(reference)
        .expect("ref")
        .to_dec()
        .expect("dec")
        .to_canonical_string();
    assert_eq!(r.standard_uncertainty, want);
    assert_eq!(r.coverage_claim, None);
}

#[test]
fn invalid_covariance_sa_ex_08() {
    let c = case("SA-EX-08");
    let m: Vec<Vec<String>> = serde_json::from_value(c["input"]["covariance"].clone()).expect("m");
    let err = validate_covariance(&m).unwrap_err();
    assert_eq!(err.code, s(&c["expected"]["status"]));
}

#[test]
fn incompatible_dimensions_sa_ex_09() {
    let c = case("SA-EX-09");
    let inp = &c["input"];
    let l = Quantity::parse(s(&inp["left"]["value"]), s(&inp["left"]["unit"])).expect("l");
    let r = Quantity::parse(s(&inp["right"]["value"]), s(&inp["right"]["unit"])).expect("r");
    assert_eq!(l.add(&r).unwrap_err().code, s(&c["expected"]["status"]));
}

/// Every result names the unit table it used. Changing any unit, factor, offset or kind
/// changes the digest: bump UNIT_TABLE_VERSION and record the new digest here together.
#[test]
fn unit_table_is_recorded_and_pinned() {
    assert_eq!(UNIT_TABLE_VERSION, "1");
    assert_eq!(table_digest(), PINNED_DIGEST_V1);
    let t = table_ref();
    assert_eq!(t.id, "pct-science-units");
    assert!(t.source.contains("SI Brochure"));
    assert!(t.source.contains("No measured (CODATA) constants"));
    let r = propagate(&PropagateRequest {
        model: "x".into(),
        inputs: vec![InputSpec {
            name: "x".into(),
            value: "1".into(),
            standard_uncertainty: Some("0.1".into()),
            unit: Some("km".into()),
            ..Default::default()
        }],
        ..Default::default()
    })
    .expect("propagate");
    assert_eq!(r.unit_table, t);
    assert_eq!(r.numerical_rounding, "exact_then_rounded_to_34_digits");
    // Elementary functions are evaluated at 34 digits, and the result says so.
    let r = propagate(&PropagateRequest {
        model: "sin(x)".into(),
        inputs: vec![InputSpec {
            name: "x".into(),
            value: "1".into(),
            standard_uncertainty: Some("0.1".into()),
            ..Default::default()
        }],
        ..Default::default()
    })
    .expect("propagate");
    assert_eq!(r.numerical_rounding, "elementary_functions_at_34_digits");
    // Sweeps carry the same unit table record.
    let res = sweep::run(
        &SweepRequest {
            model: "2*x".into(),
            axes: vec![Axis {
                name: "x".into(),
                grid: Grid::List {
                    values: vec!["1".into()],
                },
                unit: Some("km".into()),
            }],
            ..Default::default()
        },
        &mut |_, _| true,
    )
    .expect("sweep");
    assert_eq!(res.unit_table, t);
}

const PINNED_DIGEST_V1: &str = "fnv1a64:c8cfe728a571a729";
