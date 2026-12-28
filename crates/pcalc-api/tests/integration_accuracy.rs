//! Independent antiderivatives for thin peaks, flat baselines, reversed
//! limits and values close to a subtraction. Every status matters.
use pcalc_api::call;
use serde_json::{json, Value};

fn result(op: &str, req: Value) -> Value {
    let out: Value = serde_json::from_str(&call(op, &req.to_string())).unwrap();
    assert_eq!(out["ok"], "true", "{out}");
    out["result"].clone()
}

fn check(expression: &str, a: f64, b: f64, answer: f64) {
    let r = result(
        "calc.calculus",
        json!({
            "action":"integral", "expression":expression, "a":a, "b":b, "angleUnit":"rad"
        }),
    );
    assert_eq!(r["convergence"], "converged", "{expression}: {r}");
    assert_eq!(r["status"], "converged");
    assert!(r["evaluations"].as_u64().unwrap() <= 16_384);
    let delta = (r["value"].as_f64().unwrap() - answer).abs();
    assert!(
        delta <= 1e-10 * (1.0 + answer.abs()),
        "{expression}, expected {answer}: {r}"
    );
}

fn open_interval(expression: &str, a: f64, b: f64) -> Value {
    let req = json!({"action":"improperIntegral","a":a,"b":b,
        "expression":expression,"tolerance":1e-12,"angleUnit":"rad"});
    serde_json::from_str(&call("calc.calculus", &req.to_string())).unwrap()
}

#[test]
fn improper_endpoints_keep_their_distance_after_translation_and_reflection() {
    use std::f64::consts::PI;
    for (expr, lo, hi, expected) in [
        ("1/sqrt(x)", 0., 1., 2.),
        ("1/sqrt(1-x)", 0., 1., 2.),
        ("1/sqrt(x-1)", 1., 2., 2.),
        ("1/sqrt(2-x)", 1., 2., 2.),
        ("ln(1-x)", 0., 1., -1.),
        ("(1-x)^(-0.9)", 0., 1., 10.),
        ("1/sqrt(1000001-x)", 1e6, 1e6 + 1., 2.),
        ("1/sqrt(x-1000000)", 1e6, 1e6 + 1., 2.),
        ("1/sqrt(x+1000000)", -1e6, -1e6 + 9., 6.),
        ("1/sqrt(x*(1-x))", 0., 1., PI),
        ("1/sqrt((x-2)*(6-x))", 2., 6., PI),
        ("1/sqrt(1-x^2)", -1., 1., PI),
        ("1/sqrt(1-x*x)", -1., 1., PI),
        ("1/sqrt(25-x²)", -5., 5., PI),
        ("1/sqrt(x^2-1)", 1., 2., (2.0 + 3.0_f64.sqrt()).ln()),
        ("1/sqrt(2*x-6)", 3., 5., 2.),
        ("1/sqrt(1-x^2)", 0., 1., PI / 2.),
        ("(x-1)^(-0.25)", 1., 17., 32. / 3.),
    ] {
        for (a, b, v) in [(lo, hi, expected), (hi, lo, -expected)] {
            let out = open_interval(expr, a, b);
            let r = &out["result"];
            assert_eq!(out["ok"], "true", "{expr} {a} {b}: {out}");
            assert_eq!(r["method"], "tanhSinh");
            assert_eq!(r["convergence"], "converged");
            assert!(r["rigorousBound"].is_null());
            assert!(
                (r["value"].as_f64().unwrap() - v).abs() < 4e-12 * (1. + v.abs()),
                "{expr}: {r}"
            );
            assert!((1..=16_384).contains(&r["evaluations"].as_u64().unwrap()));
        }
    }
}

#[test]
fn improper_interior_poles_cannot_pass_by_scaling_the_numerator() {
    for expr in [
        "1e-20/(x-0.25)",
        "1e-20/(3*x-1)",
        "1e-20/(x^2-0.17)",
        "1e-20/(x-0.125)^2",
        "1e-20/(x*(1-x))",
        "1e-20/(1-x)",
        "1e-20/(x-0.123456789)",
        "1e-20*tan(3*x)",
        "1e-20/cos(3*x)",
        "1e-20/(sin(5*x)-0.1)",
        "1e-20/(exp(x)-2)",
        "1e-20/(1-x^2)",
        "1/(1-x)",
        "1/(1-x)^2",
        "1e-20/(1-x)^1.001",
        "1e-20/sqrt((x-0.4)^2)",
        "1e-20/(x-0.375)+x",
        "x+1e-200/(1-x)",
        "x+1e-200*(1/(1-x*x))",
        "1e-20/(x^3+x-0.33)^2",
        "1e-20/(x^3-0.1)",
        "1e-20/cos(pi*x/2)",
    ] {
        for (a, b) in [(0., 1.), (1., 0.)] {
            let out = open_interval(expr, a, b);
            assert_eq!(out["error"]["code"], "domain_error", "{expr}: {out}");
        }
    }
}

#[test]
fn improper_endpoint_hints_do_not_override_other_failures() {
    for (expr, a, b, field) in [
        ("1/sqrt(x)", 0., 1., Some("a")),
        ("1/sqrt(x)", 1., 0., Some("b")),
        ("ln(1-x)", 0., 1., Some("b")),
        ("1/sqrt(x*(1-x))", 0., 1., Some("a")),
        ("1/x", 0., 1., None),
        ("sqrt(x)", -1., 1., None),
        ("1/sqrt(x)+1/(x-0.25)", 0., 1., None),
    ] {
        let req = json!({"action":"integral", "expression":expr, "a":a,"b":b});
        let out: Value = serde_json::from_str(&call("calc.calculus", &req.to_string())).unwrap();
        assert_eq!(out["error"]["code"], "domain_error", "{expr}: {out}");
        assert_eq!(out["error"]["field"].as_str(), field, "{expr}: {out}");
    }
}

