// Copyright 2026 Ahmed Emara
// SPDX-License-Identifier: Apache-2.0

//! Monte Carlo checks: RNG conformance vectors, Box-Muller accuracy, statistical
//! acceptance bands from exact moments (U-NL-01..04), correlated and singular inputs,
//! the evaluator against the exact engine, caps, seeds and cancellation.

use science_core::uncertainty::{prepare, propagate, CorrelationSpec, InputSpec, PropagateRequest};
use science_mc::rng::Rng;
use science_mc::{estimate, parse_seed, run, INVALID_DRAW_POLICY, MAX_SAMPLES, RNG_ID};
use serde_json::Value;

fn load(path: &str) -> Value {
    let p = format!("{}/{}", env!("CARGO_MANIFEST_DIR"), path);
    serde_json::from_str(&std::fs::read_to_string(p).expect("vector file")).expect("vector json")
}

fn s(v: &Value) -> &str {
    v.as_str().expect("string")
}

fn u64s(v: &Value) -> Vec<u64> {
    v.as_array()
        .expect("array")
        .iter()
        .map(|x| s(x).parse().expect("u64"))
        .collect()
}

fn go(_: u64, _: u64) -> bool {
    true
}

#[test]
fn xoshiro_vectors() {
    let v = load("tests/vectors/rng_xoshiro256ss.json");
    // Known-state check. Despite its name, this field holds the first four OUTPUTS from the
    // state {1, 2, 3, 4} (the generator computes `[xoshiro256ss(s) for _ in range(4)]`).
    let mut r = Rng::from_state([1, 2, 3, 4]);
    let first: Vec<u64> = (0..4).map(|_| r.next_u64()).collect();
    assert_eq!(first, u64s(&v["stateFromKnownState1234"]));
    let streams = v["streams"].as_array().expect("streams");
    assert_eq!(streams.len(), 4);
    for st in streams {
        let seed: u64 = s(&st["seed"]).parse().expect("seed");
        let mut r = Rng::from_seed(seed);
        assert_eq!(r.state().to_vec(), u64s(&st["initialState"]), "seed {seed}");
        let outs: Vec<u64> = (0..8).map(|_| r.next_u64()).collect();
        assert_eq!(outs, u64s(&st["firstOutputs"]), "seed {seed}");
        let mut r = Rng::from_seed(seed);
        for want in st["firstUniform53"].as_array().expect("uniforms") {
            // k / 2^53 is exact in binary64, so the shortest round-trip string of the
            // reference's exact binary expansion must parse to the same double.
            let want: f64 = s(want).parse().expect("f64");
            assert_eq!(r.uniform53().to_bits(), want.to_bits(), "seed {seed}");
        }
    }
}

fn ulps(a: f64, b: f64) -> u64 {
    let (x, y) = (a.to_bits() as i64, b.to_bits() as i64);
    let ord = |t: i64| if t < 0 { i64::MIN - t } else { t };
    ord(x).abs_diff(ord(y))
}

#[test]
fn box_muller_within_8_ulp() {
    let v = load("tests/vectors/rng_xoshiro256ss.json");
    let bm = &v["boxMuller"];
    let mut r = Rng::from_seed(s(&bm["seed"]).parse().expect("seed"));
    let pairs = bm["pairs"].as_array().expect("pairs");
    assert_eq!(pairs.len(), 3);
    for p in pairs {
        let (z0, z1) = r.normal_pair();
        let w0: f64 = s(&p["z0"]).parse().expect("z0");
        let w1: f64 = s(&p["z1"]).parse().expect("z1");
        assert!(ulps(z0, w0) <= 8, "z0 {z0} vs {w0}");
        assert!(ulps(z1, w1) <= 8, "z1 {z1} vs {w1}");
    }
    // `normal()` hands out both halves of each pair, in order.
    let mut a = Rng::from_seed(7);
    let mut b = Rng::from_seed(7);
    let (z0, z1) = a.normal_pair();
    assert_eq!(b.normal().to_bits(), z0.to_bits());
    assert_eq!(b.normal().to_bits(), z1.to_bits());
}

fn request(case: &Value) -> PropagateRequest {
    let inputs: Vec<InputSpec> = serde_json::from_value(case["inputs"].clone()).expect("inputs");
    let correlation = match &case["correlation"] {
        Value::Null => None,
        c => Some(serde_json::from_value::<CorrelationSpec>(c.clone()).expect("correlation")),
    };
    PropagateRequest {
        model: s(&case["model"]).to_string(),
        inputs,
        correlation,
        ..Default::default()
    }
}

