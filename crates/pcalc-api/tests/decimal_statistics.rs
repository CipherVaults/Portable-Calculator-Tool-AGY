//! Decimal response paths in the same public API used by native and WASM.
use serde_json::{json, Value};

fn request(op: &str, input: Value) -> Value {
    serde_json::from_str(&pcalc_api::call(op, &input.to_string())).unwrap()
}

fn result(op: &str, input: Value) -> Value {
    let reply = request(op, input);
    assert_eq!(reply["ok"], "true", "{reply}");
    let answer = &reply["result"];
    assert_eq!(answer["inputTreatment"], "decimal34_centered");
    assert_eq!(answer["arithmeticTier"], "mixed");
    assert_eq!(answer["exactness"], "approximate");
    answer.clone()
}

fn check_close(actual: &Value, target: f64) {
    let v = actual.as_f64().unwrap();
    assert!((v - target).abs() < 1e-13, "{v} vs {target}");
}

#[test]
fn spread_survives_common_prefix_reordering_and_zero_frequency() {
    for prefix in ["", "-", "+"] {
        let row = |last| format!("{prefix}1000000000000.{last}");
        let mut xs = vec![row(3), row(4), row(5)];
        for _ in 0..3 {
            let s = result("calc.stats", json!({"action":"summary","decimalValues":xs}));
            check_close(&s["sampleStd"], 0.1);
            check_close(&s["populationStd"], (0.02_f64 / 3.0).sqrt());
            assert_eq!(s["n"], 3);
            assert_eq!(s["median"].as_f64(), row(4).parse::<f64>().ok());
            xs.rotate_left(1);
        }
    }
    let s = result(
        "calc.stats",
        json!({"action":"summary",
        "decimalValues":["-9e40","1000000000000.3","1000000000000.4","1000000000000.5"],
        "freq":[0,1,2,1],"q1q3":"onData"}),
    );
    check_close(&s["sampleStd"], (0.02_f64 / 3.0).sqrt());
    assert_eq!(s["mode"], json!([1000000000000.4]));
    assert_eq!(s["modeFrequency"], 2.0);
    assert_eq!(s["quartileMode"], "onData");
}

#[test]
fn signed_zero_and_equivalent_decimals_coincide() {
    let s = result(
        "calc.stats",
        json!({"action":"summary",
        "decimalValues":["-0","0.0","1.00",".1e1","+1.0000"]}),
    );
    assert_eq!(s["mode"], json!([1.0]));
    assert_eq!(s["modeFrequency"], 3.0);
    assert_eq!(s["sum"], 3.0);
    let only = result(
        "calc.stats",
        json!({"action":"summary","decimalValues":["0.00001230"]}),
    );
    assert!(only["sampleStd"].is_null());
    assert_eq!(only["populationStd"], 0.0);
}

#[test]
fn one_way_translation_survives_even_when_absolute_binary64_would_merge_rows() {
    for welch in [false, true] {
        for base in ["0", "1000000000000", "100000000000000000000"] {
            let values: Vec<_> = (1..=6).map(|i| format!("{base}.{i}")).collect();
            let s = result(
                "stats.inference",
                json!({"kind":"anova1","welch":welch,
                "factorA":[1,1,1,2,2,2],"decimalValues":values}),
            );
            check_close(&s["statistic"], 13.5);
            if !welch {
                check_close(&s["rows"][0]["ss"], 0.135);
                check_close(&s["rows"][1]["ss"], 0.04);
            }
            assert!(s["p"].as_f64().unwrap() < 0.05);
        }
    }
}

#[test]
fn one_way_groups_are_invariant_to_distinct_decimal_codes() {
    for welch in [false, true] {
        let mut input = json!({"kind":"anova1","welch":welch,
            "factorA":[1,1,2,2,3,3],"decimalValues":["0","2","10","12","20","22"]});
        let control = result("stats.inference", input.clone());
        if !welch {
            check_close(&control["statistic"], 100.0);
        }
        for codes in [
            [
                "1e16",
                "10000000000000000",
                "10000000000000001",
                "10000000000000001.00",
                "10000000000000002",
                "10000000000000002",
            ],
            ["-0", "0.0", "1e-400", "0.1e-399", "1e400", "10e399"],
            [
                "-1.000000000000000000000000000000001",
                "-1000000000000000000000000000000001e-33",
                "-1",
                "-1.0",
                "1.00",
                "1",
            ],
        ] {
            input["factorA"] = json!(codes);
            let actual = result("stats.inference", input.clone());
            assert_eq!(actual, control);
        }
    }
}

