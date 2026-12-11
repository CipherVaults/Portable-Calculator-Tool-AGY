// Copyright 2026 Ahmed Emara
// SPDX-License-Identifier: Apache-2.0

//! Conformance against the Track B reference vectors (copied byte-for-byte into
//! `tests/vectors/`). Expected values come from the independent Python reference
//! (exact fractions plus mpmath at 60 digits), never from this crate. rev02 acceptance
//! IDs carried by the vectors: A4-048, A4-049, A4-050, A4-051, A4-068, A4-069, A4-070,
//! A4-071, A4-072.
//!
//! S-GRID-06 was updated in track-b (Dec 11) from the old proposed cap of 10001 points to
//! the adopted board cap of 100000; this copy matches the updated file.
//!
//! One entry is not used as written, for a recorded reason: U-LIN-06 lists the
//! sensitivity to T as +9.7754...; the true derivative of 4 pi^2 L / T^2 with respect to
//! T is negative. The reference generator's `mp_to_fraction` drops the sign of negative
//! mpmath values (`man_exp` is unsigned). The test checks the magnitude against the
//! vector and the sign separately; the generator fix is listed in HANDOFF-V4-09.md.

#![forbid(unsafe_code)]

use science_core::quantity::Quantity;
use science_core::rational::Rat;
use science_core::sweep::{self, Axis, Grid, SweepRequest};
use science_core::uncertainty::{
    propagate, validate_correlation, validate_covariance, CorrelationSpec, InputSpec,
    PropagateRequest,
};
use science_core::ScienceError;
use serde_json::{json, Value};

fn load(name: &str) -> Value {
    let p = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("tests/vectors")
        .join(name);
    serde_json::from_str(&std::fs::read_to_string(p).expect("vector file")).expect("vector json")
}

fn s(v: &Value) -> &str {
    v.as_str().unwrap_or_default()
}

fn rat(v: &str) -> Rat {
    Rat::parse_decimal(v).unwrap_or_else(|| panic!("not a decimal: {v}"))
}

/// |got - want| <= tol * |want|, exactly.
fn rel_close(got: &str, want: &str, tol: &str) -> bool {
    let (g, w) = (rat(got), rat(want));
    g.sub(&w).abs() <= w.abs().mul(&rat(tol))
}

// ---------------------------------------------------------------- quantities

fn q(arg: &Value) -> Result<Quantity, ScienceError> {
    Quantity::parse(s(&arg[0]), s(&arg[1]))
}

fn apply(op: &str, args: &Value) -> Result<Quantity, ScienceError> {
    let a = q(&args[0])?;
    match op {
        "add" => a.add(&q(&args[1])?),
        "sub" => a.sub(&q(&args[1])?),
        "mul" => a.mul(&q(&args[1])?),
        "div" => a.div(&q(&args[1])?),
        "pow" => a.pow(&q(&args[1])?),
        "sqrt" => a.sqrt(),
        "convert" => a.convert(s(&args[1])),
        f => a.apply(
            science_core::jet::Func::from_name(f).unwrap_or_else(|| panic!("unknown op {f}")),
        ),
    }
}

