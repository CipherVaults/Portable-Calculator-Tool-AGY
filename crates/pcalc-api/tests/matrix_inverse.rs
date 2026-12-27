use serde_json::{json, Value};

fn call(op: &str, req: Value) -> Value {
    serde_json::from_str(&pcalc_api::call(op, &req.to_string())).unwrap()
}

fn inverse(a: Value) -> Value {
    let reply = call("calc.matrix", json!({"action":"inverse","a":a}));
    assert_eq!(reply["ok"], "true", "{reply}");
    reply["result"].clone()
}

#[test]
fn inverse_proof_and_projection_have_distinct_roles() {
    let result = inverse(json!([["2", "1"], ["1", "2"]]));
    let two = "0.6666666666666666666666666666666667";
    let negative = "-0.3333333333333333333333333333333333";
    assert_eq!(result["value"], json!([[two, negative], [negative, two]]));
    assert_eq!(result["exact"], json!([["2/3", "-1/3"], ["-1/3", "2/3"]]));
    assert_eq!(result["method"], "gauss_jordan_inverse");
    assert_eq!(result["arithmeticTier"], "decimal34");
    assert_eq!(result["exactness"], "approximate");
    assert_eq!(result["residual"], "2e-34");
    assert_eq!(result["conditionEstimate"], "3");
    assert_eq!(result["warnings"], json!([]));
}

#[test]
fn pivoting_preserves_signs_and_full_order() {
    let reply = inverse(json!([["0", "2"], ["-3", "1"]]));
    assert_eq!(reply["exact"], json!([["1/6", "-1/3"], ["1/2", "0"]]));
    let wide: Vec<Vec<_>> = (0..16)
        .map(|i| (0..16).map(|j| if i == j { "7" } else { "0" }).collect())
        .collect();
    let result = inverse(json!(wide));
    assert_eq!(result["exact"].as_array().unwrap().len(), 16);
    assert_eq!(result["exact"][0][15], "0");
    assert_eq!(result["exact"][15][15], "1/7");
    assert!(result.to_string().len() < 64 * 1024);
}

#[test]
fn no_invented_proof_on_other_paths() {
    let large = inverse(json!([["1e5000", "0"], ["0", "1e5000"]]));
    assert_eq!(large["value"][0][0], "1e-5000");
    assert!(large.get("exact").is_none());
    let simple = inverse(json!([["4"]]));
    assert_eq!(simple["value"][0][0], "0.25");
    assert!(simple.get("exact").is_none());
    for req in [
        json!({"action":"inverse","aComplex":[[["1","1"],["0","0"]],[["0","0"],["1","0"]]]}),
        json!({"action":"pow","a":[["2","1"],["1","2"]],"exponent":-1}),
        json!({"action":"transpose","a":[["2","1"],["1","2"]]}),
    ] {
        let response = call("calc.matrix", req);
        assert_eq!(response["ok"], "true", "{response}");
        assert!(response["result"].get("exact").is_none());
    }
    for a in [
        json!([]),
        json!([["1", "2"]]),
        json!([["1", "2"], ["2", "4"]]),
        json!([["bad"]]),
    ] {
        let response = call("calc.matrix", json!({"action":"inverse","a":a}));
        assert_eq!(response["ok"], "false", "{response}");
        assert!(response.get("result").is_none());
    }
}

#[test]
fn mat_ans_retains_decimal_cells_and_diagnostics() {
    let a = json!([["2", "1"], ["1", "2"]]);
    let direct = inverse(a.clone());
    let response = call(
        "calc.worksheet",
        json!({
            "action":"matrixBank", "op":"eval", "kind":"mat", "name":"A",
            "operation":"inverse", "bank":{"mat":{"A":a}}
        }),
    );
    assert_eq!(response["ok"], "true", "{response}");
    let result = &response["result"];
    assert_eq!(result["bank"]["mat"]["A"], a);
    assert_eq!(result["bank"]["mat"]["Ans"], direct["value"]);
    assert!(result.get("exact").is_none());
    for key in [
        "value",
        "method",
        "arithmeticTier",
        "exactness",
        "conditionEstimate",
        "residual",
        "warnings",
        "limitations",
    ] {
        assert_eq!(result[key], direct[key], "{key}");
    }
}
