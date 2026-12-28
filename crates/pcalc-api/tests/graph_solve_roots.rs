//! Roots, intersections and X-Cal of `graph.solve` against answers fixed in advance.
//!
//! Expected coordinates are exact decimals from the construction of each case, or
//! closed forms evaluated with mpmath at 110 digits and rounded once to binary64.
//! None of them was read from this solver.
use serde_json::{json, Value};

fn solve(action: &str, f: &str, g: Option<&str>, input: Option<f64>, window: [f64; 2]) -> Value {
    solve_in("rad", action, f, g, input, window)
}

fn solve_in(
    unit: &str,
    action: &str,
    f: &str,
    g: Option<&str>,
    input: Option<f64>,
    window: [f64; 2],
) -> Value {
    let mut functions = vec![json!({"id":"a","expression":f})];
    let mut request = json!({
        "window":{"xMin":window[0],"xMax":window[1],"yMin":-10,"yMax":10},
        "selectedId":"a","action":action,"angleUnit":unit
    });
    if let Some(g) = g {
        functions.push(json!({"id":"b","expression":g}));
        request["otherId"] = json!("b");
    }
    if let Some(v) = input {
        request["input"] = json!(v);
    }
    request["functions"] = json!(functions);
    let out: Value =
        serde_json::from_str(&pcalc_api::call("graph.solve", &request.to_string())).unwrap();
    assert_eq!(out["ok"], "true", "{f}: {out}");
    out["result"].clone()
}

fn xs(result: &Value) -> Vec<f64> {
    let points = result["points"].as_array().unwrap();
    points.iter().map(|p| p[0].as_f64().unwrap()).collect()
}

/// Same number of answers, each within `ulps` spacings of the expected one.
fn check(label: &str, result: &Value, expected: &[f64], ulps: f64) {
    let found = xs(result);
    assert_eq!(
        found.len(),
        expected.len(),
        "{label}: {found:?} {expected:?}"
    );
    for (x, e) in found.iter().zip(expected) {
        let spacing = e.abs().next_up() - e.abs();
        assert!(
            (x - e).abs() <= ulps * spacing,
            "{label}: {x:e} is not {e:e}"
        );
    }
    assert_eq!(result["truncated"], false, "{label}");
}

const WIDE: [f64; 2] = [-10.0, 10.0];

#[test]
fn close_tiny_and_offset_roots_are_found_in_every_form() {
    type Case<'a> = (
        &'a str,
        [f64; 2],
        (&'a str, &'a str),
        Option<(&'a str, f64)>,
        &'a [f64],
    );
    let e100 = 3.720_075_976_020_836e-44; // e^-100
    let cases: &[Case] = &[
        (
            "(x-0.1)^2-1e-12",
            WIDE,
            ("(x-0.1)^2", "1e-12"),
            Some(("(x-0.1)^2", 1e-12)),
            &[0.099999, 0.100001],
        ),
        (
            "(x-0.1)^2-1e-12",
            [0.0, 1.0],
            ("(x-0.1)^2", "1e-12"),
            Some(("(x-0.1)^2", 1e-12)),
            &[0.099999, 0.100001],
        ),
        (
            "x^2-1e-16",
            WIDE,
            ("x^2", "1e-16"),
            Some(("x^2", 1e-16)),
            &[-1e-8, 1e-8],
        ),
        (
            "x^2-1e-16",
            [-1.0, 1.0],
            ("x^2", "1e-16"),
            Some(("x^2", 1e-16)),
            &[-1e-8, 1e-8],
        ),
        (
            "x*x-10000000001",
            [100_000.0, 100_001.0],
            ("x*x", "10000000001"),
            Some(("x*x", 10_000_000_001.0)),
            &[100_000.000_005],
        ),
        (
            "ln(x)+100",
            WIDE,
            ("ln(x)", "-100"),
            Some(("ln(x)", -100.0)),
            &[e100],
        ),
        (
            "ln(x)+100",
            [0.0, 1.0],
            ("ln(x)", "-100"),
            Some(("ln(x)", -100.0)),
            &[e100],
        ),
        (
            "(x-0.10001)*sqrt(x-0.1)",
            WIDE,
            ("x*sqrt(x-0.1)", "0.10001*sqrt(x-0.1)"),
            None,
            &[0.1, 0.10001],
        ),
        (
            "(x-0.10001)*sqrt(x-0.1)",
            [0.0, 1.0],
            ("x*sqrt(x-0.1)", "0.10001*sqrt(x-0.1)"),
            None,
            &[0.1, 0.10001],
        ),
        (
            "(x-123456.7)^2-1e-6",
            [123_456.6, 123_456.79],
            ("(x-123456.7)^2", "1e-6"),
            None,
            &[123_456.699, 123_456.701],
        ),
        (
            "(x-2.5)*(x-2.500000001)",
            WIDE,
            ("x*(x-2.500000001)", "2.5*(x-2.500000001)"),
            None,
            &[2.5, 2.500_000_001],
        ),
        (
            "(x-0.5)*(x-0.501)*(x-0.502)",
            WIDE,
            ("(x-0.5)*(x-0.501)*(x-0.502)", "0"),
            None,
            &[0.5, 0.501, 0.502],
        ),
        (
            "(x-2)*(x-2.00000001)*(x-2.00000002)",
            WIDE,
            ("(x-2)*(x-2.00000001)*(x-2.00000002)", "0"),
            None,
            &[2.0, 2.000_000_01, 2.000_000_02],
        ),
        (
            "sqrt(x-0.123)",
            WIDE,
            ("sqrt(x-0.123)", "0"),
            Some(("sqrt(x-0.123)", 0.0)),
            &[0.123],
        ),
        (
            "(x-0.30001)/(x-0.3)",
            WIDE,
            ("x/(x-0.3)", "0.30001/(x-0.3)"),
            None,
            &[0.30001],
        ),
    ];
    for (f, window, (left, right), level, expected) in cases {
        // ln x near -100 is a multiple of 2^-46, so x is settled to 2^-47, 32 spacings.
        let ulps = if f.starts_with("ln") { 32.0 } else { 4.0 };
        check(f, &solve("root", f, None, None, *window), expected, ulps);
        let crossing = solve("intersection", left, Some(right), None, *window);
        // The rearranged pole form cannot be settled right beside its pole.
        if f.contains(")/(") {
            assert_eq!(xs(&crossing), *expected, "{left} = {right}");
        } else {
            check(left, &crossing, expected, ulps);
        }
        if let Some((curve, input)) = level {
            check(
                curve,
                &solve("xCal", curve, None, Some(*input), *window),
                expected,
                ulps,
            );
        }
    }
}