#[test]
fn crossed_labels_sort_by_decimal_value_and_retain_every_digit() {
    let mut input = json!({"kind":"anova2","factorA":[3,3,1,1,2,2],"factorB":[2,1,2,1,2,1],
        "decimalValues":["22","20","2","0","13","10"]});
    let control = result("stats.inference", input.clone());
    assert_eq!(control["interaction"]["levelsA"], json!([1.0, 2.0, 3.0]));
    assert_eq!(control["interaction"]["levelsB"], json!([1.0, 2.0]));
    assert_eq!(
        control["interaction"]["means"],
        json!([[0.0, 10.0, 20.0], [2.0, 13.0, 22.0]])
    );
    for both in [false, true] {
        input["factorA"] = json!(["10", "1e1", "-2", "-2.0", "0", "-0"]);
        if both {
            input["factorB"] = json!([
                "10000000000000001",
                "1e16",
                "10000000000000001",
                "1e16",
                "10000000000000001",
                "1e16"
            ]);
        }
        let mut expected = control.clone();
        expected["interaction"]["levelsA"] = json!(["-2", "0", "10"]);
        if both {
            expected["interaction"]["levelsB"] = json!(["10000000000000000", "10000000000000001"]);
        }
        assert_eq!(result("stats.inference", input.clone()), expected);
    }
}

#[test]
fn malformed_or_excessively_precise_categories_cannot_be_merged() {
    let base = json!({"kind":"anova2","factorA":["1","1","2","2"],"factorB":["1","2","1","2"],
        "decimalValues":["0","2","10","13"]});
    for field in ["factorA", "factorB"] {
        for (bad, code) in [
            ("1.0000000000000000000000000000000001", "precision_loss"),
            ("abc", "invalid_number"),
            ("NaN", "invalid_number"),
        ] {
            let mut input = base.clone();
            input[field][0] = json!(bad);
            let reply = request("stats.inference", input);
            assert_eq!(reply["error"]["field"], field, "{reply}");
            assert_eq!(reply["error"]["code"], code, "{reply}");
        }
        for bad in [
            json!([]),
            json!(["1", "2"]),
            json!([1, "1", "2", "2"]),
            json!(["0", "-0", "0.0", "0e2"]),
        ] {
            let mut input = base.clone();
            input[field] = bad;
            assert_eq!(request("stats.inference", input)["ok"], "false");
        }
    }
}

#[test]
fn two_way_interaction_restores_absolute_response_units() {
    let r = result(
        "stats.inference",
        json!({"kind":"anova2","factorA":[1,1,2,2],
        "factorB":[1,2,1,2],"decimalValues":["1000000000000.1","1000000000000.2","1000000000000.3","1000000000000.5"]}),
    );
    assert_eq!(
        r["interaction"]["means"],
        json!([
            [1000000000000.1, 1000000000000.3],
            [1000000000000.2, 1000000000000.5]
        ])
    );
    check_close(&r["rows"][0]["ss"], 0.0625);
    check_close(&r["rows"][1]["ss"], 0.0225);
    check_close(&r["rows"][2]["ss"], 0.0025);
}

#[test]
fn numeric_callers_keep_their_input_model() {
    for (op, q) in [
        ("calc.stats", json!({"action":"summary","values":[1,2,3]})),
        (
            "stats.inference",
            json!({"kind":"anova1","values":[1,2,4,5],"factorA":[1,1,2,2]}),
        ),
    ] {
        let r = request(op, q);
        assert_eq!(r["ok"], "true", "{r}");
        assert_eq!(r["result"]["arithmeticTier"], "binary64");
        assert!(r["result"].get("inputTreatment").is_none());
    }
}

