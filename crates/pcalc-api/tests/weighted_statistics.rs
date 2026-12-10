//! Frequency, numerical conditioning and inference contracts through the public API.
use pcalc_api::call;
use serde_json::{json, Value};

fn envelope(op: &str, request: Value) -> Value {
    serde_json::from_str(&call(op, &request.to_string())).unwrap()
}

fn result(op: &str, request: Value) -> Value {
    let response = envelope(op, request);
    assert_eq!(response["ok"], "true", "{response}");
    response["result"].clone()
}

fn close(actual: &Value, expected: f64, tolerance: f64) {
    let actual = actual.as_f64().unwrap();
    assert!(
        (actual - expected).abs() <= tolerance,
        "{actual} vs {expected}, tolerance {tolerance}"
    );
}

#[test]
fn billion_weight_power_fit_excludes_rows_before_transform_and_prediction() {
    let mut req = json!({"model":"power","x":[-1,1,2,4],"y":[-9,3,12,48],
        "freq":[0,250000000,500000000,250000000],"forecastAt":3});
    let fit = result("stats.regression", req.clone());
    assert_eq!(fit["excludedRows"], json!([0]));
    assert_eq!(fit["predictions"][0], Value::Null);
    assert_eq!(fit["residuals"][0], Value::Null);
    close(&fit["coefficients"][0], 3., 1e-13);
    close(&fit["coefficients"][1], 2., 1e-13);
    close(&fit["forecast"], 27., 1e-12);
    for key in [
        "conditionEstimate",
        "errorEstimate",
        "rigorousBound",
        "residual",
        "iterations",
        "converged",
    ] {
        assert_eq!(fit.get(key), Some(&Value::Null), "{key}");
    }
    req["freq"][0] = json!(4_294_967_296_u64);
    assert_eq!(
        envelope("stats.regression", req)["error"]["code"],
        "domain_error"
    );
}

#[test]
fn weighted_histogram_counts_billions_without_expansion() {
    let r = result(
        "stats.chart",
        json!({"kind":"histogram","values":[-1,0,1,3],
        "frequency":[0,300000000,200000000,500000000],"start":0,"width":2}),
    );
    assert_eq!(r["excludedRows"], json!([0]));
    close(&r["bins"][0][2], 500_000_000., 0.);
    close(&r["bins"][1][2], 500_000_000., 0.);
}

#[test]
fn confidence_interval_methods_cover_binomial_endpoints_and_interior() {
    let interval = |method: &str, k: u32| {
        result(
            "stats.inference",
            json!({"kind":"prop1",
        "interval":true,"sample":{"n":10,"successes":k},"intervalMethod":method}),
        )
    };
    for (method, low, high) in [
        ("wald", 0.0963636851484016, 0.7036363148515984),
        ("wilson", 0.16818032970623614, 0.6873262302663417),
        ("clopperPearson", 0.1215522581198272, 0.737621923393055),
    ] {
        let r = interval(method, 4);
        assert_eq!(r["methodMetadata"]["intervalMethod"], method);
        close(&r["lower"], low, 2e-13);
        close(&r["upper"], high, 2e-13);
        assert!(!r["assumptions"].as_array().unwrap().is_empty());
    }
    for method in ["wilson", "clopperPearson"] {
        close(&interval(method, 0)["lower"], 0., 0.);
        close(&interval(method, 10)["upper"], 1., 0.);
    }
    // When k=0, (1 - upper)^n = alpha/2. This uses an independent elementary reference.
    close(
        &interval("clopperPearson", 0)["upper"],
        1. - 0.025_f64.powf(0.1),
        2e-14,
    );
}

#[test]
fn welch_anova_matches_rational_reference_and_is_shift_invariant() {
    let groups = [1, 1, 1, 1, 2, 2, 2, 3, 3, 3, 3, 3];
    let y = [1., 2., 3., 4., 2., 4., 6., 4., 8., 12., 16., 20.];
    for offset in [0., 1e15] {
        let values = y.map(|v| v + offset);
        let r = result(
            "stats.inference",
            json!({"kind":"anova1","welch":true,"factorA":groups,"values":values}),
        );
        assert_eq!(r["methodMetadata"]["procedure"], "welch_anova");
        close(&r["statistic"], 2334420. / 468731., 1e-12);
        close(&r["df"], 2., 0.);
        close(&r["df2"], 274576. / 56867., 1e-12);
        let f = r["statistic"].as_f64().unwrap();
        let df = r["df2"].as_f64().unwrap();
        // For numerator df=2 the F survival function has this elementary form.
        close(&r["p"], (1. + 2. * f / df).powf(-df * 0.5), 1e-12);
        assert!(r["assumptions"]
            .as_array()
            .unwrap()
            .iter()
            .any(|a| a.as_str().unwrap().contains("P(H0 true)")));
    }
    let invalid = envelope(
        "stats.inference",
        json!({"kind":"anova1","welch":true,"factorA":[1,1,2,2],"values":[1,1,2,3]}),
    );
    assert_eq!(invalid["error"]["code"], "domain_error");
}

