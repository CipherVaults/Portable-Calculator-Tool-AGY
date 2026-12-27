use serde_json::{json, Value};

fn evaluate(source: &str, bindings: Value) -> Value {
    let request = json!({"version":1,"root":{"kind":"expression","source":source},"bindings":bindings,"angleUnit":"deg"});
    serde_json::from_str(&pcalc_api::call(
        "calc.scientific.document",
        &request.to_string(),
    ))
    .unwrap()
}

#[test]
fn physical_exponent_key_modes_bind_and_round_as_entered() {
    // Identical key sequence in the three hardware modes.
    for (source, answer) in [
        ("100/2*10^(2)", "5000"),
        ("100/2ᴇ2", "0.5"),
        ("100/2ᴇ(2)", "0.5"),
        ("4ᴇ7/3ᴇ8", "0.1333333333333333333333333333333333"),
        ("(2+3)ᴇ(-2)", "0.05"),
        ("1+1ᴇ(2)", "101"),
    ] {
        let result = evaluate(source, json!({}));
        assert_eq!(result["result"]["value"], answer, "{source}: {result}");
    }
    assert_eq!(evaluate("2ᴇ(0.5)", json!({}))["ok"], "false");
}

#[test]
fn decimal_exponent_sign_stops_at_its_operand() {
    let bindings = json!({"A":"4"});
    for (source, answer) in [
        ("2ᴇ-3^2", "0.000004"),
        ("2ᴇ+3^2", "4000000"),
        ("2ᴇ-3²", "0.000004"),
        ("2ᴇ(-3)²", "0.000004"),
        ("2ᴇ3³", "8000000000"),
        ("2ᴇ-3⁄4", "0.0005"),
        ("2ᴇ-3A", "0.008"),
        ("2ᴇ-3(4)", "0.008"),
        ("2ᴇ-3ᴇ2", "0.2"),
        ("2ᴇ-3%", "0.00002"),
        ("3ᴇ0!", "6"),
        ("2ᴇ(-3^2)", "2e-9"),
        ("2ᴇ(-(1+2))^2", "0.000004"),
        ("2^-3^2", "0.001953125"),
        ("-2ᴇ-3^2", "-0.000004"),
    ] {
        let result = evaluate(source, bindings.clone());
        assert_eq!(result["result"]["value"], answer, "{source}: {result}");
    }
    let exact = evaluate("2ᴇ−3^2", json!({}));
    assert_eq!(exact["result"]["exact"], "1/250000");
    for invalid in ["2ᴇ-", "2ᴇ(1/2)", "2ᴇ+^2"] {
        assert_eq!(evaluate(invalid, json!({}))["ok"], "false");
    }
}

#[test]
fn signed_powers_fraction_bars_and_bound_symbols_keep_their_own_precedence() {
    let bindings = json!({"A":"3","E":"4","Ans":"5","R2":"7"});
    for (source, answer) in [
        ("-2^2", "-4"),
        ("(-2)^2", "4"),
        ("2^3²", "512"),
        ("12/2A", "2"),
        ("12/2Ans", "1.2"),
        ("28/2R2", "2"),
        ("12⁄2A", "18"),
        ("12/2(A+1)", "1.5"),
        ("2E + 1E2", "108"),
        ("2A^2", "18"),
        ("2!=3", "1"),
        ("2+4[cm]→[in] > 3 AND 1", "1"),
    ] {
        let result = evaluate(source, bindings.clone());
        assert_eq!(result["result"]["value"], answer, "{source}: {result}");
    }
}
