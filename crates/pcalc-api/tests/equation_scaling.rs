//! ALG-12: equation roots and inequality signs must not depend on the scale of
//! the function, must refuse a sign or root that only exists because a value
//! underflowed to zero, and must never refuse a real zero. Expected values are
//! from mpmath at 30 digits
//! (cbrt 5 = 1.70997594667669698935...), rounded to the nearest double.
use pcalc_api::call;
use serde_json::{json, Value};

const ROOT_UNDERFLOW: &str =
    "The function underflows to zero near this starting value, so a root cannot be determined.";
const SIGN_UNDERFLOW: &str =
    "The function underflows to zero in this interval, so its sign cannot be determined.";

fn run(op: &str, req: Value) -> Value {
    serde_json::from_str(&call(op, &req.to_string())).unwrap()
}

fn root(expression: &str, x0: f64) -> Value {
    run(
        "calc.equation",
        json!({"action":"root","expression":expression,"x0":x0,"angleUnit":"rad"}),
    )
}

fn solve(expression: &str, lo: f64, hi: f64, relation: &str) -> Value {
    run(
        "calc.inequality.solve",
        json!({"expression":expression,"xMin":lo,"xMax":hi,"relation":relation,"angleUnit":"rad"}),
    )
}

fn root_value(expression: &str, x0: f64) -> f64 {
    let out = root(expression, x0);
    assert_eq!(out["ok"], "true", "{expression} from {x0}: {out}");
    out["result"]["value"].as_f64().unwrap()
}

fn refused_with(out: &Value, message: &str) {
    assert_eq!(out["ok"], "false", "{out}");
    assert_eq!(out["error"]["code"], "domain_error", "{out}");
    assert_eq!(out["error"]["message"], message, "{out}");
}

type Set = (Vec<(f64, f64, bool, bool)>, Vec<f64>);

/// The solution set as (intervals, points), each interval as (lo, hi, lo_closed, hi_closed).
fn set(out: &Value) -> Set {
    assert_eq!(out["ok"], "true", "{out}");
    let r = &out["result"];
    let intervals = r["intervals"]
        .as_array()
        .unwrap()
        .iter()
        .map(|i| {
            (
                i["lo"].as_f64().unwrap(),
                i["hi"].as_f64().unwrap(),
                i["loClosed"].as_bool().unwrap(),
                i["hiClosed"].as_bool().unwrap(),
            )
        })
        .collect();
    let points = r["points"]
        .as_array()
        .unwrap()
        .iter()
        .map(|p| p.as_f64().unwrap())
        .collect();
    (intervals, points)
}

fn contains(s: &Set, x: f64) -> bool {
    s.1.contains(&x)
        || s.0
            .iter()
            .any(|&(lo, hi, lc, hc)| (lo < x && x < hi) || (x == lo && lc) || (x == hi && hc))
}

/// `x` moved by `k` floating-point steps (x > 0).
fn steps(x: f64, k: i64) -> f64 {
    f64::from_bits(x.to_bits().checked_add_signed(k).unwrap())
}

#[test]
fn roots_do_not_depend_on_the_scale_of_the_equation() {
    let cases = [
        ("x^3-5", 1.5, 1.709_975_946_676_697),
        ("exp(x)-2", 0.3, std::f64::consts::LN_2),
        ("sin(x)-0.5", 0.4, std::f64::consts::FRAC_PI_6),
    ];
    for (f, x0, expected) in cases {
        for scale in ["1e-300", "1e-30", "1", "1e6", "1e30", "1e300"] {
            let expression = format!("{scale}*({f})");
            let got = root_value(&expression, x0);
            assert!(
                (got - expected).abs() <= 1e-12 * (1.0 + expected.abs()),
                "{expression}: {got} != {expected}"
            );
        }
    }
}

#[test]
fn a_zero_that_only_comes_from_underflow_is_refused() {
    refused_with(&root("exp(x)", -750.0), ROOT_UNDERFLOW);
    refused_with(&root("exp(-x^2)", 28.0), ROOT_UNDERFLOW);
    refused_with(&root("2^(-x^2)", 40.0), ROOT_UNDERFLOW);
    refused_with(&solve("exp(x)", -800.0, -740.0, "le"), SIGN_UNDERFLOW);
    refused_with(&solve("exp(-x^2)", 30.0, 40.0, "gt"), SIGN_UNDERFLOW);
}

#[test]
fn real_zeros_are_never_refused_by_the_underflow_rule() {
    assert_eq!(root_value("x*exp(-x^2)", 0.0), 0.0);
    assert!(root_value("x*exp(-x^2)", 0.2).abs() <= 1e-12);
    // Subnormal but nonzero away from 3, exactly zero at 3.
    assert_eq!(root_value("1e-320*(x-3)", 3.5), 3.0);
    // Exactly zero over a whole stretch, with no underflow anywhere.
    assert!(root_value("max(0,x)", -2.0) <= 0.0);
    let le = set(&solve("max(0,x)", -2.0, 1.0, "le"));
    assert_eq!(le.0, vec![(-2.0, 0.0, true, true)], "{le:?}");
    let ge = set(&solve("x*exp(-x^2)", -1.0, 0.0, "ge"));
    assert!(contains(&ge, 0.0), "{ge:?}");
}

#[test]
fn a_zero_stretch_ends_where_the_function_leaves_zero() {
    // The edge used to be the last sample point, 0.298828125.
    let le = set(&solve("max(0,x-0.3)", -1.0, 1.0, "le"));
    assert_eq!(le.0, vec![(-1.0, 0.3, true, true)], "{le:?}");
    let gt = set(&solve("max(0,x-0.3)", -1.0, 1.0, "gt"));
    assert_eq!(gt.0, vec![(0.3, 1.0, false, true)], "{gt:?}");
}

