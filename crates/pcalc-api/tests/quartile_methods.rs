//! Quartiles by the two methods of the reference calculator guide (v2.20, p. 268).
//! Every expected number below was worked out by hand from the guide's words.
//!
//! Standard: split the sorted data at the median, leave the middle value out
//! when the count is odd, and take the median of each half.
//! OnData: take the first data value whose running count reaches a quarter
//! (three quarters) of the total. A running count of exactly a quarter counts
//! as reaching it. The guides leave that tie open: v2.20 says "closest to and
//! above", an earlier guide defines "greater than" and then explains its example
//! with "greater than or equal to". None of their examples contains a tie.
use serde_json::{json, Value};

fn call(op: &str, request: Value) -> Value {
    serde_json::from_str(&pcalc_api::call(op, &request.to_string())).unwrap()
}
fn result(op: &str, request: Value) -> Value {
    let response = call(op, request);
    assert_eq!(response["ok"], "true", "{response}");
    response["result"].clone()
}

struct Example {
    name: &'static str,
    values: &'static [f64],
    frequency: Option<&'static [u64]>,
    median: f64,
    standard: [f64; 2],
    on_data: [f64; 2],
}

const EXAMPLES: &[Example] = &[
    // 2 3 5 6 | 8 | 10 11 13 17. Halves: (3+5)/2 and (11+13)/2.
    // Quarters of 9: 2.25 and 6.75, so the 3rd and the 7th value.
    Example {
        name: "odd count",
        values: &[13., 2., 8., 5., 17., 3., 11., 6., 10.],
        frequency: None,
        median: 8.,
        standard: [4., 12.],
        on_data: [5., 11.],
    },
    // 1 3 4 6 7 | 9 10 12 15 20. Halves have five values, middle 4 and 12.
    // Quarters of 10: 2.5 and 7.5, so the 3rd and the 8th value.
    Example {
        name: "even count, both methods agree",
        values: &[1., 3., 4., 6., 7., 9., 10., 12., 15., 20.],
        frequency: None,
        median: 8.,
        standard: [4., 12.],
        on_data: [4., 12.],
    },
    // 1 2 4 5 | 7 8 10 13. Halves: (2+4)/2 and (8+10)/2.
    // Quarters of 8: exactly 2 and 6, so the 2nd and the 6th value.
    Example {
        name: "a quarter falls exactly on a value",
        values: &[1., 2., 4., 5., 7., 8., 10., 13.],
        frequency: None,
        median: 6.,
        standard: [3., 9.],
        on_data: [2., 8.],
    },
    // The sample that PCT shows when Statistics opens: 2 4 | 4 6.
    Example {
        name: "PCT's own sample with a repeated value",
        values: &[2., 4., 4., 6.],
        frequency: None,
        median: 4.,
        standard: [3., 5.],
        on_data: [2., 4.],
    },
    // 3 3 3 5 | 5 | 5 8 9 9. The middle 5 is left out by place, not by value.
    // Halves: (3+3)/2 and (8+9)/2. The 3rd value is 3, the 7th is 8.
    Example {
        name: "repeated values around the median",
        values: &[5., 3., 9., 5., 3., 8., 5., 3., 9.],
        frequency: None,
        median: 5.,
        standard: [3., 8.5],
        on_data: [3., 8.],
    },
    // Written out: 1 1 1 2 | 3 3 4 4. Halves: (1+1)/2 and (3+4)/2.
    // The 2nd value is 1 and the 6th is 3.
    Example {
        name: "frequencies",
        values: &[1., 2., 3., 4.],
        frequency: Some(&[3, 1, 2, 2]),
        median: 2.5,
        standard: [1., 3.5],
        on_data: [1., 3.],
    },
    // 100 is never observed. Written out: 1 1 | 2 | 2 3.
    // Halves: 1 and (2+3)/2. Quarters of 5: 1.25 and 3.75, the 2nd and 4th.
    Example {
        name: "a frequency of zero leaves the row out",
        values: &[100., 1., 2., 3.],
        frequency: Some(&[0, 2, 2, 1]),
        median: 2.,
        standard: [1., 2.5],
        on_data: [1., 2.],
    },
    // The table printed in earlier guides of the series, for OnData: Q1 = 3, Q3 = 5.
    // Written out: 1 2 3 3 4 | 4 4 5 6 7.
    Example {
        name: "the published frequency table",
        values: &[1., 2., 3., 4., 5., 6., 7.],
        frequency: Some(&[1, 1, 2, 3, 1, 1, 1]),
        median: 4.,
        standard: [3., 5.],
        on_data: [3., 5.],
    },
    Example {
        name: "one value",
        values: &[7.],
        frequency: None,
        median: 7.,
        standard: [7., 7.],
        on_data: [7., 7.],
    },
    Example {
        name: "two values",
        values: &[8., 3.],
        frequency: None,
        median: 5.5,
        standard: [3., 8.],
        on_data: [3., 8.],
    },
    // 1 | 5 | 9. Quarters of 3: 0.75 and 2.25, the 1st and 3rd value.
    Example {
        name: "three values",
        values: &[5., 9., 1.],
        frequency: None,
        median: 5.,
        standard: [1., 9.],
        on_data: [1., 9.],
    },
    // -6 -2 | -1 | 0 4. Halves: -4 and 2. The 2nd value is -2, the 4th is 0.
    Example {
        name: "negative values",
        values: &[0., -1., 4., -6., -2.],
        frequency: None,
        median: -1.,
        standard: [-4., 2.],
        on_data: [-2., 0.],
    },
];

