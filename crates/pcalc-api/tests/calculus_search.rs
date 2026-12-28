//! Single solutions and inclusive extrema in Calculate. Reference values
//! use analytic roots, the guide's FMin example and independent numerical
//! values for cos(x)=x, sinh(x)=1 and the stationary points of cubic and
//! tilted sine curves. Null denotes an input requiring a visible refusal.
use pcalc_api::call;
use serde_json::{json, Value};

fn near(actual: &Value, expected: &Value, request: &Value) {
    let a = actual.as_f64().unwrap();
    let b = expected.as_f64().unwrap();
    assert!(
        (a - b).abs() <= 2e-11 * (1.0 + b.abs()),
        "{request}: {a} vs {b}"
    );
}

fn calculus(request: &Value) -> Value {
    serde_json::from_str(&call("calc.calculus", &request.to_string())).unwrap()
}

#[test]
fn estimate_and_closed_interval_reference_cases() {
    let cases: Vec<Value> =
        serde_json::from_str(include_str!("fixtures/calculus_search.json")).unwrap();
    assert!(cases.len() >= 70);
    for case in &cases {
        let req = &case["request"];
        let expected = &case["expected"];
        let reply = calculus(req);
        if expected.is_null() {
            assert_eq!(reply["ok"], "false", "{req}: {reply}");
            assert!(reply.get("result").is_none(), "{req}");
            continue;
        }
        assert_eq!(reply["ok"], "true", "{req}: {reply}");
        let r = &reply["result"];
        assert_eq!(r["arithmeticTier"], "binary64");
        assert_eq!(r["exactness"], "approximate");
        assert!(!r["limitations"].as_array().unwrap().is_empty());
        if expected.is_array() {
            near(&r["x"], &expected[0], req);
            near(&r["value"], &expected[1], req);
            assert_eq!(r["convergence"], "sampled");
        } else {
            near(&r["value"], expected, req);
            assert!(r.get("x").is_none());
            assert!(r["residual"].is_number());
            assert_eq!(r["convergence"], "converged");
        }
    }
}

#[test]
fn original_calculus_contract_stays_scalar_and_strict() {
    let original = json!({"action":"derivative","expression":"x^2","x0":2.0});
    let result = calculus(&original);
    near(&result["result"]["value"], &json!(4), &original);
    assert!(result["result"].get("x").is_none());
    for field in ["a", "n", "lower", "upper"] {
        let mut stray = original.clone();
        stray[field] = json!(1);
        assert_eq!(calculus(&stray)["ok"], "false");
    }
}

#[test]
fn shifting_extrema_and_repeated_roots_keep_their_position() {
    // A landmark and a mesh sample can be one floating-point spacing apart.
    // Shift the quadratic across the grid and beyond both endpoints.
    for i in 0..64 {
        let a = f64::from(i - 31) / 7.0;
        let c = f64::from(i % 5 - 2) / 4.0;
        let x = a.clamp(-2.0, 2.0);
        let y = (x - a) * (x - a) + c;
        for (action, sign, value) in [("fMin", "", y), ("fMax", "-", -y)] {
            let req = json!({
                "action": action, "expression":format!("{sign}((x-({a}))^2+({c}))"),
                "a":-2, "b":2, "n":i%9+1
            });
            let out = calculus(&req);
            assert_eq!(out["ok"], "true", "{req}: {out}");
            near(&out["result"]["x"], &json!(x), &req);
            near(&out["result"]["value"], &json!(value), &req);
        }
        for (shift, ok) in [("", "true"), ("+1e-25", "false")] {
            let req = json!({
                "action":"solve", "expression":format!("(x-({a}))^2{shift}"), "x0":a-1.0,
            });
            let out = calculus(&req);
            assert_eq!(out["ok"], ok, "{req}: {out}");
            if ok == "true" {
                near(&out["result"]["value"], &json!(a), &req);
            }
        }
    }
}
