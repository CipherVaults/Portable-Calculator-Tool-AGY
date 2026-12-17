//! Percentage change has two input routes. Exercise the wire text itself,
//! before an intermediate binary64 parser has a chance to drop a digit.
use serde_json::Value;

fn change(a: &str, b: &str) -> Value {
    let req = format!(r#"{{"originalValue":{a},"newValue":{b}}}"#);
    serde_json::from_str(&pcalc_api::call("percent.change", &req)).unwrap()
}

#[test]
fn consecutive_integer_tokens_keep_the_unit_change() {
    let result = change("9007199254740992", "9007199254740993");
    assert_eq!(result["ok"], "true");
    let r = &result["result"];
    assert_eq!(r["arithmeticTier"], "decimal34");
    assert_eq!(r["valueExact"], "1.11022302462515654042363166809082e-14");
    assert!(r["value"].as_f64().unwrap() > 0.0);
    assert!(r["label"].as_str().unwrap().ends_with(" increase"));
}

#[test]
fn integer_pairs_match_the_quoted_request_in_both_directions() {
    for (a, b) in [
        (9_007_199_254_740_993_i128, 9_007_199_254_740_994_i128),
        (9_007_199_254_740_999, 9_007_199_254_741_001),
        (-9_007_199_254_740_992, -9_007_199_254_740_993),
        (-9_007_199_254_740_993, 9_007_199_254_740_994),
        (i128::from(i64::MIN), i128::from(i64::MIN) + 1),
        (i128::from(u64::MAX) - 1, i128::from(u64::MAX)),
        (1, i128::from(u64::MAX)),
        // The first is exactly representable. The second is the shortest
        // browser spelling of the very same float, yet differs by 28.
        (1_000_000_000_000_000_128, 1_000_000_000_000_000_100),
    ] {
        for (x, y) in [(a, b), (b, a)] {
            let raw = change(&x.to_string(), &y.to_string());
            let quoted = change(&format!(r#""{x}""#), &format!(r#""{y}""#));
            assert_eq!(quoted["ok"], "true");
            assert_eq!(raw, quoted, "change from {x} to {y}");
        }
    }
}

#[test]
fn browser_number_spellings_keep_the_legacy_projection() {
    for (a, b, label) in [
        ("150", "180", "20.00% increase"),
        ("9007199254740992", "9007199254740992", "0.00% no change"),
        (
            "1",
            "-5305644357576966000",
            "530564435757696614400.00% decrease",
        ),
        (
            "-2725233884993940500",
            "3248008638620376600",
            "219.18% decrease",
        ),
        (
            "9007199254740992.0",
            "9007199254740993.0",
            "0.00% no change",
        ),
        (
            "9007199254740992",
            "9.007199254740993e15",
            "0.00% no change",
        ),
    ] {
        let out = change(a, b);
        let r = &out["result"];
        assert_eq!(r["arithmeticTier"], "binary64", "{a} → {b}");
        assert_eq!(r["label"], label);
        assert!(r.get("valueExact").is_none());
    }
}

#[test]
fn preserve_field_errors_and_strict_request_parsing() {
    for a in ["0", "-0", "0.0", r#""0""#] {
        let e = change(a, "9007199254740993");
        assert_eq!(e["ok"], "false");
        assert_eq!(e["error"]["code"], "domain_error");
        assert_eq!(e["error"]["field"], "originalValue");
    }
    let mixed = change(r#""9007199254740992""#, "9007199254740993");
    assert_eq!(mixed["result"]["arithmeticTier"], "decimal34");
    for invalid in [
        "null",
        "true",
        r#"9007199254740993,"extra":0"#,
        r#"1,"newValue":9007199254740993"#,
    ] {
        assert_eq!(change("1", invalid)["ok"], "false");
    }
}
