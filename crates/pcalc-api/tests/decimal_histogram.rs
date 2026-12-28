//! Histogram bars of the decimals a person typed.
//! Every expected number below was worked out by hand with exact decimals.
//! A bar holds its left edge and leaves its right edge to the next bar.
use serde_json::{json, Value};

fn call(request: &Value) -> Value {
    serde_json::from_str(&pcalc_api::call("stats.chart", &request.to_string())).unwrap()
}
fn result(request: &Value) -> Value {
    let response = call(request);
    assert_eq!(response["ok"], "true", "{request} {response}");
    response["result"].clone()
}
fn number(text: &str) -> f64 {
    text.parse().unwrap()
}

/// One histogram as typed text. An empty start or width is left to PCT.
#[derive(Clone, Copy)]
struct Bars<'a> {
    values: &'a [&'a str],
    frequency: Option<&'a [u64]>,
    start: &'a str,
    width: &'a str,
}

impl Bars<'_> {
    fn typed(&self, kind: &str) -> Value {
        let mut request = json!({"kind": kind, "decimalValues": self.values});
        if let Some(f) = self.frequency {
            request["frequency"] = json!(f);
        }
        for (name, text) in [("decimalStart", self.start), ("decimalWidth", self.width)] {
            if !text.is_empty() {
                request[name] = json!(text);
            }
        }
        request
    }
    fn plain(&self, kind: &str) -> Value {
        let values: Vec<_> = self.values.iter().map(|x| number(x)).collect();
        let mut request = json!({"kind": kind, "values": values});
        if let Some(f) = self.frequency {
            request["frequency"] = json!(f);
        }
        for (name, text) in [("start", self.start), ("width", self.width)] {
            if !text.is_empty() {
                request[name] = json!(number(text));
            }
        }
        request
    }
    /// The typed digits decide. `edges` has one more entry than `counts`.
    fn check_typed(&self, edges: &[f64], counts: &[f64]) {
        check(&result(&self.typed("histogram")), edges, counts);
        check(&result(&self.typed("brokenLine")), edges, counts);
    }
    /// Plain numbers stand for the same decimals up to 15 digits.
    fn check(&self, edges: &[f64], counts: &[f64]) {
        check(&result(&self.plain("histogram")), edges, counts);
        check(&result(&self.plain("brokenLine")), edges, counts);
        self.check_typed(edges, counts);
    }
    fn code(&self) -> Value {
        call(&self.typed("histogram"))["error"]["code"].clone()
    }
}

fn check(got: &Value, edges: &[f64], counts: &[f64]) {
    assert_eq!(edges.len(), counts.len() + 1);
    let want: Vec<_> = edges
        .windows(2)
        .zip(counts)
        .map(|(e, n)| [e[0], e[1], *n])
        .collect();
    assert_eq!(got["bins"], json!(want));
}

const TENTHS: Bars = Bars {
    values: &["0.1", "0.2", "0.3", "0.3", "0.6", "0.7"],
    frequency: None,
    start: "0",
    width: "0.1",
};

#[test]
fn a_value_on_an_edge_belongs_to_the_bar_that_starts_there() {
    TENTHS.check(
        &[0., 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8],
        &[0., 1., 1., 2., 0., 0., 1., 1.],
    );
    // 1.1 + 2 * 1.1 = 3.3 and 1.1 + 3 * 1.1 = 4.4.
    Bars {
        values: &["3.3", "4.4", "2.2", "1.1", "3.2"],
        start: "1.1",
        width: "1.1",
        ..TENTHS
    }
    .check(&[1.1, 2.2, 3.3, 4.4, 5.5], &[1., 2., 1., 1.]);
    // 1000000.1 + 2 * 0.1 = 1000000.3. The binary step loses more there.
    Bars {
        values: &["1000000.3", "1000000.2"],
        start: "1000000.1",
        ..TENTHS
    }
    .check(&[1000000.1, 1000000.2, 1000000.3, 1000000.4], &[0., 1., 1.]);
}

