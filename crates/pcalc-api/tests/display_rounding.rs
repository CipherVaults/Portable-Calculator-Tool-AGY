//! Rnd and RndFix(x) follow the display setting that comes with the request.
//! Expected digits come from scripts/rounding_oracle.py, or are worked by hand here.
use calc_num::Dec;
use serde_json::{json, Value};

fn document(source: &str, bindings: Value, rounding: Option<Value>) -> Value {
    let mut request = json!({
        "version": 1,
        "root": {"kind": "expression", "source": source},
        "bindings": bindings,
        "angleUnit": "deg",
        "requestedRepresentation": "decimal",
    });
    if let Some(rounding) = rounding {
        request["rounding"] = rounding;
    }
    serde_json::from_str(&pcalc_api::call(
        "calc.scientific.document",
        &request.to_string(),
    ))
    .unwrap()
}

fn value(source: &str, bindings: Value, rounding: Option<Value>) -> String {
    let reply = document(source, bindings, rounding);
    assert_eq!(reply["ok"], "true", "{source}: {reply}");
    reply["result"]["value"].as_str().unwrap().to_owned()
}

fn fix(digits: u8) -> Option<Value> {
    Some(json!({"mode": "fix", "digits": digits}))
}

/// Guide v2.20, page 278: with Fix3, 10 ÷ 3, Rnd, then × 3 is 9.999.
#[test]
fn the_guides_example_gives_9_999() {
    let third = value("10/3", json!({}), None);
    let kept = value("Rnd(Ans)", json!({"Ans": third}), fix(3));
    assert_eq!(kept, "3.333");
    assert_eq!(value("Ans*3", json!({"Ans": kept}), fix(3)), "9.999");
    assert_eq!(value("Rnd(10/3)*3", json!({}), fix(3)), "9.999");
    // Without Rnd every digit stays in use.
    assert_eq!(
        value("Ans*3", json!({"Ans": third}), fix(3)),
        "9.999999999999999999999999999999999"
    );
}

#[test]
fn a_proven_answer_stays_exact_until_rnd_replaces_it() {
    let prior = document("10/3", json!({}), fix(3));
    let reused = |source: &str, reply: &Value| -> Value {
        let request = json!({
            "version": 1, "root": {"kind": "expression", "source": source},
            "bindings": {"Ans": reply["result"]["value"]},
            "exact": {"Ans": reply["result"]["exact"]},
            "rounding": fix(3), "requestedRepresentation": "decimal",
        });
        serde_json::from_str(&pcalc_api::call(
            "calc.scientific.document",
            &request.to_string(),
        ))
        .unwrap()
    };
    assert_eq!(prior["result"]["exact"], "10/3");
    assert_eq!(reused("Ans*3", &prior)["result"]["exact"], "10");
    let kept = reused("Rnd(Ans)", &prior);
    assert_eq!(kept["result"]["value"], "3.333");
    assert_eq!(kept["result"]["exact"], Value::Null);
    let product = reused("Ans*3", &kept);
    assert_eq!(product["result"]["value"], "9.999");
    assert_eq!(product["result"]["exact"], Value::Null);
}

#[test]
fn every_setting_matches_the_independent_digits() {
    let cases: Vec<Value> =
        serde_json::from_str(include_str!("fixtures/display_rounding.json")).unwrap();
    assert_eq!(cases.len(), 1281);
    for case in cases {
        let input = case["value"].as_str().unwrap();
        let expected = Dec::parse(case["expected"].as_str().unwrap()).unwrap();
        let mode = case["mode"].as_str().unwrap();
        let rounding = match case["digits"].as_u64() {
            Some(digits) => json!({"mode": mode, "digits": digits}),
            None => json!({"mode": mode}),
        };
        for source in ["Rnd(Ans)", "RndFix(Ans)"] {
            let got = value(source, json!({"Ans": input}), Some(rounding.clone()));
            assert_eq!(Dec::parse(&got).unwrap(), expected, "{source} {case}");
        }
        // Written places never depend on the setting.
        if mode == "fix" {
            let source = format!("RndFix(Ans,{})", case["digits"]);
            for other in [
                None,
                fix(9),
                Some(json!({"mode": "sci", "digits": 1})),
                Some(json!({"mode": "norm"})),
            ] {
                let got = value(&source, json!({"Ans": input}), other);
                assert_eq!(Dec::parse(&got).unwrap(), expected, "{source} {case}");
            }
        }
    }
}

#[test]
fn a_request_without_the_setting_keeps_the_earlier_contract() {
    for (source, expected) in [
        ("Rnd(1/3)", "0.3333333333"),
        ("Rnd(12345.678912345)", "12345.67891"),
        ("RndFix(1.23456,3)", "1.235"),
        ("RndFix(-2.5,0)", "-2"),
        ("RndFix(-3.5,0)", "-4"),
        ("round(2.5)", "2"),
    ] {
        assert_eq!(value(source, json!({}), None), expected, "{source}");
    }
    let norm = Some(json!({"mode": "norm"}));
    assert_eq!(value("Rnd(1/3)", json!({}), norm), "0.3333333333");
    // RndFix(x) alone would have to guess the places.
    assert_eq!(document("RndFix(1.23456)", json!({}), None)["ok"], "false");
}

#[test]
fn only_the_two_functions_read_the_setting() {
    for (source, expected) in [
        ("10/3", "3.333333333333333333333333333333333"),
        ("round(2.6)", "3"),
        ("Frac(1.23456)", "0.23456"),
        ("Rnd(2/3)+2/3", "1.333666666666666666666666666666667"),
        ("Rnd(Rnd(2/3)+0.00049)", "0.667"),
        ("RndFix(RndFix(1.23456,4),1)", "1.2"),
        ("sqrt(Rnd(2.0004))", "1.414213562373095048801688724209698"),
    ] {
        assert_eq!(value(source, json!({}), fix(3)), expected, "{source}");
    }
    // A rounded decimal is never offered as an exact form.
    let reply = document("Rnd(1/2)", json!({}), fix(3));
    assert_eq!(reply["result"]["value"], "0.5");
    assert_eq!(reply["result"]["exact"], Value::Null);
}

#[test]
fn settings_outside_the_range_are_refused() {
    for rounding in [
        json!({"mode": "fix", "digits": 10}),
        json!({"mode": "sci", "digits": 0}),
        json!({"mode": "sci", "digits": 11}),
        json!({"mode": "fix", "digits": -1}),
        json!({"mode": "fix", "digits": 2.5}),
        json!({"mode": "fix"}),
        json!({"mode": "eng"}),
        json!({"mode": "norm", "digits": 2}),
        json!({"digits": 2}),
        json!("fix"),
    ] {
        let reply = document("Rnd(1/3)", json!({}), Some(rounding.clone()));
        assert_eq!(reply["ok"], "false", "{rounding}: {reply}");
    }
}