#[test]
fn an_endpoint_is_a_zero_only_within_the_rounding_allowance() {
    // sin(4*pi*x) is exactly zero at 3.75; pi's rounding leaves 1.8e-15.
    let ge = set(&solve("sin(4*pi*x)", -3.123, 3.75, "ge"));
    assert!(contains(&ge, 3.75), "{ge:?}");
    let gt = set(&solve("sin(4*pi*x)", -3.123, 3.75, "gt"));
    assert!(!contains(&gt, 3.75), "{gt:?}");
    // A root 3 floats beyond either end counts as that end's zero; 6 floats
    // beyond does not, because the value there is small but real. (The
    // spacing is that of the larger end, the same as these ends' own.)
    for (k, counted) in [(3, true), (6, false)] {
        let beyond_right = steps(3.75, k);
        let ge = set(&solve(&format!("x-{beyond_right:?}"), 0.0, 3.75, "ge"));
        assert_eq!(contains(&ge, 3.75), counted, "right, {k} floats: {ge:?}");
        let beyond_left = steps(0.75, -k);
        let le = set(&solve(&format!("x-{beyond_left:?}"), 0.75, 0.9, "le"));
        assert_eq!(contains(&le, 0.75), counted, "left, {k} floats: {le:?}");
    }
}

#[test]
fn a_crossing_on_a_sample_point_is_found_and_poles_stay_refused() {
    let le = set(&solve("sin(4*pi*x)", 0.2, 0.3, "le"));
    assert_eq!(le.0, vec![(0.25, 0.3, true, true)], "{le:?}");
    assert_eq!(solve("tan(x)", 1.0, 2.0, "le")["ok"], "false");
}

#[test]
fn complementary_relations_cover_the_window_exactly_once() {
    let cases = [
        ("sin(4*pi*x)", -3.123, 3.75),
        ("1e300*(x^2-4)", -2.0, 3.0),
        ("1e-300*(x^2-4)", 1.0, 2.0),
        ("x^3-x", -1.0, 1.0),
        ("max(0,x-0.3)", -1.0, 1.0),
        ("cos(x)", 0.0, std::f64::consts::FRAC_PI_2),
    ];
    for (f, lo, hi) in cases {
        let [le, lt, gt, ge] = ["le", "lt", "gt", "ge"].map(|r| set(&solve(f, lo, hi, r)));
        for k in 0..=200 {
            let x = if k == 200 {
                hi
            } else {
                lo + (hi - lo) * f64::from(k) / 200.0
            };
            assert_ne!(contains(&le, x), contains(&gt, x), "{f} at {x}: le/gt");
            assert_ne!(contains(&lt, x), contains(&ge, x), "{f} at {x}: lt/ge");
        }
    }
}

#[test]
fn an_underflowed_term_that_does_not_decide_the_zero_keeps_the_root() {
    // Multiplied: the zero is exact. Added: the true root is within rounding
    // of the integer, and the sign changes there. All found on f5507f0.
    let roots = [
        ("(x-30)*(1+exp(-x^2))", 29.0, 30.0),
        ("(x-30)*(1+exp(-x^2))", 30.0, 30.0),
        ("x-40+exp(-x^2)", 39.0, 40.0),
        ("x-40+exp(-x^2)", 40.0, 40.0),
        ("(x-3)/(1+exp(-1000*x))", 2.0, 3.0),
        ("ln(x/30)+exp(-x^2)", 29.0, 30.0),
        ("(x-800)*(2+exp(-x))", 790.0, 800.0),
        ("(x-800)*(2+exp(-x))", 800.0, 800.0),
        ("(x-5)*2^(-x^2)+(x-5)", 4.0, 5.0),
    ];
    for (f, x0, expected) in roots {
        assert_eq!(root_value(f, x0), expected, "{f} from {x0}");
    }
    let sets = [
        ("(x-30)*(1+exp(-x^2))", 28.0, 32.0, 30.0),
        ("(x-800)*(2+exp(-x))", 790.0, 810.0, 800.0),
        ("x-40+exp(-x^2)", 30.0, 50.0, 40.0),
    ];
    for (f, lo, hi, at) in sets {
        let le = set(&solve(f, lo, hi, "le"));
        assert_eq!(le.0, vec![(lo, at, true, true)], "{f} le: {le:?}");
        let gt = set(&solve(f, lo, hi, "gt"));
        assert_eq!(gt.0, vec![(at, hi, false, true)], "{f} gt: {gt:?}");
    }
    let le = set(&solve("(x-800)*(2+exp(-x))", 800.0, 810.0, "le"));
    assert_eq!(le, (vec![], vec![800.0]));
}

#[test]
fn zeros_of_powers_stay_where_they_are() {
    // x^2, x^3 and 1e-200*x^3 underflow next to 0; the zero stays at 0.
    let le = set(&solve("x^2", -1.0, 1.0, "le"));
    assert_eq!(le, (vec![], vec![0.0]));
    let gt = set(&solve("x^2", -1.0, 1.0, "gt"));
    assert_eq!(
        gt.0,
        vec![(-1.0, 0.0, true, false), (0.0, 1.0, false, true)],
        "{gt:?}"
    );
    for f in ["x^3", "1e-200*x^3"] {
        let le = set(&solve(f, -1.0, 1.0, "le"));
        assert_eq!(le.0, vec![(-1.0, 0.0, true, true)], "{f}: {le:?}");
        let gt = set(&solve(f, -1.0, 1.0, "gt"));
        assert_eq!(gt.0, vec![(0.0, 1.0, false, true)], "{f}: {gt:?}");
    }
}

#[test]
fn a_jump_closes_where_its_own_value_says() {
    // floor(x) - 1 is 0 on [1, 2) and 1 at 2: the set is [0.5, 2).
    let le = set(&solve("floor(x)-1", 0.5, 2.5, "le"));
    assert_eq!(le.0, vec![(0.5, 2.0, true, false)], "{le:?}");
    let gt = set(&solve("floor(x)-1", 0.5, 2.5, "gt"));
    assert_eq!(gt.0, vec![(2.0, 2.5, true, true)], "{gt:?}");
}