#[test]
fn quantity_vectors() {
    let v = load("quantity.json");
    let cases = v["cases"].as_array().expect("cases");
    assert_eq!(cases.len(), 24);
    for case in cases {
        let id = s(&case["id"]);
        let exp = &case["expected"];
        let got = apply(s(&case["operation"]), &case["arguments"]);
        let status = match &got {
            Ok(_) => "ok",
            Err(e) => e.code,
        };
        assert_eq!(status, s(&exp["status"]), "{id}");
        let Ok(qty) = got else { continue };
        if let Some(si) = exp.get("siValue") {
            assert_eq!(qty.si_value_string().expect("si"), s(si), "{id} siValue");
        }
        for key in ["value", "displayValue"] {
            if let Some(val) = exp.get(key) {
                assert_eq!(
                    qty.display_value_string().expect("display"),
                    s(val),
                    "{id} {key}"
                );
            }
        }
        for key in ["unit", "displayUnit"] {
            if let Some(u) = exp.get(key) {
                assert_eq!(qty.unit_symbol(), s(u), "{id} {key}");
            }
        }
        if let Some(dim) = exp.get("dimension") {
            let want: Vec<i8> = serde_json::from_value(dim.clone()).expect("dimension");
            assert_eq!(qty.dim().as_array().to_vec(), want, "{id} dimension");
        }
        let disp = science_core::units::parse_unit(qty.unit_symbol())
            .map(|u| u.from_si(qty.si_exact()))
            .unwrap_or_else(|_| qty.si_exact().clone());
        if let Some(ex) = exp.get("exact").and_then(Value::as_bool) {
            // "exact" in the vectors: the shown decimal is the exact value.
            let terminating = qty.is_exact() && disp.to_exact_decimal_string().is_some();
            assert_eq!(terminating, ex, "{id} exact");
        }
        if let Some(r) = exp.get("rational") {
            let txt = format!(
                "{}/{}",
                disp.numerator().to_decimal_string(),
                disp.denominator().to_decimal_string()
            );
            assert_eq!(txt, s(r), "{id} rational");
        }
    }
}

// ---------------------------------------------------------------- uncertainty

fn request(case: &Value) -> PropagateRequest {
    let inputs = case["inputs"]
        .as_array()
        .map(|a| {
            a.iter()
                .map(|i| InputSpec {
                    name: s(&i["name"]).into(),
                    value: s(&i["value"]).into(),
                    standard_uncertainty: i["standardUncertainty"].as_str().map(String::from),
                    unit: i["unit"].as_str().map(String::from),
                    distribution: i["distribution"].as_str().map(String::from),
                })
                .collect()
        })
        .unwrap_or_default();
    let correlation = match &case["correlation"] {
        Value::Null => None,
        c => Some(serde_json::from_value::<CorrelationSpec>(c.clone()).expect("correlation")),
    };
    PropagateRequest {
        schema_version: None,
        model: s(&case["model"]).into(),
        inputs,
        correlation,
        coverage_factor: case["coverageFactor"].as_str().map(String::from),
        nonlinearity_check: None,
        nonlinearity_threshold: None,
    }
}

fn matrix(v: &Value) -> Vec<Vec<String>> {
    serde_json::from_value(v.clone()).expect("matrix")
}

/// Run a case and shape the outcome like `uncertainty_result`.
fn propagate_json(case: &Value) -> Value {
    if case.get("model").is_none() {
        let r = if let Some(c) = case.get("covariance") {
            validate_covariance(&matrix(c)).map(|_| ())
        } else {
            validate_correlation(&matrix(&case["correlation"])).map(|_| ())
        };
        return match r {
            Ok(()) => json!({"status": "ok"}),
            Err(e) => {
                json!({"status": e.code, "detail": e.detail, "field": e.field, "value": null, "standardUncertainty": null})
            }
        };
    }
    match propagate(&request(case)) {
        Ok(r) => serde_json::to_value(&r).expect("result json"),
        Err(e) => {
            json!({"status": e.code, "detail": e.detail, "field": e.field, "value": null, "standardUncertainty": null})
        }
    }
}

