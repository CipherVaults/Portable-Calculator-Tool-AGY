//! Regression checks for cancellation, multiplicities and bounded graph analysis.
use pcalc_api::call;
use serde_json::{json, Value};

fn query(op: &str, args: Value) -> Value {
    serde_json::from_str(&call(op, &args.to_string())).expect("valid API envelope")
}

#[test]
fn neighboring_real_roots_and_repeated_cubic_roots_stay_distinct() {
    for (coefficients, expected) in [
        (
            vec!["1", "-2.00000000000000000001", "1.00000000000000000001"],
            vec!["1", "1.00000000000000000001"],
        ),
        (vec!["1", "-5", "7", "-3"], vec!["1", "1", "3"]),
        (
            vec!["27", "-27", "9", "-1"],
            vec!["0.3333333333333333333333333333333333"; 3],
        ),
    ] {
        let r = query(
            "calc.equation",
            json!({"action":"polynomial","coefficients":coefficients}),
        );
        assert_eq!(
            r["result"]["roots"],
            Value::Array(
                expected
                    .iter()
                    .map(|v| json!({"re":v,"im":"0"}))
                    .collect::<Vec<_>>()
            )
        );
    }
}

#[test]
fn undefined_points_remain_errors_and_a_single_observation_has_no_sample_deviation() {
    let derivative = query(
        "calc.calculus",
        json!({"action":"derivative","expression":"abs(x)","x0":0}),
    );
    let vertex = query(
        "calc.calculus",
        json!({"action":"derivative","expression":"1e12*x^2","x0":0}),
    );
    assert_eq!(vertex["result"]["value"], 0.0);
    let divergent = query(
        "calc.calculus",
        json!({"action":"integral","expression":"1/x","a":-1,"b":1}),
    );
    let summary = query("calc.stats", json!({"action":"summary","values":[42]}));
    assert_eq!(derivative["ok"], "false");
    assert_eq!(divergent["ok"], "false");
    assert_eq!(summary["result"]["sampleStd"], Value::Null);
    assert_eq!(summary["result"]["q1"], 42.0);
}

#[test]
fn projected_intersections_have_a_deterministic_work_limit() {
    let functions: Vec<_> = (0..6)
        .map(|i| json!({"id":i.to_string(),"expression":"t/1000000","xExpression":"t/1000000"}))
        .collect();
    let r = query(
        "graph.sample",
        json!({"functions":functions,"plotType":"parametric","pixelWidth":2400,
        "parameterMin":0,"parameterMax":1,"xMin":-1,"xMax":1,"yMin":-1,"yMax":1}),
    );
    assert_eq!(r["error"]["code"], "expression_too_complex");
}
