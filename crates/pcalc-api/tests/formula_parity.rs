//! Calculate, Spreadsheet and Recursion should agree on the user's expression.
use serde_json::{json, Value};

fn call(op: &str, req: Value) -> Value {
    serde_json::from_str(&pcalc_api::call(op, &req.to_string())).expect("JSON envelope")
}

fn sheet(cells: Value, fill: Value, bindings: Value) -> Value {
    let reply = call(
        "calc.sheet.recalculate",
        json!({
            "version":1,"revision":1,"cells":cells,"fill":fill,"bindings":bindings,"angleUnit":"deg"
        }),
    );
    assert_eq!(reply["ok"], "true", "{reply}");
    reply["result"]["cells"].clone()
}

#[test]
fn sheet_errors_identify_the_evaluated_reference_and_preserve_error_codes() {
    let c = sheet(
        json!([
            {"address":"A1","source":"=1/0"},
            {"address":"B1","source":"=A1+1"},
            {"address":"C1","source":"=C1+1"},
            {"address":"D1","source":"=2+)"},
            {"address":"A2","source":"=IF(1,7,A1)"},
            {"address":"B2","source":"=IF(0,A1,$D$1)"},
            {"address":"C2","source":"=SUM(B1:D1)"},
            {"address":"D2","source":"=sqrt(-1)"},
            {"address":"A3","source":"text"},
            {"address":"B3","source":"=A3*3"},
            {"address":"C3","source":"=A3"},
            {"address":"D3","source":"=CELLIF(1,D1,A1)+1"}
        ]),
        Value::Null,
        json!({}),
    );
    let at = |address: &str| {
        c.as_array()
            .unwrap()
            .iter()
            .find(|r| r["address"] == address)
            .unwrap()
    };
    for (addr, code, detail) in [
        ("A1", "formula_error", json!({"code":"divide_by_zero"})),
        (
            "B1",
            "dependency_error",
            json!({"code":"dependency_error","address":"A1"}),
        ),
        ("C1", "circular_reference", Value::Null),
        ("D1", "invalid_formula", Value::Null),
        (
            "B2",
            "dependency_error",
            json!({"code":"dependency_error","address":"D1"}),
        ),
        (
            "C2",
            "dependency_error",
            json!({"code":"dependency_error","address":"B1"}),
        ),
        ("D2", "formula_error", json!({"code":"domain_error"})),
        (
            "B3",
            "formula_error",
            json!({"code":"text_operand","address":"A3"}),
        ),
        (
            "D3",
            "dependency_error",
            json!({"code":"dependency_error","address":"D1"}),
        ),
    ] {
        let cell = at(addr);
        assert_eq!(cell["error"], code, "{cell}");
        assert_eq!(cell["cause"], detail, "{cell}");
        assert_eq!(cell["value"], Value::Null);
    }
    for (addr, value) in [("A2", "7"), ("A3", "text"), ("C3", "text")] {
        assert_eq!(at(addr)["value"], value);
        assert!(at(addr).get("cause").is_none() && at(addr).get("error").is_none());
    }
}

#[test]
fn sheet_errors_clear_after_fixing_a_distant_precedent() {
    for (source, bad) in [("=1/0", true), ("3", false)] {
        let reply = call(
            "calc.sheet.recalculate",
            json!({
                "version":1,"revision":7,"angleUnit":"deg",
                "cells":[{"address":"A1","source":"=Z999+1"},{"address":"Z999","source":"=1/0"}],
                "edits":[{"address":"Z999","sourceOrNull":source}]
            }),
        );
        assert_eq!(reply["ok"], "true", "{reply}");
        let cells = &reply["result"]["cells"];
        assert_eq!(cells[0]["source"], "=Z999+1");
        if bad {
            assert_eq!(cells[0]["cause"]["address"], "Z999");
        } else {
            assert_eq!(cells[0]["value"], "4");
            assert_eq!(cells[1]["value"], "3");
            for i in 0..2 {
                assert!(cells[i].get("cause").is_none() && cells[i].get("error").is_none());
            }
        }
    }
}