fn with_frequency(mut request: Value, frequency: Option<&[u64]>) -> Value {
    if let Some(f) = frequency {
        request["frequency"] = json!(f);
    }
    request
}

#[test]
fn summaries_match_the_examples_worked_by_hand() {
    for e in EXAMPLES {
        for (mode, want) in [("standard", e.standard), ("onData", e.on_data)] {
            for data in [
                ("values", json!(e.values)),
                (
                    "decimalValues",
                    json!(e.values.iter().map(f64::to_string).collect::<Vec<_>>()),
                ),
            ] {
                let mut request = json!({"action": "summary", "quartileMode": mode});
                request[data.0] = data.1;
                let s = result("calc.stats", with_frequency(request, e.frequency));
                let got = [&s["q1"], &s["median"], &s["q3"]].map(|v| v.as_f64().unwrap());
                assert_eq!(
                    got,
                    [want[0], e.median, want[1]],
                    "{} {mode} {}",
                    e.name,
                    data.0
                );
                assert_eq!(s["quartileMode"], mode);
            }
        }
    }
}

#[test]
fn box_plots_match_the_same_examples_in_both_methods() {
    for e in EXAMPLES {
        for (mode, want) in [("standard", e.standard), ("onData", e.on_data)] {
            let request = json!({"kind": "box", "values": e.values, "quartileMode": mode});
            let chart = result("stats.chart", with_frequency(request, e.frequency));
            let used = e
                .values
                .iter()
                .enumerate()
                .filter(|(i, _)| e.frequency.is_none_or(|f| f[*i] > 0))
                .map(|(_, v)| *v);
            let lowest = used.clone().fold(f64::INFINITY, f64::min);
            let highest = used.fold(f64::NEG_INFINITY, f64::max);
            assert_eq!(
                chart["boxPlot"],
                json!([lowest, want[0], e.median, want[1], highest]),
                "{} {mode}",
                e.name
            );
            assert_eq!(chart["quartileMode"], mode);
        }
    }
}

#[test]
fn a_request_without_a_method_uses_standard() {
    let s = result(
        "calc.stats",
        json!({"action": "summary", "values": [2, 4, 4, 6]}),
    );
    assert_eq!((&s["q1"], &s["q3"]), (&json!(3.0), &json!(5.0)));
    let c = result(
        "stats.chart",
        json!({"kind": "box", "values": [2, 4, 4, 6]}),
    );
    assert_eq!(c["boxPlot"], json!([2.0, 3.0, 4.0, 5.0, 6.0]));
}

// 1 2 3 4 10. Standard: Q1 = 1.5, Q3 = 7, and the fence is 7 + 1.5 * 5.5 = 15.25,
// so nothing lies outside. OnData: Q1 = 2, Q3 = 4, the fence is 4 + 1.5 * 2 = 7,
// so 10 is drawn as a dot and the whisker stops at 4.
#[test]
fn outlier_dots_follow_the_chosen_method() {
    let chart = |mode: &str| {
        result(
            "stats.chart",
            json!({"kind": "box", "values": [1, 2, 3, 4, 10], "outliers": true, "quartileMode": mode}),
        )
    };
    let standard = chart("standard");
    assert_eq!(standard["boxPlot"], json!([1.0, 1.5, 3.0, 7.0, 10.0]));
    assert_eq!(standard["outliers"], json!([]));
    let on_data = chart("onData");
    assert_eq!(on_data["boxPlot"], json!([1.0, 2.0, 3.0, 4.0, 4.0]));
    assert_eq!(on_data["outliers"], json!([10.0]));
}

#[test]
fn an_unknown_method_is_refused_and_other_charts_name_none() {
    for (op, request) in [
        (
            "calc.stats",
            json!({"action": "summary", "values": [1, 2], "quartileMode": "other"}),
        ),
        (
            "stats.chart",
            json!({"kind": "box", "values": [1, 2], "quartileMode": "other"}),
        ),
    ] {
        assert_eq!(call(op, request)["ok"], "false", "{op}");
    }
    let histogram = result(
        "stats.chart",
        json!({"kind": "histogram", "values": [1, 2, 3]}),
    );
    assert!(histogram.get("quartileMode").is_none());
}