#[test]
fn positive_curves_have_no_roots_however_small_they_get() {
    for (f, window) in [
        ("exp(x)", [-830.0, -706.0]),
        ("exp(-x^2)", [-40.0, 40.0]),
        ("1e-300/(1+x^2)^20", WIDE),
        ("x^2+1e-15", WIDE),
        ("x^2+1e-15", [0.0, 1.0]),
        ("(x-0.1)^2+1e-30", WIDE),
        ("abs(x-0.3)+1e-13", WIDE),
        ("exp(x)+exp(-x)-1.999999999999", WIDE),
    ] {
        check(f, &solve("root", f, None, None, window), &[], 0.0);
        check(
            f,
            &solve("intersection", f, Some("0"), None, window),
            &[],
            0.0,
        );
        check(f, &solve("xCal", f, None, Some(0.0), window), &[], 0.0);
    }
    // Adding 1 hides e^x completely. Say that the search is incomplete.
    let hidden = solve(
        "intersection",
        "exp(x)+1",
        Some("1"),
        None,
        [-830.0, -706.0],
    );
    assert_eq!(hidden["points"], json!([]));
    assert_eq!(hidden["intervals"], json!([]));
    assert_eq!(hidden["truncated"], true);
}

#[test]
fn an_underflowed_square_still_has_its_one_root() {
    let f = "(1e-200*x)^2";
    for result in [
        solve("root", f, None, None, [-1.0, 1.0]),
        solve("xCal", f, None, Some(0.0), [-1.0, 1.0]),
        solve("intersection", f, Some("0"), None, [-1.0, 1.0]),
    ] {
        check(f, &result, &[0.0], 0.0);
        assert_eq!(result["intervals"], json!([]));
    }
    check(
        "product",
        &solve("root", "1e-200*x*1e-200*(x-0.4)", None, None, [-1.0, 1.0]),
        &[0.0, 0.4],
        0.0,
    );
    check(
        "bell",
        &solve("root", "x*exp(-x^2)", None, None, [-40.0, 40.0]),
        &[0.0],
        0.0,
    );
}

#[test]
fn a_tangency_is_one_answer() {
    let tau = std::f64::consts::TAU;
    for (f, window, expected, ulps) in [
        ("(x-0.3)^2", WIDE, &[0.3][..], 1.0),
        ("(x-1)^4", WIDE, &[1.0], 1.0),
        ("abs(x-0.3)", WIDE, &[0.3], 1.0),
        ("1e-30*(x-0.3)^2", WIDE, &[0.3], 1.0),
        ("x^2*(x-1)", WIDE, &[0.0, 1.0], 1.0),
        ("cos(x)-1", WIDE, &[-tau, 0.0, tau], 4.0),
        ("exp(x)-x-1", [-1.0, 2.0], &[0.0], 0.0),
        ("exp(x)-x-1", [0.0, 1.0], &[0.0], 0.0),
        ("cos(x)-1", [0.0, tau], &[0.0, tau], 0.0),
    ] {
        check(f, &solve("root", f, None, None, window), expected, ulps);
    }
    // Written out, rounding blurs each root. These widths follow from the size of
    // the largest term, about (2^-50 * 27)^(1/2) and (2^-50 * 27)^(1/3).
    for (f, root, spread) in [
        ("x*x-(0.6*x-0.09)", 0.3, 2e-7),
        ("x^3-3*x^2+3*x-1", 1.0, 3e-5),
        ("x^3-9*x^2+27*x-27", 3.0, 3e-5),
    ] {
        let found = xs(&solve("root", f, None, None, WIDE));
        assert_eq!(found.len(), 1, "{f}: {found:?}");
        assert!((found[0] - root).abs() < spread, "{f}: {found:?}");
    }
}

#[test]
fn a_curve_can_touch_zero_between_two_neighbouring_numbers() {
    use std::f64::consts::{PI, SQRT_2};
    let turns = |first: f64, count: u32| -> Vec<f64> {
        (0..count).map(|k| (first + f64::from(k)) * PI).collect()
    };
    let whole = turns(-3.0, 7);
    let half = turns(-2.5, 6);
    let cases: [(&str, &[f64]); 13] = [
        ("sin(x)", &whole),
        ("sin(x)^2", &whole),
        ("sin(x)^3", &whole),
        ("sin(x)^4", &whole),
        ("abs(sin(x))", &whole),
        ("exp(-x)*sin(x)", &whole),
        ("cos(x)", &half),
        ("cos(x)^2", &half),
        ("(x^2-2)^2", &[-SQRT_2, SQRT_2]),
        ("abs(x^2-2)", &[-SQRT_2, SQRT_2]),
        ("(x-2/x)^2", &[-SQRT_2, SQRT_2]),
        ("x^2+1/x^2-2", &[-1.0, 1.0]),
        ("(x^3-2)^2", &[1.259_921_049_894_873_2]),
    ];
    for (f, expected) in cases {
        check(f, &solve("root", f, None, None, WIDE), expected, 4.0);
        check(f, &solve("xCal", f, None, Some(0.0), WIDE), expected, 4.0);
        let crossing = solve("intersection", f, Some("0"), None, WIDE);
        check(f, &crossing, expected, 4.0);
    }
}

#[test]
fn the_end_of_a_domain_can_be_a_root() {
    for (f, window, expected) in [
        ("sqrt(x)", WIDE, &[0.0][..]),
        ("sqrt(9-x^2)", WIDE, &[-3.0, 3.0]),
        (
            "sqrt(2-x^2)",
            WIDE,
            &[-std::f64::consts::SQRT_2, std::f64::consts::SQRT_2],
        ),
        ("sqrt(5-x)*sqrt(x-0.3)", WIDE, &[0.3, 5.0]),
        ("acos(x)", WIDE, &[1.0]),
        ("acosh(x)", WIDE, &[1.0]),
        // These only tend to zero where the curve has no value.
        ("ln(x)*sin(x)", [0.0, 3.0], &[1.0]),
        ("sin(x)/sqrt(x)", [0.0, 3.0], &[]),
    ] {
        check(f, &solve("root", f, None, None, window), expected, 4.0);
    }
}

