//! Probability checks across the public API. Compare coefficients and
//! exponents separately, since conversion to f64 can hide a zero answer.
use pcalc_api::call;
use serde_json::{json, Value};

fn query(input: Value) -> Value {
    serde_json::from_str(&call("calc.stats", &input.to_string())).unwrap()
}
fn result(input: Value) -> Value {
    let reply = query(input);
    assert_eq!(reply["ok"], "true", "{reply}");
    reply["result"].clone()
}
fn close(value: &Value, reference: f64) {
    assert!(
        (value.as_f64().unwrap() / reference - 1.0).abs() < 1e-13,
        "{value}"
    );
}
fn binomial(n: u32, p: f64, q: Value) -> Value {
    result(json!({"action":"distribution","family":{"kind":"binomial","n":n,"p":p},"query":q}))
}
fn scaled(row: &Value, reference: f64, power: &str) {
    assert!(row.get("normalTail").is_none() && row.get("studentTail").is_none());
    let text = row["binomialTail"]["decimal"].as_str().unwrap();
    let (c, e) = text.split_once('e').unwrap();
    assert_eq!(e, power);
    assert!(
        (c.parse::<f64>().unwrap() / reference - 1.0).abs() < 8e-12,
        "{text}"
    );
}

#[test]
fn subtract_decimal_locations_before_rounding_normal_inputs() {
    let family = json!({"kind":"normal","mean":"1","sigma":"1e-16"});
    let x = "1.0000000000000001";
    let q = json!({"kind":"cdf","x":x});
    let single = result(json!({"action":"distribution","family":family,"query":q}));
    assert_eq!(single["inputTreatment"], "decimal34_centered");
    close(&single["value"], 0.8413447460685429);
    assert_eq!(single["bounds"]["zUp"], 1.0);
    let batch = result(json!({"action":"distributionBatch","family":family,
        "queries":[q,{"kind":"survival","x":x},{"kind":"density","x":x},
        {"kind":"interval","lo":"0.9999999999999999","hi":x}]}));
    let a = &batch["probabilities"];
    assert_eq!(a[0]["value"], single["value"]);
    close(&a[1]["value"], 0.15865525393145705);
    close(&a[2]["value"], 2.4197072451914335e15);
    close(&a[3]["value"], 0.6826894921370859);
    assert_eq!(a[3]["bounds"], json!({"zLow":-1.0,"zUp":1.0}));
    let wide = result(
        json!({"action":"distribution","family":{"kind":"normal","mean":"-1e308","sigma":"1e308"},
        "query":{"kind":"cdf","x":"1e308"}}),
    );
    close(&wide["value"], 0.9772498680518208);
    let legacy = result(
        json!({"action":"distribution","family":{"kind":"normal","mean":0,"sigma":1},
        "query":{"kind":"cdf","x":1}}),
    );
    assert!(legacy.get("inputTreatment").is_none());
    assert_eq!(single["value"], legacy["value"]);
}

#[test]
fn decimal_normal_requests_are_closed_and_never_merge_interval_endpoints() {
    let origin = json!({"kind":"normal","mean":"0","sigma":"1"});
    let valid = json!({"kind":"cdf","x":"2"});
    for bad in [
        json!({"action":"distribution","family":origin,"query":valid,"other":1}),
        json!({"action":"distribution","family":{"kind":"normal","mean":"0","sigma":"1","df":2},"query":valid}),
        json!({"action":"distribution","family":origin,"query":{"kind":"cdf","x":"2","p":0.2}}),
        json!({"action":"distribution","family":origin,"query":{"kind":"cdf","x":2}}),
        json!({"action":"distribution","family":origin,"query":{"kind":"cdf","x":"1e-400"}}),
        json!({"action":"distribution","family":origin,"query":{"kind":"interval","lo":"1","hi":"1.0000000000000001"}}),
        json!({"action":"distribution","family":origin,"query":{"kind":"cdf","x":"12345678901234567890123456789012345"}}),
        json!({"action":"distributionBatch","family":origin,"queries":[]}),
        json!({"action":"distributionBatch","family":origin,"queries":vec![valid;1000]}),
    ] {
        assert_eq!(query(bad)["ok"], "false");
    }
}

#[test]
fn binomial_mass_and_tails_remain_distinct_below_binary64() {
    // For a fair trial P(X=k) = C(2000,k) / 2^2000. The cumulative
    // values below sum those integer coefficients before dividing.
    let first = binomial(2000, 0.5, json!({"kind":"density","x":0}));
    assert_eq!(first["value"], 0.0);
    scaled(&first, 8.709809816217217, "-603");
    let last = binomial(2000, 0.5, json!({"kind":"density","x":2000}));
    assert_eq!(first["binomialTail"], last["binomialTail"]);
    let mass = binomial(2000, 0.5, json!({"kind":"density","x":2}));
    scaled(&mass, 1.7410909822618216, "-596");
    for q in [
        json!({"kind":"cdf","x":2.5}),
        json!({"kind":"survival","x":1997}),
        json!({"kind":"rightInclusive","x":1998}),
        json!({"kind":"interval","lo":-1,"hi":2}),
        json!({"kind":"interval","lo":1997.5,"hi":2001}),
    ] {
        scaled(&binomial(2000, 0.5, q), 1.7428338152060467, "-596");
    }
    for (action, c) in [
        ("binomialPmf", 1.7410909822618216),
        ("binomialCdf", 1.7428338152060467),
    ] {
        scaled(
            &result(json!({"action":action,"n":2000,"p":0.5,"k":2})),
            c,
            "-596",
        );
    }
    scaled(
        &binomial(100000, 0.5, json!({"kind":"cdf","x":40000})),
        2.5917625840660075,
        "-877",
    );
    scaled(
        &binomial(9999, 0.25, json!({"kind":"survival","x":6999})),
        2.101648133959417,
        "-1939",
    );
    scaled(
        &binomial(10000, 0.25, json!({"kind":"cdf","x":1})),
        1.3666047663321736,
        "-1246",
    );
    assert_eq!(
        binomial(100000, 0.5, json!({"kind":"density","x":1}))["binomialTail"],
        json!({"upperBound":"1e-9999"})
    );
}

#[test]
fn exact_zeros_and_ordinary_binomial_results_have_no_extension() {
    for (p, q) in [
        (0.5, json!({"kind":"density","x":-1})),
        (0.5, json!({"kind":"density","x":1000.5})),
        (0.5, json!({"kind":"cdf","x":-0.1})),
        (0.5, json!({"kind":"interval","lo":0.1,"hi":0.5})),
        (0.5, json!({"kind":"survival","x":2000})),
        (0.0, json!({"kind":"density","x":1})),
        (1.0, json!({"kind":"cdf","x":1999})),
    ] {
        let r = binomial(2000, p, q);
        assert_eq!(r["value"], 0.0);
        assert!(r.get("binomialTail").is_none());
    }
    let exact = binomial(10, 0.5, json!({"kind":"density","x":5}));
    assert_eq!(exact["value"], 0.24609375);
    assert!(exact.get("binomialTail").is_none());
}
