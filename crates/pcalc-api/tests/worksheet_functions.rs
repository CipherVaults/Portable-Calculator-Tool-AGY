//! Calculate applies the same Decimal34 functions to individual
//! entries, inline lists and list memories. Use independent known
//! values as well as checking agreement with the single-entry API.
use pcalc_api::call;
use serde_json::{json, Value};

fn evaluate(op: &str, request: Value) -> Value {
    serde_json::from_str(&call(op, &request.to_string())).unwrap()
}

fn map(function: &str, values: Value, unit: &str) -> Value {
    evaluate(
        "calc.worksheet",
        json!({"action":"map","function":function,"values":values,"angleUnit":unit}),
    )
}

#[test]
fn known_list_angles_keep_units_and_cardinal_values() {
    for (unit, inputs) in [
        ("deg", json!(["0", "90", "180", "270", "360"])),
        ("grad", json!(["0", "100", "200", "300", "400"])),
    ] {
        let result = map("sin", inputs, unit);
        assert_eq!(result["ok"], "true", "{result}");
        assert_eq!(
            result["result"]["values"],
            json!(["0", "1", "0", "-1", "0"])
        );
        assert_eq!(result["result"]["arithmeticTier"], "decimal34");
        assert_eq!(result["result"]["angleUnit"], unit);
    }
    let degree = map("sin", json!(["30", "45", "60"]), "deg");
    assert_eq!(
        degree["result"]["values"],
        json!([
            "0.5",
            "0.707106781186547524400844362104849",
            "0.8660254037844386467637231707529362"
        ])
    );
    assert_eq!(
        map("asin", json!(["0.5"]), "deg")["result"]["values"],
        json!(["30"])
    );
    assert_eq!(
        map("acos", json!(["0"]), "grad")["result"]["values"],
        json!(["100"])
    );
    assert_eq!(
        map("cos", json!(["0"]), "rad")["result"]["values"],
        json!(["1"])
    );
}

#[test]
fn batch_and_scalar_only_differ_in_representation() {
    for unit in ["deg", "rad", "grad"] {
        for function in [
            "sin", "cos", "tan", "asin", "acos", "atan", "sinh", "cosh", "tanh", "asinh", "acosh",
            "atanh", "abs", "cbrt", "sqrt", "ln", "log", "exp", "log2", "exp2", "exp10", "floor",
            "ceil", "round", "trunc", "frac",
        ] {
            let entries = match function {
                "acosh" => ["1", "1.5", "2", "10"],
                "ln" | "log" | "log2" | "sqrt" => ["1e-15", "1", "2", "1.55e+15"],
                _ => ["-0.875", "0", "0.5", "0.9"],
            };
            let batch = map(function, json!(entries), unit);
            assert_eq!(batch["ok"], "true", "{function} {unit} {batch}");
            for (i, x) in entries.iter().enumerate() {
                let scalar = evaluate(
                    "calc.scientific.eval",
                    json!({"expression":format!("{function}({x})"),"angleUnit":unit}),
                );
                assert_eq!(scalar["ok"], "true", "{scalar}");
                assert_eq!(
                    batch["result"]["values"][i], scalar["result"]["value"],
                    "{function}({x}) {unit}"
                );
            }
        }
    }
}

#[test]
fn a_bad_entry_reports_its_index_and_discards_the_partial_result() {
    for (function, invalid, code) in [
        ("tan", "90", "domain_error"),
        ("asin", "2", "domain_error"),
        ("sqrt", "-1", "domain_error"),
        ("ln", "0", "domain_error"),
        ("exp", "100000", "overflow"),
    ] {
        let out = map(function, json!(["1", "0.25", invalid, "0.625"]), "deg");
        assert_eq!(out["error"]["code"], code, "{out}");
        assert_eq!(out["error"]["field"], "values[2]", "{out}");
        assert!(out.get("result").is_none());
    }
    let r = evaluate(
        "calc.worksheet",
        json!({"action":"list","operation":"power","values":["4","-1"],"operand":"0.5"}),
    );
    assert_eq!(r["error"]["code"], "domain_error", "{r}");
    assert_eq!(r["error"]["field"], "values[1]");
}