#[test]
fn whole_powers_and_remainders_keep_all_their_roots() {
    let root5 = 5.0_f64.sqrt();
    for (f, expected) in [
        ("x^(0.5*4)-5", &[-root5, root5][..]),
        ("x^(0.1*30)+5", &[-1.709_975_946_676_697]),
        ("mod(x,3)", &[-9.0, -6.0, -3.0, 0.0, 3.0, 6.0, 9.0]),
        ("max(floor(x)-9,x-0.5)", &[0.5]),
    ] {
        check(f, &solve("root", f, None, None, WIDE), expected, 4.0);
    }
}

#[test]
fn every_reported_height_is_a_number() {
    for (f, window) in [
        ("exp(-x)*sin(x)", [-1000.0, 1000.0]),
        ("x^3/1e300-1e10", [0.0, 5.65e102]),
        ("max(1/floor(x),x-0.5)", [-3.0, 3.0]),
        ("sinh(x)*sin(x)", [-1000.0, 1000.0]),
    ] {
        let r = solve("root", f, None, None, window);
        for p in r["points"].as_array().unwrap() {
            assert!(p[1].is_f64(), "{f}: {p}");
        }
        assert_eq!(r["truncated"], true, "{f}");
    }
}

#[test]
fn a_spot_lost_in_rounding_does_not_hide_the_rest() {
    let f = "(x-0.3)^2*(exp(x)-1)/x^2";
    assert_eq!(xs(&solve("root", f, None, None, [-1.0, 1.0])), [0.3]);
    let f = "(sin(x)/x-1)*(x-0.7)*(x+3)";
    assert_eq!(xs(&solve("root", f, None, None, WIDE)), [-3.0, 0.7]);
}

#[test]
fn jumps_poles_and_gaps_are_not_roots() {
    for f in [
        "1/(x-0.3)",
        "1e-12/(x-0.3)",
        "1/(x-0.3)^3",
        "x^2/x",
        "floor(x-0.3)+0.5",
        "1e-12*(floor(x)+0.5)",
    ] {
        check(f, &solve("root", f, None, None, WIDE), &[], 0.0);
    }
    let jump = "x-0.3+1e-13*(2*floor(x-0.3)+1)";
    check(
        jump,
        &solve("root", jump, None, None, [-0.5, 1.2]),
        &[],
        0.0,
    );
    // The quotient is -0.1 + 0.1 at one end and undefined, with limit 0.2, at the other.
    let gap = "(x^2-0.01)/(x-0.1)";
    assert_eq!(xs(&solve("root", gap, None, None, WIDE)), [-0.1]);
    // sin(x)/x never reaches its limit 1.
    assert_eq!(
        solve("root", "sin(x)/x-1", None, None, WIDE)["points"],
        json!([])
    );
    check(
        "sign",
        &solve("root", "sign(x-0.3)", None, None, WIDE),
        &[0.3],
        0.0,
    );
}

#[test]
fn a_flat_stretch_is_reported_as_an_interval() {
    for (f, start, end, closed) in [
        ("floor(x)", 0.0, 1.0, [true, false]),
        ("ceil(x)", -1.0, 0.0, [false, true]),
        ("max(0,x)", -10.0, 0.0, [true, true]),
        ("abs(x)-x", 0.0, 10.0, [true, true]),
        ("0*x", -10.0, 10.0, [true, true]),
        ("floor(x-0.3)", 0.3, 1.3, [true, false]),
        ("abs(x-0.1)-(x-0.1)", 0.1, 10.0, [true, true]),
        ("abs(x)+abs(x-1)-1", 0.0, 1.0, [true, true]),
        ("abs(x-0.1)+abs(x-0.7)-0.6", 0.1, 0.7, [true, true]),
        ("x^2-x*x", -10.0, 10.0, [true, true]),
        ("exp(x)-exp(x)", -10.0, 10.0, [true, true]),
        ("sqrt(x^2)-x", 0.0, 10.0, [true, true]),
    ] {
        let r = solve("root", f, None, None, WIDE);
        assert_eq!(r["points"], json!([]), "{f}");
        assert_eq!(r["intervals"], json!([[start, end]]), "{f}");
        assert_eq!(
            r["domainIntervals"],
            json!([{"start":start,"end":end,"startInclusive":closed[0],"endInclusive":closed[1]}]),
            "{f}"
        );
        assert_eq!(r["truncated"], false, "{f}");
    }
    // The curve has no value at 0, so the stretch is split there.
    let r = solve("root", "x/x-1", None, None, WIDE);
    assert_eq!(r["points"], json!([]));
    assert_eq!(r["intervals"], json!([[-10.0, 0.0], [0.0, 10.0]]));
    assert_eq!(r["domainIntervals"][0]["endInclusive"], false);
    assert_eq!(r["domainIntervals"][1]["startInclusive"], false);
}

#[test]
fn equal_samples_do_not_make_two_curves_coincide() {
    // The offset hides x at every sample, but the slopes differ.
    let r = solve("intersection", "x+1e20", Some("1e20"), None, WIDE);
    assert_eq!(r["intervals"], json!([]));
    assert_eq!(r["truncated"], true);
    // Identities are still recognized, also when their decimals round differently.
    for (f, g) in [
        ("x+x", "2*x"),
        ("1.1*1.1*x", "1.21*x"),
        ("(x+1)^2", "x^2+2*x+1"),
    ] {
        let r = solve("intersection", f, Some(g), None, WIDE);
        assert_eq!(r["intervals"], json!([[-10.0, 10.0]]), "{f} = {g}");
    }
}

#[test]
fn dense_roots_come_in_order_without_gaps() {
    use std::f64::consts::PI;
    // 637 roots k*pi/100 in the window; the leftmost 128 are returned.
    let r = solve("root", "sin(100*x)", None, None, WIDE);
    assert_eq!(r["truncated"], true);
    let found = xs(&r);
    assert_eq!(found.len(), 128);
    for (i, x) in found.iter().enumerate() {
        let k = f64::from(i as u32) - 318.0;
        assert!((x - k * PI / 100.0).abs() < 1e-14, "{i}: {x}");
    }
    let r = solve("root", "sin(20*x)", None, None, WIDE);
    let found = xs(&r);
    assert_eq!((found.len(), &r["truncated"]), (127, &json!(false)));
}

