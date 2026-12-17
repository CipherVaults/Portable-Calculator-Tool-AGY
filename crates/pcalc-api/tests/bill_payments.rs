//! A single rounded average can leave a bill short or collect too much.
use serde_json::{json, Value};

fn tip(bill: Value, percent: Value, people: Value) -> Value {
    let req = json!({"bill":bill, "tipPercent":percent, "people":people});
    serde_json::from_str(&pcalc_api::call("percent.tip", &req.to_string())).unwrap()
}

fn payment(n: &str, value: &str) -> Value {
    json!({"people":n, "amount":value})
}

#[test]
fn uneven_splits_use_the_displayed_total_and_keep_the_average() {
    for (bill, tip_rate, count, total, high, low) in [
        (
            "10",
            "0",
            "3",
            "10.00",
            payment("1", "3.34"),
            payment("2", "3.33"),
        ),
        (
            "10.01",
            "0",
            "3",
            "10.01",
            payment("2", "3.34"),
            payment("1", "3.33"),
        ),
        (
            "19.99",
            "15",
            "4",
            "22.99",
            payment("3", "5.75"),
            payment("1", "5.74"),
        ),
        (
            "1.005",
            "0",
            "2",
            "1.01",
            payment("1", "0.51"),
            payment("1", "0.50"),
        ),
        (
            "0.01",
            "0",
            "6",
            "0.01",
            payment("1", "0.01"),
            payment("5", "0.00"),
        ),
        (
            "1e-2",
            "0",
            "1.0e3",
            "0.01",
            payment("1", "0.01"),
            payment("999", "0.00"),
        ),
        (
            "9007199254740993.01",
            "0",
            "3",
            "9007199254740993.01",
            payment("1", "3002399751580331.01"),
            payment("2", "3002399751580331.00"),
        ),
        (
            "0.01",
            "0",
            "1e34",
            "0.01",
            payment("1", "0.01"),
            payment("9999999999999999999999999999999999", "0.00"),
        ),
    ] {
        let out = tip(json!(bill), json!(tip_rate), json!(count));
        assert_eq!(out["ok"], "true", "{out}");
        let result = &out["result"];
        assert_eq!(result["totalText"], total, "{out}");
        assert_eq!(result["paymentGroups"], json!([high, low]), "{out}");
        assert_eq!(result["arithmeticTier"], "decimal34");
    }
    let legacy = tip(json!(10), json!(0), json!(3));
    let exact = tip(json!("10"), json!("0"), json!("3"));
    assert_eq!(
        legacy["result"]["paymentGroups"],
        exact["result"]["paymentGroups"]
    );
    assert_eq!(legacy["result"]["arithmeticTier"], "binary64");
    assert_eq!(legacy["result"]["perPersonText"], "3.33");
    assert_eq!(
        legacy["result"]["copyText"],
        "Each: 3.33\nTotal: 10.00 · Tip: 0.00"
    );
    assert_eq!(
        exact["result"]["perPersonExact"],
        "3.333333333333333333333333333333333"
    );
}

#[test]
fn omit_extra_groups_for_equal_splits_or_unsupported_amounts() {
    for (amount, n) in [
        ("10", "1"),
        ("10", "4"),
        ("1.0049", "2"),
        ("0", "5"),
        ("0.004", "3"),
        ("1e21", "3"),
        ("1", "1e90"),
    ] {
        let r = tip(json!(amount), json!("0"), json!(n));
        assert_eq!(r["ok"], "true", "{r}");
        assert!(r["result"].get("paymentGroups").is_none(), "{r}");
    }
    for n in ["0", "-4", "2.5"] {
        let r = tip(json!("10"), json!("0"), json!(n));
        assert_eq!(r["ok"], "false");
        assert_eq!(r["error"]["field"], "people");
    }
}

#[test]
fn shares_add_up_and_differ_by_at_most_one_hundredth() {
    fn cents(v: &Value) -> u128 {
        let (a, b) = v.as_str().unwrap().split_once('.').unwrap();
        assert_eq!(b.len(), 2);
        a.parse::<u128>().unwrap() * 100 + b.parse::<u128>().unwrap()
    }
    for total in [
        0,
        1,
        2,
        3,
        4,
        5,
        7,
        10,
        31,
        99,
        100,
        101,
        999,
        1000,
        1001,
        2499,
        123456789,
        900719925474099301_u128,
    ] {
        let bill = format!("{}.{:02}", total / 100, total % 100);
        for n in 1..=57_u128 {
            let out = tip(json!(bill), json!("0"), json!(n.to_string()));
            let r = &out["result"];
            assert_eq!(cents(&r["totalText"]), total);
            if let Some(groups) = r.get("paymentGroups") {
                let two = groups.as_array().unwrap();
                assert_eq!(two.len(), 2);
                let [a, b] = [&two[0], &two[1]]
                    .map(|g| g["people"].as_str().unwrap().parse::<u128>().unwrap());
                let [hi, lo] = [&two[0], &two[1]].map(|g| cents(&g["amount"]));
                assert!(a > 0 && b > 0);
                assert_eq!(a + b, n);
                assert_eq!(hi, lo + 1);
                assert_eq!(hi * a + lo * b, total);
            } else {
                assert_eq!(cents(&r["perPersonText"]) * n, total, "{out}");
            }
        }
    }
}