#[test]
fn two_way_anova_identifies_the_model_and_sequential_order() {
    for (a, b, y, method) in [
        (
            vec![1, 1, 2, 2],
            vec![1, 2, 1, 2],
            vec![1, 4, 3, 5],
            "unreplicated_additive",
        ),
        (
            vec![1, 1, 1, 2, 2],
            vec![1, 1, 2, 1, 2],
            vec![1, 2, 4, 3, 5],
            "type_i_sequential",
        ),
    ] {
        let r = result(
            "stats.inference",
            json!({"kind":"anova2","factorA":a,"factorB":b,"values":y}),
        );
        assert_eq!(r["methodMetadata"]["sumsOfSquares"], method);
    }
}

// Numerical references below are the NIST StRD certified coefficients, within-group
// mean square and F statistic. Digests cover the original two decimal tokens per
// observation, comma-separated in source order, each row terminated by LF.
#[test]
fn nist_pontius_centered_polynomial_matches_certified_raw_units() {
    // https://www.itl.nist.gov/div898/strd/lls/data/LINKS/DATA/Pontius.dat
    // Canonical observations SHA-256: 1f2a4cd4fd5121eb8a967e1f637667232a5e74fc0afdeddd712bcbb369f0b36e
    let y = [
        0.11019, 0.21956, 0.32949, 0.43899, 0.54803, 0.65694, 0.76562, 0.87487, 0.98292, 1.09146,
        1.20001, 1.30822, 1.41599, 1.52399, 1.63194, 1.73947, 1.84646, 1.95392, 2.06128, 2.16844,
        0.11052, 0.22018, 0.32939, 0.43886, 0.54798, 0.65739, 0.76596, 0.87474, 0.98300, 1.09150,
        1.20004, 1.30818, 1.41613, 1.52408, 1.63159, 1.73965, 1.84696, 1.95445, 2.06177, 2.16829,
    ];
    let x: Vec<_> = (0..40).map(|i| 150000 * (1 + i % 20)).collect();
    let r = result(
        "stats.regression",
        json!({"model":"quadratic","x":x,"y":y.to_vec()}),
    );
    // This model exposes [B2, B1, B0]. MSE divides SSE by 40 - 3.
    for (i, c) in [
        -0.316081871345029e-14,
        0.732059160401003e-6,
        0.673565789473684e-3,
    ]
    .into_iter()
    .enumerate()
    {
        close(&r["coefficients"][i], c, 2e-11 * c.abs());
    }
    close(&r["mse"], 0.420977753505385e-7, 2e-17);
}

#[test]
fn nist_atm_wt_ag_seven_leading_digits_anova() {
    // https://www.itl.nist.gov/div898/strd/anova/AtmWtAg.dat
    // Canonical observations SHA-256: c7eecc5e3d1ec2f8a977b0845e9aa6a437ed7a9a0a4830fc51b09ca5797524c1
    let y = [
        107.8681568,
        107.8681465,
        107.8681572,
        107.8681785,
        107.8681446,
        107.8681903,
        107.8681526,
        107.8681494,
        107.8681616,
        107.8681587,
        107.8681519,
        107.8681486,
        107.8681419,
        107.8681569,
        107.8681508,
        107.8681672,
        107.8681385,
        107.8681518,
        107.8681662,
        107.8681424,
        107.8681360,
        107.8681333,
        107.8681610,
        107.8681477,
        107.8681079,
        107.8681344,
        107.8681513,
        107.8681197,
        107.8681604,
        107.8681385,
        107.8681642,
        107.8681365,
        107.8681151,
        107.8681082,
        107.8681517,
        107.8681448,
        107.8681198,
        107.8681482,
        107.8681334,
        107.8681609,
        107.8681101,
        107.8681512,
        107.8681469,
        107.8681360,
        107.8681254,
        107.8681261,
        107.8681450,
        107.8681368,
    ];
    let groups: Vec<_> = (0..48).map(|i| i / 24 + 1).collect();
    let r = result(
        "stats.inference",
        json!({"kind":"anova1","values":y.to_vec(),"factorA":groups}),
    );
    close(&r["statistic"], 15.9467335677930, 2e-8);
    close(&r["rows"][0]["ss"], 3.63834187500000e-9, 4e-18);
    close(&r["rows"][1]["ms"], 2.28155932971014e-10, 3e-19);
}
