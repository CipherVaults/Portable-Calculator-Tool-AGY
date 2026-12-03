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