#[test]
fn open_nodes_on_a_tiny_interval_do_not_collapse_onto_either_end() {
    for expr in ["1e60/sqrt(x)", "1e60/sqrt(1e-120-x)"] {
        let out = open_interval(expr, 0., 1e-120);
        assert_eq!(out["ok"], "true", "{expr}: {out}");
        assert!((out["result"]["value"].as_f64().unwrap() - 2.0).abs() < 1e-11);
    }
}

#[test]
fn improper_finite_interior_features_must_be_resolved_or_refused() {
    // The exact area of the Gaussian is sqrt(pi) to well beyond binary64.
    for (expr, answer) in [
        (
            "1+exp(-((x-0.33)/1e-6)^2)/1e-6",
            1. + std::f64::consts::PI.sqrt(),
        ),
        (
            "1+1e-6/((x-0.33)^2+1e-12)",
            1. + 330000.0_f64.atan() + 670000.0_f64.atan(),
        ),
    ] {
        let out = open_interval(expr, 0., 1.);
        if out["ok"] == "true" {
            assert!(
                (out["result"]["value"].as_f64().unwrap() - answer).abs() < 4e-10,
                "{expr}: {out}"
            );
        } else {
            assert_eq!(out["error"]["code"], "domain_error", "{out}");
        }
    }
}

#[test]
fn dense_repeats_report_their_range_without_changing_trace_or_table() {
    let f = json!([{"id":"f1","expression":"3-2*sin(1024*pi*x)"}]);
    let mut view = json!({"xMin":0,"xMax":1,"yMin":0,"yMax":6});
    let mut request = view.clone();
    request["functions"] = f.clone();
    request["pixelWidth"] = json!(256);
    let wide = result("graph.sample", request.clone());
    let expected = json!({"domain":[0.,1.],"range":[1.,5.],"period":1./512.});
    assert_eq!(wide["curves"][0]["wave"], expected);
    let x = 1. / 2048.;
    let trace = result("graph.trace", json!({"functions":f, "x":x}));
    assert_eq!(trace["values"][0]["y"], 1.);
    let r = result(
        "graph.explore",
        json!({"window":view,"functions":f,"xs":[x]}),
    );
    assert_eq!(r["curves"][0]["wave"], expected);
    assert_eq!(r["table"]["rows"][0]["values"][0], 1.);
    request["xMax"] = json!(1. / 512.);
    assert!(result("graph.sample", request)["curves"][0]
        .get("wave")
        .is_none());
    view["xMin"] = json!(-2.);
    let restricted = result(
        "graph.explore",
        json!({"window":view, "angleUnit":"deg", "coefficient":2,
        "functions":[{"id":"f1","expression":"A*sin(184320*x), [0,1]"},
                     {"id":"f2","expression":"sin(184320*x)+x"}]}),
    );
    assert_eq!(
        restricted["curves"][0]["wave"],
        json!({"domain":[0.,1.],"range":[-2.,2.],"period":1./512.})
    );
    assert!(restricted["curves"][1].get("wave").is_none());
}

#[test]
fn change_of_variable_preserves_area_even_over_a_nonzero_baseline() {
    // Substitute u = g(x)/w. All endpoints are over 1,000 widths from zero.
    let area = std::f64::consts::PI.sqrt();
    for (term, jacobian) in [
        ("x-0.18371", "1"),
        ("0.12345-x", "1"),
        ("x+(-0.83)", "1"),
        ("2*x-0.2469", "2"),
        ("(x+0.25)-0.625", "1"),
        ("x/2-0.061725", "0.5"),
        ("x^2-0.09", "2*x"),
        ("sin(x)-0.12345", "cos(x)"),
        ("exp(x)-1.625", "exp(x)"),
        ("cos(x)-0.75", "sin(x)"),
    ] {
        for w in ["0.00001", "0.0000000001"] {
            let f = format!("1+{jacobian}*exp(-(({term})/{w})^2)/{w}");
            check(&f, 0.0, 1.0, 1.0 + area);
            check(&f, 1.0, 0.0, -1.0 - area);
        }
    }
    check("exp(-(x/0.00000001)^2)/0.00000001", -0.35, 1.0, area);
}

#[test]
fn resolving_a_small_offset_does_not_require_relaxing_the_goal() {
    let center = 0.51234_f64;
    let w = 1e-10;
    let area = ((1.0 - center) / w).atan() + (center / w).atan();
    check(
        "0.0000000001/((x-0.51234)^2+0.0000000001^2)",
        0.0,
        1.0,
        area,
    );
    check(
        "exp(-abs(x-1337.2345)/0.0000000001)/0.0000000001",
        1337.0,
        1338.0,
        2.0,
    );
    check("2*(x-4)^2+3*x-5", 0.0, 1.0, 127.0 / 6.0);
    check("x^2-0.09", -1.0, 1.0, 2.0 / 3.0 - 0.18);
    check("sin(x)-0.4", 0.0, 1.0, 1.0 - 1.0_f64.cos() - 0.4);
    check("1.25-exp(x)", 0.0, 1.0, 2.25 - std::f64::consts::E);
}

#[test]
fn an_unresolved_peak_does_not_become_conclusive_on_a_constant_background() {
    // The peak of (x^3+x)/2 - 0.12345 is now located from the expression
    // (that sum changes sign, and its root becomes a knot) and its samples
    // carry no cancellation noise, so it converges. mpmath 1.4.1, 40 digits,
    // split at the root 0.23407480414425898: 42.0000030444776498.
    check(
        "42+exp(-(((x^3+x)/2-0.12345)/0.000001)^2)",
        0.0,
        1.0,
        42.000_003_044_477_65,
    );
    // A peak outside the landmark search (a power with a variable exponent
    // over a base that only touches 1) must stay inconclusive.
    let r = result(
        "calc.calculus",
        json!({"action":"integral","a":0,"b":1,"expression":
        "42+(1+x^4-0.6*x^2+0.09)^(-1e14*(1+x))"}),
    );
    assert_eq!(r["status"], "unresolved_narrow_feature");
    assert_eq!(r["exactness"], "inconclusive");
    assert!(r["errorEstimate"].is_null());
    for (sign, area) in [("+", 1.0), ("-", -1.0)] {
        let f = format!("4{sign}exp(-((x-0.12345)/0.000001)^2)");
        check(
            &f,
            0.0,
            1.0,
            4.0 + area * 1e-6 * std::f64::consts::PI.sqrt(),
        );
    }
}