#[test]
fn nonlinear_acceptance_bands() {
    let v = load("../science-core/tests/vectors/uncertainty_nonlinear.json");
    let cases = v["cases"].as_array().expect("cases");
    assert_eq!(cases.len(), 4);
    for case in cases {
        let id = s(&case["id"]);
        let acc = &case["monteCarloAcceptance"];
        let draws = acc["draws"].as_u64().expect("draws");
        let p = prepare(&request(case)).expect(id);
        let e = estimate(&p, draws, 12345, &mut go).expect(id);
        assert_eq!(e.failed, 0, "{id}");
        let mean_want: f64 = s(&case["expected"]["exactMean"]).parse().expect("mean");
        let var_want: f64 = s(&case["expected"]["exactVariance"]).parse().expect("var");
        let mt: f64 = s(&acc["meanTolerance"]).parse().expect("mt");
        let vt: f64 = s(&acc["varianceTolerance"]).parse().expect("vt");
        assert!(
            (e.mean - mean_want).abs() <= mt,
            "{id}: mean {} vs {mean_want} (band {mt})",
            e.mean
        );
        assert!(
            (e.variance - var_want).abs() <= vt,
            "{id}: variance {} vs {var_want} (band {vt})",
            e.variance
        );
    }
}

fn input(name: &str, value: &str, u: &str) -> InputSpec {
    InputSpec {
        name: name.into(),
        value: value.into(),
        standard_uncertainty: Some(u.into()),
        ..Default::default()
    }
}

fn matrix(rows: &[&[&str]]) -> Option<CorrelationSpec> {
    Some(CorrelationSpec::Matrix(
        rows.iter()
            .map(|r| r.iter().map(|x| x.to_string()).collect())
            .collect(),
    ))
}

#[test]
fn correlated_inputs_follow_the_correlation() {
    // x + y with u = 1, 2 and rho = 0.5: Var = 1 + 4 + 2 * 0.5 * 1 * 2 = 7, mean 3.
    let req = PropagateRequest {
        model: "x + y".into(),
        inputs: vec![input("x", "1", "1"), input("y", "2", "2")],
        correlation: matrix(&[&["1", "0.5"], &["0.5", "1"]]),
        ..Default::default()
    };
    let e = estimate(&prepare(&req).expect("prepare"), 400_000, 99, &mut go).expect("mc");
    // z = 5 bands: sd(mean) = sqrt(7/n); sd(var) ~ 7 * sqrt(2/n).
    let n = 400_000f64;
    assert!(
        (e.mean - 3.0).abs() <= 5.0 * (7.0 / n).sqrt(),
        "mean {}",
        e.mean
    );
    assert!(
        (e.variance - 7.0).abs() <= 5.0 * 7.0 * (2.0 / n).sqrt(),
        "variance {}",
        e.variance
    );
}

#[test]
fn three_correlated_inputs_match_the_first_order_variance() {
    // x + 2y - z, u = (1, 0.5, 2): c_i u_i = (1, 1, -2), so for this linear model
    // Var = 1 + 1 + 4 + 2(0.3) + 2(-2)(-0.2) + 2(-2)(0.4) = 5.8 exactly, mean 2.
    let req = PropagateRequest {
        model: "x + 2*y - z".into(),
        inputs: vec![
            input("x", "1", "1"),
            input("y", "2", "0.5"),
            input("z", "3", "2"),
        ],
        correlation: matrix(&[
            &["1", "0.3", "-0.2"],
            &["0.3", "1", "0.4"],
            &["-0.2", "0.4", "1"],
        ]),
        ..Default::default()
    };
    assert_eq!(propagate(&req).expect("first order").variance, "5.8");
    let n = 400_000u64;
    let e = estimate(&prepare(&req).expect("prepare"), n, 2026, &mut go).expect("mc");
    let nf = n as f64;
    assert!(
        (e.mean - 2.0).abs() <= 5.0 * (5.8 / nf).sqrt(),
        "mean {}",
        e.mean
    );
    // Normal output: sd of the sample variance is about var * sqrt(2/n) (band +/- 1.3%).
    assert!(
        (e.variance - 5.8).abs() <= 5.0 * 5.8 * (2.0 / nf).sqrt(),
        "variance {}",
        e.variance
    );
}

