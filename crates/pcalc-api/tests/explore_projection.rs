use pcalc_api::call;
use serde_json::{json, Value};

fn explore(functions: &Value, unit: &str, selected: usize, trace: f64, xs: &[f64]) -> Value {
    let req = json!({
        "functions": functions, "angleUnit": unit, "selected": selected, "trace": trace, "xs": xs,
        "window": {"xMin":-4,"xMax":4,"yMin":-4,"yMax":4}
    });
    let out: Value = serde_json::from_str(&call("graph.explore", &req.to_string())).unwrap();
    assert_eq!(out["ok"], "true", "{out}");
    out["result"].clone()
}

fn near(value: &Value, expected: f64) {
    assert!(
        (value.as_f64().unwrap() - expected).abs() < 1e-9,
        "{value} != {expected}"
    );
}

fn finite_trace(result: &Value, x: f64, y: f64, slope: f64) {
    near(&result["tracePoint"][0], x);
    near(&result["tracePoint"][1], y);
    assert_eq!(result["derivativeStatus"], "finite");
    near(&result["slope"], slope);
}

#[test]
fn equivalent_lines_keep_the_parameter_separate_from_cartesian_x() {
    let functions = json!([
        {"id":"f1","expression":"y=x"},
        {"id":"f2","plotType":"parametric","xExpression":"2*t+1","expression":"2*t+1"}
    ]);
    // At t = 0.5 the second line passes through (2, 2), with dy/dx = 2/2.
    let result = explore(&functions, "rad", 1, 0.5, &[0.5, -0.5]);
    finite_trace(&result, 2.0, 2.0, 1.0);
    let rows = &result["table"]["rows"];
    assert_eq!(rows[0]["x"], 0.5);
    assert_eq!(rows[0]["values"], json!([0.5, 2.0]));
    assert_eq!(rows[0]["xCoordinates"], json!([null, 2.0]));
    assert_eq!(rows[1]["values"], json!([-0.5, 0.0]));
    assert_eq!(rows[1]["xCoordinates"], json!([null, 0.0]));
    finite_trace(&explore(&functions, "rad", 0, 0.5, &[]), 0.5, 0.5, 1.0);
}

#[test]
fn mixed_horizontal_and_polar_rows_use_the_selected_angle_unit() {
    let functions = json!([
        {"id":"f1","expression":"x=y/4"},
        {"id":"f2","plotType":"polar","expression":"2"}
    ]);
    for (unit, quarter) in [("deg", 90.0), ("grad", 100.0)] {
        let eighth = quarter / 2.0;
        let result = explore(&functions, unit, 1, quarter, &[0.0, eighth, quarter]);
        finite_trace(&result, 0.0, 2.0, 0.0);
        let rows = &result["table"]["rows"];
        assert_eq!(rows[0]["xCoordinates"], json!([null, 2.0]));
        assert_eq!(rows[0]["values"], json!([0.0, 0.0]));
        assert_eq!(rows[2]["values"], json!([quarter / 4.0, 2.0]));
        near(&rows[2]["xCoordinates"][1], 0.0);
        let diagonal = core::f64::consts::SQRT_2;
        near(&rows[1]["xCoordinates"][1], diagonal);
        near(&rows[1]["values"][1], diagonal);
        // A constant radius still has a nonzero Cartesian slope off the axes.
        finite_trace(
            &explore(&functions, unit, 1, eighth, &[]),
            diagonal,
            diagonal,
            -1.0,
        );
        finite_trace(&explore(&functions, unit, 0, 2.0, &[]), 0.5, 2.0, 4.0);
    }
}

#[test]
fn parametric_tangent_uses_both_derivatives_and_reports_a_vertical() {
    let functions = json!([
        {"id":"f1","expression":"y=x"},
        {"id":"f2","plotType":"parametric","xExpression":"t^2","expression":"t"}
    ]);
    finite_trace(&explore(&functions, "rad", 1, -1.0, &[]), 1.0, -1.0, -0.5);
    let result = explore(&functions, "rad", 1, 0.0, &[0.0]);
    assert_eq!(result["tracePoint"], json!([0.0, 0.0]));
    assert_eq!(result["slope"], Value::Null);
    assert_eq!(result["derivativeStatus"], "vertical");
}

#[test]
fn projected_parameter_bounds_are_inclusive_and_local_to_the_slot() {
    let functions = json!([
        {"id":"f1","expression":"y=x"},
        {"id":"f2","plotType":"parametric","xExpression":"2*t","expression":"t+1",
         "parameterMin":-1,"parameterMax":1}
    ]);
    let result = explore(&functions, "rad", 1, 2.0, &[-2.0, -1.0, 1.0, 2.0]);
    assert_eq!(result["tracePoint"], Value::Null);
    assert_eq!(result["slope"], Value::Null);
    assert_eq!(result["derivativeStatus"], "domain_error");
    let rows = &result["table"]["rows"];
    for (i, t) in [(0, -2.0), (3, 2.0)] {
        assert_eq!(rows[i]["xCoordinates"], json!([null, null]));
        assert_eq!(rows[i]["values"], json!([t, null]));
    }
    assert_eq!(rows[1]["xCoordinates"], json!([null, -2.0]));
    assert_eq!(rows[1]["values"], json!([-1.0, 0.0]));
    assert_eq!(rows[2]["xCoordinates"], json!([null, 2.0]));
    assert_eq!(rows[2]["values"], json!([1.0, 2.0]));
}