#[test]
fn negative_edges_follow_the_same_rule() {
    // Every value starts its own bar, and the edge at zero is exactly zero.
    Bars {
        values: &[
            "-0.7", "-0.6", "-0.5", "-0.4", "-0.3", "-0.2", "-0.1", "0", "0.1",
        ],
        start: "-0.7",
        ..TENTHS
    }
    .check(
        &[-0.7, -0.6, -0.5, -0.4, -0.3, -0.2, -0.1, 0., 0.1, 0.2],
        &[1.; 9],
    );
    // -0.3 starts the bar from -0.3 to -0.2. Anything below it does not.
    Bars {
        values: &["-0.3", "-0.300000000000001", "-0.299999999999999"],
        start: "-0.5",
        ..TENTHS
    }
    .check(&[-0.5, -0.4, -0.3, -0.2], &[0., 1., 2.]);
}

#[test]
fn neighbours_of_an_edge_stay_on_their_own_side() {
    let edges = [0., 0.1, 0.2, 0.3, 0.4];
    for (value, counts) in [
        ("0.299999999999999", [0., 0., 1., 0.]),
        ("0.3", [0., 0., 0., 1.]),
        ("0.300000000000001", [0., 0., 0., 1.]),
    ] {
        // 0.35 keeps the last bar on the chart.
        let mut want = counts;
        want[3] += 1.;
        Bars {
            values: &[value, "0.35"],
            ..TENTHS
        }
        .check(&edges, &want);
    }
}

#[test]
fn typed_digits_beyond_binary64_still_decide() {
    // All of these are the binary64 number 0.3. Only the digits tell them apart.
    let edges = [0., 0.1, 0.2, 0.3, 0.4];
    for (value, counts) in [
        ("0.29999999999999999999", [0., 0., 1., 1.]),
        ("0.2999999999999999999999999999999999", [0., 0., 1., 1.]),
        ("0.30000000000000000000", [0., 0., 0., 2.]),
        ("0.3000000000000000000000000000000001", [0., 0., 0., 2.]),
    ] {
        Bars {
            values: &[value, "0.35"],
            ..TENTHS
        }
        .check_typed(&edges, &counts);
    }
    // The start and the width count to their last digit too. The third edge
    // is 0.30000000000000000003, just above 0.3.
    Bars {
        values: &["0.3", "0.35"],
        width: "0.10000000000000000001",
        ..TENTHS
    }
    .check_typed(&edges, &[0., 0., 1., 1.]);
    // Here it is 0.29999999999999999999, and 0.3 lies past it.
    Bars {
        values: &["0.29999999999999999999", "0.29999999999999999998", "0.3"],
        start: "-0.00000000000000000001",
        ..TENTHS
    }
    .check_typed(&[-1e-20, 0.1, 0.2, 0.3, 0.4], &[0., 0., 1., 2.]);
}

#[test]
fn other_spellings_are_the_same_number() {
    let mut bars = TENTHS;
    bars.values = &["1e-1", "+0.20", ".3", "3E-1", "0.6000", "7e-1"];
    bars.width = "1.0e-1";
    bars.start = "-0.0";
    bars.check(
        &[0., 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8],
        &[0., 1., 1., 2., 0., 0., 1., 1.],
    );
}

#[test]
fn frequencies_count_in_the_right_bar() {
    // The row with frequency 0 is left out, even though it lies furthest out.
    let bars = Bars {
        values: &["0.3", "0.25", "0.6", "9.9"],
        frequency: Some(&[3, 2, 999_999_995, 0]),
        ..TENTHS
    };
    bars.check(
        &[0., 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7],
        &[0., 0., 2., 3., 0., 0., 999_999_995.],
    );
    assert_eq!(result(&bars.typed("histogram"))["excludedRows"], json!([3]));
}

#[test]
fn values_below_the_start_are_not_counted() {
    Bars {
        values: &["0.2", "0.3", "0.4", "0.29"],
        start: "0.3",
        ..TENTHS
    }
    .check(&[0.3, 0.4, 0.5], &[1., 1.]);
}