#[test]
fn ambiguous_or_unrepresentable_data_cannot_look_like_success() {
    for (q, code) in [
        (
            json!({"decimalValues":["1","2"],"values":[1,2]}),
            "invalid_request",
        ),
        (
            json!({"decimalValues":["1","2"],"unknown":true}),
            "invalid_request",
        ),
        (
            json!({"decimalValues":["1","2"],"frequency":[1]}),
            "domain_error",
        ),
        (
            json!({"decimalValues":["1","2"],"frequency":[0,0]}),
            "domain_error",
        ),
        (
            json!({"decimalValues":["1","2"],"frequency":[1,-1]}),
            "domain_error",
        ),
        (json!({"decimalValues":[1,"2"]}), "invalid_request"),
        (json!({"decimalValues":["1","NaN"]}), "invalid_number"),
        (json!({"decimalValues":["1","2.3.4"]}), "invalid_number"),
        (
            json!({"decimalValues":["100000000000000000000.1","100000000000000000000.2"]}),
            "precision_loss",
        ),
        (
            json!({"decimalValues":["1e-400","2e-400"]}),
            "precision_loss",
        ),
        (json!({"decimalValues":["1e400","2e400"]}), "precision_loss"),
        (
            json!({"decimalValues":["1.0000000000000000000000000000000001","1"]}),
            "precision_loss",
        ),
        (json!({"decimalValues":["1e-200","2e-200"]}), "domain_error"),
    ] {
        let mut data = q;
        data["action"] = json!("summary");
        let r = request("calc.stats", data.clone());
        assert_eq!(r["ok"], "false", "{data} {r}");
        assert_eq!(r["error"]["code"], code, "{data} {r}");
        assert!(r.get("result").is_none());
    }
    for mut data in [
        json!({"kind":"anova1","factorB":[1,2,3,4]}),
        json!({"kind":"anova1","values":[1,2,3,4]}),
        json!({"kind":"anova2"}),
        json!({"kind":"anova2","factorB":[1,2,1,2],"welch":true}),
        json!({"kind":"t1"}),
    ] {
        data["factorA"] = json!([1, 1, 2, 2]);
        data["decimalValues"] = json!(["1", "2", "3", "4"]);
        assert_eq!(
            request("stats.inference", data)["error"]["code"],
            "invalid_request"
        );
    }
    let dup = r#"{"action":"summary","decimalValues":["1"],"decimalValues":["2"]}"#;
    let r: Value = serde_json::from_str(&pcalc_api::call("calc.stats", dup)).unwrap();
    assert_eq!(r["error"]["code"], "invalid_request");
}

#[test]
fn cancelling_data_and_relative_frequencies_summarize_correctly() {
    // Exact answers by hand: (1e16 + 1 - 1e16) / 3 = 1/3, (1e10 + 6 - 1e10) / 5 = 1.2.
    for (xs, mean) in [
        (json!(["1e16", "1", "-1e16"]), 1.0 / 3.0),
        (json!(["1", "-1e16", "1e16"]), 1.0 / 3.0),
        (json!(["1e10", "1", "2", "3", "-1e10"]), 1.2),
    ] {
        let s = result("calc.stats", json!({"action":"summary","decimalValues":xs}));
        assert_eq!(s["mean"].as_f64().unwrap(), mean, "{s}");
    }
    let s = request(
        "calc.stats",
        json!({"action":"summary","values":[5e15, 3, -5e15, 4]}),
    );
    assert_eq!(s["result"]["mean"], 1.75, "{s}");
    // Relative frequencies are weights, not counts: equal weights give the
    // same quartiles as counts of one each (S-06).
    for freq in [json!([0.25, 0.25, 0.25, 0.25]), json!([1, 1, 1, 1])] {
        let s = result(
            "calc.stats",
            json!({"action":"summary","decimalValues":["1","2","3","4"],"frequency":freq}),
        );
        assert_eq!(
            (&s["q1"], &s["median"], &s["q3"]),
            (&json!(1.5), &json!(2.5), &json!(3.5)),
            "{s}"
        );
    }
    let s = result(
        "calc.stats",
        json!({"action":"summary","decimalValues":["1","2","3","4"],"frequency":[0.1,0.2,0.3,0.4]}),
    );
    assert_eq!(s["median"], 3.0, "{s}");
}