/// Deterministic 64-bit linear congruential draws. The seed is part of the test.
struct Draws(u64);
impl Draws {
    fn below(&mut self, n: u64) -> u64 {
        self.0 = self
            .0
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        (self.0 >> 33) % n
    }
}

#[test]
fn seeded_factored_curves_return_their_factors() {
    // Seed 20261222, 400 curves: one to three roots, neighbours apart by
    // 1 to 9 units of 1e-8 to 1e-1, multiplied by a scale from 1e-200 to 1e200.
    let mut draws = Draws(20_261_222);
    for _ in 0..400 {
        let base = draws.below(16_000) as i64 - 8_000;
        let mut places = Vec::new();
        let mut at = i128::from(base) * 10_i128.pow(9);
        for _ in 0..=draws.below(3) {
            places.push(at);
            let unit = 10_i128.pow(4 + draws.below(8) as u32);
            at += unit * i128::from(1 + draws.below(9));
        }
        let text = |v: i128| {
            format!(
                "{}{}.{:012}",
                if v < 0 { "-" } else { "" },
                v.abs() / 10_i128.pow(12),
                v.abs() % 10_i128.pow(12)
            )
        };
        let scale = ["1", "1e-200", "1e200", "-3"][draws.below(4) as usize];
        let factors: Vec<String> = places
            .iter()
            .map(|&v| format!("(x-({}))", text(v)))
            .collect();
        let f = format!("{scale}*{}", factors.join("*"));
        let expected: Vec<f64> = places.iter().map(|&v| text(v).parse().unwrap()).collect();
        check(&f, &solve("root", &f, None, None, WIDE), &expected, 4.0);
        // Lift the product squared off the axis: nothing is left to find.
        let lifted = format!("({})^2+1e-9", factors.join("*"));
        check(&lifted, &solve("root", &lifted, None, None, WIDE), &[], 0.0);
    }
}

#[test]
fn work_stays_bounded_on_curves_that_rounding_hides() {
    for f in [
        "sin(x)^2+cos(x)^2-1",
        "x^2*sin(1/x)",
        "tan(1000*x)-1",
        "sin(1000*x)",
        "x^9-9*x^8+36*x^7-84*x^6+126*x^5-126*x^4+84*x^3-36*x^2+9*x-1",
    ] {
        let r = solve("root", f, None, None, WIDE);
        let work = r["work"].as_u64().unwrap();
        assert!(work < 100_000, "{f}: {work}");
        assert_eq!(r["truncated"], true, "{f}");
        assert!(xs(&r).len() <= 128);
    }
    // A long formula gets fewer steps, because each one takes longer.
    let long = vec!["x*x"; 126].join("-");
    let work = solve("root", &long, None, None, WIDE)["work"].clone();
    assert!(work.as_u64().unwrap() < 40_000, "{work}");
}

/// The numbers `(first + k * period - shift) / scale` inside the window.
fn series(first: &[f64], period: f64, scale: f64, shift: f64, window: [f64; 2]) -> Vec<f64> {
    let mut out: Vec<f64> = first
        .iter()
        .flat_map(|f| (-200..200).map(move |k| (f + f64::from(k) * period - shift) / scale))
        .filter(|x| (window[0]..=window[1]).contains(x))
        .collect();
    out.sort_by(f64::total_cmp);
    out
}

/// As `check`, with a distance instead of a number of spacings.
fn check_within(label: &str, result: &Value, expected: &[f64], distance: f64) {
    let found = xs(result);
    assert_eq!(
        found.len(),
        expected.len(),
        "{label}: {found:?} {expected:?}"
    );
    for (x, e) in found.iter().zip(expected) {
        assert!((x - e).abs() <= distance, "{label}: {x:e} is not {e:e}");
    }
    assert_eq!(result["truncated"], false, "{label}");
}

#[test]
fn a_wave_under_a_root_ends_on_its_zeros() {
    use std::f64::consts::{FRAC_PI_2, PI};
    // sqrt(sin(k*x+c)) has a value on every second half wave, and is zero at both
    // ends of it. Rounding can take the last few numbers before the end.
    for (scale, shift) in [
        (1.0, 0.0),
        (3.0, 0.0),
        (6.0, 0.0),
        (1.5, -3.8),
        (3.0, 2.9),
        (7.0, -1.4),
        (4.0, -2.1),
        (2.5, 2.9),
    ] {
        for (outer, first) in [
            ("sqrt(sin(#))", 0.0),
            ("sin(#)^0.5", 0.0),
            ("sqrt(tan(#))", 0.0),
            ("sqrt(sin(#))*exp(x/9)", 0.0),
            ("sqrt(cos(#))", FRAC_PI_2),
            ("cos(#)^1.5", FRAC_PI_2),
        ] {
            let f = outer.replace('#', &format!("{scale}*x+({shift})"));
            let expected = series(&[first], PI, scale, shift, WIDE);
            let r = solve("root", &f, None, None, WIDE);
            check_within(&f, &r, &expected, 1e-14);
            // The same curve lifted off zero has none.
            let r = solve("root", &format!("{f}+1e-12"), None, None, WIDE);
            check_within(&f, &r, &[], 0.0);
        }
    }
}