#[test]
fn singular_correlation_is_handled_not_repaired() {
    // rho = 1 (positive semidefinite, singular): x and y move together exactly.
    let corr = matrix(&[&["1", "1"], &["1", "1"]]);
    let diff = PropagateRequest {
        model: "x - y".into(),
        inputs: vec![input("x", "5", "0.5"), input("y", "5", "0.5")],
        correlation: corr.clone(),
        ..Default::default()
    };
    let e = estimate(&prepare(&diff).expect("prepare"), 10_000, 1, &mut go).expect("mc");
    assert_eq!(e.mean, 0.0);
    assert_eq!(e.variance, 0.0);
    let sum = PropagateRequest {
        model: "x + y".into(),
        ..diff
    };
    let e = estimate(&prepare(&sum).expect("prepare"), 200_000, 2, &mut go).expect("mc");
    // Var(x + y) = (0.5 + 0.5)^2 = 1.
    assert!(
        (e.variance - 1.0).abs() <= 5.0 * (2.0f64 / 200_000.0).sqrt(),
        "variance {}",
        e.variance
    );
    // A matrix that is not positive semidefinite is refused before any draw.
    let bad = PropagateRequest {
        model: "x + y".into(),
        inputs: vec![input("x", "1", "1"), input("y", "1", "1")],
        correlation: matrix(&[&["1", "1.1"], &["1.1", "1"]]),
        ..Default::default()
    };
    let err = prepare(&bad).map(|_| ()).unwrap_err();
    assert_eq!(
        (err.code, err.detail.as_deref()),
        ("invalid_covariance", Some("not_positive_semidefinite"))
    );
}

#[test]
fn evaluator_matches_the_exact_engine() {
    // With zero uncertainty every draw is the model at the input values, so the binary64
    // evaluator can be compared with the exact engine's value for each operator and function.
    let models = [
        "x + y - z",
        "x * y / z",
        "-x^2 + y^3",
        "x^(1/3) + y^0.5 * z^-2",
        "x^y",
        "sqrt(x) + exp(y) + ln(z) + log10(x)",
        "sin(x) + cos(y) + tan(z)",
        "asin(z/4) + acos(z/4) + atan(x)",
        "sinh(y) + cosh(y) + tanh(y) + abs(y - 9)",
        "pi * x + e * y",
        "2^-3 * x",
    ];
    for m in models {
        let req = PropagateRequest {
            model: m.into(),
            inputs: vec![
                input("x", "2.5", "0"),
                input("y", "1.75", "0"),
                input("z", "0.6", "0"),
            ],
            correlation: Some(CorrelationSpec::Named("identity".into())),
            ..Default::default()
        };
        let exact: f64 = propagate(&req).expect(m).value.parse().expect("value");
        let e = estimate(&prepare(&req).expect(m), 1_000, 3, &mut go).expect(m);
        assert_eq!(e.variance, 0.0, "{m}");
        let rel = ((e.mean - exact) / exact).abs();
        assert!(rel <= 1e-13, "{m}: {} vs {exact} (rel {rel:e})", e.mean);
    }
}

#[test]
fn undefined_draws_are_counted_not_hidden() {
    // ln(x) with x ~ N(0.5, 1): about 31% of draws are <= 0 and must be reported as failed.
    let req = PropagateRequest {
        model: "ln(x)".into(),
        inputs: vec![input("x", "0.5", "1")],
        ..Default::default()
    };
    let e = estimate(&prepare(&req).expect("prepare"), 100_000, 5, &mut go).expect("mc");
    let frac = e.failed as f64 / 100_000.0;
    assert!((frac - 0.3085).abs() < 0.01, "failed fraction {frac}");
    assert_eq!(e.n + e.failed, 100_000);
    // Almost every draw undefined: refused, not a made-up number.
    let req = PropagateRequest {
        model: "ln(x)".into(),
        inputs: vec![input("x", "-100", "1")],
        ..Default::default()
    };
    assert_eq!(
        estimate(&prepare(&req).expect("prepare"), 1_000, 5, &mut go)
            .unwrap_err()
            .code,
        "domain_error"
    );
}