#[test]
fn weighted_means_and_modes_are_exact_for_any_order_and_weight() {
    // Exact fractions: (1e16 + 1 - 1e16) w / 3w = 1/3 for any weight w, and
    // 3 x 0.2 / 0.8 = 0.75 when the 1e20 terms cancel (binary64 weights).
    let rows = [1e16, 1.0, -1e16];
    for w in [0.1, 0.2, 0.3, 0.125, 7.7, 1e-300] {
        for order in [
            [0, 1, 2],
            [0, 2, 1],
            [1, 0, 2],
            [1, 2, 0],
            [2, 0, 1],
            [2, 1, 0],
        ] {
            let xs: Vec<f64> = order.iter().map(|&i| rows[i]).collect();
            let s = request(
                "calc.stats",
                json!({"action":"summary","values":xs,"frequency":[w, w, w]}),
            );
            assert_eq!(s["result"]["mean"], 1.0 / 3.0, "{w} {xs:?}: {s}");
        }
    }
    let s = request(
        "calc.stats",
        json!({"action":"summary","values":[1e20, -1e20, 3],"frequency":[0.3, 0.3, 0.2]}),
    );
    assert_eq!(s["result"]["mean"], 0.75, "{s}");
    // Modes compare total frequencies exactly, read as typed (S-10).
    let s = request(
        "calc.stats",
        json!({"action":"summary","values":[1, 2],"frequency":[1e12, 1e12 + 1.0]}),
    );
    assert_eq!(s["result"]["mode"], json!([2.0]), "{s}");
    let s = request(
        "calc.stats",
        json!({"action":"summary","values":[1, 1, 2],"frequency":[0.1, 0.2, 0.3]}),
    );
    assert_eq!(s["result"]["mode"], json!([1.0, 2.0]), "{s}");
    // The t test's sample mean uses the same exact sums.
    for (xs, mean) in [
        (json!([1e16, 1, -1e16]), 1.0 / 3.0),
        (json!([5e15, 3, -5e15, 4]), 1.75),
    ] {
        let s = request(
            "stats.inference",
            json!({"kind":"t1","sample":{"values":xs},"null":0}),
        );
        assert_eq!(s["result"]["estimate"], mean, "{s}");
    }
}

#[test]
fn weighted_quartiles_compare_the_typed_frequencies_exactly() {
    // Exact fractions with the frequencies as typed: 0.1 + 0.7 is exactly
    // half of 1.6, so the median averages 2 and 3; 0.6 is exactly three
    // quarters of 0.8, so q3 averages 1 and 2. Row order and a common decimal
    // scale (including one with more than 18 decimal places) change nothing.
    let cases: [(&[f64], &[f64], [f64; 3]); 2] = [
        (&[1.0, 2.0, 3.0], &[0.1, 0.7, 0.8], [2.0, 2.5, 3.0]),
        (&[1.0, 2.0, 3.0], &[0.6, 0.1, 0.1], [1.0, 1.0, 1.5]),
    ];
    for (values, weights, [q1, median, q3]) in cases {
        for scale in [0, -3, -30] {
            for reverse in [false, true] {
                let mut xs = values.to_vec();
                // Scale the typed decimal itself (0.7 -> 7e-31), not its
                // binary product, which would type differently.
                let mut ws: Vec<f64> = weights
                    .iter()
                    .map(|w| format!("{w}e{scale}").parse().unwrap())
                    .collect();
                if reverse {
                    xs.reverse();
                    ws.reverse();
                }
                let s = request(
                    "calc.stats",
                    json!({"action":"summary","values":xs,"frequency":ws}),
                );
                let r = &s["result"];
                assert_eq!(
                    [&r["q1"], &r["median"], &r["q3"]],
                    [q1, median, q3].map(|v| json!(v)).each_ref(),
                    "{xs:?} {ws:?}: {s}"
                );
            }
        }
    }
}

#[test]
fn tiny_fractional_frequencies_invent_no_ties() {
    // Exact fractions: 1, 1, 8 parts in any unit give one mode (3) and all
    // three quartiles 3, in both quartile modes, however many decimal
    // places the unit takes (Codex A note 04). Scaling cannot change this.
    for unit in [1e-1, 1e-19, 1e-24, 1e-100, 1e-200, 1e-300] {
        for mode in ["standard", "onData"] {
            let s = request(
                "calc.stats",
                json!({"action":"summary","values":[1, 2, 3],
                    "frequency":[unit, unit, 8.0 * unit],"quartileMode":mode}),
            );
            let r = &s["result"];
            assert_eq!(r["mode"], json!([3.0]), "{unit} {mode}: {s}");
            for q in ["q1", "median", "q3"] {
                assert_eq!(r[q], 3.0, "{unit} {mode} {q}: {s}");
            }
        }
    }
}