#[test]
fn an_empty_width_divides_the_range_exactly() {
    let auto = Bars {
        start: "",
        width: "",
        ..TENTHS
    };
    // 3 values make 2 steps from 0.1 to 0.4, each 0.15. The largest value
    // starts a bar of its own, because a bar leaves out its right edge.
    Bars {
        values: &["0.1", "0.4", "0.25"],
        ..auto
    }
    .check(&[0.1, 0.25, 0.4, 0.55], &[1., 1., 1.]);
    // 5 values make 3 steps from -0.3 to 0.4, each 7/30, a number no decimal
    // holds: -0.3, -2/30, 5/30, 0.4, 19/30.
    Bars {
        values: &["-0.3", "-0.1", "0.1", "0.2", "0.4"],
        ..auto
    }
    .check(
        &[-0.3, -2. / 30., 5. / 30., 0.4, 19. / 30.],
        &[2., 1., 1., 1.],
    );
    // The same steps from another start: 0.1, 1/3, 17/30.
    Bars {
        values: &["-0.3", "-0.1", "0.1", "0.2", "0.4"],
        start: "0.1",
        ..auto
    }
    .check(&[0.1, 1. / 3., 17. / 30.], &[2., 1.]);
    // 0.7 lies just past its written size, so the first step ends just past 0.4.
    Bars {
        values: &["0.1", "0.70000000000000000001", "0.4"],
        ..auto
    }
    .check_typed(&[0.1, 0.4, 0.7, 1.], &[2., 0., 1.]);
    // The first bar starts at the smallest value as typed, not at 0.3.
    Bars {
        values: &["0.29999999999999999999", "0.3", "0.5"],
        ..auto
    }
    .check_typed(&[0.3, 0.4, 0.5, 0.6], &[2., 0., 1.]);
    // Values with one binary64 number leave no range to divide.
    Bars {
        values: &["0.3", "0.30000000000000000001"],
        ..auto
    }
    .check_typed(&[0.3, 1.3], &[2.]);
    // Equal values get one bar of width 1.
    Bars {
        values: &["0.3", "0.3"],
        ..auto
    }
    .check(&[0.3, 1.3], &[2.]);
}

#[test]
fn an_empty_width_makes_at_most_510_steps() {
    let ends = |frequency| {
        let bars = Bars {
            values: &["0", "0.2"],
            frequency: Some(frequency),
            start: "",
            width: "",
        };
        let got = result(&bars.typed("histogram"));
        assert_eq!(got, result(&bars.plain("histogram")));
        let bins = got["bins"].as_array().unwrap().clone();
        (bins.len(), bins[0].clone(), bins[bins.len() - 1].clone())
    };
    // 676 observations make 26 steps. 0.2 / 26 = 0.00769230769230769230...
    assert_eq!(
        ends(&[338, 338]),
        (
            27,
            json!([0.0, 0.007692307692307693, 338.0]),
            json!([0.2, 0.2076923076923077, 338.0])
        )
    );
    // The square root of a million is 1000. 0.2 * 511 / 510 = 0.200392156862745098...
    assert_eq!(
        ends(&[500_000, 500_000]),
        (
            511,
            json!([0.0, 0.000392156862745098, 500_000.0]),
            json!([0.2, 0.20039215686274509, 500_000.0])
        )
    );
}

#[test]
fn the_normal_curve_keeps_its_scale() {
    // Mean 2, sample deviation 1. The peak is n * width / sqrt(2 pi).
    let bars = Bars {
        values: &["1", "2", "3"],
        frequency: None,
        start: "1",
        width: "0.5",
    };
    let (mut typed, mut plain) = (bars.typed("histogram"), bars.plain("histogram"));
    typed["overlay"] = json!(true);
    plain["overlay"] = json!(true);
    let got = result(&typed);
    assert_eq!(got, result(&plain));
    let peak = got["overlay"][64].as_array().unwrap();
    assert_eq!(peak[0], 2.0);
    assert!((peak[1].as_f64().unwrap() - 1.5 * 0.398_942_280_401_432_7).abs() < 1e-15);
}