#[test]
fn an_end_next_to_a_pole_is_not_a_zero() {
    // The pole is 2 floats past 1; the function is about -2.25e15 at 1 and
    // negative on the whole window, so >= 0 holds nowhere.
    let ge = set(&solve("1/(x-1.0000000000000004)", 0.0, 1.0, "ge"));
    assert_eq!(ge, (vec![], vec![]));
    let lt = set(&solve("1/(x-1.0000000000000004)", 0.0, 1.0, "lt"));
    assert_eq!(lt.0, vec![(0.0, 1.0, true, true)], "{lt:?}");
}

#[test]
fn an_end_at_zero_uses_the_window_spacing() {
    // sin(8*pi*(x+0.375)) is exactly 0 at 0 (sin(3*pi)); the rounded pi
    // leaves 3.7e-16. On [-0.59375, 0] it is positive on (-0.125, 0).
    let gt = set(&solve("sin(8*pi*(x-(-0.375)))", -0.59375, 0.0, "gt"));
    assert!(!contains(&gt, 0.0), "{gt:?}");
    assert!(contains(&gt, -0.0625), "{gt:?}");
    let ge = set(&solve("sin(8*pi*(x-(-0.375)))", -0.59375, 0.0, "ge"));
    assert!(contains(&ge, 0.0), "{ge:?}");
}

#[test]
fn an_underflowed_product_is_not_a_root() {
    // -exp(-745) is the smallest negative number; times 1/(1+x^2) it rounds
    // to 0, but the function is negative everywhere.
    refused_with(&root("-1*exp(-745)*(1/(1+x^2))", -1.5), ROOT_UNDERFLOW);
    // exp(-x^2) is positive; times 1e-300 it rounds to 0 far from x0.
    refused_with(&root("1e-300*(exp(-x^2))", 2.0), ROOT_UNDERFLOW);
    // Its sign on the window rests on rounded-away values: no answer.
    refused_with(
        &solve("-1*exp(-745)*(1/(1+x^2))", -1.75, 2.25, "lt"),
        SIGN_UNDERFLOW,
    );
    // An exact factor of zero still makes a root, and so does a 0 that only
    // rounding made exact when the sign changes within Newton's tolerance.
    assert_eq!(root_value("1e-300*x*exp(-x^2)", 0.0), 0.0);
    assert!(root_value("1e-300*(x*exp(-x^2))", 0.3).abs() <= 1e-12);
}

#[test]
fn a_reciprocal_of_an_overflowed_denominator_is_not_a_root() {
    // These are positive for every finite x; the denominator overflows.
    refused_with(&root("1/(1+exp(-x))", -700.0), ROOT_UNDERFLOW);
    refused_with(&root("1/(1+exp(-x))", -900.0), ROOT_UNDERFLOW);
    refused_with(&root("1/(1+exp(x*x))", 28.0), ROOT_UNDERFLOW);
    // A real zero over a large denominator stays found.
    assert_eq!(root_value("(x-3)/(1+exp(x*x))", 2.9), 3.0);
}

#[test]
fn roots_of_powers_keep_their_true_boundaries() {
    // Each expected set is the exact one; 9.999999999999999e-11 is the
    // largest double whose square is at most 1e-20 (the double nearest
    // 1e-10 is slightly larger than 1e-10).
    let edge = 9.999_999_999_999_999e-11;
    let cases: [(&str, f64, f64, Set, Set); 7] = [
        (
            "x^3*(x-1)",
            -1.0,
            2.0,
            (vec![(0.0, 1.0, true, true)], vec![]),
            (
                vec![(-1.0, 0.0, true, false), (1.0, 2.0, false, true)],
                vec![],
            ),
        ),
        (
            "x^2-1e-20",
            -1.0,
            1.0,
            (vec![(-edge, edge, true, true)], vec![]),
            (
                vec![(-1.0, -edge, true, false), (edge, 1.0, false, true)],
                vec![],
            ),
        ),
        (
            "x^4",
            -1.0,
            1.0,
            (vec![], vec![0.0]),
            (
                vec![(-1.0, 0.0, true, false), (0.0, 1.0, false, true)],
                vec![],
            ),
        ),
        (
            "x^20",
            -1.0,
            1.0,
            (vec![], vec![0.0]),
            (
                vec![(-1.0, 0.0, true, false), (0.0, 1.0, false, true)],
                vec![],
            ),
        ),
        (
            "(x-0.5)^3",
            0.0,
            1.0,
            (vec![(0.0, 0.5, true, true)], vec![]),
            (vec![(0.5, 1.0, false, true)], vec![]),
        ),
        (
            "x*abs(x)",
            -1.0,
            1.0,
            (vec![(-1.0, 0.0, true, true)], vec![]),
            (vec![(0.0, 1.0, false, true)], vec![]),
        ),
        // ceil(x) - 1 is 0 at 1 and 1 just above: the set is [0.5, 1].
        (
            "ceil(x)-1",
            0.5,
            2.5,
            (vec![(0.5, 1.0, true, true)], vec![]),
            (vec![(1.0, 2.5, false, true)], vec![]),
        ),
    ];
    for (f, lo, hi, le, gt) in cases {
        assert_eq!(set(&solve(f, lo, hi, "le")), le, "{f} le");
        assert_eq!(set(&solve(f, lo, hi, "gt")), gt, "{f} gt");
    }
}

#[test]
fn a_touching_root_between_samples_is_kept() {
    // x^2*(x+1) <= 0 on [-2, 1] is [-2, -1] and the point 0; no sample is
    // 0, and the midpoint of (-1, 1) is that touching root.
    let le = set(&solve("x^2*(x+1)", -2.0, 1.0, "le"));
    assert_eq!(le, (vec![(-2.0, -1.0, true, true)], vec![0.0]));
    let gt = set(&solve("x^2*(x+1)", -2.0, 1.0, "gt"));
    assert_eq!(
        gt.0,
        vec![(-1.0, 0.0, false, false), (0.0, 1.0, false, true)],
        "{gt:?}"
    );
}