fn rule(name: &str, expression: &str) -> Value {
    json!({"id":name,"order":0,"rhs":expression,"seeds":[]})
}

fn table(rules: Value, start: u32, count: u32) -> Value {
    call(
        "calc.recurrence.table",
        json!({
            "initialIndex":0,"start":start,"count":count,"step":1,"angleUnit":"deg",
            "withCumulative":true,"rules":rules
        }),
    )
}

fn compare(expression: &str, expected: &str) {
    let result = call(
        "calc.scientific.eval",
        json!({"expression":expression,"angleUnit":"deg"}),
    );
    assert_eq!(
        result["result"]["value"], expected,
        "Calculate {expression}: {result}"
    );
    let cells = sheet(
        json!([{"address":"A1","source":format!("={expression}")},{"address":"B1","source":expression}]),
        Value::Null,
        json!({}),
    );
    for cell in cells.as_array().unwrap() {
        assert_eq!(cell["value"], expected, "Spreadsheet {expression}: {cell}");
    }
    let reply = table(json!([rule("a", expression)]), 0, 1);
    assert_eq!(
        reply["result"]["rows"][0]["values"]["a"], expected,
        "Recursion {expression}: {reply}"
    );
}

#[test]
fn preserve_implicit_groups_and_explicit_division() {
    for (s, expected) in [
        ("6/2(1+2)", "1"),
        ("6/2*(1+2)", "9"),
        ("6/2/(1+2)", "1"),
        ("3(1+2)^2", "27"),
        ("(1+2)(3+1)", "12"),
        ("2sin(30)", "1"),
        ("2(1+2)(3+4)", "42"),
        ("2e-3(5)", "0.01"),
    ] {
        compare(s, expected);
    }
}

#[test]
fn real_fractional_powers_keep_the_fraction() {
    for (s, expected) in [
        ("(-8)^(1/3)", "-2"),
        ("(-8)^(-1/3)", "-0.5"),
        ("(-8)^(2/6)", "-2"),
        ("(-8)^(2/3)", "4"),
        ("(-8)^(1/6+1/6)", "-2"),
        ("(-8)^(1/3*3)", "-8"),
        ("(-32)^0.2", "-2"),
        ("27^(1/3)", "3"),
        ("8^(-1/3)", "0.5"),
        ("(-32)^(2/5)", "4"),
        ("(-1)^(1/-3)", "-1"),
    ] {
        compare(s, expected);
    }
}

#[test]
fn an_approximation_or_an_even_root_is_not_an_odd_root() {
    for s in [
        "(-8)^0.3333333333333333",
        "(-8)^(1/2)",
        "(-8)^(3/6)",
        "(-8)^(1/0)",
        "0^(-1/3)",
    ] {
        let cells = sheet(
            json!([{"address":"A1","source":format!("={s}")}]),
            Value::Null,
            json!({}),
        );
        assert!(
            cells[0]["value"].is_null() && cells[0]["error"].is_string(),
            "{s}: {cells}"
        );
        assert_eq!(table(json!([rule("a", s)]), 0, 1)["ok"], "false", "{s}");
    }
}

#[test]
fn implicit_cell_references_survive_fill_without_moving_exponents() {
    let cells = sheet(
        json!([
            {"address":"A1","source":"2"},{"address":"A2","source":"5"},
            {"address":"B1","source":"=2A1+3$A$1+1e2A1+A1(3)+X(2)"},
            {"address":"C1","source":"=2CellSum(A1:A2)"},
            {"address":"C2","source":"=1/2A2"}
        ]),
        json!({"from":"B1","topLeft":"B2","bottomRight":"B2"}),
        json!({"X":"7"}),
    );
    assert_eq!(cells[1]["value"], "230", "{cells}");
    assert_eq!(cells[2]["value"], "14");
    assert_eq!(cells[4]["source"], "=2A2+3$A$1+1e2A2+A2(3)+X(2)");
    assert_eq!(cells[4]["value"], "545");
    assert_eq!(cells[5]["value"], "0.1");
}