#[test]
fn undefined_parametric_x_invalidates_the_whole_point() {
    let functions = json!([
        {"id":"f1","plotType":"parametric","xExpression":"1/t","expression":"2+t"},
        {"id":"f2","expression":"y=x+1"}
    ]);
    let result = explore(&functions, "rad", 0, 0.0, &[0.0, 0.5]);
    assert_eq!(result["tracePoint"], Value::Null);
    assert_eq!(result["slope"], Value::Null);
    assert_eq!(result["derivativeStatus"], "domain_error");
    let rows = &result["table"]["rows"];
    assert_eq!(rows[0]["xCoordinates"], json!([null, null]));
    assert_eq!(rows[0]["values"], json!([null, 1.0]));
    assert_eq!(rows[1]["xCoordinates"], json!([2.0, null]));
    assert_eq!(rows[1]["values"], json!([2.5, 1.5]));
}

#[test]
fn unprojected_relations_retain_the_original_row_shape_and_orientation() {
    let functions = json!([
        {"id":"f1","expression":"y=x, [-1,1]"},
        {"id":"f2","expression":"x=y/4"}
    ]);
    let result = explore(&functions, "rad", 0, 0.5, &[0.5, 2.0]);
    finite_trace(&result, 0.5, 0.5, 1.0);
    let rows = &result["table"]["rows"];
    assert_eq!(rows[0]["values"], json!([0.5, 0.125]));
    assert_eq!(rows[1]["values"], json!([null, 0.5]));
    assert!(rows[0].get("xCoordinates").is_none());
    assert!(rows[1].get("xCoordinates").is_none());
    finite_trace(&explore(&functions, "rad", 1, 2.0, &[]), 0.5, 2.0, 4.0);
}

fn graph_call(op: &str, req: &Value) -> Value {
    let out: Value = serde_json::from_str(&call(op, &req.to_string())).unwrap();
    assert_eq!(out["ok"], "true", "{op} {out}");
    out["result"].clone()
}

fn compare_derivatives(slot: Value, at: f64, expected: Option<f64>, status: &str) {
    let functions = json!([slot]);
    let explored = explore(&functions, "rad", 0, at, &[at]);
    let trace = graph_call("graph.trace", &json!({"functions":functions, "x":at}));
    let table = graph_call(
        "graph.table",
        &json!({"functions":functions,"xs":[at],"derivatives":true}),
    );
    let check = |value: &Value| {
        if let Some(n) = expected {
            near(value, n);
        } else {
            assert!(value.is_null(), "unexpected slope {value} at {at}");
        }
    };
    assert_eq!(explored["derivativeStatus"], status, "explore at {at}");
    check(&explored["slope"]);
    check(&table["rows"][0]["derivatives"][0]);
    let point = &trace["values"][0];
    assert_eq!(point["derivativeStatus"], status, "trace at {at}");
    check(&point["dyDx"]);
    if let Some(kind) = slot["plotType"].as_str() {
        let projected = graph_call(
            "graph.projectedTable",
            &json!({"functions":functions,"plotType":kind,
            "parameterStart":at,"parameterStep":1.0,"count":1}),
        );
        assert_eq!(&projected["rows"][0]["values"][0], point);
    }
}

#[test]
fn trace_and_tables_keep_the_point_but_omit_two_sided_slopes_at_endpoints() {
    for at in [0.0, 1.0] {
        compare_derivatives(
            json!({"id":"f1","expression":"x^2","xMin":0,"xMax":1}),
            at,
            None,
            "domain_error",
        );
        compare_derivatives(
            json!({"id":"f1","expression":"t^2","plotType":"parametric",
            "xExpression":"t","parameterMin":0,"parameterMax":1}),
            at,
            None,
            "domain_error",
        );
        compare_derivatives(
            json!({"id":"f1","expression":"2","plotType":"polar",
            "parameterMin":0,"parameterMax":1}),
            at,
            None,
            "domain_error",
        );
    }
}

#[test]
fn interior_slopes_do_not_sample_across_a_nearby_boundary() {
    for (expr, at, slope) in [
        ("abs(t)", 1e-6, 1.0),
        ("sqrt(t)", 1e-6, 500.0),
        ("abs(t-1)", 1.0 - 1e-6, -1.0),
    ] {
        compare_derivatives(
            json!({"id":"f1","expression":expr,"plotType":"parametric",
            "xExpression":"t","parameterMin":0,"parameterMax":1}),
            at,
            Some(slope),
            "finite",
        );
    }
}

#[test]
fn cusp_pole_and_vertical_are_distinct_across_projection_surfaces() {
    for (x, y, status) in [
        ("t", "abs(t)", "cusp"),
        ("t", "1/t", "domain_error"),
        ("1/t", "t", "domain_error"),
        ("t^2", "t", "vertical"),
        ("t^2", "t^2", "unresolved"),
    ] {
        compare_derivatives(
            json!({"id":"f1","expression":y,"plotType":"parametric",
            "xExpression":x}),
            0.0,
            None,
            status,
        );
    }
}