#[test]
fn a_narrow_range_between_samples_is_kept() {
    // (x - 0.7)^2 < 1e-8 between 0.6999 and 0.7001; the samples are 1/256
    // apart, so none falls inside. The offset reaches down to 1e-14.
    for (offset, half) in [("1e-8", 1e-4), ("1e-12", 1e-6), ("1e-14", 1e-7)] {
        for flip in [false, true] {
            let sign = if flip { "-1*" } else { "" };
            let f = format!("{sign}((x-0.7)^2-{offset})*(x+1)");
            for relation in ["lt", "le", "gt", "ge"] {
                let s = set(&solve(&f, -2.0, 2.0, relation));
                let closed = relation.ends_with('e');
                let inside = relation.starts_with('l') != flip;
                let cuts = if inside {
                    assert_eq!(s.0.len(), 2, "{f} {relation}: {s:?}");
                    assert_eq!(s.0[0], (-2.0, -1.0, true, closed), "{f} {relation}");
                    assert_eq!((s.0[1].2, s.0[1].3), (closed, closed), "{f} {relation}");
                    (s.0[1].0, s.0[1].1)
                } else {
                    assert_eq!(s.0.len(), 2, "{f} {relation}: {s:?}");
                    assert_eq!((s.0[0].0, s.0[0].2, s.0[0].3), (-1.0, closed, closed));
                    assert_eq!((s.0[1].1, s.0[1].2, s.0[1].3), (2.0, closed, true));
                    (s.0[0].1, s.0[1].0)
                };
                assert!((cuts.0 - (0.7 - half)).abs() < 1e-14, "{f}: {cuts:?}");
                assert!((cuts.1 - (0.7 + half)).abs() < 1e-14, "{f}: {cuts:?}");
                assert!(s.1.is_empty(), "{f} {relation}: {s:?}");
            }
        }
    }
}

#[test]
fn a_touching_root_at_a_typed_decimal_is_kept() {
    for z in [
        "0.7",
        "0.1",
        "1.625",
        "0.0078125",
        "0.123456",
        "1.23456789012",
    ] {
        let x: f64 = z.parse().unwrap();
        for power in ["2", "4"] {
            let f = format!("(x-{z})^{power}*(x+1)");
            for (lo, hi) in [(-2.0, 2.0), (-2.25, 3.75)] {
                let le = set(&solve(&f, lo, hi, "le"));
                assert_eq!(le, (vec![(lo, -1.0, true, true)], vec![x]), "{f}");
                let gt = set(&solve(&f, lo, hi, "gt"));
                assert_eq!(
                    gt,
                    (vec![(-1.0, x, false, false), (x, hi, false, true)], vec![]),
                    "{f}"
                );
                let lt = set(&solve(&f, lo, hi, "lt"));
                assert_eq!(lt, (vec![(lo, -1.0, true, false)], vec![]), "{f}");
                let ge = set(&solve(&f, lo, hi, "ge"));
                assert_eq!(ge, (vec![(-1.0, hi, true, true)], vec![]), "{f}");
            }
        }
    }
}

#[test]
fn a_small_positive_minimum_or_rounding_noise_is_not_a_zero() {
    for f in [
        "((x-0.7)^2+1e-8)*(x+1)",
        "((x-0.7)^2+1e-14)*(x+1)",
        "((x-0.7)^2+1e-300)*(x+1)",
        // Positive, but it rounds to 0 on a stretch around 0.7.
        "((1+(x-0.7)^2+1e-17)-1)*(x+1)",
        "(sqrt(1+(x-0.7)^2+1e-17)-1)*(x+1)",
        "(1-cos(x-0.7)+1e-18)*(x+1)",
        // The minimum underflows to 0.
        "((x-0.7)^2+1e-200*1e-200)*(x+1)",
        // Expanded form of (x-0.7)^2: values near 0.7 are rounding noise
        // of both signs, so no range may appear there.
        "(x^2-1.4*x+0.49)*(x+1)",
    ] {
        let lt = set(&solve(f, -2.0, 2.0, "lt"));
        assert_eq!(lt, (vec![(-2.0, -1.0, true, false)], vec![]), "{f}");
        let le = set(&solve(f, -2.0, 2.0, "le"));
        assert_eq!(le, (vec![(-2.0, -1.0, true, true)], vec![]), "{f}");
    }
}

#[test]
fn a_dip_halfway_between_samples_has_its_mirror() {
    // On [-2, 2] the samples are 1/256 apart. A dip halfway between two of
    // them gives equal samples: in the last step, the first one and inside.
    for centre in [1.998046875, 0.7010498046875, 0.001953125, 1.330078125] {
        for sign in ["", "-1*"] {
            for relation in ["lt", "le", "gt", "ge"] {
                let ask = |x: &str| {
                    let f = format!("{sign}(({x}-{centre})^2-1e-8)");
                    set(&solve(&f, -2.0, 2.0, relation))
                };
                let (right, left) = (ask("x"), ask("(-x)"));
                let mut mirrored: Vec<_> = left.0.iter().map(|i| (-i.1, -i.0, i.3, i.2)).collect();
                mirrored.reverse();
                assert_eq!(right.0, mirrored, "{sign} {centre} {relation}");
                let inside = relation.starts_with('l') == sign.is_empty();
                assert_eq!(right.0.len(), if inside { 1 } else { 2 }, "{right:?}");
                assert_eq!(contains(&right, centre), inside, "{centre} {relation}");
                assert!(right.1.is_empty() && left.1.is_empty());
            }
        }
    }
}

#[test]
fn a_narrow_range_beside_an_undefined_stretch_is_refused() {
    const UNDEFINED: &str = "The result is outside the finite real domain.";
    // (x-0.7)^2 - 1e-8 <= 0 is [0.6999, 0.7001]; no sample lies inside it.
    let le = set(&solve("(x-0.7)^2-1e-8", -2.0, 2.0, "le"));
    assert_eq!(le.0.len(), 1, "{le:?}");
    let (lo, hi, lc, hc) = le.0[0];
    assert!(
        (lo - 0.6999).abs() <= 1e-12 && (hi - 0.7001).abs() <= 1e-12 && lc && hc,
        "{le:?}"
    );
    // Each added term is 0 where it is defined, but undefined on a short
    // stretch inside the window (sqrt of a negative): no set can be given.
    for gap in ["0.7015", "0.7002", "0.70020001"] {
        let f = format!("(x-0.7)^2-1e-8+0*sqrt(abs(x-{gap})-0.0001)");
        for relation in ["lt", "le", "gt", "ge"] {
            refused_with(&solve(&f, -2.0, 2.0, relation), UNDEFINED);
        }
    }
}

