use serde_json::{json, Value};

fn calculate(root: Value, bindings: Value, exact: Value) -> Value {
    let request = json!({
        "version":1, "root":root, "bindings":bindings, "exact":exact, "angleUnit":"deg"
    });
    serde_json::from_str(&pcalc_api::call(
        "calc.scientific.document",
        &request.to_string(),
    ))
    .unwrap()
}

#[test]
fn polar_registers_do_not_alias_capital_letters_or_statistic_names() {
    let bindings = json!({"r":"2","θ":"4","R":"7","T":"11","R2":"13"});
    for (source, expected) in [
        ("r+θ+R+T+R2", "37"),
        ("2θ", "8"),
        ("θ^r", "16"),
        ("3r+(θ-R)", "3"),
        ("r(θ+1)", "10"),
        ("θθ", "16"),
        ("2ᴇ-2θ", "0.08"),
    ] {
        let result = calculate(
            json!({"kind":"expression","source":source}),
            bindings.clone(),
            json!({}),
        );
        assert_eq!(result["result"]["value"], expected, "{source}: {result}");
    }
    for name in ["r", "θ"] {
        let root = json!({"kind":"symbol","id":name});
        let result = calculate(root.clone(), bindings.clone(), json!({}));
        assert_eq!(result["result"]["value"], bindings[name]);
        assert_eq!(calculate(root, json!({}), json!({}))["ok"], "false");
    }
}

#[test]
fn alpha_claims_are_still_checked_and_unknown_names_remain_rejected() {
    let root = json!({"kind":"expression","source":"3θ+r"});
    let bindings = json!({"θ":"0.3333333333333333333333333333333333","r":"2"});
    let claims = json!({"θ":"1/3","r":"2"});
    let result = calculate(root.clone(), bindings.clone(), claims);
    assert_eq!(result["result"]["exact"], "3", "{result}");
    let forged = calculate(root, bindings, json!({"θ":"2/3","r":"200"}));
    assert_eq!(forged["ok"], "true", "{forged}");
    assert_eq!(forged["result"]["value"], "3", "{forged}");
    assert!(forged["result"]["exact"].is_null(), "{forged}");
    let one = json!({"kind":"number","value":"1"});
    for id in ["a", "rr", "Θ", "theta", "π", "r1"] {
        assert_eq!(
            calculate(one.clone(), json!({(id):"1"}), json!({}))["ok"],
            "false"
        );
    }
}