#[test]
fn steep_nonvertical_tangents_remain_finite() {
    compare_derivatives(
        json!({"id":"f1","expression":"t","plotType":"parametric",
        "xExpression":"1e-13*t"}),
        0.0,
        Some(1e13),
        "finite",
    );
}

#[test]
fn family_clips_to_the_intersection_of_slot_and_suffix_domains() {
    let functions = json!([{"id":"f1","plotType":"parametric","xExpression":"t",
        "expression":"{1,2}*abs(t), [0,2]","parameterMin":-1,"parameterMax":1}]);
    let out = explore(&functions, "rad", 0, 1e-6, &[-0.5, 0.0, 0.5, 1.0, 1.5]);
    finite_trace(&out, 1e-6, 1e-6, 1.0);
    assert_eq!(out["table"]["rows"][0]["values"], json!([null, null]));
    assert_eq!(out["table"]["rows"][2]["values"], json!([0.5, 1.0]));
    assert_eq!(out["table"]["rows"][4]["values"], json!([null, null]));
    assert_eq!(out["curves"].as_array().unwrap().len(), 2);
    for at in [0.0, 1.0] {
        let edge = explore(&functions, "rad", 0, at, &[]);
        assert_eq!(edge["derivativeStatus"], "domain_error");
        assert!(edge["tracePoint"].is_array());
    }
}

#[test]
fn coefficients_do_not_replace_the_independent_parameter() {
    for name in ["A", "B", "T"] {
        let x = format!("{name}*t");
        let functions = json!([{"id":"f1","plotType":"parametric","xExpression":x,
            "expression":format!("{x}+1,[{name}=1,2]")}]);
        let out = explore(&functions, "rad", 0, 0.5, &[0.5]);
        let row = &out["table"]["rows"][0];
        assert_eq!(row["xCoordinates"], json!([0.5, 1.0]));
        assert_eq!(row["values"], json!([1.5, 2.0]));
        finite_trace(&out, 0.5, 1.5, 1.0);
        let out = graph_call(
            "graph.explore",
            &json!({
            "functions":[{"id":"f1","plotType":"parametric","xExpression":x,"expression":format!("{x}+1")}],
            "coefficients":{(name):2},"trace":0.5,"window":{"xMin":-4,"xMax":4,"yMin":-4,"yMax":4}}),
        );
        finite_trace(&out, 1.0, 2.0, 1.0);
    }
}

#[test]
fn referenced_slots_keep_their_bounds_and_own_fixed_coefficient() {
    let functions = json!([
        {"id":"f1","expression":"A*x, (A=2)","xMin":1,"xMax":2},
        {"id":"f2","expression":"y1(x)+A, (A=3)"},
        {"id":"f3","plotType":"parametric","xExpression":"y1(t)","expression":"t"}
    ]);
    let out = explore(&functions, "rad", 1, 1.5, &[0.5, 1.5, 2.5]);
    let rows = &out["table"]["rows"];
    assert_eq!(rows[0]["values"], json!([null, null, null]));
    assert_eq!(rows[1]["values"], json!([3.0, 6.0, 1.5]));
    assert_eq!(rows[2]["values"], json!([null, null, null]));
    finite_trace(&out, 1.5, 6.0, 2.0);
    finite_trace(&explore(&functions, "rad", 2, 1.5, &[]), 3.0, 1.5, 0.5);
}

#[test]
fn parametric_lists_are_paired_across_coordinates() {
    let functions =
        json!([{"id":"f1","plotType":"parametric","xExpression":"{2,3}*t","expression":"{4,9}*t"}]);
    let out = explore(&functions, "rad", 0, 0.5, &[0.5]);
    let row = &out["table"]["rows"][0];
    assert_eq!(row["xCoordinates"], json!([1.0, 1.5]));
    assert_eq!(row["values"], json!([2.0, 4.5]));
    finite_trace(&out, 1.0, 2.0, 2.0);
}

#[test]
fn parametric_line_integrals_use_dx_and_preserve_orientation() {
    for (x, y, lo, hi, expected) in [
        ("abs(t)", "1", 0.0, 1e-6, 1e-6),
        ("abs(t)", "t", -1.0, 1.0, 1.0),
        ("1e20+t", "2*t", 0.0, 2.0, 4.0),
        ("t*sqrt(t)", "1", 0.0, 1.0, 1.0),
    ] {
        for (a, b, value) in [(lo, hi, expected), (hi, lo, -expected)] {
            let out = graph_call(
                "graph.sample",
                &json!({
                    "functions":[{"id":"f1","plotType":"parametric","xExpression":x,"expression":y,
                        "parameterMin":lo,"parameterMax":hi}],
                    "xMin":-4,"xMax":4,"yMin":-4,"yMax":4,"pixelWidth":32,
                    "integral":{"id":"f1","a":a,"b":b}
                }),
            );
            near(&out["curves"][0]["integral"]["value"], value);
        }
    }
}
