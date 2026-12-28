//! Medians, quartiles and box-plot limits of the decimals a person typed.
//! Every expected number below was worked out by hand with exact decimals.
use serde_json::{json, Value};

fn call(op: &str, request: Value) -> Value {
    serde_json::from_str(&pcalc_api::call(op, &request.to_string())).unwrap()
}
fn result(op: &str, request: Value) -> Value {
    let response = call(op, request);
    assert_eq!(response["ok"], "true", "{response}");
    response["result"].clone()
}
fn numbers(texts: &[&str]) -> Vec<f64> {
    texts.iter().map(|x| x.parse().unwrap()).collect()
}
fn five(summary: &Value) -> Value {
    json!([
        summary["min"],
        summary["q1"],
        summary["median"],
        summary["q3"],
        summary["max"]
    ])
}
/// The five numbers from every route: typed digits and plain numbers, in the
/// one-variable and two-variable results and in the box plot.
fn check(texts: &[&str], frequency: Option<&[u64]>, mode: &str, want: [f64; 5]) {
    let plain = numbers(texts);
    let ask = |op: &str, mut request: Value| {
        request["quartileMode"] = json!(mode);
        if let Some(f) = frequency {
            request["frequency"] = json!(f);
        }
        result(op, request)
    };
    let mut seen = vec![
        five(&ask(
            "calc.stats",
            json!({"action": "summary", "decimalValues": texts}),
        )),
        five(&ask(
            "calc.stats",
            json!({"action": "summary", "values": plain}),
        )),
        ask("stats.chart", json!({"kind": "box", "values": plain}))["boxPlot"].clone(),
    ];
    let pair = ask(
        "calc.stats",
        json!({"action": "paired", "x": plain, "y": plain}),
    );
    seen.extend([five(&pair["x"]), five(&pair["y"])]);
    for (route, got) in seen.iter().enumerate() {
        assert_eq!(got, &json!(want), "route {route}: {texts:?} {mode}");
    }
    let typed_box = ask(
        "stats.chart",
        json!({"kind": "box", "decimalValues": texts}),
    );
    assert_eq!(typed_box["boxPlot"], json!(want), "{texts:?} {mode}");
}

#[test]
fn averages_are_exact_decimals_on_every_route() {
    // 1.6 2.2 | 3.4 | 6.9 7.8. (1.6 + 2.2)/2 = 1.9 and (6.9 + 7.8)/2 = 7.35.
    let five_values = ["6.9", "3.4", "2.2", "1.6", "7.8"];
    check(&five_values, None, "standard", [1.6, 1.9, 3.4, 7.35, 7.8]);
    // The 2nd and the 4th value.
    check(&five_values, None, "onData", [1.6, 2.2, 3.4, 6.9, 7.8]);
    // The large parts cancel in the median: (-1000000 + 1000000.1)/2.
    check(
        &["-1000000", "1000000.1"],
        None,
        "standard",
        [-1e6, -1e6, 0.05, 1000000.1, 1000000.1],
    );
    // Written out: 1.6 1.6 1.6 2.2 | 2.2 2.2 6.9 7.8.
    // Halves: (1.6 + 1.6)/2 and (2.2 + 6.9)/2. The row with frequency 0 is out.
    check(
        &["1.6", "2.2", "100", "6.9", "7.8"],
        Some(&[3, 3, 0, 1, 1]),
        "standard",
        [1.6, 1.6, 2.2, 4.55, 7.8],
    );
    // Written out: 1.6 1.6 | 2.2 2.2. Median (1.6 + 2.2)/2.
    check(
        &["1.6", "2.2"],
        Some(&[2, 2]),
        "standard",
        [1.6, 1.6, 1.9, 2.2, 2.2],
    );
}

#[test]
fn averages_hold_for_very_small_and_large_values() {
    for e in ["e-300", "e-160", "e-20", "e0", "e20", "e150"] {
        let scale = |x: &str| format!("{x}{e}").parse::<f64>().unwrap();
        let typed = ["1.6", "2.2", "3.4", "6.9", "7.8"].map(|x| format!("{x}{e}"));
        let texts: Vec<&str> = typed.iter().map(String::as_str).collect();
        let want = ["1.6", "1.9", "3.4", "7.35", "7.8"].map(scale);
        for request in [
            json!({"kind": "box", "values": numbers(&texts)}),
            json!({"kind": "box", "decimalValues": texts}),
        ] {
            assert_eq!(
                result("stats.chart", request)["boxPlot"],
                json!(want),
                "{e}"
            );
        }
    }
    // Very different sizes: (1e150 + 1e-150)/2 is 5e149 to every digit shown.
    check(
        &["1e-150", "1e150"],
        None,
        "standard",
        [1e-150, 1e-150, 5e149, 1e150, 1e150],
    );
}

