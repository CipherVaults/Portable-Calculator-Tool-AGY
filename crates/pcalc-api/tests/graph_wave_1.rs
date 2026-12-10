use pcalc_api::call;
use serde_json::{json, Value};

fn run(op: &str, req: Value) -> Value {
    serde_json::from_str(&call(op, &req.to_string())).unwrap()
}

fn result(op: &str, req: Value) -> Value {
    let output = run(op, req);
    assert_eq!(output["ok"], "true", "{output}");
    output["result"].clone()
}

fn window() -> Value {
    json!({"xMin":-3,"xMax":3,"yMin":-4,"yMax":4})
}

fn close(value: &Value, expected: f64) {
    assert!(
        (value.as_f64().unwrap() - expected).abs() <= 1e-10,
        "{value} != {expected}"
    );
}

fn mixed() -> Value {
    json!([
        {"id":"line","expression":"x","plotType":"rect","xMin":-1,"xMax":2},
        {"id":"circle","expression":"1","plotType":"polar","parameterMin":0,"parameterMax":90,"parameterPitch":15},
        {"id":"ellipse","expression":"sin(t)","xExpression":"2*cos(t)"}
    ])
}

#[test]
fn sample_trace_and_editable_rows_share_mixed_slot_projection_and_domain() {
    let sample = result(
        "graph.sample",
        json!({"functions":mixed(),"plotType":"parametric",
        "xMin":-3,"xMax":3,"yMin":-3,"yMax":3,"parameterMin":0,"parameterMax":45,
        "parameterPitch":10,"pixelWidth":32,"angleUnit":"deg","xScale":1,"yScale":2}),
    );
    let curves = sample["curves"].as_array().unwrap();
    assert_eq!(curves.len(), 3);
    for (c, kind) in curves.iter().zip(["rect", "polar", "parametric"]) {
        assert_eq!(c["plotType"], kind);
        assert!(c.get("error").is_none(), "{c}");
    }
    let line = curves[0]["segments"][0].as_array().unwrap();
    close(&line[0][0], -1.0);
    close(&line.last().unwrap()[0], 2.0);
    let circle = curves[1]["segments"][0].as_array().unwrap();
    assert_eq!(circle.len(), 7);
    close(&circle[0][0], 1.0);
    close(&circle[6][1], 1.0);
    let ellipse = curves[2]["segments"][0].as_array().unwrap();
    assert_eq!(ellipse.len(), 6);
    close(&ellipse[1][0], 2.0 * 0.984807753012208);
    close(&ellipse[5][1], core::f64::consts::FRAC_1_SQRT_2);
    let trace = result(
        "graph.trace",
        json!({"functions":mixed(),"plotType":"parametric","angleUnit":"deg","x":90}),
    );
    assert_eq!(trace["values"][0]["y"], Value::Null);
    close(&trace["values"][1]["xCoordinate"], 0.0);
    close(&trace["values"][1]["y"], 1.0);
    close(&trace["values"][2]["xCoordinate"], 0.0);
    let t = result(
        "graph.table",
        json!({"functions":mixed(),"plotType":"parametric","angleUnit":"deg","xs":[90,0,90,-4]}),
    );
    assert_eq!(t["count"], 4);
    assert_eq!(t["xStep"], Value::Null);
    assert_eq!(t["rows"][0], t["rows"][2]);
    assert_eq!(t["rows"][1]["xCoordinates"], json!([0.0, 1.0, 2.0]));
    assert_eq!(t["rows"][3]["values"][1], Value::Null);
    close(&t["rows"][0]["values"][2], 1.0);
}

#[test]
fn sampling_pitch_and_arbitrary_rows_enforce_limits() {
    for count in [0, 200, 201] {
        let t = run("graph.table", json!({"functions":[],"xs":vec![3;count]}));
        assert_eq!(t["ok"], if count == 200 { "true" } else { "false" });
    }
    for (field, val) in [
        ("parameterPitch", 0.0),
        ("parameterPitch", 1e-9),
        ("xScale", -1.0),
        ("yScale", 0.0),
    ] {
        let mut q = json!({"functions":[{"id":"a","expression":"1"}],"plotType":"polar","xMin":-1,"xMax":1,"yMin":-1,"yMax":1});
        q[field] = json!(val);
        assert_eq!(run("graph.sample", q)["ok"], "false");
    }
    assert_eq!(
        run("graph.table", json!({"functions":[],"count":1,"xStep":1}))["ok"],
        "false"
    );
}