#[test]
fn a_root_on_a_sample_does_not_hide_the_next_root() {
    // 0.5 is a sample on [-2, 2]; the second root, 0.501 or 0.499, lies in
    // the same step. Expected sets are exact; ends are the literals' values.
    let cases: [(&str, f64, f64); 2] = [
        ("(x-0.5)*(x-0.501)", 0.5, 0.501),
        ("(x-0.499)*(x-0.5)", 0.499, 0.5),
    ];
    for (f, r1, r2) in cases {
        let neg = vec![(r1, r2, true, true)];
        assert_eq!(set(&solve(f, -2.0, 2.0, "le")), (neg, vec![]), "{f} le");
        let lt = vec![(r1, r2, false, false)];
        assert_eq!(set(&solve(f, -2.0, 2.0, "lt")), (lt, vec![]), "{f} lt");
        let gt = vec![(-2.0, r1, true, false), (r2, 2.0, false, true)];
        assert_eq!(set(&solve(f, -2.0, 2.0, "gt")), (gt, vec![]), "{f} gt");
        let ge = vec![(-2.0, r1, true, true), (r2, 2.0, true, true)];
        assert_eq!(set(&solve(f, -2.0, 2.0, "ge")), (ge, vec![]), "{f} ge");
        // The same with the sign reversed swaps the relations.
        let g = format!("-1*{f}");
        assert_eq!(
            set(&solve(&g, -2.0, 2.0, "ge")),
            set(&solve(f, -2.0, 2.0, "le")),
            "{g}"
        );
    }
    // Rounding noise beside an exact zero of an expanded square adds no
    // range: x^2-x+0.25 is never negative.
    assert_eq!(set(&solve("x^2-x+0.25", -2.0, 2.0, "lt")), (vec![], vec![]));
}

#[test]
fn every_dip_is_searched_past_128() {
    // sin(pi*x)^2 - 1e-9 < 0 holds within 1.0066e-5 of each integer
    // (asin(sqrt(1e-9))/pi). With 129 and 130 integers in the window, and the
    // window shifted so no integer is a sample, every range is found.
    let half = 1.006_584_242_e-5;
    for (lo, hi, n) in [
        (0.4871, 129.4871, 129),
        (0.4871, 130.4871, 130),
        (0.1234, 127.1234, 127),
    ] {
        let out = solve("sin(pi*x)^2-1e-9", lo, hi, "lt");
        assert!(out["result"].get("incomplete").is_none(), "{out}");
        assert_eq!(out["result"]["coverage"], "sampledSignChangesInWindow");
        let s = set(&out);
        assert_eq!(s.0.len(), n, "[{lo}, {hi}]");
        for (k, &(a, b, lc, hc)) in s.0.iter().enumerate() {
            let centre = (k + 1) as f64;
            assert!(
                (a - (centre - half)).abs() < 1e-9
                    && (b - (centre + half)).abs() < 1e-9
                    && !lc
                    && !hc
            );
        }
    }
}

#[test]
fn narrow_ranges_down_to_1e_minus_10_wide_are_found() {
    // ((x-c)^2 - e)*(x+1) < 0 holds on (-inf, -1) and (c - sqrt(e), c + sqrt(e)).
    // Neither narrow range contains a sample on [-2, 2].
    for (c, e, half) in [
        (0.7, 1e-20, 1e-10),
        (1.3, 1e-16, 1e-8),
        (-0.45, 1e-18, 1e-9),
    ] {
        let f = format!("((x-({c:?}))^2-{e:?})*(x+1)");
        let lt = set(&solve(&f, -2.0, 2.0, "lt"));
        assert_eq!(lt.0.len(), 2, "{f}: {lt:?}");
        assert_eq!(lt.0[0], (-2.0, -1.0, true, false), "{f}");
        let (a, b, ac, bc) = lt.0[1];
        assert!(!ac && !bc, "{f}");
        assert!(
            (a - (c - half)).abs() <= 1e-15 && (b - (c + half)).abs() <= 1e-15,
            "{f}: {a} {b}"
        );
        // The reversed sign gives the same set for > as for <.
        let g = format!("-1*{f}");
        assert_eq!(set(&solve(&g, -2.0, 2.0, "gt")), lt, "{g}");
        // <= closes the ends; >= holds exactly outside.
        let le = set(&solve(&f, -2.0, 2.0, "le"));
        assert_eq!(le.0[1], (a, b, true, true), "{f}");
        let ge = set(&solve(&f, -2.0, 2.0, "ge"));
        assert_eq!(
            ge.0,
            vec![(-1.0, a, true, true), (b, 2.0, true, true)],
            "{f}"
        );
    }
}

#[test]
fn a_narrow_range_in_the_first_or_last_step_is_found() {
    // (x-c)^2 - 1e-8 < 0 is (c - 1e-4, c + 1e-4); c lies a quarter step inside
    // the left end or 0.3 step inside the right end, so the end itself is the
    // lowest sample. The mirrored function on the mirrored window agrees.
    for (lo, hi) in [(-2.0_f64, 2.0_f64), (0.0, 1.0), (-3.0, 1.0)] {
        let h = (hi - lo) / 1024.0;
        for c in [lo + 0.25 * h, hi - 0.3 * h] {
            let f = format!("(x-({c:?}))^2-1e-8");
            let s = set(&solve(&f, lo, hi, "lt"));
            assert_eq!(s.0.len(), 1, "{f} on [{lo}, {hi}]: {s:?}");
            let (a, b, ac, bc) = s.0[0];
            assert!(
                !ac && !bc && (a - (c - 1e-4)).abs() < 1e-15 && (b - (c + 1e-4)).abs() < 1e-15,
                "{f}: {s:?}"
            );
            let g = format!("(-x-({c:?}))^2-1e-8");
            let m = set(&solve(&g, -hi, -lo, "lt"));
            assert_eq!(m.0, vec![(-b, -a, false, false)], "{g}");
        }
    }
}

