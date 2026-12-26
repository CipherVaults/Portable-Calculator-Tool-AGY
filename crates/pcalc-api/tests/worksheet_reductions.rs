//! Worksheet calculations share the Decimal34 engine on all surfaces.
use calc_num::Dec;
use pcalc_api::call;
use serde_json::{json, Value};

fn reduction(operation: &str, values: &[&str], frequency: Option<Value>) -> Value {
    let mut req = json!({"action":"reduce","operation":operation,"values":values});
    if let Some(f) = frequency {
        req["frequency"] = f;
    }
    serde_json::from_str(&call("calc.worksheet", &req.to_string())).unwrap()
}

fn good(operation: &str, values: &[&str], expected: &str) -> Value {
    let reply = reduction(operation, values, None);
    assert_eq!(reply["ok"], "true", "{operation} {reply}");
    let result = reply["result"].clone();
    assert_eq!(
        serde_json::from_value::<Dec>(result["value"].clone()).unwrap(),
        serde_json::from_value::<Dec>(json!(expected)).unwrap(),
        "{operation} {result}"
    );
    result
}

fn bad(reply: Value, code: &str) {
    assert_eq!(reply["ok"], "false", "{reply}");
    assert_eq!(reply["error"]["code"], code, "{reply}");
    assert!(reply.get("result").is_none(), "{reply}");
}

#[test]
fn only_the_final_total_is_rounded_and_range_checked() {
    let smallest = "1e-9999";
    for values in [
        ["9e9999", smallest, "-9e9999"],
        ["-9e9999", smallest, "9e9999"],
        ["-9e9999", "9e9999", smallest],
    ] {
        assert_eq!(good("sum", &values, smallest)["exactness"], "exact");
        bad(reduction("mean", &values, None), "underflow");
    }
    good("sum", &["9e9999", "-9e9999"], "0");
    good("sum", &["9e9999", "-1", "-9e9999"], "-1");
    good(
        "mean",
        &["-9e9999", "1", "9e9999"],
        "0.3333333333333333333333333333333333",
    );
    good("mean", &["9e9999"; 999], "9e9999");
    bad(reduction("sum", &["9e9999", "9e9999"], None), "overflow");
    let tie = ["1", "5e-34"];
    assert_eq!(good("sum", &tie, "1")["exactness"], "approximate");
    good(
        "sum",
        &["1", "5e-34", smallest],
        "1.000000000000000000000000000000001",
    );
    good("sum", &["1", "5e-34", "-1e-9999"], "1");
    good(
        "sum",
        &["1.000000000000000000000000000000001", "5e-34"],
        "1.000000000000000000000000000000002",
    );
}

#[test]
fn products_distinguish_true_zero_and_exponent_loss() {
    good("prod", &["1e9999", "1e9999", "0"], "0");
    good("prod", &["-1e9999", "-1e9999", "-1e-9999", "1e-9999"], "-1");
    good("prod", &["1e-9999", "1e-9999", "1e9999"], "1e-9999");
    good("prod", &["0.1"; 999], "1e-999");
    bad(reduction("prod", &["1e9999", "10"], None), "overflow");
    bad(reduction("prod", &["1e-9999", "0.1"], None), "underflow");
}

#[test]
fn extrema_and_middle_use_the_decimals_and_replication_counts() {
    let values = ["1", "1.000000000000000000000000000000001", "-1.5", "-1"];
    good("max", &values, values[1]);
    good("min", &values, "-1.5");
    good("dim", &values, "4");
    good("median", &values, "0");
    good("median", &["9e9999", "8e9999"], "8.5e9999");
    good("median", &["9e9999", "8e9999", "1"], "8e9999");
    for (counts, expected) in [(json!([0, 2, 2]), "5"), (json!([u32::MAX, 0, 0]), "1")] {
        let response = reduction("median", &["1", "2", "8"], Some(counts));
        assert_eq!(response["result"]["value"], expected, "{response}");
    }
    good("stdDev", &["10", "20", "30"], "10");
    good("stdDev", &["9e9999", "9e9999"], "0");
    bad(
        reduction(
            "stdDev",
            &["1e-9999", "1.000000000000000000000000000000001e-9999"],
            None,
        ),
        "underflow",
    );
    let deviation = reduction(
        "stdDev",
        &["10", "20", "30", "40"],
        Some(json!([3, 5, 4, 1])),
    );
    // (13 × 7500 − 290²)/(13 × 12) = 3350/39. Round its square root once.
    assert_eq!(
        deviation["result"]["value"], "9.268086959962983506355451032401306",
        "{deviation}"
    );
}

#[test]
fn invalid_reductions_are_typed_failures() {
    for f in [json!([u32::MAX, 1]), json!([0, 0]), json!([1])] {
        bad(reduction("median", &["1", "2"], Some(f)), "domain_error");
    }
    for f in [json!([-1, 1]), json!([1.5, 1]), json!([4294967296u64, 0])] {
        bad(reduction("stdDev", &["1", "2"], Some(f)), "invalid_request");
    }
    bad(reduction("mean", &["1"], Some(json!([1]))), "domain_error");
    bad(reduction("stdDev", &["1"], None), "domain_error");
    bad(reduction("sum", &[], None), "domain_error");
    bad(reduction("sum", &["1"; 1000], None), "domain_error");
    bad(reduction("unknown", &["1"], None), "invalid_request");
    bad(
        serde_json::from_str(&call("calc.worksheet", &" ".repeat(65537))).unwrap(),
        "request_too_large",
    );
}
