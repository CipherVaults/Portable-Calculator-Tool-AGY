use pcalc_api::call;
use serde_json::{json, Value};

fn result(op: &str, req: Value) -> Value {
    let response: Value = serde_json::from_str(&call(op, &req.to_string())).unwrap();
    assert_eq!(response["ok"], "true", "{response}");
    response["result"].clone()
}
#[test]
fn rectangular_regions_and_oriented_boundaries() {
    for (expr, dashed, column, first_half) in [
        ("y>0", true, false, true),
        ("y>=0", false, false, true),
        ("y<0", true, false, false),
        ("y<=0", false, false, false),
        ("X>0", true, true, false),
        ("X>=0", false, true, false),
        ("X<0", true, true, true),
        ("X<=0", false, true, true),
    ] {
        let r = result(
            "graph.explore",
            json!({"functions":[{"id":"f1","expression":expr}],"window":{"xMin":-1,"xMax":1,"yMin":-1,"yMax":1}}),
        );
        assert_eq!(r["curves"][0]["dashed"], dashed);
        let runs = r["regionRuns"].as_array().unwrap();
        assert_eq!(runs.len(), if column { 128 } else { 64 });
        assert_eq!(
            runs[0],
            match (column, first_half) {
                (true, true) => json!([0, 0, 96, 1]),
                (true, false) => json!([0, 96, 192, 1]),
                (false, true) => json!([0, 0, 192, 1]),
                (false, false) => json!([64, 0, 192, 1]),
            }
        );
    }
}
#[test]
fn parameter_list_and_composite_reference_addressing() {
    let r = result(
        "graph.explore",
        json!({"functions":[{"id":"f1","expression":"sin(x)"},{"id":"f3","expression":"x+1"},{"id":"f4","expression":"y1(y3), [0,2]"},{"id":"f5","expression":"Ax^2, [A=1,2,3]"}],"window":{"xMin":-2,"xMax":2,"yMin":-2,"yMax":2},"xs":[-1,0,1],"angleUnit":"deg"}),
    );
    let rows = &r["table"]["rows"];
    assert!(rows[0]["values"][2].is_null());
    let expected = 2.0_f64.to_radians().sin();
    assert!((rows[2]["values"][2].as_f64().unwrap() - expected).abs() < 1e-14);
    assert_eq!(
        &rows[2]["values"].as_array().unwrap()[3..],
        &[json!(1.0), json!(2.0), json!(3.0)]
    );
}
#[test]
fn extreme_and_degenerate_discrete_probabilities() {
    for (family, query, want) in [
        (
            json!({"kind":"geometric","p":1}),
            json!({"kind":"inverse","p":1}),
            1.0,
        ),
        (
            json!({"kind":"geometric","p":0.25}),
            json!({"kind":"survival","x":100}),
            0.75_f64.powi(100),
        ),
        (
            json!({"kind":"hypergeometric","population":0,"draws":0,"successes":0}),
            json!({"kind":"inverse","p":1}),
            0.0,
        ),
        (
            json!({"kind":"hypergeometric","population":10,"draws":8,"successes":7}),
            json!({"kind":"density","x":5}),
            21.0 / 45.0,
        ),
        (
            json!({"kind":"hypergeometric","population":10,"draws":8,"successes":7}),
            json!({"kind":"inverse","p":0}),
            5.0,
        ),
    ] {
        let r = result(
            "calc.stats",
            json!({"action":"distribution","family":family,"query":query}),
        );
        assert!((r["value"].as_f64().unwrap() - want).abs() <= want * 2e-14);
    }
}
#[test]
fn without_replacement_respects_inventory_and_rejects_overdraw() {
    let mut req = json!({"kind":"marble","seed":42,"trials":6,"sides":3,"weights":[1,2,3],"replacement":false});
    assert_eq!(
        result("calc.probSim", req.clone())["frequencies"],
        json!({"1":1,"2":2,"3":3})
    );
    req["trials"] = json!(7);
    assert_eq!(
        serde_json::from_str::<Value>(&call("calc.probSim", &req.to_string())).unwrap()["ok"],
        "false"
    );
}
#[test]
fn worksheet_product_branch_and_picked_reference_update_together() {
    let r = result(
        "calc.sheet.recalculate",
        json!({"version":1,"revision":0,"cells":[{"address":"A1","source":"2"},{"address":"B1","source":"=CellProd(A1:A2)"},{"address":"A2","source":"5"},{"address":"C1","source":"=CellIf(A1>0,Grab(B1),1/0)"}],"edits":[{"address":"A1","sourceOrNull":"7"}]}),
    );
    assert_eq!(r["cells"][2]["value"], "35");
}