#[test]
fn a_root_at_a_short_number_does_not_hide_a_close_neighbour() {
    // Two roots 1e-3 to 1e-8 apart. The first is exactly 0.5 (a sample on
    // [-2, 2]), 1.5 (a short number in a dip on [-2.5, 1.7]) or 0 (where the
    // values next to it underflow). The set between them is only g^2/4 deep,
    // far below 1e-7 of the samples. Both signs, all four relations; the ends
    // are the literals' values.
    let pairs: [(f64, f64, f64, f64); 9] = [
        (0.5, 0.501, -2.0, 2.0),
        (0.5, 0.500001, -2.0, 2.0),
        (0.5, 0.50000001, -2.0, 2.0),
        (1.5, 1.501, -2.5, 1.7),
        (1.5, 1.500001, -2.5, 1.7),
        (1.5, 1.50000001, -2.5, 1.7),
        (0.0, 0.001, -2.5, 1.7),
        (0.0, 0.000001, -2.5, 1.7),
        (0.0, 0.00000001, -2.5, 1.7),
    ];
    for (r1, r2, lo, hi) in pairs {
        {
            for (sign, inner) in [("", "le"), ("-1*", "ge")] {
                let f = format!("{sign}(x-({r1:?}))*(x-({r2:?}))");
                let outer = if inner == "le" { "gt" } else { "lt" };
                let strict = if inner == "le" { "lt" } else { "gt" };
                let wide = if inner == "le" { "ge" } else { "le" };
                let inside = |closed| (vec![(r1, r2, closed, closed)], vec![]);
                let outside =
                    |closed| (vec![(lo, r1, true, closed), (r2, hi, closed, true)], vec![]);
                assert_eq!(set(&solve(&f, lo, hi, inner)), inside(true), "{f} {inner}");
                assert_eq!(
                    set(&solve(&f, lo, hi, strict)),
                    inside(false),
                    "{f} {strict}"
                );
                assert_eq!(
                    set(&solve(&f, lo, hi, outer)),
                    outside(false),
                    "{f} {outer}"
                );
                assert_eq!(set(&solve(&f, lo, hi, wide)), outside(true), "{f} {wide}");
            }
        }
    }
    // A real touching root stays a single point.
    let s = set(&solve("x^2*(x+1)", -0.5, 0.5, "le"));
    assert_eq!(s, (vec![], vec![0.0]), "x^2*(x+1)");
}

/// The exact solution set of sign * (x - r1) * ... * (x - rn) `relation` 0 on
/// [lo, hi] for distinct simple roots inside the window: the stretches
/// between roots whose sign satisfies the relation, closed at the roots for
/// <= and >=, always closed at the window ends.
fn product_set(roots: &[f64], lo: f64, hi: f64, sign: f64, relation: &str) -> Set {
    let mut ends = vec![lo];
    ends.extend_from_slice(roots);
    ends.push(hi);
    let closed = relation.ends_with('e');
    let below = relation.starts_with('l');
    let mut intervals: Vec<(f64, f64, bool, bool)> = Vec::new();
    for (k, w) in ends.windows(2).enumerate() {
        let after = roots.len() - k;
        let value_sign = if after.is_multiple_of(2) { sign } else { -sign };
        if (value_sign < 0.0) == below {
            intervals.push((w[0], w[1], k == 0 || closed, k == roots.len() || closed));
        }
    }
    (intervals, vec![])
}

#[test]
fn three_or_four_close_roots_are_all_found() {
    // Three roots in one step or in neighbouring steps, a pair close to a
    // root at a short number, and four roots in one dip (two narrow ranges).
    // Both signs, all four relations, exact ends.
    let cases: [(&[f64], f64, f64); 5] = [
        (&[-1.0, -0.999, -0.997], -2.0, 2.0),
        (&[-1.6, -1.599, -1.594], -2.0, 2.0),
        (&[-1.3, -1.299, -1.294], -2.5, 1.7),
        (&[0.3, 0.30000001, 0.30000002], -2.0, 2.0),
        (&[0.8, 0.8000001, 0.8000002, 0.8000005], 0.0, 1.0),
    ];
    for (roots, lo, hi) in cases {
        let product: Vec<String> = roots.iter().map(|r| format!("(x-({r:?}))")).collect();
        for (prefix, sign) in [("", 1.0), ("-1*", -1.0)] {
            let f = format!("{prefix}{}", product.join("*"));
            for relation in ["le", "lt", "ge", "gt"] {
                let want = product_set(roots, lo, hi, sign, relation);
                assert_eq!(
                    set(&solve(&f, lo, hi, relation)),
                    want,
                    "{f} {relation} on [{lo}, {hi}]"
                );
            }
        }
    }
    // A difference that rounds to exactly 0 beside a touching root is not a
    // root: exp(x)-1-x is 0 at 0 only.
    assert_eq!(
        set(&solve("exp(x)-1-x", -2.0, 1.0, "le")),
        (vec![], vec![0.0])
    );
}

#[test]
fn rounding_noise_beside_an_expanded_multiple_root_is_not_a_range() {
    // (x-9.29)^3 and (x+1.77)^4 typed out: near the root the computed values
    // are rounding noise. The answer may miss the root by rounding, but it
    // must not hold slivers that the function cannot have.
    let cube = "1*x^3-27.87*x^2+258.9123*x-801.765089";
    for relation in ["ge", "gt", "le", "lt"] {
        let s = set(&solve(cube, 0.0, 10.0, relation));
        assert!(s.0.len() + s.1.len() <= 1, "{cube} {relation}: {s:?}");
    }
    let quartic = "1*x^4+7.08*x^3+18.7974*x^2+22.180932*x+9.81506241";
    for relation in ["le", "lt"] {
        let s = set(&solve(quartic, -2.5, 1.7, relation));
        assert!(s.0.is_empty(), "{quartic} {relation}: {s:?}");
    }
    // Near 0, sin(50/x) changes sign faster than the samples. Every end of
    // the answer must still be a root, wherever the search stops.
    for (lo, hi) in [(-2.0, 1.0), (0.01, 1.0)] {
        for relation in ["le", "lt", "ge", "gt"] {
            let (intervals, points) = set(&solve("sin(50/x)", lo, hi, relation));
            let ends = intervals.iter().flat_map(|i| [i.0, i.1]).chain(points);
            for x in ends.filter(|&x| x != lo && x != hi) {
                assert!(
                    (50.0 / x).sin().abs() < 1e-6,
                    "sin(50/x) {relation} on [{lo}, {hi}]: end {x}"
                );
            }
        }
    }
}