#[test]
fn first_order_gum_vectors() {
    let v = load("uncertainty_first_order.json");
    let cases = v["cases"].as_array().expect("cases");
    assert_eq!(cases.len(), 16);
    for case in cases {
        let id = s(&case["id"]);
        let exp = &case["expected"];
        let out = propagate_json(case);
        assert_eq!(out["status"], exp["status"], "{id} status: {out}");
        if let Some(d) = exp.get("detail") {
            assert_eq!(&out["detail"], d, "{id} detail");
        }
        if let Some(f) = exp.get("field") {
            assert_eq!(&out["field"], f, "{id} field");
        }
        if exp["status"] != "ok" {
            assert!(
                out["value"].is_null() && out["standardUncertainty"].is_null(),
                "{id} refusal carries no numbers"
            );
            continue;
        }
        assert!(
            out["coverageClaim"].is_null(),
            "{id} must make no coverage-probability claim"
        );
        let rel = s(&case["comparison"]["all"]).starts_with("rel<=1e-30");
        let check = |key: &str, want: &Value| {
            let got = s(&out[key]);
            if rel {
                assert!(
                    rel_close(got, s(want), "1e-30"),
                    "{id} {key}: {got} vs {want}"
                );
            } else {
                // Exact rationals, rounded once: the strings must match exactly.
                assert_eq!(got, s(want), "{id} {key}");
            }
        };
        for key in [
            "value",
            "variance",
            "standardUncertainty",
            "expandedUncertainty",
            "coverageFactor",
        ] {
            if let Some(want) = exp.get(key) {
                check(key, want);
            }
        }
        if let Some(u) = exp.get("unit") {
            assert_eq!(&out["unit"], u, "{id} unit");
        }
        if let Some(want) = exp.get("sensitivities").and_then(Value::as_array) {
            let got = out["sensitivities"].as_array().expect("sensitivities");
            assert_eq!(got.len(), want.len(), "{id}");
            for (k, (g, w)) in got.iter().zip(want).enumerate() {
                if id == "U-LIN-06" && k == 1 {
                    // Vector defect (see the file header): magnitude from the vector, sign negative.
                    assert!(s(g).starts_with('-'), "{id} dy/dT must be negative");
                    check_rel_abs(s(g).trim_start_matches('-'), s(w), id);
                    continue;
                }
                if rel {
                    assert!(
                        rel_close(s(g), s(w), "1e-30"),
                        "{id} sensitivity {k}: {g} vs {w}"
                    );
                } else {
                    assert_eq!(g, w, "{id} sensitivity {k}");
                }
            }
        }
        if let Some(flag) = exp.get("nonlinearityFlag") {
            assert_eq!(&out["nonlinearity"]["flag"], flag, "{id} flag");
        }
        // U-UNIT-01: SI value, variance and uncertainty, given L in cm.
        for (key, out_key) in [
            ("siValue", "value"),
            ("siVariance", "variance"),
            ("siStandardUncertainty", "standardUncertainty"),
        ] {
            if let Some(want) = exp.get(key) {
                assert_eq!(&out[out_key], want, "{id} {key}");
            }
        }
        if let Some(dim) = exp.get("dimension") {
            assert_eq!(&out["dimension"], dim, "{id} dimension");
        }
        if let Some(w) = exp.get("requiredWarning") {
            assert!(
                out["warnings"].as_array().expect("warnings").contains(w),
                "{id} warning {w}"
            );
        }
        if exp.get("coverageProbability").is_some() {
            assert!(
                out.get("coverageProbability").is_none_or(Value::is_null),
                "{id} no coverage probability"
            );
        }
    }
}

fn check_rel_abs(got: &str, want: &str, id: &str) {
    assert!(rel_close(got, want, "1e-30"), "{id}: |{got}| vs {want}");
}

#[test]
fn nonlinearity_flag_vectors() {
    let v = load("uncertainty_nonlinear.json");
    let cases = v["cases"].as_array().expect("cases");
    assert_eq!(cases.len(), 4);
    for case in cases {
        let id = s(&case["id"]);
        let exp = &case["expected"];
        let out = propagate_json(case);
        assert_eq!(out["status"], exp["status"], "{id} status: {out}");
        assert_eq!(
            out["nonlinearity"]["flag"], exp["nonlinearityFlag"],
            "{id} flag"
        );
        assert_eq!(
            out["variance"], exp["firstOrderVariance"],
            "{id} first-order variance"
        );
        assert_eq!(
            out["nonlinearity"]["gumSecondOrderVariance"], exp["gumSecondOrderVariance"],
            "{id} second order"
        );
        assert_eq!(
            out["nonlinearity"]["ratio"], exp["nonlinearityRatio"],
            "{id} ratio"
        );
        if let Some(t) = exp.get("nonlinearityThreshold") {
            assert_eq!(&out["nonlinearity"]["threshold"], t, "{id} threshold");
        }
        if let Some(w) = exp.get("requiredWarning") {
            assert!(
                out["warnings"].as_array().expect("warnings").contains(w),
                "{id} warning {w}"
            );
        }
    }
}