#[test]
fn single_bindings_and_inline_lists_expand_index_by_index() {
    let explore = |expr| {
        run(
            "graph.explore",
            json!({"functions":[{"id":"f1","expression":expr}],"xs":[2],"window":window()}),
        )
    };
    assert_eq!(
        explore("A*x (A=1)")["result"]["table"]["rows"][0]["values"],
        json!([2.0])
    );
    assert_eq!(
        explore("A*x [A=1,2]")["result"]["table"]["rows"][0]["values"],
        json!([2.0, 4.0])
    );
    let family = explore("{1,2,3}*x^2");
    assert_eq!(
        family["result"]["table"]["rows"][0]["values"],
        json!([4.0, 8.0, 12.0])
    );
    assert_eq!(family["result"]["curves"][2]["familyIndex"], 2);
    assert_eq!(
        explore("{1,2}*x+{-1,3}")["result"]["table"]["rows"][0]["values"],
        json!([1.0, 7.0])
    );
    assert_eq!(explore("{1,2}*x+{1,2,3}")["error"]["code"], "domain_error");
    assert_eq!(explore("A*x (A=1,2)")["error"]["code"], "domain_error");
}

#[test]
fn solve_resolves_bound_composites_and_exposes_search_limits() {
    let mut q = json!({"window":window(),"selectedId":"f3","action":"root",
        "functions":[{"id":"f1","expression":"A*x-3"},{"id":"f2","expression":"x+1"},{"id":"f3","expression":"y1(y2(x))"}],
        "coefficients":{"A":2}});
    let solved = result("graph.solve", q.clone());
    assert_eq!(solved["points"].as_array().unwrap().len(), 1);
    close(&solved["points"][0][0], 0.5);
    assert_eq!(solved["arithmeticTier"], "binary64");
    assert_eq!(solved["searchIntervals"], 512);
    assert_eq!(solved["truncated"], false);
    assert!(solved["tolerance"].as_f64().unwrap() > 0.);
    assert!(solved["limitations"]
        .as_array()
        .is_some_and(|v| !v.is_empty()));
    for field in [
        "errorEstimate",
        "rigorousBound",
        "conditionEstimate",
        "residual",
    ] {
        assert_eq!(solved.get(field), Some(&Value::Null));
    }
    q["functions"][2]["expression"] = json!("sin(100*x)");
    assert_eq!(result("graph.solve", q.clone())["truncated"], true);
    q["functions"][2]["expression"] = json!("y3(x)");
    assert_eq!(run("graph.solve", q)["error"]["code"], "domain_error");
}

#[test]
fn absolute_integral_is_geometric_area_across_multiple_sign_changes() {
    let q = json!({"window":window(),"functions":[{"id":"f1","expression":"x^2-1"}],
        "selectedId":"f1","action":"absoluteIntegral","bounds":[2,-2]});
    // On [0,1] the area is 2/3, and on [1,2] it is 4/3. Reflect across x=0.
    close(&result("graph.solve", q)["integral"], 4.0);
}