#[test]
fn shifted_waves_keep_every_root() {
    use std::f64::consts::{FRAC_PI_2, FRAC_PI_3, FRAC_PI_4, PI, TAU};
    // Near a double root of 1-cos the values are lost within sqrt(eps) of it.
    for (outer, first, period, distance) in [
        ("sin(#)^2", &[0.0][..], PI, 1e-14),
        ("abs(cos(#))", &[FRAC_PI_2], PI, 1e-14),
        ("tan(#)^2", &[0.0], PI, 1e-14),
        ("abs(tan(#))", &[0.0], PI, 1e-14),
        ("sin(#)*tan(#)", &[0.0], PI, 1e-14),
        ("tan(#)-1", &[FRAC_PI_4], PI, 1e-14),
        ("1/cos(#)-2", &[FRAC_PI_3, -FRAC_PI_3], TAU, 1e-14),
        ("cos(#)/sin(#)", &[FRAC_PI_2], PI, 1e-14),
        ("sin(3*(#))/sin(#)", &[FRAC_PI_3, -FRAC_PI_3], PI, 1e-14),
        ("(1-cos(#))/(1+cos(#))", &[0.0], TAU, 1e-7),
        ("ln(sin(#))", &[FRAC_PI_2], TAU, 1e-7),
        ("exp(sin(#))-1", &[0.0], PI, 1e-14),
        ("acos(cos(#))", &[0.0], TAU, 1e-7),
        ("abs(sin(#))-1", &[FRAC_PI_2], PI, 1e-7),
        ("max(sin(#),cos(#))-1", &[0.0, FRAC_PI_2], TAU, 1e-7),
        ("sqrt(1-2*sin(#)*cos(#))", &[FRAC_PI_4], PI, 1e-7),
    ] {
        for (scale, shift) in [(1.0, 0.0), (5.0, 0.0), (1.5, 0.4), (3.0, -1.7), (7.0, 0.38)] {
            let f = outer.replace('#', &format!("{scale}*x+({shift})"));
            let expected = series(first, period, scale, shift, [-7.3, 5.1]);
            let r = solve("root", &f, None, None, [-7.3, 5.1]);
            check_within(&f, &r, &expected, distance);
        }
    }
}

#[test]
fn waves_in_degrees_have_whole_roots() {
    for (outer, first, period) in [
        ("sin(#)", &[0.0][..], 180.0),
        ("sin(#)^2", &[0.0], 180.0),
        ("tan(#)-1", &[45.0], 180.0),
        ("1/sin(#)-2", &[30.0, 150.0], 360.0),
        ("sqrt(cos(#))", &[90.0], 180.0),
        ("2*sin(#)-1", &[30.0, 150.0], 360.0),
    ] {
        for (scale, shift) in [(1.0, 0.0), (1.0, 45.0), (2.0, -30.0), (0.5, 60.0)] {
            for window in [[-360.0, 360.0], [0.0, 360.0], [-90.0, 90.0]] {
                let f = outer.replace('#', &format!("{scale}*x+({shift})"));
                let expected = series(first, period, scale, shift, window);
                let r = solve_in("deg", "root", &f, None, None, window);
                check_within(&f, &r, &expected, 1e-12);
                if expected.contains(&0.0) {
                    assert!(xs(&r).contains(&0.0), "{f}: {r}");
                }
            }
        }
    }
}

#[test]
fn everyday_forms_have_their_textbook_roots() {
    use std::f64::consts::E;
    for (f, window, expected, distance) in [
        ("sqrt(x^2-6*x+9)", WIDE, &[3.0][..], 1e-7),
        ("sqrt(4*x^2-12*x+9)", WIDE, &[1.5], 1e-7),
        ("(x^2-2*x+1)^1.5", WIDE, &[1.0], 1e-7),
        ("sqrt(x+4/x-4)", WIDE, &[2.0], 1e-7),
        ("(x+3)^2-9", [-720.0, 720.0], &[-6.0, 0.0], 1e-15),
        ("ln(2.5*x+1)", [-400.0, 400.0], &[0.0], 0.0),
        (
            "exp(3*x)-7",
            [-300.0, 300.0],
            &[0.648_636_716_351_771_1],
            1e-15,
        ),
        ("exp(x)-1", [-700.0, 700.0], &[0.0], 0.0),
        ("exp(x)", [-1000.0, 1000.0], &[], 0.0),
        ("max(ln(x),x-3)", WIDE, &[1.0], 1e-15),
        ("min(ln(x),3-x)", WIDE, &[1.0, 3.0], 1e-15),
        ("ln(x)^2-1", WIDE, &[1.0 / E, E], 1e-15),
        ("x*ln(x)", WIDE, &[1.0], 1e-15),
        ("abs(abs(x)-1)", WIDE, &[-1.0, 1.0], 0.0),
        ("x^4-2*x^2+1", WIDE, &[-1.0, 1.0], 1e-7),
        ("exp(2*x)-2*exp(x)+1", WIDE, &[0.0], 1e-7),
        ("cosh(x)-1", WIDE, &[0.0], 1e-7),
        ("mod(x,3)-3", WIDE, &[], 0.0),
        ("(x-1)*(x+2)/(x-1)", WIDE, &[-2.0], 1e-15),
        ("(x^2-4)/(x-1)", WIDE, &[-2.0, 2.0], 1e-15),
        ("(x-0.3)/abs(x-0.3)", WIDE, &[], 0.0),
    ] {
        check_within(f, &solve("root", f, None, None, window), expected, distance);
    }
    // Steps typed as decimals: every jump of the first starts on zero.
    let steps = xs(&solve("root", "mod(x-0.2,0.3)", None, None, [0.0, 3.0]));
    assert_eq!(steps.len(), 10, "{steps:?}");
    for (k, x) in (0..).zip(steps) {
        assert!((x - (0.2 + 0.3 * f64::from(k))).abs() < 1e-14, "{x}");
    }
}

#[test]
fn flat_stretches_follow_the_decimals_that_were_typed() {
    for (f, expected) in [
        ("abs(x-2.1)+abs(x-3)-0.9", json!([[2.1, 3.0]])),
        ("max(x+0.7,0)", json!([[-10.0, -0.7]])),
        ("max(x,2.3)-2.3", json!([[-10.0, 2.3]])),
        ("(x-2)/(x-2)-1", json!([[-10.0, 2.0], [2.0, 10.0]])),
        ("round(x/3)", json!([[-1.5, 1.5]])),
        ("(x+1)^2-x^2-2*x-1", json!([[-10.0, 10.0]])),
    ] {
        let r = solve("root", f, None, None, WIDE);
        assert_eq!(r["intervals"], expected, "{f}");
        assert_eq!(r["points"], json!([]), "{f}");
    }
    // A step whose height only looks like the typed one stays apart from it.
    let r = solve("root", "floor(x)+1e-13", None, None, WIDE);
    assert_eq!(r["intervals"], json!([]));
    assert_eq!(xs(&r), [0.0; 0]);
}