#[test]
fn the_line_through_the_bars_uses_exact_middles() {
    let want = json!([
        [0.05, 0.],
        [0.15, 1.],
        [0.25, 1.],
        [0.35, 2.],
        [0.45, 0.],
        [0.55, 0.],
        [0.65, 1.],
        [0.75, 1.]
    ]);
    for request in [TENTHS.plain("brokenLine"), TENTHS.typed("brokenLine")] {
        assert_eq!(result(&request)["points"], want);
    }
}

#[test]
fn very_small_and_large_steps_work_the_same_way() {
    for (size, up_to) in [("e-300", 4), ("e-30", 4), ("e30", 4), ("e100", 4)] {
        let text = |k: usize| format!("{k}{size}");
        let values = [text(3), text(1)];
        let width = text(1);
        let edges: Vec<_> = (0..=up_to).map(|k| number(&text(k))).collect();
        Bars {
            values: &[&values[0], &values[1]],
            width: &width,
            ..TENTHS
        }
        .check(&edges, &[0., 1., 0., 1.]);
    }
}

#[test]
fn up_to_512_bars_fit() {
    // 51.1 starts bar 512. 51.2 would start bar 513.
    let bars = Bars {
        values: &["0", "51.1"],
        ..TENTHS
    };
    let got = result(&bars.typed("histogram"));
    let bins = got["bins"].as_array().unwrap();
    assert_eq!(bins.len(), 512);
    assert_eq!(bins[511], json!([51.1, 51.2, 1.0]));
    assert_eq!(bins[3], json!([0.3, 0.4, 0.0]));
    let over = Bars {
        values: &["0", "51.2"],
        ..TENTHS
    };
    assert_eq!(over.code(), "domain_error");
    assert_eq!(
        call(&over.plain("histogram"))["error"]["code"],
        "domain_error"
    );
}

#[test]
fn a_histogram_refuses_what_it_cannot_show() {
    for (start, width, code) in [
        ("0", "0", "domain_error"),
        ("0", "-0.1", "domain_error"),
        ("0.8", "0.1", "domain_error"),
        // Above the largest value by its last digit only.
        (
            "0.7000000000000000000000000000000001",
            "0.1",
            "domain_error",
        ),
        ("0", "1e-400", "precision_loss"),
        ("1e-400", "0.1", "precision_loss"),
        ("0", "1e400", "precision_loss"),
        // 35 digits. Rounding the last one could move an edge.
        (
            "0",
            "0.10000000000000000000000000000000001",
            "precision_loss",
        ),
        ("0", "abc", "invalid_number"),
        ("", "0.00000000000000000001", "domain_error"),
    ] {
        let bars = Bars {
            start,
            width,
            ..TENTHS
        };
        assert_eq!(bars.code(), code, "{start} {width}");
    }
    // The error names the setting that needs repair.
    for (field, start, width) in [
        ("decimalStart", "abc", "0.1"),
        ("decimalWidth", "0", "1e-400"),
    ] {
        let bars = Bars {
            start,
            width,
            ..TENTHS
        };
        assert_eq!(call(&bars.typed("histogram"))["error"]["field"], field);
    }
    // Edges that would print as one number can't be told apart on the chart.
    let close = Bars {
        values: &["1", "1.00000000000000000003"],
        start: "1",
        width: "0.00000000000000000001",
        ..TENTHS
    };
    assert_eq!(close.code(), "domain_error");
}

#[test]
fn a_numeric_request_and_a_typed_request_do_not_mix() {
    for (name, value) in [
        ("start", json!(0)),
        ("width", json!(0.1)),
        ("values", json!([0.1])),
        ("outliers", json!(true)),
    ] {
        let mut request = TENTHS.typed("histogram");
        request[name] = value;
        assert_eq!(call(&request)["ok"], "false", "{name}");
    }
}