#[test]
fn a_root_at_zero_is_cut_at_zero_and_zero_plateaus_follow_the_relation() {
    // Near a sampled 0 the values of x*(x-1e-6) underflow to 0 out to
    // 2.5e-318; the cut belongs at 0 itself. Both signs, all relations, a
    // triple root at 0, and a root at 0 behind a tiny factor.
    let cases: [(&str, f64, f64, f64); 5] = [
        ("x*(x-1e-6)", 0.0, 1e-6, 1.0),
        ("x*(x+1e-6)", -1e-6, 0.0, 1.0),
        ("-1*x*(x-1e-6)", 0.0, 1e-6, -1.0),
        ("x^3*(x-1e-6)", 0.0, 1e-6, 1.0),
        ("1e-200*x*(x-1e-6)", 0.0, 1e-6, 1.0),
    ];
    for (f, r1, r2, sign) in cases {
        for (lo, hi) in [(-2.0, 2.0), (-3.0, 3.0)] {
            for relation in ["le", "lt", "ge", "gt"] {
                let want = product_set(&[r1, r2], lo, hi, sign, relation);
                assert_eq!(
                    set(&solve(f, lo, hi, relation)),
                    want,
                    "{f} {relation} on [{lo}, {hi}]"
                );
            }
        }
    }
    // A stretch that is exactly 0 is in the answer for <= and >=, out of it
    // for < and >; a true stretch with a subnormal edge keeps its edge.
    let plateau = "max(0,x-0.25)";
    assert_eq!(
        set(&solve(plateau, -2.0, 2.0, "le")),
        (vec![(-2.0, 0.25, true, true)], vec![])
    );
    assert_eq!(set(&solve(plateau, -2.0, 2.0, "lt")), (vec![], vec![]));
    assert_eq!(
        set(&solve(plateau, -2.0, 2.0, "ge")),
        (vec![(-2.0, 2.0, true, true)], vec![])
    );
    assert_eq!(
        set(&solve(plateau, -2.0, 2.0, "gt")),
        (vec![(0.25, 2.0, false, true)], vec![])
    );
    assert_eq!(set(&solve("0*x", -2.0, 2.0, "lt")), (vec![], vec![]));
    assert_eq!(
        set(&solve("0*x", -2.0, 2.0, "le")),
        (vec![(-2.0, 2.0, true, true)], vec![])
    );
    let edge = set(&solve("max(0,x-1e-310)", -1.0, 1.0, "le"));
    assert_eq!(edge, (vec![(-1.0, 1e-310, true, true)], vec![]));
}

#[test]
fn a_walk_step_on_a_point_outside_the_domain_says_incomplete() {
    // The close-root walk can land exactly on -0.6, where sin(50/(x+0.6)) is
    // not defined, though no sample does. The reply keeps what was found,
    // with every end a root, and says the search is incomplete.
    let f = "sin(50/(x-(-0.6)))";
    let out = solve(f, -2.56, 1.36, "lt");
    assert_eq!(out["ok"], "true", "{out}");
    assert_eq!(out["result"]["incomplete"], true, "{out}");
    let (intervals, points) = set(&out);
    let ends = intervals.iter().flat_map(|i| [i.0, i.1]).chain(points);
    for x in ends.filter(|&x| x != -2.56 && x != 1.36) {
        assert!((50.0 / (x + 0.6)).sin().abs() < 1e-6, "{f}: end {x}");
    }
}

#[test]
fn a_root_at_zero_hidden_by_underflow_is_cut_at_zero() {
    // Next to 0 these products round to 0 (to 1e-309, or to 1e-111 behind a
    // factor 1e-200), so a bisection used to stop short of 0 itself.
    let simple: [(&str, &[f64], f64, f64, &str); 4] = [
        (
            "x*(x-(1e-09))*(x-(2e-06))",
            &[0.0, 1e-9, 2e-6],
            -7.0,
            5.0,
            "lt",
        ),
        (
            "1e-200*x*(x-(-2e-05))*(x-(2e-09))",
            &[-2e-5, 0.0, 2e-9],
            -2.5,
            1.7,
            "ge",
        ),
        (
            "x*(x-(2e-06))*(x-(0.01))",
            &[0.0, 2e-6, 0.01],
            -2.5,
            1.7,
            "gt",
        ),
        (
            "-1*1e-200*x*(x-(0.0002))*(x-(0.01))",
            &[0.0, 2e-4, 0.01],
            -2.5,
            1.7,
            "lt",
        ),
    ];
    for (f, roots, lo, hi, first) in simple {
        let sign = if f.starts_with('-') { -1.0 } else { 1.0 };
        for relation in [first, "le", "lt", "ge", "gt"] {
            let want = product_set(roots, lo, hi, sign, relation);
            assert_eq!(set(&solve(f, lo, hi, relation)), want, "{f} {relation}");
        }
    }
    // A double root at the sample 0 behind 1e-200, with a pair of roots
    // beside it: below 0 only between the pair.
    let f = "1e-200*x^2*(x-(0.0001))*(x-(0.002))";
    assert_eq!(
        set(&solve(f, -3.0, 3.0, "lt")),
        (vec![(1e-4, 2e-3, false, false)], vec![])
    );
}