struct Limit {
    name: &'static str,
    values: &'static [&'static str],
    frequency: Option<&'static [u64]>,
    mode: &'static str,
    whiskers: [f64; 2],
    outliers: &'static [f64],
}

const LIMITS: &[Limit] = &[
    // Q1 = 0.8, Q3 = 9.6. The limit is 9.6 + 1.5 * 8.8 = 22.8 exactly.
    Limit {
        name: "on the upper limit",
        values: &["0.7", "0.8", "1.3", "7.6", "9.6", "22.8"],
        frequency: None,
        mode: "standard",
        whiskers: [0.7, 22.8],
        outliers: &[],
    },
    Limit {
        name: "just outside the upper limit",
        values: &["0.7", "0.8", "1.3", "7.6", "9.6", "22.80000000000001"],
        frequency: None,
        mode: "standard",
        whiskers: [0.7, 9.6],
        outliers: &[22.80000000000001],
    },
    Limit {
        name: "just inside the upper limit",
        values: &["0.7", "0.8", "1.3", "7.6", "9.6", "22.79999999999999"],
        frequency: None,
        mode: "standard",
        whiskers: [0.7, 22.79999999999999],
        outliers: &[],
    },
    // 1.5 1.6 | 2.2 3.4 || 4 6.9 | 7.8 last. Q1 = (1.6 + 2.2)/2 = 1.9 and
    // Q3 = (6.9 + 7.8)/2 = 7.35. The limit is 7.35 + 1.5 * 5.45 = 15.525.
    Limit {
        name: "averaged quartiles, on the limit",
        values: &["1.5", "1.6", "2.2", "3.4", "4", "6.9", "7.8", "15.525"],
        frequency: None,
        mode: "standard",
        whiskers: [1.5, 15.525],
        outliers: &[],
    },
    Limit {
        name: "averaged quartiles, just outside",
        values: &[
            "1.5",
            "1.6",
            "2.2",
            "3.4",
            "4",
            "6.9",
            "7.8",
            "15.52500000000001",
        ],
        frequency: None,
        mode: "standard",
        whiskers: [1.5, 7.8],
        outliers: &[15.52500000000001],
    },
    // The mirror image: the limit is -15.525, from -7.35 - 1.5 * 5.45.
    Limit {
        name: "averaged quartiles, on the lower limit",
        values: &[
            "-1.5", "-1.6", "-2.2", "-3.4", "-4", "-6.9", "-7.8", "-15.525",
        ],
        frequency: None,
        mode: "standard",
        whiskers: [-15.525, -1.5],
        outliers: &[],
    },
    // Q1 = ...305.8, Q3 = ...136.2 and 1.5 times the distance ends exactly on
    // ...384.2. These binary64 values lie halfway between two decimals, and
    // the even last digit is the one people see and type.
    Limit {
        name: "sixteen digits, just outside",
        values: &[
            "573511798495304.8",
            "573511798495305.8",
            "573511798495306.8",
            "590532341544136.2",
            "590532341544137.2",
            "616063156117384.4",
        ],
        frequency: None,
        mode: "standard",
        whiskers: [573511798495304.8, 590532341544137.2],
        outliers: &[616063156117384.4],
    },
    // The mirror image.
    Limit {
        name: "on the lower limit",
        values: &["-0.7", "-0.8", "-1.3", "-7.6", "-9.6", "-22.8"],
        frequency: None,
        mode: "standard",
        whiskers: [-22.8, -0.7],
        outliers: &[],
    },
    Limit {
        name: "just outside the lower limit",
        values: &["-0.7", "-0.8", "-1.3", "-7.6", "-9.6", "-22.80000000000001"],
        frequency: None,
        mode: "standard",
        whiskers: [-9.6, -0.7],
        outliers: &[-22.80000000000001],
    },
    // Written out: 0.7 0.7 0.8 0.8 1.3 1.3 | 7.6 7.6 9.6 9.6 22.8 22.9.
    // Q1 = (0.8 + 0.8)/2 and Q3 = (9.6 + 9.6)/2, so the same limit 22.8.
    Limit {
        name: "frequencies on and outside the limit",
        values: &["0.7", "0.8", "1.3", "7.6", "9.6", "22.8", "22.9", "99"],
        frequency: Some(&[2, 2, 2, 2, 2, 1, 1, 0]),
        mode: "standard",
        whiskers: [0.7, 22.8],
        outliers: &[22.9],
    },
    // OnData takes the 2nd and the 4th value, 0.4 and 0.6. The limits are
    // 0.4 - 1.5 * 0.2 = 0.1 and 0.6 + 1.5 * 0.2 = 0.9.
    Limit {
        name: "OnData, on both limits",
        values: &["0.1", "0.4", "0.5", "0.6", "0.9"],
        frequency: None,
        mode: "onData",
        whiskers: [0.1, 0.9],
        outliers: &[],
    },
    // All quartiles are equal, so anything else lies outside.
    Limit {
        name: "a box without height",
        values: &[
            "0.1",
            "0.3",
            "0.3",
            "0.3",
            "0.3",
            "0.3",
            "0.30000000000000004",
        ],
        frequency: None,
        mode: "standard",
        whiskers: [0.3, 0.3],
        outliers: &[0.1, 0.30000000000000004],
    },
];