#[test]
fn a_reached_limit_is_always_shown() {
    // The answer is right, but the bounds cannot prove that nothing else is near it.
    let r = solve("root", "x^2-sin(x)^2", None, None, WIDE);
    assert_eq!(xs(&r), [0.0]);
    assert_eq!(r["truncated"], true);
    let r = solve("root", "sin(x)/x-1", None, None, WIDE);
    assert_eq!(xs(&r), [0.0; 0]);
    assert_eq!(r["truncated"], true);
    // More answers than fit, and formulas long enough to reach the hard limit.
    let nested = (0..60).fold("x".to_string(), |f, _| format!("tan({f})"));
    let sum = (1..=40)
        .map(|k| format!("sin({k}*x)*cos(x)"))
        .collect::<Vec<_>>()
        .join("+");
    for f in ["sin(1000*x)", "sin(1e6*x)^2", "sin(1/x)", &nested, &sum] {
        let r = solve("root", f, None, None, WIDE);
        assert_eq!(r["truncated"], true, "{f}");
        assert!(xs(&r).len() <= 128, "{f}");
        assert!(r["work"].as_u64().unwrap() < 700_000, "{f}: {}", r["work"]);
    }
}

#[test]
fn a_reciprocal_tangent_has_no_value_where_the_tangent_has_none() {
    // tan(90 degrees) is undefined, so 1/tan(x) is too. cos(x)/sin(x) and cos(x)^2 have
    // a value there, and it is zero.
    for (unit, right_angle) in [
        ("rad", std::f64::consts::FRAC_PI_2),
        ("deg", 90.0),
        ("grad", 100.0),
    ] {
        let window = [-4.2 * right_angle, 4.2 * right_angle];
        for shift in [0.0, 0.25, -0.5] {
            let u = format!("(x-({}))", shift * right_angle);
            let zeros = series(
                &[right_angle],
                2.0 * right_angle,
                1.0,
                -shift * right_angle,
                window,
            );
            for f in [
                "1/tan#",
                "1/tan#^2",
                "abs(1/tan#)",
                "cos#/tan#",
                "1/(1+tan#^2)",
                "1/tan#+1-1",
            ] {
                let r = solve_in(unit, "root", &f.replace('#', &u), None, None, window);
                assert_eq!(xs(&r), [0.0; 0], "{f} {unit} {shift}");
            }
            for f in ["cos#/sin#", "cos#^2", "abs(cos#/sin#)"] {
                let r = solve_in(unit, "root", &f.replace('#', &u), None, None, window);
                check_within(f, &r, &zeros, 1e-13 * right_angle);
            }
        }
    }
}

/// `root`, X-Cal with 0 and the intersection with 0 agree on the solutions.
fn all_forms(f: &str, window: [f64; 2]) -> [Vec<f64>; 3] {
    [
        xs(&solve("root", f, None, None, window)),
        xs(&solve("xCal", f, None, Some(0.0), window)),
        xs(&solve("intersection", f, Some("0"), None, window)),
    ]
}

#[test]
fn a_sign_change_at_a_jump_is_not_a_root() {
    // With t = x-c, t+(floor(t)+0.5)*g is t-g/2 before t = 0 and t+g/2 from there on.
    // It is never zero, however small the gap g is beside the spacing of x.
    for (f, window) in [
        ("(x-100)+(floor(x-100)+0.5)*1e-13", [96.9, 101.8]),
        (
            "(x-100000000)+(floor(x-100000000)+0.5)*1e-13",
            [99_999_996.9, 100_000_001.8],
        ),
        (
            "(x-(-43590.51175415516))+(round(x-(-43590.51175415516)+0.5)-0.5)*1e-11",
            [-43_593.227_418_465_31, -43_589.432_897_803_61],
        ),
        ("(x-100)+(ceil(x-100)-0.5)*1e-13", [96.9, 101.8]),
        // Branches that only tend to zero at a jump.
        ("floor(x)+x-7", WIDE),
        ("x-floor(x)-1", WIDE),
        ("ceil(x)-x-1", WIDE),
        ("sign(x)+x-1", WIDE),
        ("mod(x,3)-3", WIDE),
    ] {
        for found in all_forms(f, window) {
            assert_eq!(found, [0.0; 0], "{f}");
        }
    }
    // Matched curves whose value at the jump is zero.
    for (f, window, root) in [
        ("(x-100)+floor(x-100)*1e-13", [96.9, 101.8], 100.0),
        ("(x-100)+ceil(x-100)*1e-13", [96.9, 101.8], 100.0),
        ("floor(x)+x-6", WIDE, 3.0),
        ("(x-0.3)+floor(x-0.3)", WIDE, 0.3),
    ] {
        for found in all_forms(f, window) {
            assert_eq!(found, [root], "{f}");
        }
    }
}

#[test]
fn a_curve_that_tends_to_zero_at_a_gap_has_no_root_there() {
    for f in [
        "ln(1+x)/x-1",
        "x/ln(1+x)-1",
        "(1+x)^(1/x)-e",
        "(exp(x)-1)/x-1",
        "(x-1)/(sqrt(x)-1)-2",
        "sin(x-1)/(x-1)-1",
        "x/(1/x)*(x+1)/(x+1)",
    ] {
        for window in [WIDE, [-5.0, 5.0], [-0.9, 1.3]] {
            for found in all_forms(f, window) {
                assert_eq!(found, [0.0; 0], "{f} {window:?}");
            }
        }
    }
    // 0^0 is 1 here, so the first two have the value zero at 0 itself.
    for (f, roots) in [
        ("x^x-1", &[0.0, 1.0][..]),
        ("2*x^x-2", &[0.0, 1.0]),
        ("x*ln(x)", &[1.0]),
    ] {
        for found in all_forms(f, WIDE) {
            assert_eq!(found, roots, "{f}");
        }
    }
    // Matched curves with a real root, also close to the gap.
    for (f, root, distance) in [
        ("ln(1+x)/x-0.5", 2.512_862_417_252_339_4, 1e-14),
        ("ln(1+x)/x-1+0.0005", 0.001_000_667_055_770_486, 1e-12),
        ("(1+x)^(1/x)-2.5", 0.188_114_820_102_303_5, 1e-14),
        ("(x-1)/(sqrt(x)-1)-2.5", 2.25, 1e-14),
        ("x/ln(1+x)-1/ln(2)", 1.0, 1e-14),
    ] {
        for found in all_forms(f, WIDE) {
            assert_eq!(found.len(), 1, "{f}: {found:?}");
            assert!((found[0] - root).abs() <= distance, "{f}: {found:?}");
        }
    }
}

