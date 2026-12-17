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
    let r = result(
        "calc.calculus",
        json!({"action":"integral","a":0,"b":1,"expression":
        "42+exp(-(((x^3+x)/2-0.12345)/0.000001)^2)"}),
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
    for peak in [
        "exp(-(((x^3+x)/2-0.12345)/0.000001)^2)",
        "2^(-(((x^3+x)/2-0.12345)/0.000001)^2)",
    ] {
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
    for f in ["exp(-1000)", "x+exp(-(((x^3+x)/2-0.12345)/0.00000001)^2)"] {
        let req = json!({"action":"improperIntegral","expression":f,"a":0,"b":1});
        let out: Value = serde_json::from_str(&call("calc.calculus", &req.to_string())).unwrap();
        assert_eq!(out["error"]["code"], "domain_error", "{f}: {out}");
    }
}