#[test]
fn implied_products_respect_reference_cycles_and_invalid_syntax() {
    let cells = sheet(
        json!([
            {"address":"A1","source":"=2B1"},{"address":"B1","source":"=A1(3)"},
            {"address":"C1","source":"=2 3"},{"address":"D1","source":"=BAD(1)"},
            {"address":"E1","source":"=2$A$0"},{"address":"F1","source":"=IF(1,3,(-1)^(1/2))"}
        ]),
        Value::Null,
        json!({}),
    );
    for cell in &cells.as_array().unwrap()[..5] {
        assert!(
            cell["value"].is_null() && cell["error"].is_string(),
            "{cell}"
        );
    }
    assert_eq!(cells[0]["error"], "circular_reference", "{cells}");
    assert_eq!(cells[5]["value"], "3");
}

#[test]
fn sequence_e_remains_a_function_and_n_can_start_a_product() {
    let answer = table(json!([rule("a", "2e(n)+n(2)"), rule("e", "n+1")]), 1, 2);
    let rows = &answer["result"]["rows"];
    assert_eq!(rows[0]["values"]["a"], "6", "{answer}");
    assert_eq!(rows[1]["values"]["a"], "10");
    assert_eq!(rows[1]["sums"]["a"], "16");
    assert_eq!(
        table(json!([rule("b", "2e(n)"), rule("e", "b(n)")]), 0, 1)["ok"],
        "false"
    );
}

fn trace(expr: &str, x: f64) -> Value {
    let response = call(
        "graph.trace",
        json!({"functions":[{"id":"y1","expression":expr}],"x":x,"angleUnit":"rad"}),
    );
    assert_eq!(response["ok"], "true", "{response}");
    response["result"]["values"][0].clone()
}

fn close(value: &Value, expected: f64) {
    assert!(
        value
            .as_f64()
            .is_some_and(|v| (v - expected).abs() <= 1e-12 * (1.0 + expected.abs())),
        "{value} versus {expected}"
    );
}

#[test]
fn graph_trace_and_table_take_the_real_branch_of_a_written_power() {
    for (expr, x, y, slope) in [
        ("x^(1/3)", -8., -2., 1. / 12.),
        ("x^(2/3)", -8., 4., -1. / 3.),
        ("pow(x,-1/3)", -8., -0.5, -1. / 48.),
        ("x^(1/6+1/6)", -8., -2., 1. / 12.),
        ("x^(2/6)", -8., -2., 1. / 12.),
        ("x^(1/-3)", -8., -0.5, -1. / 48.),
        ("x^0.2", -32., -2., 0.0125),
        ("x^4e-1", -32., 4., -0.05),
        ("x^(4/3)", -8., 16., -8. / 3.),
        ("(2x)^(1/3)", -4., -2., 1. / 6.),
        ("(-8)^(1/3)", 1., -2., 0.),
        ("x^(1/3)", 8., 2., 1. / 12.),
    ] {
        let tr = trace(expr, x);
        assert_eq!(tr["derivativeStatus"], "finite", "{expr}: {tr}");
        close(&tr["y"], y);
        close(&tr["dyDx"], slope);
        let tb = call(
            "graph.table",
            json!({"functions":[{"id":"y1","expression":expr}],"xStart":x,"xStep":1.0,"count":2,"angleUnit":"rad"}),
        );
        close(&tb["result"]["rows"][0]["values"][0], y);
    }
}