#[test]
fn one_root_found_twice_is_one_cut() {
    // Two searches can stop one number apart on the same root; that gave
    // pieces one spacing wide (sin(1600*x) on [-2, 1]). A jump keeps both of
    // its cuts: mod(x, 0.3) is 0 at 0.3 and just below it is not.
    for relation in ["le", "lt", "ge", "gt"] {
        let (intervals, _) = set(&solve("sin(1600*x)", -2.0, 1.0, relation));
        for (lo, hi, _, _) in intervals {
            assert!(
                hi - lo > 1e-12,
                "sin(1600*x) {relation}: piece [{lo}, {hi}]"
            );
        }
    }
    assert_eq!(
        set(&solve("mod(x,0.3)", 0.1, 1.7, "le")),
        (vec![], vec![0.3, 0.6, 1.2])
    );
    let ceil = set(&solve("ceil(x)-1", 0.1, 1.7, "le"));
    assert_eq!(ceil, (vec![(0.1, 1.0, true, true)], vec![]));
}

#[test]
fn two_roots_eight_numbers_apart_where_the_spacing_halves_stay_two() {
    // -1 and the eighth number above it: 8 numbers apart, though only 4 of
    // the spacings just above 1 in size.
    let q = (0..8).fold(-1.0_f64, |x, _| f64::from_bits(x.to_bits() - 1));
    let expr = format!("(x-(-1.0))*(x-({q:?}))");
    assert_eq!(
        set(&solve(&expr, -2.0, 2.0, "lt")).0,
        vec![(-1.0, q, false, false)]
    );
    let expr = format!("(x-(-0.5))*(x-({:?}))", q / 2.0);
    assert_eq!(set(&solve(&expr, -2.0, 2.0, "ge")).0.len(), 2);
}

#[test]
fn a_function_faster_than_the_samples_says_incomplete() {
    let incomplete = |e: &str, lo: f64, hi: f64, r: &str| {
        let out = solve(e, lo, hi, r);
        assert_eq!(out["ok"], "true", "{e}: {out}");
        out["result"]["incomplete"] == true
    };
    // A half period is 0.45 of a sample step: 400 of 1,134 ranges found.
    let out = solve("cos(2374*x)", -2.0, 1.0, "le");
    assert_eq!(out["result"]["incomplete"], true);
    assert_eq!(
        out["result"]["coverage"],
        "sampledSignChangesInWindowTooFastForSamples"
    );
    // A narrow range between two poles that falls between samples.
    assert!(incomplete("1/((x-0.7)^2-1e-9)", 0.0, 2.0, "lt"));
    // Endless ranges next to a pole.
    assert!(incomplete("sin(50/x)", -2.0, 1.0, "gt"));
    // Followed by the samples: no mark.
    for r in ["lt", "le", "gt", "ge"] {
        assert!(!incomplete("sin(300*x)", -2.0, 1.0, r), "sin(300*x) {r}");
        assert!(!incomplete("(x-0.7)*(x-0.7000001)*(x+1)", -2.0, 2.0, r));
        assert!(!incomplete("max(0,abs(x-0.7)-0.0001)", 0.1, 1.7, r));
        assert!(!incomplete("x^2-x+0.25", -2.0, 2.0, r));
    }
}

#[test]
fn a_stretch_that_may_come_from_rounding_is_listed_and_kept() {
    let edges = |e: &str, lo: f64, hi: f64, r: &str| {
        let out = solve(e, lo, hi, r);
        assert_eq!(out["ok"], "true", "{e}: {out}");
        out["result"]["uncertainEdges"]
            .as_array()
            .map_or(0, Vec::len)
    };
    // An expanded square: the touching point 0.5 becomes a stretch about
    // 1e-8 wide of rounding noise. It is listed; the answer is not changed.
    assert_eq!(edges("x^2-x+0.25", -2.0, 2.0, "le"), 1);
    let plain = solve("x^2-x+0.25", -2.0, 2.0, "le");
    assert_eq!(plain["result"]["intervals"].as_array().unwrap().len(), 1);
    // cos(x)-1 is 0 by rounding for |x| below about 1e-8.
    assert_eq!(edges("cos(x)-1", -2.0, 2.0, "lt"), 1);
    // Real narrow ranges and close roots are not listed.
    for r in ["lt", "le", "gt", "ge"] {
        assert_eq!(edges("((x-0.7)^2-1e-20)*(x+1)", -2.0, 2.0, r), 0);
        assert_eq!(edges("(x-0.7)*(x-0.7000001)*(x+1)", -2.0, 2.0, r), 0);
        assert_eq!(edges("(x-0.5)^2", -2.0, 2.0, r), 0);
        assert_eq!(edges("sin(100*x)^2-1e-24", -2.0, 1.0, r), 0);
    }
}

#[test]
fn both_touching_factors_inside_a_single_sample_step_are_preserved() {
    for f in [
        "(x-1.75)*(x-1.75)*(x-1.7501)*(x-1.7501)",
        "(x-1.75)^2*(1.7501-x)^2",
        "(x+(-1.75))^2*(1.7501+(-x))^2",
    ] {
        assert_eq!(
            set(&solve(f, 0.0, 5.0, "le")),
            (vec![], vec![1.75, 1.7501]),
            "{f}"
        );
        assert_eq!(
            set(&solve(f, 0.0, 5.0, "gt")),
            (
                vec![
                    (0.0, 1.75, true, false),
                    (1.75, 1.7501, false, false),
                    (1.7501, 5.0, false, true)
                ],
                vec![]
            ),
            "{f}"
        );
        assert_eq!(
            set(&solve(f, 0.0, 5.0, "ge")),
            (vec![(0.0, 5.0, true, true)], vec![]),
            "{f}"
        );
        assert_eq!(set(&solve(f, 0.0, 5.0, "lt")), (vec![], vec![]), "{f}");
    }
    let mixed = "-1*(x+1.48)^2*(x+1.4799)";
    assert_eq!(
        set(&solve(mixed, -2.0, 2.0, "le")),
        (vec![(-1.4799, 2.0, true, true)], vec![-1.48])
    );
    // Roots of factors that only appear below an addition need not solve the full expression.
    let shifted = "(x-1.75)^2*(1.7501-x)^2 + 1e-10";
    assert_eq!(set(&solve(shifted, 0.0, 5.0, "le")), (vec![], vec![]));
}