#[test]
fn repeated_graph_areas_cannot_be_inferred_from_the_drawing_grid() {
    let tau = std::f64::consts::TAU;
    for (expr, unit, action, expected) in [
        ("sin(1024*pi*x)", "rad", "absoluteIntegral", 4. / tau),
        ("cos(1024*pi*x)-1", "rad", "absoluteIntegral", 1.),
        (
            "1-2*cos(1024*pi*x)",
            "rad",
            "absoluteIntegral",
            1. / 3. + 4. * 3.0_f64.sqrt() / tau,
        ),
        ("3*sin(-36000*x+35)", "deg", "absoluteIntegral", 12. / tau),
        ("cos(40000*x)-1", "grad", "integral", 1.),
        ("sin(1024.5*pi*x)", "rad", "absoluteIntegral", 4. / tau),
        (
            "2*sin(1024.5*pi*x)",
            "rad",
            "integral",
            -4. / (1024.5 * tau),
        ),
    ] {
        let r = result(
            "graph.solve",
            json!({
                "window":{"xMin":0,"xMax":1,"yMin":-4,"yMax":4},
                "functions":[{"id":"f","expression":expr}],
                "selectedId":"f","bounds":[1,0],"angleUnit":unit,"action":action
            }),
        );
        assert!(
            (r["integral"].as_f64().unwrap() - expected).abs() < 2e-13,
            "{expr}: {r}"
        );
        assert_eq!(r["method"], "periodic_wave_area");
        assert_eq!(r["coverage"], json!([0.0, 1.0]));
        assert_eq!(r["work"], 0);
        assert_eq!(r["searchIntervals"], 0);
        assert_eq!(r["exactness"], "approximate");
        assert_eq!(r["convergence"], "not_applicable");
        assert!(r["rigorousBound"].is_null());
        assert_eq!(r["polygons"], json!([]));
    }
}

#[test]
fn area_against_a_horizontal_line_is_symmetric_and_respects_the_domain() {
    let mut q = json!({"window":{"xMin":-1,"xMax":2,"yMin":-4,"yMax":4},
        "functions":[{"id":"f","expression":"2*sin(1024*pi*x)+1","xMin":0},
            {"id":"g","expression":"1","xMax":1}],
        "action":"areaBetween","bounds":[0,1],"selectedId":"f","otherId":"g","angleUnit":"rad"});
    for (left, right) in [("f", "g"), ("g", "f")] {
        q["selectedId"] = json!(left);
        q["otherId"] = json!(right);
        let r = result("graph.solve", q.clone());
        assert!((r["integral"].as_f64().unwrap() - 4. / std::f64::consts::PI).abs() < 2e-13);
    }
    q["bounds"] = json!([0, 1.5]);
    let r: Value = serde_json::from_str(&call("graph.solve", &q.to_string())).unwrap();
    assert_eq!(r["error"]["code"], "domain_error");
}

#[test]
fn graph_and_calculus_use_the_same_centers() {
    let formula = "1+exp(-((x-0.71)/0.000001)^2)/0.000001";
    let area = std::f64::consts::PI.sqrt();
    for (action, expected) in [
        ("integral", 1.0 + area),
        ("absoluteIntegral", 1.0 + area),
        ("areaBetween", area),
    ] {
        let mut req = json!({"window":{"xMin":-1,"xMax":2,"yMin":-1,"yMax":9},
            "functions":[{"id":"f1","expression":formula},{"id":"f2","expression":"1"}],
            "selectedId":"f1","action":action,"bounds":[0,1]});
        if action == "areaBetween" {
            req["otherId"] = json!("f2");
        }
        let r = result("graph.solve", req);
        assert!(
            (r["integral"].as_f64().unwrap() - expected).abs() < 1e-9,
            "{action}: {}",
            r["integral"]
        );
    }
}

#[test]
fn a_varying_background_must_not_mask_a_missing_term() {
    // Located from the expression as above; mpmath 1.4.1, 40 digits, split
    // at the root of (x^3+x)/2 - 0.12345.
    for (peak, area) in [
        (
            "exp(-(((x^3+x)/2-0.12345)/0.000001)^2)",
            2.051_618_206_270_028_4,
        ),
        (
            "2^(-(((x^3+x)/2-0.12345)/0.000001)^2)",
            2.051_618_818_582_707,
        ),
    ] {
        check(&format!("exp(x)+x^2+{peak}"), 0.0, 1.0, area);
    }
    {
        let peak = "(1+x^4-0.6*x^2+0.09)^(-1e14*(1+x))";
        let f = format!("exp(x)+x^2+{peak}");
        let r = result(
            "calc.calculus",
            json!({"action":"integral","a":0,"b":1,"expression":f}),
        );
        assert_eq!(r["status"], "unresolved_narrow_feature", "{r}");
        assert_eq!(r["convergence"], "not_converged");
        assert!(r["errorEstimate"].is_null());
        reject_graph(&f);
    }
    check(
        "x+exp(-((x-0.12345)/0.000001)^2)",
        0.0,
        1.0,
        0.5 + std::f64::consts::PI.sqrt() * 1e-6,
    );
    check("x^2+exp(x)", 0.0, 1.0, std::f64::consts::E - 2.0 / 3.0);
    check("0^2+x^2", 0.0, 1.0, 1.0 / 3.0);
    check("exp(-1000*x)", 0.5, 0.5, 0.0);
}

fn reject_graph(formula: &str) {
    let req = json!({"window":{"xMin":-1,"xMax":2,"yMin":-1,"yMax":9},
        "functions":[{"id":"f1","expression":formula}],"selectedId":"f1","action":"integral","bounds":[0,1]});
    let out: Value = serde_json::from_str(&call("graph.solve", &req.to_string())).unwrap();
    assert_eq!(out["ok"], "false", "{formula}: {out}");
    assert_eq!(out["error"]["code"], "domain_error", "{formula}: {out}");
}