#[test]
fn a_value_on_the_limit_is_inside_and_the_next_one_is_not() {
    for limit in LIMITS {
        for typed in [false, true] {
            let mut request = json!({"kind": "box", "outliers": true, "quartileMode": limit.mode});
            if typed {
                request["decimalValues"] = json!(limit.values);
            } else {
                request["values"] = json!(numbers(limit.values));
            }
            if let Some(f) = limit.frequency {
                request["frequency"] = json!(f);
            }
            let chart = result("stats.chart", request);
            let whiskers = json!([chart["boxPlot"][0], chart["boxPlot"][4]]);
            let name = format!("{}, typed: {typed}", limit.name);
            assert_eq!(whiskers, json!(limit.whiskers), "{name}");
            assert_eq!(chart["outliers"], json!(limit.outliers), "{name}");
        }
    }
}

// Q1 = 3.2503112090588665 and Q3 = 8.6210798198458585, so the limit is
// 16.6772327360263465 and the last value lies outside. Quartiles rounded to
// binary64 first would move the limit to 16.6772327360263476.
#[test]
fn limits_use_the_quartiles_before_rounding() {
    let chart = result(
        "stats.chart",
        json!({"kind": "box", "outliers": true, "decimalValues": [
            "1.323235362292764", "2.208311462665352", "4.292310955452381",
            "5.457510917298939", "6.196342637386609", "7.558373807673939",
            "9.683785832017778", "16.677232736026347"
        ]}),
    );
    assert_eq!(chart["outliers"], json!([16.677232736026347]));
    assert_eq!(chart["boxPlot"][4], json!(9.683785832017778));
}

// Q1 = Q3 = 0.3, so every other value lies outside. They come in order, one
// by one up to a total of 4096 and with a count above it.
#[test]
fn outliers_come_in_order_with_their_counts() {
    for (middle, values, counts) in [
        (19, json!([0.1, 0.1, 0.2, 0.7]), json!([1, 1, 1, 1])),
        (5000, json!([0.1, 0.2, 0.7]), json!([2, 1, 1])),
    ] {
        let chart = result(
            "stats.chart",
            json!({"kind": "box", "outliers": true, "values": [0.7, 0.3, 0.1, 0.2],
                "frequency": [1, middle, 2, 1]}),
        );
        assert_eq!(chart["outliers"], values, "{middle}");
        assert_eq!(chart["outlierFrequencies"], counts, "{middle}");
    }
}

// The digits decide even where the binary64 values are the same: the nearest
// binary64 value of both texts is 22.8.
#[test]
fn typed_digits_beyond_binary64_still_decide() {
    for (last, outliers) in [
        ("22.8", json!([])),
        ("22.80000000000000000001", json!([22.8])),
        ("22.79999999999999999999", json!([])),
    ] {
        let chart = result(
            "stats.chart",
            json!({"kind": "box", "outliers": true,
                "decimalValues": ["0.7", "0.8", "1.3", "7.6", "9.6", last]}),
        );
        assert_eq!(chart["outliers"], outliers, "{last}");
    }
}

#[test]
fn limits_hold_for_very_small_and_large_values() {
    for e in ["e-300", "e-160", "e-20", "e20", "e150"] {
        for (last, count) in [("22.8", 0), ("22.80000000000001", 1)] {
            let typed = ["0.7", "0.8", "1.3", "7.6", "9.6", last].map(|x| format!("{x}{e}"));
            let texts: Vec<&str> = typed.iter().map(String::as_str).collect();
            for request in [
                json!({"kind": "box", "outliers": true, "values": numbers(&texts)}),
                json!({"kind": "box", "outliers": true, "decimalValues": texts}),
            ] {
                let chart = result("stats.chart", request);
                let found = chart["outliers"].as_array().unwrap().len();
                assert_eq!(found, count, "{last}{e}");
            }
        }
    }
}