// ---------------------------------------------------------------- sweeps

fn grid(g: &Value) -> Grid {
    let mut g = g.clone();
    if let Some(o) = g.as_object_mut() {
        o.remove("name");
    }
    serde_json::from_value(g).expect("grid")
}

fn shown_points(g: &Grid) -> Result<Vec<String>, ScienceError> {
    sweep::grid_points(g, "grid").map(|pts| {
        pts.iter()
            .map(|p| {
                p.value
                    .to_dec()
                    .map(|d| d.to_canonical_string())
                    .unwrap_or_default()
            })
            .collect()
    })
}

#[test]
fn sweep_vectors() {
    let v = load("sweep.json");
    let cases = v["cases"].as_array().expect("cases");
    assert_eq!(cases.len(), 9);
    for case in cases {
        let id = s(&case["id"]);
        let exp = &case["expected"];
        if id == "S-GRID-06" {
            // Adopted cap: 100000 points run, one more is refused (never truncated).
            assert_eq!(exp["limit"], sweep::MAX_POINTS);
            let e = sweep::grid_points(&grid(&case["grid"]), "grid").unwrap_err();
            assert_eq!(
                (e.code, e.limit),
                (s(&exp["status"]), Some(sweep::MAX_POINTS))
            );
            let at_cap = Grid::Linear {
                start: "0".into(),
                stop: "1".into(),
                count: sweep::MAX_POINTS,
            };
            assert_eq!(
                sweep::grid_points(&at_cap, "grid").expect("cap fits").len() as u64,
                sweep::MAX_POINTS
            );
            continue;
        }
        if let Some(model) = case.get("model") {
            let req = SweepRequest {
                model: s(model).into(),
                axes: vec![Axis {
                    name: "x".into(),
                    grid: grid(&case["grid"]),
                    unit: None,
                }],
                ..Default::default()
            };
            let r = sweep::run(&req, &mut |_, _| true).expect("sweep runs");
            let rows: Vec<Value> = r
                .rows
                .iter()
                .map(|row| json!({"index": row.index, "x": row.inputs[0], "status": row.status, "y": row.y}))
                .collect();
            assert_eq!(Value::from(rows), exp["rows"], "{id} rows");
            assert_eq!(json!(r.ok_count), exp["okCount"], "{id}");
            assert_eq!(json!(r.failed_count), exp["failedCount"], "{id}");
            assert_eq!(json!(r.status), exp["status"], "{id}");
            continue;
        }
        if let Some(grids) = case.get("grids").and_then(Value::as_array) {
            let req = SweepRequest {
                model: "0".into(),
                axes: grids
                    .iter()
                    .map(|g| Axis {
                        name: s(&g["name"]).into(),
                        grid: grid(g),
                        unit: None,
                    })
                    .collect(),
                ..Default::default()
            };
            let r = sweep::run(&req, &mut |_, _| true).expect("sweep runs");
            let order: Vec<Vec<String>> = r.rows.iter().map(|row| row.inputs.clone()).collect();
            assert_eq!(json!(order), exp["order"], "{id} order");
            continue;
        }
        match shown_points(&grid(&case["grid"])) {
            Ok(points) => assert_eq!(json!(points), exp["points"], "{id} points"),
            Err(e) => {
                assert_eq!(json!(e.code), exp["status"], "{id}");
                let field = e.field.unwrap_or_default();
                assert!(field.ends_with(s(&exp["field"])), "{id} field {field}");
            }
        }
    }
}