#[test]
fn agreement_below_absolute_tolerance_does_not_remove_a_pole() {
    for expr in [
        "1e-20/(3*x-1)",
        "x+1e-20/(exp(x)-2)^2",
        "1e-80*tan(3*x)",
        "1e-80/(x^3+x-0.33)",
        "x+1e-60/cos(pi*x/2)",
    ] {
        let r = result(
            "calc.calculus",
            json!({"action":"integral","expression":expr,"a":0,"b":1,"angleUnit":"rad"}),
        );
        assert_eq!(r["status"], "unresolved_narrow_feature", "{expr}: {r}");
        assert_eq!(r["convergence"], "not_converged");
        assert!(r["limitations"]
            .as_array()
            .unwrap()
            .iter()
            .any(|v| v == "The interval contains a possible pole."));
        reject_graph(expr);
    }
    // A sharply varying but strictly positive denominator remains usable.
    check(
        "1/(1+(3*x-1)^2)",
        0.,
        1.,
        (1_f64.atan() + 2_f64.atan()) / 3.,
    );
}

#[test]
fn projected_area_rejects_poles_in_either_coordinate() {
    for (x, y) in [("t", "t+1e-20/(exp(t)-2)^2"), ("t+1e-20/(3*t-1)", "1")] {
        let req = json!({"functions":[{"id":"f1","plotType":"parametric","xExpression":x,
            "expression":y,"parameterMin":0,"parameterMax":1}],
            "xMin":-4,"xMax":4,"yMin":-4,"yMax":4,"pixelWidth":32,
            "integral":{"id":"f1","a":0,"b":1}});
        let out: Value = serde_json::from_str(&call("graph.sample", &req.to_string())).unwrap();
        assert_eq!(out["error"]["code"], "domain_error", "{x} {y}");
    }
}

#[test]
fn a_pole_is_not_an_ordinary_signed_area() {
    for f in ["1/(3*x-1)", "1/(x^2-0.09)", "tan(3*x)"] {
        reject_graph(f);
        let r = result(
            "calc.calculus",
            json!({"action":"integral","a":0,"b":1,"expression":f,"angleUnit":"rad"}),
        );
        assert_eq!(r["status"], "unresolved_narrow_feature", "{f}: {r}");
        assert_eq!(r["convergence"], "not_converged");
        assert_eq!(r["exactness"], "inconclusive");
    }
}

#[test]
fn true_zero_is_available_but_underflow_cannot_certify_a_zero_area() {
    for f in ["0*x", "x*0", "x-x", "sin(0)", "0^2"] {
        check(f, 0.0, 1.0, 0.0);
    }
    // The narrow peak of x+exp(-(((x^3+x)/2-0.12345)/1e-8)^2) is located
    // from its sum and integrates to 0.50000003044477650 (mpmath, 40 digits).
    let out = open_interval("x+exp(-(((x^3+x)/2-0.12345)/0.00000001)^2)", 0.0, 1.0);
    let v = out["result"]["value"].as_f64().unwrap();
    assert_eq!(out["result"]["status"], "converged", "{out}");
    assert!(
        (v - 0.500_000_030_444_776_5).abs() <= 2e-12 + 2e-11 * v,
        "{out}"
    );
    for f in ["exp(-1000)", "x+(1+x^4-0.6*x^2+0.09)^(-1e14*(1+x))"] {
        let req = json!({"action":"improperIntegral","expression":f,"a":0,"b":1});
        let out: Value = serde_json::from_str(&call("calc.calculus", &req.to_string())).unwrap();
        assert_eq!(out["error"]["code"], "domain_error", "{f}: {out}");
    }
}

#[test]
fn removable_points_integrate_while_hidden_poles_stay_unconverged() {
    // Expected values: mpmath 1.4.1 at 40 digits, split at the removable
    // point, and closed forms where they exist (Si(1)+Si(2); 2ln2-3/4;
    // 4sin(1); the integral of x+1).
    let si = 2.551_496_047_169_878;
    for (expr, a, b, expected) in [
        ("sin(x)/x", -1., 2., si),
        ("sin(x-1)/(x-1)", 0., 3., si),
        ("sin(x-1234.5)/(x-1234.5)", 1233.5, 1236.5, si),
        ("(1-cos(x))/x^2", -1., 2., 1.383_724_934_764_446_5),
        ("x/(exp(x)-1)", -1., 2., 2.491_399_203_331_868_6),
        ("x*ln(abs(x))", -1., 2., 0.636_294_361_119_890_6),
        ("sin(2x)/sin(x)", -1., 1., 4.0 * 1.0_f64.sin()),
        ("(x^2-1)/(x-1)", 0., 3., 7.5),
    ] {
        check(expr, a, b, expected);
        check(expr, b, a, -expected);
        let out = open_interval(expr, a, b);
        let r = &out["result"];
        assert_eq!(r["status"], "converged", "{expr}: {out}");
        let v = r["value"].as_f64().unwrap();
        assert!(
            (v - expected).abs() <= 1e-10 * (1.0 + expected.abs()),
            "{expr}: {out}"
        );
    }
    // A pole under an added constant is not removable, and neither is a
    // log singularity: neither may come back as a converged value.
    for expr in [
        "1+1e-30/(x-0.3)^2",
        "x+1e-20/(x-1/3)^2",
        "1e-300/(x-0.5)",
        "ln(abs(x-1/3))",
        "sin(x)/x^2",
    ] {
        let req = json!({"action":"integral","a":0,"b":1,"expression":expr,"angleUnit":"rad"});
        let out: Value = serde_json::from_str(&call("calc.calculus", &req.to_string())).unwrap();
        assert!(
            out["ok"] != "true" || out["result"]["status"] != "converged",
            "{expr}: {out}"
        );
        let out = open_interval(expr, 0., 1.);
        assert!(
            out["ok"] != "true" || out["result"]["status"] != "converged",
            "{expr}: {out}"
        );
    }
}

