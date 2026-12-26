//! Check probabilities below binary64 range without converting them back
//! to binary64. Reference coefficients use exact combinations and a
//! 90-digit decimal sum of exp(-lambda)*lambda^k/k! for Poisson events.
use pcalc_api::call;
use serde_json::{json, Value};

fn result(input: Value) -> Value {
    let reply: Value = serde_json::from_str(&call("calc.stats", &input.to_string())).unwrap();
    assert_eq!(reply["ok"], "true", "{reply}");
    reply["result"].clone()
}

fn one(family: &Value, query: Value) -> Value {
    result(json!({"action":"distribution","family":family,"query":query}))
}

fn scaled(row: &Value, coefficient: f64, exponent: &str) {
    for field in ["normalTail", "studentTail", "binomialTail"] {
        assert!(row.get(field).is_none(), "{row}");
    }
    let decimal = row["discreteTail"]["decimal"].as_str().unwrap();
    let (c, e) = decimal.split_once('e').unwrap();
    assert_eq!(e, exponent);
    assert!(
        (c.parse::<f64>().unwrap() / coefficient - 1.0).abs() < 8e-12,
        "{row}"
    );
}

#[test]
fn strict_and_inclusive_integer_tails_and_fractional_cutoffs() {
    for (family, k, c, e) in [
        (
            json!({"kind":"geometric","p":0.5}),
            2001,
            8.709809816217217,
            "-603",
        ),
        (
            json!({"kind":"poisson","lambda":1}),
            200,
            4.687949083167262,
            "-376",
        ),
        (
            json!({"kind":"hypergeometric","population":100000,"successes":200,"draws":200}),
            200,
            9.624335894255406,
            "-626",
        ),
    ] {
        let q = json!({"kind":"rightInclusive","x":k});
        let a = one(&family, q.clone());
        assert_eq!(a["value"], 0.0);
        scaled(&a, c, e);
        let batch = result(json!({"action":"distributionBatch","family":family,
            "queries":[q,{"kind":"survival","x":k-1},{"kind":"rightInclusive","x":f64::from(k)-0.5},
                       {"kind":"interval","lo":k,"hi":1e12}]}));
        for row in batch["probabilities"].as_array().unwrap() {
            assert_eq!(row["discreteTail"], a["discreteTail"]);
        }
    }
}

#[test]
fn small_lower_tails_and_rare_point_masses() {
    let hyper = json!({"kind":"hypergeometric","population":100000,"successes":99800,"draws":200});
    scaled(
        &one(&hyper, json!({"kind":"cdf","x":0})),
        9.624335894255406,
        "-626",
    );
    scaled(
        &one(&hyper, json!({"kind":"cdf","x":50})),
        1.2837597579284182,
        "-392",
    );
    let poisson = json!({"kind":"poisson","lambda":100000});
    scaled(
        &one(&poisson, json!({"kind":"cdf","x":88000})),
        1.0972107768944322,
        "-328",
    );
    scaled(
        &one(&poisson, json!({"kind":"rightInclusive","x":120000})),
        9.538371673705758,
        "-819",
    );
    let q = one(&poisson, json!({"kind":"density","x":90000}));
    assert!((q["value"].as_f64().unwrap() / 2.254861322368894e-228 - 1.0).abs() < 2e-12);
    assert!(q.get("discreteTail").is_none());
    let rate = json!({"kind":"poisson","lambda":1});
    scaled(
        &one(&rate, json!({"kind":"density","x":200})),
        4.664626530648444,
        "-376",
    );
    scaled(
        &one(&rate, json!({"kind":"interval","lo":199.25,"hi":200.9})),
        4.664626530648444,
        "-376",
    );
    // A nonempty singleton must not disappear when 1e20 - 1 rounds back to 1e20.
    let geometric = json!({"kind":"geometric","p":1e-20});
    let r = one(&geometric, json!({"kind":"interval","lo":1e20,"hi":1e20}));
    assert!((r["value"].as_f64().unwrap() / 3.678794411714423e-21 - 1.0).abs() < 2e-14);
    assert!(r.get("discreteTail").is_none());
}

#[test]
fn keep_strict_bounds_distinct_from_exact_zeros() {
    let geo = json!({"kind":"geometric","p":0.5});
    scaled(
        &one(&geo, json!({"kind":"rightInclusive","x":33216})),
        1.94398997450894,
        "-9999",
    );
    for (family, k) in [
        (geo, 33217.0),
        (json!({"kind":"poisson","lambda":100000}), 200000.0),
        (json!({"kind":"poisson","lambda":1}), 1e308),
    ] {
        let r = one(&family, json!({"kind":"rightInclusive","x":k}));
        assert_eq!(r["discreteTail"], json!({"upperBound":"1e-9999"}));
    }
    for (family, q) in [
        (
            json!({"kind":"geometric","p":1}),
            json!({"kind":"survival","x":1}),
        ),
        (
            json!({"kind":"geometric","p":0.5}),
            json!({"kind":"cdf","x":0}),
        ),
        (
            json!({"kind":"geometric","p":0.5}),
            json!({"kind":"interval","lo":1.2,"hi":1.9}),
        ),
        (
            json!({"kind":"poisson","lambda":0}),
            json!({"kind":"rightInclusive","x":1}),
        ),
        (
            json!({"kind":"poisson","lambda":1}),
            json!({"kind":"density","x":200.01}),
        ),
        (
            json!({"kind":"poisson","lambda":1}),
            json!({"kind":"inverse","p":0.25}),
        ),
        (
            json!({"kind":"hypergeometric","population":100000,"successes":200,"draws":200}),
            json!({"kind":"survival","x":200}),
        ),
        (
            json!({"kind":"hypergeometric","population":100,"successes":99,"draws":99}),
            json!({"kind":"cdf","x":97}),
        ),
    ] {
        let row = one(&family, q);
        assert_eq!(row["value"], 0.0);
        assert!(row.get("discreteTail").is_none(), "{row}");
    }
}

#[test]
fn last_writable_decade_is_decided_before_rounding() {
    // Adjacent binary64 parameters straddle 10^-9999. In the Poisson case
    // the larger rate gives ln(P / 10^-9999) just above +2.037e-16.
    let lambda = 0.007_383_494_038_790_713_f64;
    let mass = |rate| {
        one(
            &json!({"kind":"poisson","lambda":rate}),
            json!({"kind":"density","x":2000}),
        )
    };
    let bound = json!({"upperBound":"1e-9999"});
    assert_eq!(mass(lambda)["discreteTail"], bound);
    scaled(&mass(lambda.next_up()), 1.0, "-9999");
    let survival = |p| {
        one(
            &json!({"kind":"geometric","p":p}),
            json!({"kind":"survival","x":100000}),
        )
    };
    let chance = 0.205_653_474_981_622_3_f64;
    scaled(&survival(chance), 1.0, "-9999");
    assert_eq!(survival(chance.next_up())["discreteTail"], bound);
    let rate = json!({"kind":"poisson","lambda":50000});
    scaled(
        &one(&rate, json!({"kind":"density","x":105024})),
        3.360228959957291,
        "-9958",
    );
}
