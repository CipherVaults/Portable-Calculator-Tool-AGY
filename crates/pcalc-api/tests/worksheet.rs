use pcalc_api::call;
use serde_json::{json, Value};

fn result(op: &str, request: Value) -> Value {
    let reply: Value = serde_json::from_str(&call(op, &request.to_string())).unwrap();
    assert_eq!(reply["ok"], "true", "{reply}");
    reply["result"].clone()
}
#[test]
fn factor_and_reduce_by_one_common_factor_at_a_time() {
    assert_eq!(
        result("calc.worksheet", json!({"action":"factor","value":360}))["factors"],
        json!([[2, 3], [3, 2], [5, 1]])
    );
    assert_eq!(
        result(
            "calc.worksheet",
            json!({"action":"simplify","numerator":15,"denominator":60})
        ),
        json!({"numerator":5,"denominator":20,"divisor":3})
    );
}
#[test]
fn certify_close_and_repeated_roots_and_skip_a_pole() {
    let solve = |expr: &str| {
        result(
            "calc.equation",
            json!({"action":"solveN","expression":expr,"a":0,"b":3}),
        )
    };
    let polynomial = solve("(x-1)*(x-1.0001)*(x-2)^2");
    assert_eq!(polynomial["coverage"], "certifiedRealRootCount");
    let roots = polynomial["values"].as_array().unwrap();
    assert_eq!(roots.len(), 3);
    for (got, expected) in roots.iter().zip([1.0, 1.0001, 2.0]) {
        assert!((got.as_str().unwrap().parse::<f64>().unwrap() - expected).abs() < 1e-12);
    }
    assert_eq!(solve("1/(x-0.3)")["values"], json!([]));
}
#[test]
fn list_dimensions_and_zero_denominator_are_rejected() {
    for req in [
        json!({"action":"list","operation":"add","values":["3"],"operand":["1","2"]}),
        json!({"action":"simplify","numerator":2,"denominator":0}),
        json!({"action":"sample","seed":1,"count":2,"replacement":false,"values":["1"]}),
    ] {
        let reply: Value = serde_json::from_str(&call("calc.worksheet", &req.to_string())).unwrap();
        assert_eq!(reply["ok"], "false");
    }
}