#[test]
fn narrow_peaks_on_power_terms_are_found_and_not_reported_as_tiny() {
    // a*b*u^(a-1)*exp(-b^2*(u^a-c)^2) on [s, s+1], u = x-s, integrates to
    // sqrt(pi)/2*(erf(b(1-c))+erf(bc)) = 1.7724538509055160 here, and the
    // rational form to atan(b(1-c))+atan(bc) (mpmath 1.4.1, 40 digits).
    // The peak is about 1e-5 wide or less, between every first sample.
    let gauss = 1.772_453_850_905_516;
    let contract = |v: f64, e: f64| (v - e).abs() <= 2e-12 + 2e-11 * e.abs();
    for (expr, a, expected) in [
        ("3*100000*x^(3-1)*exp(-100000^2*(x^3-.027)^2)", 0.0, gauss),
        ("5*2500*x^(5-1)*exp(-2500^2*(x^5-.187)^2)", 0.0, gauss),
        (
            "2.5*1000000*x^(2.5-1)*exp(-1000000^2*(x^2.5-0.95)^2)",
            0.0,
            gauss,
        ),
        (
            "3*100000*(x-2.5)^2*exp(-100000^2*((x-2.5)^3-.027)^2)",
            2.5,
            gauss,
        ),
        (
            "2.5*1000000*x^1.5/(1+1000000^2*(x^2.5-0.95)^2)",
            0.0,
            3.141_571_600_958_217,
        ),
    ] {
        let r = result(
            "calc.calculus",
            json!({"action":"integral","expression":expr,"a":a,"b":a + 1.0,"angleUnit":"rad"}),
        );
        assert_eq!(r["status"], "converged", "{expr}: {r}");
        assert!(
            contract(r["value"].as_f64().unwrap(), expected),
            "{expr}: {r}"
        );
    }
    // Codex review 02: a log peak, an exponential corner and a cubic peak
    // on a sloping background (u = k(g(x) - c), g from 0 to 1).
    for (expr, a, b, expected) in [
        (
            "8000*(1/x)*exp(-(8000*(ln(x)-0.033))^2)",
            1.0,
            std::f64::consts::E,
            gauss,
        ),
        (
            "36000*(exp(x))*exp(-36000*abs((exp(x)-1-0.033)))",
            0.0,
            std::f64::consts::LN_2,
            2.0,
        ),
        (
            "2*x+8000*(6*x*(1-x))*exp(-(8000*(3*x^2-2*x^3-0.033))^2)",
            0.0,
            1.0,
            1.0 + gauss,
        ),
    ] {
        let r = result(
            "calc.calculus",
            json!({"action":"integral","expression":expr,"a":a,"b":b,"angleUnit":"rad"}),
        );
        assert_eq!(r["status"], "converged", "{expr}: {r}");
        assert!(
            contract(r["value"].as_f64().unwrap(), expected),
            "{expr}: {r}"
        );
    }
    // Codex review 03: a pulse that is zero at its centre, two lobes of
    // opposite sign (one must not be lost), a triangle the base got right,
    // and a triangle subtracted from a slope (exact 0).
    for (expr, expected) in [
        (
            "561397*(1)*(abs((561397*(x-0.64653)))*exp(-abs((561397*(x-0.64653)))))",
            2.0,
        ),
        (
            "1+38319*(1)*((38319*(x-0.00737))*exp(-(38319*(x-0.00737))^2))",
            1.0,
        ),
        (
            "38319*(1)*(((1-abs((38319*(x-0.64653))))+abs((1-abs((38319*(x-0.64653))))))/2)",
            1.0,
        ),
        (
            "2*x-38319*(ln(2)*2^x)*((38319*(2^x-1-0.00737))*exp(-(38319*(2^x-1-0.00737))^2))",
            1.0,
        ),
        (
            "2*x-1190*(((1-abs((1190*(x-0.64653))))+abs((1-abs((1190*(x-0.64653))))))/2)",
            0.0,
        ),
    ] {
        let r = result(
            "calc.calculus",
            json!({"action":"integral","expression":expr,"a":0,"b":1,"angleUnit":"rad"}),
        );
        // A wrong value may never be marked converged; these are resolved.
        assert_eq!(r["status"], "converged", "{expr}: {r}");
        let v = r["value"].as_f64().unwrap();
        assert!(
            (v - expected).abs() <= 1e-10 * (1.0 + expected),
            "{expr}: {r}"
        );
    }
    // A peak that only touches zero is found too, but next to a double root
    // x^4 - 0.6x^2 + 0.09 is mostly rounding: flagged (as unresolved, or as
    // an estimate when the work limit is reached), with an error estimate
    // that covers the true area sqrt(pi/1.2e14) (to 1e-14 relative).
    let r = result(
        "calc.calculus",
        json!({"action":"integral","expression":"exp(-1e14*(x^4-0.6*x^2+0.09))",
            "a":0,"b":1,"angleUnit":"rad"}),
    );
    assert_eq!(r["convergence"], "not_converged", "{r}");
    let area = (std::f64::consts::PI / 1.2e14).sqrt();
    let error = r["errorEstimate"].as_f64().unwrap();
    assert!((r["value"].as_f64().unwrap() - area).abs() <= error, "{r}");
    // A kink at the same kind of root, and smooth controls, keep their values.
    // Exact: (P(1/4)-P(r))+(P(1)-P(r)), P = x^6/6 - 0.027x, r = 0.027^(1/5).
    for (expr, a, b, expected) in [
        ("abs(x^5-0.027)", 0.25, 1.0, 0.154_809_058_638_192_5),
        ("x^3-0.5", 0.25, 1.0, 0.249_023_437_5 - 0.375),
        ("(x^3-0.5)^2", 0.0, 1.0, 1.0 / 7.0),
    ] {
        let r = result(
            "calc.calculus",
            json!({"action":"integral","expression":expr,"a":a,"b":b,"angleUnit":"rad"}),
        );
        assert_eq!(r["status"], "converged", "{expr}: {r}");
        assert!(
            contract(r["value"].as_f64().unwrap(), expected),
            "{expr}: {r}"
        );
    }
}