#[test]
fn same_seed_same_numbers_and_bounds_refused() {
    let req = PropagateRequest {
        model: "x * y".into(),
        inputs: vec![input("x", "3", "0.1"), input("y", "4", "0.2")],
        correlation: Some(CorrelationSpec::Named("identity".into())),
        ..Default::default()
    };
    let a = run(&req, None, "20261211", &mut go).expect("run");
    let b = run(&req, None, "20261211", &mut go).expect("run");
    assert_eq!(a, b);
    assert_eq!(a.samples, 50_000);
    assert_eq!(a.arithmetic_tier, "binary64");
    let c = run(&req, None, "20261212", &mut go).expect("run");
    assert_ne!(a.mean, c.mean);
    // Too many or too few draws are refused, never truncated.
    let err = run(&req, Some(MAX_SAMPLES + 1), "1", &mut go).unwrap_err();
    assert_eq!(err.code, "invalid_input");
    assert_eq!(err.limit, Some(MAX_SAMPLES));
    assert_eq!(
        run(&req, Some(999), "1", &mut go).unwrap_err().code,
        "invalid_input"
    );
    assert!(run(&req, Some(MAX_SAMPLES), "1", &mut go).is_ok());
    // Seeds: whole numbers that fit in 64 bits only.
    assert_eq!(parse_seed("18446744073709551615").ok(), Some(u64::MAX));
    for bad in [
        "",
        "-1",
        "1.5",
        "18446744073709551616",
        "123456789012345678901",
        " 1",
        "0x10",
    ] {
        assert!(parse_seed(bad).is_err(), "{bad:?}");
    }
}

#[test]
fn cancel_keeps_nothing() {
    let req = PropagateRequest {
        model: "x".into(),
        inputs: vec![input("x", "1", "1")],
        ..Default::default()
    };
    let mut calls = Vec::new();
    let mut stop_second = |done: u64, total: u64| {
        calls.push((done, total));
        calls.len() < 2
    };
    let err = run(&req, Some(100_000), "1", &mut stop_second).unwrap_err();
    assert_eq!(err.code, "cancelled");
    assert_eq!(calls, vec![(4096, 100_000), (8192, 100_000)]);
}

/// A4-071 / STD-06: a Monte Carlo result records how it was made (generator, inputs,
/// correlation, invalid-draw policy, unit table) and never claims more than it is:
/// no coverage interval, never exact, with a simple two-halves stability check.
#[test]
fn results_record_how_they_were_made() {
    let req = PropagateRequest {
        model: "x * y".into(),
        inputs: vec![
            InputSpec {
                unit: Some("m".into()),
                ..input("x", "3", "0.1")
            },
            input("y", "4", "0.2"),
        ],
        correlation: matrix(&[&["1", "0.25"], &["0.25", "1"]]),
        ..Default::default()
    };
    let r = run(&req, None, "7", &mut go).expect("run");
    assert_eq!(r.method, "monte_carlo_propagation_normal_inputs");
    assert_eq!(r.rng, RNG_ID);
    assert!(r.rng.contains("xoshiro256**") && r.rng.contains("SplitMix64"));
    assert_eq!(r.seed, "7");
    assert_eq!(r.inputs.len(), 2);
    assert_eq!(
        (r.inputs[0].name.as_str(), r.inputs[0].distribution),
        ("x", "normal")
    );
    assert_eq!(
        (
            r.inputs[0].mean.as_str(),
            r.inputs[0].standard_deviation.as_str()
        ),
        ("3", "0.1")
    );
    assert_eq!(r.inputs[0].unit, "m");
    assert_eq!(r.dependence, "correlation_matrix");
    assert_eq!(
        r.correlation,
        Some(vec![
            vec!["1".to_string(), "0.25".to_string()],
            vec!["0.25".to_string(), "1".to_string()],
        ])
    );
    assert_eq!(r.invalid_draw_policy, INVALID_DRAW_POLICY);
    assert_eq!(r.coverage_interval, None);
    assert!(!r.exact);
    assert_eq!(r.unit_table, science_core::units::table_ref());
    assert_eq!(r.convergence.method, "compare_halves");
    assert_eq!(r.convergence.verdict, "stable");
    assert_eq!(r.warnings, vec!["coverage_interval_not_computed"]);
    let json = serde_json::to_value(&r).expect("json");
    assert!(json["coverageInterval"].is_null());
    assert_eq!(json["exact"], false);
    assert_eq!(json["invalidDrawPolicy"], INVALID_DRAW_POLICY);

    // Independent inputs (stated as "identity") say so and carry no matrix.
    let ind = PropagateRequest {
        correlation: Some(CorrelationSpec::Named("identity".into())),
        ..req
    };
    let r = run(&ind, Some(1_000), "7", &mut go).expect("run");
    assert_eq!((r.dependence, r.correlation), ("independent", None));

    // Undefined draws are excluded, counted and named in the warnings.
    let ln = PropagateRequest {
        model: "ln(x)".into(),
        inputs: vec![input("x", "0.5", "1")],
        ..Default::default()
    };
    let r = run(&ln, Some(20_000), "5", &mut go).expect("run");
    assert!(r.failed_draws > 0);
    assert!(r.warnings.contains(&"invalid_draws_excluded"));
}