#[test]
fn dyna_sweeps_chosen_coefficient_with_fixed_and_projected_bindings() {
    let mut q = json!({"functions":[{"id":"f","expression":"A*sin(B*x)+C"}],"window":window(),
        "pixelWidth":24,"angleUnit":"deg","fixedCoefficients":{"A":2,"C":1},
        "parameter":{"id":"B","start":2,"end":0,"step":-1},"frameIndex":1});
    let frame = result("graph.dynamic.frame", q.clone());
    assert_eq!(frame["frameCount"], 3);
    close(&frame["parameterValue"], 1.);
    close(&frame["sample"]["curves"][0]["segments"][0][12][1], 1.);
    q["functions"][0]["expression"] = json!("A+B+C");
    q["plotType"] = json!("polar");
    q["parameterMin"] = json!(0);
    q["parameterMax"] = json!(90);
    close(
        &result("graph.dynamic.frame", q.clone())["sample"]["curves"][0]["segments"][0][24][1],
        4.,
    );
    q["plotType"] = json!("parametric");
    q["functions"][0] = json!({"id":"p","xExpression":"A*cos(t)","expression":"B*sin(t)+C"});
    let frame = result("graph.dynamic.frame", q.clone());
    close(&frame["sample"]["curves"][0]["segments"][0][0][0], 2.);
    close(&frame["sample"]["curves"][0]["segments"][0][24][1], 2.);
    q["parameter"] = json!({"id":"T","start":1,"end":9,"step":1});
    q["functions"][0] = json!({"id":"p","xExpression":"t/90","expression":"T*sin(t)"});
    let pts =
        result("graph.dynamic.frame", q.clone())["sample"]["curves"][0]["segments"][0].clone();
    close(&pts[24][0], 1.);
    close(&pts[24][1], 2.);
    q["frameIndex"] = json!(9);
    assert_eq!(run("graph.dynamic.frame", q)["ok"], "false");
}

#[test]
fn every_uppercase_sweep_preserves_the_independent_coordinate() {
    for letter in 'A'..='Z' {
        let expr = format!("{letter}*x");
        let q = json!({"functions":[{"id":"f1","expression":expr}],"window":window(),"pixelWidth":24,
            "parameter":{"id":letter.to_string(),"start":3,"end":3,"step":1},"frameIndex":0});
        let frame = result("graph.dynamic.frame", q);
        let pts = frame["sample"]["curves"][0]["segments"][0]
            .as_array()
            .unwrap();
        let at_one = pts.iter().find(|p| p[0] == 1.0).unwrap();
        close(&at_one[1], 3.);
    }
}

#[test]
fn solve_reports_the_scanned_intervals_for_each_action() {
    let mut q = json!({"functions":[{"id":"f1","expression":"x"},{"id":"f2","expression":"1"}],
        "window":window(),"selectedId":"f1","otherId":"f2","action":"intersection"});
    // Both the common-domain scan and the residual scan cover 512 intervals.
    assert_eq!(result("graph.solve", q.clone())["searchIntervals"], 1024);
    q["functions"][1]["expression"] = json!("x");
    assert_eq!(result("graph.solve", q.clone())["searchIntervals"], 512);
    q.as_object_mut().unwrap().remove("otherId");
    q["action"] = json!("integral");
    q["bounds"] = json!([0, 2]);
    q["functions"][0]["expression"] = json!("0");
    let integral = result("graph.solve", q.clone());
    assert_eq!(integral["searchIntervals"], 512);
    assert_eq!(integral["truncated"], false);
    assert!(integral["work"].as_u64().unwrap() > 512);
    q["bounds"] = json!([1, 1]);
    assert_eq!(result("graph.solve", q)["searchIntervals"], 0);
}

#[test]
fn addressed_solves_respect_local_coefficients_domains_and_family_ambiguity() {
    let mut q = json!({"functions":[{"id":"f1","expression":"A*x (A=2)","xMin":1},
        {"id":"f2","expression":"y1(x+1)-3"}],"selectedId":"f2","window":window(),
        "action":"root","coefficients":{"A":4}});
    let r = result("graph.solve", q.clone());
    close(&r["points"][0][0], 0.5);
    q["functions"][0]["xMin"] = json!(2);
    assert_eq!(result("graph.solve", q.clone())["points"], json!([]));
    q["functions"][0]["expression"] = json!("A*x [A=1,2]");
    assert_eq!(
        run("graph.solve", q.clone())["error"]["code"],
        "domain_error"
    );
    q["functions"][0] = json!({"id":"f1","expression":"1E-3*x+E"});
    q["coefficients"] = json!({"E":2});
    q["action"] = json!("yCal");
    q["input"] = json!(1);
    close(&result("graph.solve", q)["points"][0][1], -0.998);
}