/// Exact expected values below: closed-form primitives, mpmath 1.4.1, 60
/// digits. The rule is 1e-10 (1 + |expected|), as in `check`.
fn judged(expression: &str, a: f64, b: f64, expected: f64) -> (bool, Value) {
    let r = result(
        "calc.calculus",
        json!({"action":"integral","expression":expression,"a":a,"b":b,"angleUnit":"rad"}),
    );
    assert!(r["evaluations"].as_u64().unwrap() <= 16_384, "{r}");
    let v = r["value"].as_f64().unwrap();
    let right = (v - expected).abs() <= 1e-10 * (1.0 + expected.abs());
    assert!(
        right || r["convergence"] == "not_converged",
        "wrong but converged: {expression}, expected {expected}: {r}"
    );
    (right, r)
}

#[test]
fn the_tail_of_a_peak_is_not_lost_beside_a_wide_panel() {
    // Codex review 06: a peak's fading tail started a panel hundreds of
    // widths wide, whose inner nodes all read the sloping background.
    for (f, a, b, expected) in [
        (
            "2*x+29491*exp(-((29491*(x-1.080810546875))^2))-4096*((1-abs(8192*(x-1.0808253819094173)))+abs(1-abs(8192*(x-1.0808253819094173))))",
            1.0,
            1.25,
            1.334_953_850_905_516,
        ),
        (
            "2*x+29491*exp(-((29491*(x-0.6767578125))^2))-8192*exp(-((8192*(x-0.0000152587890625))^2))",
            0.0,
            1.0,
            1.761_874_926_680_472_4,
        ),
    ] {
        check(f, a, b, expected);
        check(f, b, a, -expected);
    }
}

#[test]
fn a_peak_centred_on_a_limit_of_integration_is_found() {
    // Zero at the limit itself, so neither the limit nor the first node
    // shows the peak. Half of each lies inside.
    let quarter = std::f64::consts::PI.sqrt() / 4.0;
    for (f, a, b, expected) in [
        (
            "831000*abs(831000*(x-0.1))*exp(-abs(831000*(x-0.1)))",
            0.1,
            0.9,
            1.0,
        ),
        (
            "304338*abs(304338*(x-1))*exp(-abs(304338*(x-1)))",
            0.0,
            1.0,
            1.0,
        ),
        ("9740480*(9740480*x)*exp(-(9740480*x)^2)", -1.0, 0.0, -0.5),
        (
            "2320000*(2320000*(x-2.5))^2*exp(-(2320000*(x-2.5))^2)",
            2.5,
            3.5,
            quarter,
        ),
        ("1000000*max(0,1-(1000000*(x-2.5))^2)", 2.5, 3.5, 2.0 / 3.0),
    ] {
        check(f, a, b, expected);
        check(f, b, a, -expected);
        check(&format!("2*x+{f}"), a, b, b * b - a * a + expected);
    }
}

#[test]
fn landmarks_are_not_dropped_for_a_wave_or_split_by_a_grid_line() {
    let half = std::f64::consts::PI.sqrt() / 2.0;
    // 96 and 32 zeros of the wave come first by position.
    check(
        "cos(3*x)+2000000*exp(-(2000000*(x-84.4023099951472))^2/2)",
        0.0,
        100.0,
        300.0_f64.sin() / 3.0 + (2.0 * std::f64::consts::PI).sqrt(),
    );
    check(
        "50*sin(x)-2*162000*exp(-(162000*(x-98.828125))^2)",
        0.0,
        100.0,
        50.0 * (1.0 - 100.0_f64.cos()) - 4.0 * half,
    );
    // 0.1 + 0.8*10/16 = 0.6 lies one number away from this centre.
    check(
        "2*x-163000*(163000*(x-0.6000000000000001))^2*exp(-(163000*(x-0.6000000000000001))^2)",
        0.1,
        0.9,
        0.8 - half,
    );
}

#[test]
fn an_error_estimate_small_by_chance_is_not_convergence() {
    // Corners and lobes inside one panel, where one Gauss-Kronrod
    // difference was near zero while the value was still wrong.
    for (f, a, b, expected) in [
        ("2*x+165*max(0,1-abs(330*(x-4.18828)))", 0.0, 10.0, 100.5),
        (
            "2*x+127.1*(1+2*x)/2*max(0,1-abs(127.1*((x+x^2)/2-0.5278)))",
            0.0,
            1.0,
            2.0,
        ),
        (
            "2*x+2319*2*x*max(0,1-(2319*(x^2-0.742552))^2)",
            0.0,
            1.0,
            7.0 / 3.0,
        ),
        (
            "2*x+100000*exp(-(100000*(x+0.0000279940718868))^2/2)",
            -1.0,
            0.0,
            1.500_211_740_907_376_7,
        ),
        (
            "50*sin(x)+tanh(45110*(x-3.3671875))",
            2.5,
            3.5,
            6.031_278_587_193_131,
        ),
    ] {
        check(f, a, b, expected);
        check(f, b, a, -expected);
    }
}

#[test]
fn cancellation_next_to_a_removable_point_is_told_apart_from_a_peak() {
    // Close to 0 these formulas are rounding noise. The values, from their
    // power series, must come from the samples farther out.
    let mut converged = 0;
    for (f, a, b, expected) in [
        ("(x-sin(x))/x^3", 0.0, 1.0, 0.163_928_180_521_609_6),
        ("(x-sin(x))/x^3", -1.0, 1.0, 0.327_856_361_043_219_2),
        ("(tan(x/4)-x/4)/x^3", 0.0, 1.0, 0.005_252_407_060_967_59),
        ("(tan(x/4)-x/4)/x^3", -1.0, 1.0, 0.010_504_814_121_935_2),
        ("(cosh(x)-1)/x^2", -2.0, 3.0, 3.071_356_065_080_378),
        ("(1-cos(x-1))/(x-1)^2", 0.0, 3.0, 1.383_724_934_764_446_3),
        ("(exp(x)-1-x)/x^2", 0.0, 1.0, 0.599_620_322_995_358_4),
    ] {
        let (right, r) = judged(f, a, b, expected);
        assert!(right, "{f}, expected {expected}: {r}");
        assert!(r["evaluations"].as_u64().unwrap() < 2_000, "{f}: {r}");
        converged += usize::from(r["convergence"] == "converged");
    }
    assert_eq!(converged, 7);
}

