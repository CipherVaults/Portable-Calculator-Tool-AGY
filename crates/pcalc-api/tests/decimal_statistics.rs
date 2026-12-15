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
