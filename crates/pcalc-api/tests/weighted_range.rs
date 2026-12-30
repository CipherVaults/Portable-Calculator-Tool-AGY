//! Cases where an intermediate square, product or quotient would lose the spread.
use serde_json::{json, Value};

fn summary(data: Value) -> Value {
    let raw = pcalc_api::call("calc.stats", &data.to_string());
    let response: Value = serde_json::from_str(&raw).unwrap();
    assert_eq!(response["ok"], "true", "{data}: {raw}");
    response["result"].clone()
}

fn relative(actual: &Value, expected: f64) {
    let seen = actual.as_f64().unwrap();
    assert!(
        (seen / expected - 1.0).abs() < 2e-14,
        "{seen:e} vs {expected:e}"
    );
}

#[test]
fn tiny_frequency_units_do_not_change_the_mean_or_population_spread() {
    for w in [f64::from_bits(1), 1e-321, 1e-310, 1e-200, 0.25] {
        for xs in [[1, 2], [2, 1]] {
            let s = summary(json!({"action":"summary", "values":xs, "frequency":[w,w]}));
            assert_eq!(s["mean"], 1.5, "{s}");
            assert_eq!(s["populationStd"], 0.5, "{s}");
            assert_eq!(s["sumSquares"], 5.0 * w, "{s}");
            assert_eq!(s["sum"], 3.0 * w, "{s}");
            assert!(s["sampleStd"].is_null());
        }
    }
}

#[test]
fn the_standard_deviation_can_be_representable_even_if_the_variance_is_not() {
    for xs in [[1, 2], [2, 1]] {
        let s = summary(json!({"action":"summary", "values":xs, "frequency":[1e300,1e-300]}));
        relative(&s["populationStd"], 1e-300);
        relative(&s["sampleStd"], 1e-300);
    }
    // The absolute sum of squares is still representable. Only the
    // differences of these typed observations are too small to square.
    let s =
        summary(json!({"action":"summary", "decimalValues":["1e-150","1.0000000000000002e-150"]}));
    relative(&s["populationStd"], 1e-166);
    relative(&s["sampleStd"], 2.0_f64.sqrt() * 1e-166);
}

#[test]
fn a_negligible_first_observation_must_not_move_the_center_of_the_other_rows() {
    for i in 0..3 {
        let mut xs = [1e20, 1.0, 2.0];
        let mut ws = [1e-100, 1.0, 1.0];
        xs.rotate_left(i);
        ws.rotate_left(i);
        let s = summary(json!({"action":"summary","values":xs,"frequency":ws}));
        assert_eq!(s["mean"], 1.5);
        relative(&s["populationStd"], 0.5);
        relative(&s["sampleStd"], 0.5_f64.sqrt());
    }
}

#[test]
fn a_large_observation_can_be_squared_with_its_small_frequency() {
    let s = summary(json!({"action":"summary","values":[1e180,2e180],"frequency":[1e-200,1e-200]}));
    relative(&s["mean"], 1.5e180);
    relative(&s["populationStd"], 5e179);
    relative(&s["sumSquares"], 5e160);
    relative(&s["sum"], 3e-20);
}

#[test]
fn paired_covariance_and_correlation_use_the_same_frequency_scale() {
    let w = f64::from_bits(1);
    let s = summary(json!({"action":"paired","x":[1,2],"y":[2,1],"frequency":[w,w]}));
    assert_eq!(s["covariance"], -0.25, "{s}");
    assert_eq!(s["correlation"], -1.0, "{s}");
    assert_eq!(s["sumXY"], 4.0 * w, "{s}");
    assert!(s["sampleCovariance"].is_null());
}

#[test]
fn cancelling_pairs_retain_the_small_contribution_in_any_order() {
    // Σw*y=7, Σw*x*y=21 and the weighted mean of y is 1. Rounding
    // each y-1 before multiplying makes the three large rows lose it.
    for i in 0..4 {
        let a = 1e110;
        let b = 1e120;
        let mut x = [a, a, 3., a];
        let mut y = [b, -b, 7., b];
        let mut frequency = [2., 3., 1., 1.];
        x.rotate_left(i);
        y.rotate_left(i);
        frequency.rotate_left(i);
        for (xs, ys) in [(x, y), (y, x)] {
            let s = summary(json!({"action":"paired","x":xs,"y":ys,"frequency":frequency}));
            assert_eq!(s["sumXY"], 21.);
            relative(&s["covariance"], -6. * a / 7.);
            relative(&s["sampleCovariance"], -a);
            relative(&s["correlation"], -7.0_f64.sqrt() / b);
        }
    }
}

#[test]
fn a_signed_sum_can_cancel_across_more_than_one_binary64_exponent_range() {
    // Both squares and their sum fit. The two cross terms are over
    // 1,070 binary places away from the term which survives cancellation.
    let a = 1e150;
    let s = summary(json!({"action":"paired","x":[a,1e-100,a],"y":[a,1e-100,-a]}));
    relative(&s["sumXY"], 1e-200);
}