#[test]
fn fractional_graph_domains_and_tangents_are_distinct() {
    for (expr, kind) in [
        ("x^(1/3)", "vertical"),
        ("x^(2/3)", "cusp"),
        ("x^(4/3)", "finite"),
        ("(-x)^(1/5)", "vertical"),
        ("x^(1/2)", "domain_error"),
    ] {
        let tr = trace(expr, 0.);
        close(&tr["y"], 0.);
        assert_eq!(tr["derivativeStatus"], kind, "{expr}: {tr}");
        if kind == "finite" {
            close(&tr["dyDx"], 0.)
        } else {
            assert!(tr["dyDx"].is_null())
        }
    }
    for expr in [
        "x^(1/2)",
        "x^(3/6)",
        "x^(1/3.0000000000000001)",
        "x^0.3333333333333333",
        "x^(x/3)",
        "x^sin(1)",
        "x^(1/0)",
    ] {
        let tr = trace(expr, -8.);
        assert!(tr["y"].is_null() && tr["dyDx"].is_null(), "{expr}: {tr}");
    }
}

#[test]
fn bound_variables_and_conditional_exponents_keep_the_intended_group() {
    let output = call(
        "calc.worksheet",
        json!({"action":"seq","expression":"k(k+1)+(-8)^(k/3)","variable":"k",
               "start":"1","end":"3","step":"1"}),
    );
    assert_eq!(
        output["result"]["values"],
        json!(["0", "10", "4"]),
        "{output}"
    );
    let cells = sheet(
        json!([
            {"address":"A1","source":"-8"},
            {"address":"A2","source":"3"},
            {"address":"B1","source":"=A1^(1/A2)"},
            {"address":"B2","source":"=A1^IF(A2=3,1/3,1/0)"},
            {"address":"B3","source":"=A1^(IF(0,1/0,2)/A2)"}
        ]),
        Value::Null,
        json!({}),
    );
    for (i, val) in [(1, "-2"), (3, "-2"), (4, "4")] {
        assert_eq!(cells[i]["value"], val, "{cells}");
    }
}

#[test]
fn negative_branch_reaches_graph_explore_and_surface_trace() {
    let ex = call(
        "graph.explore",
        json!({
            "functions":[{"id":"a","expression":"(x+A)^(1/3)"}],
            "window":{"xMin":-10,"xMax":1,"yMin":-4,"yMax":4},
            "coefficient":1.0,"xs":[-9.,-2.,-1.,0.],"trace":-9.,"selected":0
        }),
    );
    assert_eq!(ex["ok"], "true", "{}", ex["error"]);
    close(&ex["result"]["tracePoint"][1], -2.);
    close(&ex["result"]["slope"], 1. / 12.);
    for (i, y) in [-2., -1., 0., 1.].into_iter().enumerate() {
        close(&ex["result"]["table"]["rows"][i]["values"][0], y)
    }
    let tr = call(
        "graph3d.trace",
        json!({
            "object":{"kind":"explicit","z":"x^(1/3)+y^(2/3)"},"s":-8.,"t":-27.
        }),
    );
    assert_eq!(tr["ok"], "true", "{tr}");
    close(&tr["result"]["point"][2], 7.);
}

#[test]
fn graph_solve_distinguishes_a_zero_from_a_pole() {
    for expr in ["x^(1/3)+2", "x^(-1/3)", "(x-0.1)^(-1/3)"] {
        let out = call(
            "graph.solve",
            json!({
                "window":{"xMin":-10,"xMax":2,"yMin":-6,"yMax":6},
                "functions":[{"id":"a","expression":expr}],"selectedId":"a","action":"root"
            }),
        );
        assert_eq!(out["ok"], "true", "{expr}: {out}");
        let rows = out["result"]["points"].as_array().unwrap();
        if expr.ends_with("+2") {
            assert_eq!(rows.len(), 1, "{out}");
            assert!((rows[0][0].as_f64().unwrap() + 8.).abs() < 1e-8, "{out}");
        } else {
            assert!(rows.is_empty(), "{expr}: {out}");
        }
    }
    let area = call(
        "graph.solve",
        json!({
            "window":{"xMin":-10,"xMax":2,"yMin":-6,"yMax":6},
            "functions":[{"id":"a","expression":"x^(1/3)"}],"selectedId":"a",
            "action":"integral","bounds":[-8,-1]
        }),
    );
    assert_eq!(area["ok"], "true", "{area}");
    close(&area["result"]["integral"], -11.25);
}