#[test]
fn an_answer_no_better_than_its_rounding_says_so() {
    // The exact edges of these boxes lie between two numbers: at a height
    // of 1e6 that alone moves the area by up to about 1e-9.
    for (f, a, b, expected) in [
        (
            "1323825*(sign(2647650*(x-3.497)+1)-sign(2647650*(x-3.497)-1))",
            2.5,
            3.5,
            2.0,
        ),
        (
            "382165.5*(sign(764331*(x-19.9)+1)-sign(764331*(x-19.9)-1))",
            -20.0,
            20.0,
            2.0,
        ),
    ] {
        let (_, r) = judged(f, a, b, expected);
        let miss = (r["value"].as_f64().unwrap() - expected).abs();
        assert_eq!(r["convergence"], "not_converged", "{r}");
        assert_eq!(r["status"], "rounding_limited", "{r}");
        assert!(miss <= r["errorEstimate"].as_f64().unwrap(), "{r}");
        assert!(miss <= 2e-9, "{r}");
    }
    // Work stays within the limit, probes included, on a comb of pulses.
    let (_, r) = judged(
        "1/(1+426000000*sin(20*x)^2)",
        0.0,
        std::f64::consts::PI,
        0.000_152_210_661_236_923_2,
    );
    assert!(r["evaluations"].as_u64().unwrap() > 0);
}

#[test]
fn dividing_by_cosh_is_not_a_possible_pole() {
    // cosh overflows a little way from these peaks; it is never zero.
    let pi = std::f64::consts::PI;
    for (f, a, b, expected) in [
        ("3+60000/cosh(30000*(x-0.4))^2", 0.0, 1.0, 7.0),
        ("x+344000/cosh(344000*(x-0.1))", 0.0, 1.0, 0.5 + pi),
        ("1/cosh(x)", -800.0, 800.0, pi),
    ] {
        check(f, a, b, expected);
        check(f, b, a, -expected);
    }
    // A real pole beside it is still refused.
    for action in ["integral", "improperIntegral"] {
        let r: Value = serde_json::from_str(&call(
            "calc.calculus",
            &json!({"action":action,"expression":"1/(cosh(900*x)*(x-0.3))",
                "a":0,"b":1,"angleUnit":"rad"})
            .to_string(),
        ))
        .unwrap();
        assert_eq!(r["error"]["code"], "domain_error", "{r}");
    }
}

// Expected values of the next four tests: closed forms, or quadrature split
// at every root of the feature, mpmath 1.4.1, 60 digits.
#[test]
fn a_feature_is_found_beside_a_limit_of_a_very_wide_interval() {
    for (f, a, b, expected) in [
        ("exp(-x)", 0.0, 1e99, 1.0),
        ("1/x^2", 1.0, 1e30, 1.0),
        ("exp(-x^2/2)/sqrt(2*pi)", -1e99, 1e99, 1.0),
        // Zero at the limit itself.
        ("x*exp(-x)", 0.0, 1e30, 1.0),
        ("ln(x)/x^2", 1.0, 1e40, 1.0),
    ] {
        check(f, a, b, expected);
        check(f, b, a, -expected);
    }
}

#[test]
fn steps_and_pulses_at_the_zeros_of_a_wave_are_found() {
    for (f, a, b, expected) in [
        (
            "max(0,sign(sin(3*x)-0.999))",
            0.0,
            10.0,
            0.149_083_623_895_778_1,
        ),
        (
            "x+tanh(100000*(sin(10*x)-0.99))",
            0.0,
            5.0,
            7.952_926_268_229_988,
        ),
        (
            "1000*x+1-tanh(100000*(sin(50*x)-0.5))^2",
            0.0,
            1.0,
            500.000_007_390_083_4,
        ),
        // Odd pulses: zero at the knot itself.
        (
            "2.1*(sin(13*x)-0.711)*exp(-7635507*(sin(13*x)-0.711)^2)*7635507",
            -1.0,
            1.0,
            8.475_014_547_733_119e-4,
        ),
    ] {
        check(f, a, b, expected);
        check(f, b, a, -expected);
    }
}

#[test]
fn two_features_inside_one_grid_cell_are_both_found() {
    for (f, a, b, expected) in [
        (
            "x+exp(-(2979300*(x^4-x^2+0.24999764))^2)",
            0.0,
            1.0,
            0.500_274_899_014_465_8,
        ),
        (
            "x+1/cosh(1000000*(x^3*exp(-x)-1.3442))",
            0.0,
            9.0,
            40.500_931_164_496_85,
        ),
        (
            "100*tanh(150596*(x*sin(8*x)-3.32))",
            0.0,
            10.0,
            -590.032_277_909_347_7,
        ),
        // The argument of cosh only touches zero.
        (
            "x+1/cosh(10000*(x^4-18*x^2+81))",
            0.0,
            64.0,
            2_048.003_944_842_164,
        ),
        // A high power, whose log has the peak.
        ("sin(x)^10000000", 0.0, 3.0, 7.926_654_397_045_66e-4),
    ] {
        check(f, a, b, expected);
        check(f, b, a, -expected);
    }
}

#[test]
fn a_breakpoint_or_grid_line_near_a_peak_does_not_hide_it() {
    // A peak 1e-4 wide at 0.5, on the grid line, beside a knot at 0.4995.
    // Raising to 1e8 magnifies rounding, so either status is honest.
    let expected = 0.250_088_872_692_212_9;
    let f = "abs(x-0.4995)+(4*x*(1-x))^100000000";
    assert!(judged(f, 0.0, 1.0, expected).0);
    assert!(judged(f, 1.0, 0.0, -expected).0);
}