// Written out: 0.7 0.7 0.8 0.8 1.3 1.3 | 7.6 7.6 9.6 9.6 and two values with
// the same binary64 value. One is on the limit 22.8, the other outside.
#[test]
fn typed_values_with_one_binary_value_stay_apart() {
    let chart = result(
        "stats.chart",
        json!({"kind": "box", "outliers": true, "frequency": [2, 2, 2, 2, 2, 1, 1],
            "decimalValues": ["0.7", "0.8", "1.3", "7.6", "9.6", "22.80000000000000000001", "22.8"]}),
    );
    assert_eq!(chart["boxPlot"], json!([0.7, 0.8, 4.45, 9.6, 22.8]));
    assert_eq!(chart["outliers"], json!([22.8]));
}

#[test]
fn averages_use_every_typed_digit() {
    // The sum is 0.929004598511824313, so the average is 0.4645022992559121565,
    // which is nearest to the binary64 value 0.46450229925591213.
    let texts = ["0.756247381085762037", "0.172757217426062276"];
    let want = json!(numbers(&["0.46450229925591213"])[0]);
    let s = result(
        "calc.stats",
        json!({"action": "summary", "decimalValues": texts}),
    );
    assert_eq!(s["median"], want);
    let c = result(
        "stats.chart",
        json!({"kind": "box", "decimalValues": texts}),
    );
    assert_eq!(c["boxPlot"][2], want);
}

// Every value counts 0.65 times, 2.6 in all. A quarter is 0.65, so each of
// the three points lies between two values.
#[test]
fn fractional_frequencies_average_the_same_way() {
    for request in [
        json!({"action": "summary", "values": [1.6, 2.2, 6.9, 7.8], "frequency": [0.65, 0.65, 0.65, 0.65]}),
        json!({"action": "summary", "decimalValues": ["1.6", "2.2", "6.9", "7.8"], "frequency": [0.65, 0.65, 0.65, 0.65]}),
    ] {
        let s = result("calc.stats", request);
        assert_eq!(five(&s), json!([1.6, 1.9, 4.55, 7.35, 7.8]));
    }
}

// Squares of these values overflow, but a box plot needs none.
#[test]
fn box_plots_reach_both_ends_of_the_number_range() {
    let chart = |values: Value| {
        result(
            "stats.chart",
            json!({"kind": "box", "outliers": true, "values": values}),
        )
    };
    assert_eq!(
        chart(json!([1.6e300, 2.2e300, 3.4e300, 6.9e300, 7.8e300]))["boxPlot"],
        json!([1.6e300, 1.9e300, 3.4e300, 7.35e300, 7.8e300])
    );
    assert_eq!(
        chart(json!([-1.6e307, 1.6e307]))["boxPlot"],
        json!([-1.6e307, -1.6e307, 0.0, 1.6e307, 1.6e307])
    );
    assert_eq!(
        chart(json!([1e-323, 2e-323]))["boxPlot"],
        json!([1e-323, 1e-323, 1.5e-323, 2e-323, 2e-323])
    );
    // No axis can reach past these ends.
    let far = call(
        "stats.chart",
        json!({"kind": "box", "values": [-1.6e308, 1.6e308]}),
    );
    assert_eq!(far["error"]["code"], "domain_error");
}

#[test]
fn typed_box_plots_refuse_what_they_cannot_show() {
    let ask = |values: Value| {
        call(
            "stats.chart",
            json!({"kind": "box", "decimalValues": values}),
        )
    };
    let code = |values: Value| ask(values)["error"]["code"].clone();
    // A value that would turn into zero, and more than 34 digits.
    assert_eq!(code(json!(["1", "1e-400"])), "precision_loss");
    assert_eq!(
        code(json!(["1", "1.0000000000000000000000000000000001"])),
        "precision_loss"
    );
    assert_eq!(code(json!(["1", "x"])), "invalid_number");
    assert_eq!(code(json!([])), "domain_error");
    // A row with frequency zero is left out before it can matter.
    let chart = result(
        "stats.chart",
        json!({"kind": "box", "decimalValues": ["1", "1e-400", "2"], "frequency": [1, 0, 1]}),
    );
    assert_eq!(chart["boxPlot"], json!([1.0, 1.0, 1.5, 2.0, 2.0]));
    assert_eq!(chart["excludedRows"], json!([1]));
    // Charts without quartiles or bars keep plain numbers.
    let other = call(
        "stats.chart",
        json!({"kind": "density", "decimalValues": ["1", "2"]}),
    );
    assert_eq!(other["ok"], "false");
}