#[test]
fn list_functions_are_bounded_and_only_accept_known_arguments() {
    let full = map("abs", json!(vec!["-9007199254740993"; 999]), "deg");
    assert_eq!(
        full["result"]["values"],
        json!(vec!["9007199254740993"; 999])
    );
    for req in [
        json!({"action":"map","function":"sin","values":[]}),
        json!({"action":"map","function":"cos","values":vec!["1";1000]}),
        json!({"action":"map","function":"unknown","values":["1"]}),
        json!({"action":"map","function":"cos","values":["1"],"other":1}),
        json!({"action":"map","function":"tan","values":["1"],"angleUnit":"hours"}),
        json!({"action":"map","function":"exp","values":["not a decimal"]}),
    ] {
        let out = evaluate("calc.worksheet", req);
        assert_eq!(out["ok"], "false", "{out}");
        assert!(out.get("result").is_none());
    }
}

#[test]
fn fractional_powers_retain_the_written_ratio() {
    let request = |operation: &str, operand: Value| {
        evaluate(
            "calc.worksheet",
            json!({"action":"list","operation":operation,"values":["8","-8","-27"],"operand":operand}),
        )
    };
    for (n, d, want) in [
        ("1", "3", json!(["2", "-2", "-3"])),
        ("2", "6", json!(["2", "-2", "-3"])),
        ("2", "3", json!(["4", "4", "9"])),
        (
            "-1",
            "3",
            json!(["0.5", "-0.5", "-0.3333333333333333333333333333333333"]),
        ),
        (
            "10000000000000000003",
            "30000000000000000009",
            json!(["2", "-2", "-3"]),
        ),
    ] {
        let out = request("power", json!({"numerator":n,"denominator":d}));
        assert_eq!(out["result"]["values"], want, "{out}");
    }
    for invalid in [
        json!({"numerator":"1","denominator":"2"}),
        json!("0.3333333333333333333333333333333333"),
    ] {
        let out = request("power", invalid);
        assert_eq!(out["error"]["field"], "values[1]", "{out}");
        assert!(out.get("result").is_none());
    }
    for (op, malformed) in [
        ("power", json!({"numerator":"1","denominator":"-3"})),
        ("power", json!({"numerator":"1","denominator":"0"})),
        ("power", json!({"numerator":"1.5","denominator":"3"})),
        ("power", json!({"numerator":1,"denominator":3})),
        (
            "power",
            json!({"numerator":"1","denominator":"3","other":0}),
        ),
        (
            "power",
            json!({"numerator":"1","denominator":"3".repeat(44)}),
        ),
        ("cuml", json!({"numerator":"1","denominator":"3"})),
        ("add", json!({"numerator":"1","denominator":"3"})),
    ] {
        let out = request(op, malformed);
        assert_eq!(out["ok"], "false", "{out}");
        assert!(out.get("result").is_none());
    }
}

#[test]
fn a_difference_requires_two_entries() {
    let out = evaluate(
        "calc.worksheet",
        json!({"action":"list","operation":"delta","values":["7"]}),
    );
    assert_eq!(out["ok"], "false", "{out}");
    let out = evaluate(
        "calc.worksheet",
        json!({"action":"list","operation":"delta","values":["7","10"]}),
    );
    assert_eq!(out["result"]["values"], json!(["3"]), "{out}");
}

#[test]
fn paired_and_scalar_powers_follow_decimal_exponents() {
    for (operand, expected) in [
        (json!(["3", "0.5", "-1"]), json!(["-8", "3", "0.1"])),
        (json!("2"), json!(["4", "81", "100"])),
    ] {
        let out = evaluate(
            "calc.worksheet",
            json!({"action":"list","operation":"power","values":["-2","9","10"],"operand":operand}),
        );
        assert_eq!(out["result"]["values"], expected, "{out}");
    }
}