#[test]
fn a_jump_can_have_a_value_of_its_own() {
    // sign(0) is 0, so t+sign(t)*g is zero at t = 0 alone, with a jump on both sides.
    for (c, window) in [
        ("0.1", [-4.0, 4.0]),
        ("100", [96.9, 101.8]),
        ("100000000", [99_999_996.9, 100_000_001.8]),
    ] {
        let t = format!("(x-{c})");
        let root: f64 = c.parse().unwrap();
        for gap in ["1e-14", "1e-3", "2"] {
            let f = format!("{t}+sign{t}*{gap}");
            for found in all_forms(&f, window) {
                assert_eq!(found, [root], "{f}");
            }
            // Lifted by less than the jump, the sides still change sign, but the value
            // at the jump is no longer zero.
            let f = format!("{t}+sign{t}*{gap}+{gap}/4");
            for found in all_forms(&f, window) {
                assert_eq!(found, [0.0; 0], "{f}");
            }
        }
    }
    // The jump lies between two numbers here, so its value cannot be looked up.
    let r = solve("root", "(3*x-0.5)+sign(3*x-0.5)", None, None, WIDE);
    assert!(!xs(&r).is_empty() || r["truncated"] == true, "{r}");
}

/// Every interval as `[start, end]` with a flag for each end that belongs to it.
fn spans(result: &Value) -> Vec<(f64, f64, bool, bool)> {
    let Some(list) = result["domainIntervals"].as_array() else {
        return Vec::new();
    };
    let number = |v: &Value| v.as_f64().unwrap();
    let flag = |v: &Value| v.as_bool().unwrap();
    list.iter()
        .map(|s| {
            let ends = (number(&s["start"]), number(&s["end"]));
            let flags = (flag(&s["startInclusive"]), flag(&s["endInclusive"]));
            (ends.0, ends.1, flags.0, flags.1)
        })
        .collect()
}

/// The answers of root, X-Cal and the intersection with zero.
fn three_ways(f: &str, window: [f64; 2]) -> [Value; 3] {
    [
        solve("root", f, None, None, window),
        solve("xCal", f, None, Some(0.0), window),
        solve("intersection", f, Some("0"), None, window),
    ]
}

/// The value that the curve shows on Y-Cal, or `None` where it has none.
fn shown(f: &str, x: f64) -> Option<f64> {
    let request = json!({
        "functions":[{"id":"a","expression":f}],
        "window":{"xMin":x - 1.0,"xMax":x + 1.0,"yMin":-10,"yMax":10},
        "selectedId":"a","action":"yCal","input":x,"angleUnit":"rad"
    });
    let out = pcalc_api::call("graph.solve", &request.to_string());
    let out: Value = serde_json::from_str(&out).unwrap();
    out["result"]["points"][0][1].as_f64()
}

#[test]
fn a_shifted_step_leaves_out_the_end_where_it_jumps() {
    let w = [-8.0, 8.0];
    let right = |a, b| (a, b, true, false);
    let left = |a, b| (a, b, false, true);
    for (f, expected) in [
        ("floor((x+0.5)/0.5)", right(-0.5, 0.0)),
        ("ceil((x-0.5)/0.5)", left(0.0, 0.5)),
        ("floor(-((x-0.5)/0.5))", left(0.0, 0.5)),
        ("ceil(-((x+0.5)/0.5))", right(-0.5, 0.0)),
        ("-floor((x+0.5)/0.5)", right(-0.5, 0.0)),
        ("floor((x+4)/4)", right(-4.0, 0.0)),
        ("ceil((x-0.0078125)/0.0078125)", left(0.0, 0.007_812_5)),
        ("floor(2*x+1)", right(-0.5, 0.0)),
        ("floor(x)", right(0.0, 1.0)),
        ("floor(x/2)", right(0.0, 2.0)),
        ("ceil(x/4)", left(-4.0, 0.0)),
        ("ceil((x-1)/2)", left(-1.0, 1.0)),
        ("round(x-1)", (0.5, 1.5, false, false)),
        ("floor((x+0.5)/0.5)+1", right(-1.0, -0.5)),
        ("floor((x+1)/0.5-2)", right(0.0, 0.5)),
    ] {
        for r in three_ways(f, w) {
            assert_eq!(spans(&r), [expected], "{f}");
            assert!(xs(&r).is_empty() && r["truncated"] == false, "{f}: {r}");
        }
        // An end that belongs to the interval has the value zero, the other one has not.
        let (start, end, first, last) = expected;
        assert_eq!(shown(f, start) == Some(0.0), first, "{f}");
        assert_eq!(shown(f, end) == Some(0.0), last, "{f}");
    }
}

#[test]
fn a_root_of_a_remainder_keeps_every_zero_once() {
    let whole = |from: i32, to: i32, step: f64, shift: f64| -> Vec<f64> {
        (from..=to).map(|k| f64::from(k) * step + shift).collect()
    };
    for (f, window, expected) in [
        ("sqrt(mod(x-1,1))", [-3.0, 3.0], whole(-3, 3, 1.0, 0.0)),
        ("sqrt(mod(x-1,1))", [-8.0, 8.0], whole(-8, 8, 1.0, 0.0)),
        (
            "sqrt(mod(x-0.5,0.5))",
            [-8.0, 8.0],
            whole(-16, 16, 0.5, 0.0),
        ),
        ("sqrt(mod(x-4,4))", [-8.0, 8.0], whole(-2, 2, 4.0, 0.0)),
        ("sqrt(mod(x-0.5,2))", [-3.0, 3.0], whole(-1, 1, 2.0, 0.5)),
        ("cbrt(mod(x-1,1))", [-3.0, 3.0], whole(-3, 3, 1.0, 0.0)),
        ("mod(x-1,1)", [-3.0, 3.0], whole(-3, 3, 1.0, 0.0)),
        ("sqrt(abs(mod(x-1,1)))", [-3.0, 3.0], whole(-3, 3, 1.0, 0.0)),
        // Lifted off zero, the same curve has no root at all.
        ("sqrt(mod(x-1,1))+0.001", [-3.0, 3.0], vec![]),
        // Two roots this close together are both real and both stay.
        (
            "sqrt(mod(x-1,1))*(x-1.000000000001)",
            [0.5, 1.5],
            vec![1.0, 1.000_000_000_001],
        ),
        (
            "mod(x-1,1)*(x-1.00000000000001)",
            [0.5, 1.5],
            vec![1.0, 1.000_000_000_000_01],
        ),
    ] {
        for r in three_ways(f, window) {
            assert_eq!(xs(&r), expected, "{f}");
            assert!(spans(&r).is_empty() && r["truncated"] == false, "{f}: {r}");
        }
    }
    // Decimals are stored rounded, so a root can show a few numbers beside its place.
    for (f, window, first, count) in [
        ("mod(x-1.3,0.3)", [-0.55, 2.65], -0.5, 11),
        ("cbrt(mod(x-1.3,0.3))", [-0.55, 2.65], -0.5, 11),
        ("mod(x-1.3,0.3)^2", [-0.55, 2.65], -0.5, 11),
        ("sqrt(abs(mod(x-1.3,0.3)))", [-0.55, 2.65], -0.5, 11),
        ("2*sqrt(mod(x-1.3,0.3))", [1.25, 2.65], 1.3, 5),
    ] {
        for r in three_ways(f, window) {
            let found = xs(&r);
            assert_eq!(found.len(), count, "{f}: {found:?}");
            for (x, k) in found.iter().zip(0u8..) {
                assert!((x - (first + 0.3 * f64::from(k))).abs() < 4e-15, "{f}: {x}");
            }
            assert!(spans(&r).is_empty() && r["truncated"] == false, "{f}: {r}");
        }
    }
}