#[test]
fn rounding_does_not_use_up_the_sample_budget() {
    // Halves of size 2.5e19 cancel: no number of samples can reach 1e-11.
    let (_, r) = judged("x^3", -100_000.0, 100_000.0, 0.0);
    assert!(r["evaluations"].as_u64().unwrap() < 1_000, "{r}");
    assert_eq!(r["convergence"], "not_converged", "{r}");
    assert_eq!(r["status"], "rounding_limited", "{r}");
}

#[test]
fn a_limit_of_rounding_is_not_reported_as_a_narrow_feature() {
    for (f, a, b, expected) in [
        ("x^3", -100.0, 100.0, 0.0),
        ("1e8*x-5e7", 0.0, 1.0, 0.0),
        // cos(1e6) - cos(1e6 + 1), mpmath 1.4.1, 60 digits.
        ("sin(x)", 1e6, 1e6 + 1.0, 0.136_113_416_051_658_4),
    ] {
        let (right, r) = judged(f, a, b, expected);
        assert!(right, "{f}: {r}");
        assert_eq!(r["status"], "rounding_limited", "{f}: {r}");
        assert_eq!(r["exactness"], "inconclusive", "{f}: {r}");
        assert!(r["errorEstimate"].as_f64().unwrap() > 0.0, "{f}: {r}");
    }
    // A possible pole, a peak that no sample shows and a lack of samples
    // keep their own status.
    for (f, tolerance, status) in [
        ("1/(3*x-1)", 1e-11, "unresolved_narrow_feature"),
        ("x+1e-20/(exp(x)-2)^2", 1e-11, "unresolved_narrow_feature"),
        (
            "(1+x^4-0.6*x^2+0.09)^(-1e14*(1+x))",
            1e-12,
            "unresolved_narrow_feature",
        ),
        ("abs(sin(123456*x))", 1e-16, "budget_exhausted"),
    ] {
        let r = result(
            "calc.calculus",
            json!({"action":"integral","expression":f,"a":0,"b":1,
                "tolerance":tolerance,"angleUnit":"rad"}),
        );
        assert_eq!(r["status"], status, "{f}: {r}");
    }
}

fn graph_area(action: &str, f: &str, g: &str, a: f64, b: f64) -> Value {
    let mut request = json!({
        "window":{"xMin":a.min(b),"xMax":a.max(b),"yMin":-10,"yMax":10},
        "functions":[{"id":"f","expression":f},{"id":"g","expression":g}],
        "selectedId":"f","bounds":[a,b],"angleUnit":"rad","action":action
    });
    if action == "areaBetween" {
        request["otherId"] = json!("g");
    }
    result("graph.solve", request)
}

#[test]
fn graph_areas_that_cancel_meet_the_goal_for_their_sum() {
    // Graph cuts the interval where a curve crosses zero. The halves of a
    // line are 400 each, and an error small for them is not for their sum.
    let sum = "x^3-x+30000.0*((30000.0*(x-5.624))*exp(-(30000.0*(x-5.624))^2))+(2.0)*76510.0*(max(0,1-abs(76510.0*(x-5.624028634293797))))+(2.0)*586800.0*((586800.0*(x-5.624136360088482))*exp(-(586800.0*(x-5.624136360088482))^2))";
    for (f, expected) in [
        ("2*x-200000*max(0,1-(200000*(x+19.7936698))^2)", -4.0 / 3.0),
        (sum, 2.0),
        ("x^3-40.01*max(0,1-(40.01*(x+17.972))^2)", -4.0 / 3.0),
    ] {
        for sign in [1.0, -1.0] {
            let r = graph_area("integral", f, "0", -20.0 * sign, 20.0 * sign);
            let miss = (r["integral"].as_f64().unwrap() - sign * expected).abs();
            assert!(miss <= 1e-10 * (1.0 + expected.abs()), "{f}: {miss:e} {r}");
        }
    }
}

#[test]
fn graph_areas_say_when_rounding_limits_them() {
    // Halves of 2.5e7 leave no 1e-11, and the area is still 0.
    let r = graph_area("integral", "x^3", "0", -100.0, 100.0);
    assert!(r["integral"].as_f64().unwrap().abs() <= 1e-8, "{r}");
    assert_eq!(r["convergence"], "not_converged", "{r}");
    let error = r["errorEstimate"].as_f64().unwrap();
    assert!(error > 1e-11 && error < 1e-7, "{r}");
    // Nothing cancels here, and nothing is said.
    let r = graph_area("absoluteIntegral", "x^3", "0", -1.0, 1.0);
    assert!((r["integral"].as_f64().unwrap() - 0.5).abs() <= 1e-15);
    assert_eq!(r["errorEstimate"], Value::Null, "{r}");
}

#[test]
fn graph_still_shades_areas_that_only_rounding_limits() {
    let shade = |f: &str, a: f64, b: f64| -> Value {
        serde_json::from_str(&call(
            "graph.sample",
            &json!({"xMin":a,"xMax":b,"yMin":-10,"yMax":10,"pixelWidth":300,"angleUnit":"rad",
                "functions":[{"id":"f","expression":f}],"integral":{"id":"f","a":a,"b":b}})
            .to_string(),
        ))
        .unwrap()
    };
    for (f, a, b, expected) in [
        ("x^3", -100.0, 100.0, 0.0),
        // (cos(603.18) - cos(1005.3))/201.06, mpmath 1.4.1, 60 digits.
        ("sin(201.06*x)", -3.0, 5.0, 1.481_827_734_344_887_4e-7),
    ] {
        let r = shade(f, a, b);
        let area = &r["result"]["curves"][0]["integral"]["value"];
        let miss = (area.as_f64().unwrap_or(f64::NAN) - expected).abs();
        assert!(miss <= 1e-10, "{f}: {r}");
    }
    // One that may hide a pole is refused as before.
    let r = shade("1/(3*x-1)", 0.0, 1.0);
    assert_eq!(r["error"]["code"], "domain_error", "{r}");
}