#[test]
fn zero_times_an_overflow_has_no_value() {
    // The largest number whose exponential binary64 can hold.
    let edge = 709.782_712_893_384;
    assert_eq!(shown("0*exp(x)", edge), Some(0.0));
    assert_eq!(shown("0*exp(x)", edge.next_up()), None);
    for (f, up) in [
        ("0*exp(x)", true),
        ("0*exp(-x)", false),
        ("0*sqrt(exp(x))", true),
        ("0*sqrt(exp(-x))", false),
        ("exp(x)*0", true),
        ("0*(exp(x)+1)", true),
        ("0*(5-exp(x))", true),
        ("0*(exp(x)*2^-1)", true),
    ] {
        for z in [720.0, 800.0, 1000.0, 1024.0] {
            for r in three_ways(f, [-z, z]) {
                let found = spans(&r);
                assert_eq!(found.len(), 1, "{f} {z}: {r}");
                let (start, end, first, last) = found[0];
                let covers =
                    |x: f64| (x > start || x == start && first) && (x < end || x == end && last);
                let side = if up { 1.0 } else { -1.0 };
                assert!(covers(-z * side) && covers(709.0 * side), "{f} {z}: {r}");
                assert!(
                    covers(edge * side) && !covers(edge.next_up() * side),
                    "{f} {z}: {r}"
                );
                assert!(xs(&r).is_empty() && r["truncated"] == false, "{f} {z}: {r}");
            }
        }
    }
}

#[test]
fn a_root_beside_a_jump_lies_on_the_side_that_starts_at_zero() {
    // 1.4 - 0.5 is rounded below 3*0.3, where the remainder is still almost 0.3.
    assert_eq!(shown("mod(x-0.5,0.3)", 1.4), Some(0.299_999_999_999_999_93));
    for (f, window, first, step, count) in [
        ("mod(x-0.5,0.3)", [1.325, 1.475], 1.4, 0.3, 1),
        ("mod(x+0.5,0.3)", [-1.475, -1.325], -1.4, 0.3, 1),
        ("mod(x-0.5,0.3)", [2.225, 2.375], 2.3, 0.3, 1),
        ("mod(x-1.3,0.3)", [-3.0, 3.0], -2.9, 0.3, 20),
        ("mod(x-1.3,0.3)^2", [-3.0, 3.0], -2.9, 0.3, 20),
        ("cbrt(mod(x-1.3,0.3))", [-3.0, 3.0], -2.9, 0.3, 20),
        ("mod(0.5*(x+1.9),0.3)", [-4.45, -0.55], -4.3, 0.6, 7),
        ("sqrt(mod(x+3,3.4))*2", [-3.5, 29.35], -3.0, 3.4, 10),
        ("x-0.3*floor(x/0.3)", [-3.1, 3.1], -3.0, 0.3, 21),
        // All of these restart at a number that rounding puts before or behind the jump.
        (
            "(x+1.37)-1.24*floor((x+1.37)/1.24)",
            [-9.150_930_960_583_018, 9.697_298_525_415_626],
            -8.81,
            1.24,
            15,
        ),
        ("tan(mod(x+4.21,1.05)/4)", [-5.8, 4.5], -5.26, 1.05, 10),
        ("ln(1+mod(x-0.8,0.4)^2)", [-1.37, 4.85], -1.2, 0.4, 16),
        ("sqrt(mod(x+2.27,2.73))", [-3.0, 18.1], -2.27, 2.73, 8),
        // Exact binary steps and a plain line keep their exact places.
        ("mod(x-0.5,0.25)", [1.4375, 1.5625], 1.5, 0.25, 1),
        ("x-1.4", [1.325, 1.475], 1.4, 1.0, 1),
    ] {
        for r in three_ways(f, window) {
            let points = r["points"].as_array().unwrap();
            assert_eq!(points.len(), count, "{f}: {r}");
            assert_eq!(r["truncated"], false, "{f}");
            for (p, k) in points.iter().zip(0u8..) {
                let (x, y) = (p[0].as_f64().unwrap(), p[1].as_f64().unwrap());
                assert!(
                    (x - (first + step * f64::from(k))).abs() < 4e-14,
                    "{f}: {x}"
                );
                // The height is that of the curve there, and close to zero.
                assert_eq!(shown(f, x), Some(y), "{f} at {x}");
                assert!(y.abs() < 1e-4, "{f}: height {y} at {x}");
            }
        }
    }
}

#[test]
fn a_root_that_no_number_in_the_window_shows_is_left_out_with_the_warning() {
    // The zero lies at 1.4, but from there on the window holds only the jump's far side.
    for r in three_ways("mod(x-0.5,0.3)", [1.325, 1.4]) {
        assert!(xs(&r).is_empty() && r["truncated"] == true, "{r}");
    }
}
