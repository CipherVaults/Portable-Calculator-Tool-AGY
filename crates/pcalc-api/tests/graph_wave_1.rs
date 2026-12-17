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

#[test]
fn solve_domain_uses_the_overlap_in_either_curve_order() {
    let base = json!({
        "functions":[
            {"id":"f1","expression":"x","xMin":-2,"xMax":1.75},
            {"id":"f2","expression":"0, [1, 2]","xMin":0.5,"xMax":2.5}
        ],
        "window":window(), "action":"intersection"
    });
    for (first, second) in [("f1", "f2"), ("f2", "f1")] {
        let mut q = base.clone();
        q["selectedId"] = json!(first);
        q["otherId"] = json!(second);
        let crossing = result("graph.solve", q.clone());
        assert_eq!(crossing["coverage"], json!([1.0, 1.75]));
        assert_eq!(crossing["points"], json!([]));
        assert_eq!(crossing["intervals"], json!([]));
        q["action"] = json!("areaBetween");
        for bounds in [[-1.0, 0.0], [1.75, 1.750001], [0.999999, 1.0], [0.5, 0.5]] {
            q["bounds"] = json!(bounds);
            let bad = run("graph.solve", q.clone());
            assert_eq!(bad["error"]["code"], "domain_error", "{bad}");
            assert_eq!(
                bad["error"]["message"],
                "Integral bounds exceed the selected curve domain."
            );
        }
        for bounds in [[1.0, 1.75], [1.75, 1.0]] {
            q["bounds"] = json!(bounds);
            close(&result("graph.solve", q.clone())["integral"], 1.03125);
        }
    }
}

#[test]
fn solve_domain_finds_a_narrow_crossing_and_keeps_endpoints() {
    let mut q = json!({
        "functions":[{"id":"f1","expression":"x-1.000002"},
            {"id":"f2","expression":"0 [1.000001,1.000003]"}],
        "window":window(), "action":"intersection","selectedId":"f1","otherId":"f2"
    });
    for (first, second) in [("f1", "f2"), ("f2", "f1")] {
        q["selectedId"] = json!(first);
        q["otherId"] = json!(second);
        let crossing = result("graph.solve", q.clone());
        assert_eq!(crossing["coverage"], json!([1.000001, 1.000003]));
        assert_eq!(crossing["points"].as_array().unwrap().len(), 1);
        close(&crossing["points"][0][0], 1.000002);
    }
    q["functions"][0]["expression"] = json!("x - 1");
    q["functions"][1]["expression"] = json!("0 [1, 2]");
    close(&result("graph.solve", q.clone())["points"][0][0], 1.0);
    q["functions"][0]["xMax"] = json!(-1);
    assert_eq!(run("graph.solve", q)["error"]["code"], "domain_error");
}

#[test]
fn solve_domain_limits_one_curve_without_moving_its_references() {
    let mut q = json!({
        "functions":[{"id":"f1","expression":"x [1,2]","enabled":false},
            {"id":"f2","expression":"y1(x+1) - 1.5 [0.25,0.75]"}],
        "window":window(), "action":"root","selectedId":"f2"
    });
    let root = result("graph.solve", q.clone());
    assert_eq!(root["coverage"], json!([0.25, 0.75]));
    close(&root["points"][0][0], 0.5);
    q["action"] = json!("yCal");
    q["input"] = json!(0.25);
    close(&result("graph.solve", q.clone())["points"][0][1], -0.25);
    q["input"] = json!(0.1);
    assert_eq!(
        run("graph.solve", q.clone())["error"]["code"],
        "domain_error"
    );
    q["functions"][1]["expression"] = json!("y1(x+1) - 1.5 [−1,1]");
    q["input"] = json!(-0.5);
    assert_eq!(run("graph.solve", q)["error"]["code"], "domain_error");
}

#[test]
fn solve_domain_compares_one_shared_endpoint_without_inventing_an_interval() {
    let mut q = json!({
        "functions":[{"id":"f1","expression":"x [0,1]"},
            {"id":"f2","expression":"1 [1,2]"}],
        "window":window(), "action":"intersection"
    });
    for (first, second) in [("f1", "f2"), ("f2", "f1")] {
        q["selectedId"] = json!(first);
        q["otherId"] = json!(second);
        let crossing = result("graph.solve", q.clone());
        assert_eq!(crossing["points"], json!([[1.0, 1.0]]));
        assert_eq!(crossing["coverage"], json!([1.0, 1.0]));
        assert_eq!(crossing["searchIntervals"], 0);
        assert_eq!(crossing["intervals"], json!([]));
        assert_eq!(crossing["method"], "direct_evaluation");
    }
    for rhs in ["1.000000000001 [1,2]", "sqrt(-x) [1,2]"] {
        q["functions"][1]["expression"] = json!(rhs);
        assert_eq!(result("graph.solve", q.clone())["points"], json!([]));
    }
    let mut single = json!({"functions":[{"id":"f1","expression":"x - 1 [0,1]"}],
        "window":{"xMin":1,"xMax":3,"yMin":-3,"yMax":3}, "action":"root", "selectedId":"f1"});
    assert_eq!(
        result("graph.solve", single.clone())["points"],
        json!([[1.0, 0.0]])
    );
    single["action"] = json!("xCal");
    single["input"] = json!(1.0);
    assert_eq!(result("graph.solve", single)["points"], json!([]));
}

#[test]
fn solve_domain_does_not_flatten_a_narrow_search_to_one_point_or_one_curve() {
    let mut q = json!({"functions":[{"id":"f1","expression":"x"},
        {"id":"f2","expression":"x [0,1e-13]"}], "window":window(),
        "action":"intersection","selectedId":"f1","otherId":"f2"});
    let same = result("graph.solve", q.clone());
    assert_eq!(same["intervals"], json!([[0.0, 1e-13]]));
    assert_eq!(same["points"], json!([]));
    for (a, b) in [
        ("x", "x+1e-12"),
        ("1e12", "1000000000001"),
        ("x - 1", "0 [1.000000000001,1.000000000002]"),
    ] {
        q["functions"][0]["expression"] = json!(a);
        q["functions"][1]["expression"] = json!(b);
        let no_crossing = result("graph.solve", q.clone());
        assert_eq!(no_crossing["points"], json!([]), "{a} and {b}");
        assert_eq!(no_crossing["intervals"], json!([]), "{a} and {b}");
    }
    q["functions"][0]["expression"] = json!("x-2e-12");
    q["functions"][1]["expression"] = json!("0 [1e-12,4e-12]");
    let tiny = result("graph.solve", q.clone());
    assert_eq!(tiny["points"], json!([[2e-12, 0.0]]));
    assert_eq!(tiny["intervals"], json!([]));
    q["functions"][0]["expression"] = json!("(x-1.000000001)*(x-1.000000003)");
    q["functions"][1]["expression"] = json!("0 [1.0000000005,1.0000000035]");
    let pair = result("graph.solve", q);
    assert_eq!(
        pair["points"],
        json!([[1.000000001, 0.0], [1.000000003, 0.0]])
    );
}

#[test]
fn solve_domain_sign_changes_survive_scaling_and_reject_jumps() {
    let mut q = json!({"functions":[{"id":"f1","expression":"x"}],
        "window":window(),"action":"root","selectedId":"f1"});
    for scale in ["1", "1e-200", "1e200"] {
        q["functions"][0]["expression"] = json!(format!("{scale}*(x-1.00001) [1,2]"));
        assert_eq!(
            result("graph.solve", q.clone())["points"],
            json!([[1.00001, 0.0]]),
            "{scale}"
        );
        q["functions"][0]["expression"] = json!(format!("{scale}*(floor(x)-0.5) [0,2]"));
        assert_eq!(
            result("graph.solve", q.clone())["points"],
            json!([]),
            "jump at {scale}"
        );
    }
}

fn dynamic_request(expression: &str) -> Value {
    json!({"functions":[{"id":"f1","expression":expression}],
        "parameter":{"id":"A","start":-1,"end":1,"step":1},
        "frameIndex":0,"window":window(),"pixelWidth":24})
}

#[test]
fn dynamic_domains_intersect_the_row_limits_and_do_not_rewrite_the_input() {
    let mut q = dynamic_request("y=A+x,[-1,2]");
    q["functions"][0]["xMin"] = json!(-2);
    q["functions"][0]["xMax"] = json!(1);
    for frame in 0..3 {
        q["frameIndex"] = json!(frame);
        let out = result("graph.dynamic.frame", q.clone());
        let line = &out["sample"]["curves"][0];
        assert_eq!(line["expression"], "y=A+x,[-1,2]");
        let path = line["segments"][0].as_array().unwrap();
        assert_eq!(path.len(), 25);
        for (k, p) in path.iter().enumerate() {
            let x = -1.0 + k as f64 / 12.0;
            close(&p[0], x);
            close(&p[1], x + f64::from(frame) - 1.0);
        }
    }
    q["functions"][0]["xMin"] = json!(-3);
    q["functions"][0]["xMax"] = json!(-2);
    assert_eq!(
        result("graph.dynamic.frame", q)["sample"]["curves"][0]["segments"],
        json!([])
    );
}

#[test]
fn dynamic_relations_match_pointwise_predicates_at_every_pixel_center() {
    let mut q = dynamic_request("y>A+x,[-1,2]");
    q["functions"]
        .as_array_mut()
        .unwrap()
        .push(json!({"id":"f2","expression":"x≤1"}));
    q["functions"]
        .as_array_mut()
        .unwrap()
        .push(json!({"id":"f3","expression":"x=A+y"}));
    for (frame, region) in [(0, "union"), (1, "intersection"), (2, "union")] {
        q["frameIndex"] = json!(frame);
        q["region"] = json!(region);
        let sample = &result("graph.dynamic.frame", q.clone())["sample"];
        assert_eq!(sample["curves"][0]["dashed"], true);
        assert_eq!(sample["curves"][1]["dashed"], false);
        let a = f64::from(frame) - 1.0;
        let vertical = &sample["curves"][2];
        assert_eq!(vertical["horizontal"], true);
        let path = vertical["segments"][0].as_array().unwrap();
        assert_eq!(path.len(), 25);
        for p in path {
            close(&p[0], a + p[1].as_f64().unwrap());
        }
        let w = sample["grid"][0].as_u64().unwrap() as usize;
        let h = sample["grid"][1].as_u64().unwrap() as usize;
        assert!(w > 0 && h > 0);
        let mut masks = vec![vec![0; w]; h];
        for run in sample["regionRuns"].as_array().unwrap() {
            let idx = |i: usize| run[i].as_u64().unwrap() as usize;
            let (y, lo, hi, mask) = (idx(0), idx(1), idx(2), idx(3));
            assert!(lo < hi && hi <= w && mask > 0);
            for x in &mut masks[y][lo..hi] {
                assert_eq!(*x, 0);
                *x = mask;
            }
        }
        for (j, row) in masks.iter().enumerate() {
            let y = 4.0 - (j as f64 + 0.5) * 8.0 / h as f64;
            for (i, &cell) in row.iter().enumerate() {
                let x = -3.0 + (i as f64 + 0.5) * 6.0 / w as f64;
                let inside = usize::from((-1.0..=2.0).contains(&x) && y > a + x)
                    | (usize::from(x <= 1.0) << 1);
                assert_eq!(
                    cell,
                    if region == "intersection" && inside != 3 {
                        0
                    } else {
                        inside
                    },
                    "{x} {y}"
                );
            }
        }
    }
}

#[test]
fn dynamic_family_sweeps_keep_fixed_and_local_coefficients_distinct() {
    let mut q = dynamic_request("A*x+B+C,[B=2,3]");
    q["fixedCoefficients"] = json!({"C":4});
    q["functions"]
        .as_array_mut()
        .unwrap()
        .push(json!({"id":"f2","expression":"A*x+{1,2}"}));
    let out = result("graph.dynamic.frame", q.clone());
    let curves = out["sample"]["curves"].as_array().unwrap();
    assert_eq!(curves.len(), 4);
    for (i, b) in [6., 7., 1., 2.].iter().enumerate() {
        assert_eq!(curves[i]["familyIndex"], i % 2);
        close(&curves[i]["segments"][0][0][1], 3.0 + b);
        close(&curves[i]["segments"][0][24][1], b - 3.0);
    }
    for expr in ["A*x,[a=1,2]", "A*x (A=9)", "A*x,[C=0,1]"] {
        q["functions"][0]["expression"] = json!(expr);
        let out = run("graph.dynamic.frame", q.clone());
        assert_eq!(out["ok"], "false");
        assert_eq!(out["error"]["field"], "functions[0].expression");
    }
}

#[test]
fn dynamic_projected_curve_limits_apply_to_the_parameter_in_degrees() {
    let mut q = dynamic_request("A*sin(t),[30,120]");
    q["angleUnit"] = json!("deg");
    q["plotType"] = json!("parametric");
    q["parameterMin"] = json!(0);
    q["parameterMax"] = json!(90);
    q["functions"][0]["xExpression"] = json!("t/90");
    let out = result("graph.dynamic.frame", q.clone());
    let path = out["sample"]["curves"][0]["segments"][0]
        .as_array()
        .unwrap();
    assert_eq!(path.len(), 25);
    close(&path[0][0], 1.0 / 3.0);
    close(&path[0][1], -0.5);
    close(&path[24][0], 1.0);
    close(&path[24][1], -1.0);
    q["plotType"] = json!("polar");
    q["functions"][0] = json!({"id":"f1","expression":"A+3,[0,180]","parameterMin":45});
    let p = &result("graph.dynamic.frame", q)["sample"]["curves"][0]["segments"][0];
    close(&p[0][0], std::f64::consts::SQRT_2);
    close(&p[24][1], 2.0);
}

#[test]
fn dynamic_relations_do_not_shadow_coordinates_or_constants() {
    for c in 'A'..='Z' {
        let mut q = dynamic_request(&format!("y={c}*x+1E-2,[-1,1]"));
        q["parameter"]["id"] = json!(c);
        let out = result("graph.dynamic.frame", q.clone());
        let p = &out["sample"]["curves"][0]["segments"][0];
        close(&p[0][1], 1.01);
        close(&p[24][1], -0.99);
    }
    let mut q = dynamic_request("y=X*x+Y+E-e+T");
    q["parameter"]["id"] = json!("X");
    q["fixedCoefficients"] = json!({"Y":1,"E":4,"T":3});
    let out = result("graph.dynamic.frame", q);
    close(
        &out["sample"]["curves"][0]["segments"][0][0][1],
        11.0 - std::f64::consts::E,
    );
}

#[test]
fn dynamic_suffix_errors_do_not_silently_produce_an_unrestricted_graph() {
    for bad in [
        "y=x,[1,1]",
        "x,[3,2]",
        "x,[1,]",
        "x,[0,inf]",
        "x,[0,1,2]",
        "x,[1,2",
        "x,[1,2]a",
    ] {
        let err = run("graph.dynamic.frame", dynamic_request(bad));
        assert_eq!(err["ok"], "false", "{bad}");
        assert_eq!(err["error"]["field"], "functions[0].expression");
    }
    let mut q = dynamic_request("x<2");
    q["pixelWidth"] = json!(1);
    assert_eq!(
        run("graph.dynamic.frame", q.clone())["error"]["code"],
        "invalid_pixel_width"
    );
    q["pixelWidth"] = json!(24);
    q["plotType"] = json!("polar");
    assert_eq!(run("graph.dynamic.frame", q)["ok"], "false");
}

#[test]
fn enabled_graphs_ignore_unrelated_disabled_errors_but_validate_references() {
    let mut q = dynamic_request("y=A*x,[−1,1]");
    q["functions"]
        .as_array_mut()
        .unwrap()
        .push(json!({"id":"f2","expression":"x,[2,1]","enabled":false}));
    for op in ["graph.dynamic.frame", "graph.explore"] {
        let mut req = if op == "graph.explore" {
            json!({"functions":q["functions"],"window":window(),"coefficient":-1})
        } else {
            q.clone()
        };
        let out = result(op, req.clone());
        let curves = if op == "graph.explore" {
            &out["curves"]
        } else {
            &out["sample"]["curves"]
        };
        assert_eq!(curves.as_array().unwrap().len(), 1);
        assert_eq!(curves[0]["segments"][0][0], json!([-1., 1.]));
        req["functions"][0]["expression"] = json!("y2(x)");
        let err = run(op, req.clone());
        assert_eq!(err["ok"], "false");
        assert_eq!(err["error"]["field"], "functions[1].expression");
        req["functions"][1]["expression"] = json!("x+1");
        let out = result(op, req);
        let curve = if op == "graph.explore" {
            &out["curves"][0]
        } else {
            &out["sample"]["curves"][0]
        };
        assert_eq!(curve["segments"][0][0], json!([-3., -2.]));
    }
}

#[test]
fn dynamic_implicit_products_match_graph_without_requiring_an_equals_prefix() {
    for (expr, expected) in [
        ("Ax", -1.0),
        ("Asin(x)", -1.0_f64.sin()),
        ("asin(x)", std::f64::consts::FRAC_PI_2),
    ] {
        let q = dynamic_request(expr);
        let out = result("graph.dynamic.frame", q);
        let path = &out["sample"]["curves"][0]["segments"];
        let one = path
            .as_array()
            .unwrap()
            .iter()
            .flat_map(|p| p.as_array().unwrap())
            .find(|p| p[0] == 1.0)
            .unwrap();
        close(&one[1], expected);
    }
    let q = dynamic_request("y=B*x");
    assert_eq!(run("graph.dynamic.frame", q)["ok"], "false");
    let mut q = dynamic_request("y=A*x,[−1,1]");
    q["parameter"]["id"] = json!("B");
    assert_eq!(run("graph.dynamic.frame", q)["ok"], "false");
}

fn sweep(start: f64, end: f64, step: f64, index: u32) -> Value {
    let mut q = dynamic_request("A*0+x");
    q["parameter"] = json!({"id":"A","start":start,"end":end,"step":step});
    q["frameIndex"] = json!(index);
    run("graph.dynamic.frame", q)
}

#[test]
fn sweep_uses_the_requested_endpoint_only_on_a_landing() {
    for (a, b, h, n, last) in [
        (0.0, 0.3, 0.1, 4, 0.3),
        (0.3, 0.0, -0.1, 4, 0.0),
        (-0.7, 0.0, 0.1, 8, 0.0),
        (100.0, 100.3, 0.1, 4, 100.3),
        (6.4, 6.6, 0.2, 2, 6.6),
        (6.6, 6.4, -0.2, 2, 6.4),
        (0.0, 0.9999999999999999, 0.1, 10, 0.9),
        (100.3, 100.0, -0.1, 4, 100.0),
        (1.0, -1.0, -0.25, 9, -1.0),
        (0.0, 1.0, 0.375, 3, 0.75),
        (1.0, 0.0, -0.375, 3, 0.25),
        (0.0, 0.999999999, 0.1, 10, 0.9),
        (2.0, 2.0, -1.0, 1, 2.0),
        (1.0, 1.01, 1.0, 1, 1.0),
        (1.0, 200.0, 1.0, 200, 200.0),
    ] {
        let final_frame = sweep(a, b, h, n - 1);
        assert_eq!(final_frame["ok"], "true", "{a} {b} {h} {n}: {final_frame}");
        assert_eq!(final_frame["result"]["frameCount"], n);
        assert_eq!(
            final_frame["result"]["parameterValue"].as_f64(),
            Some(last),
            "{a} {b} {h}"
        );
        assert_eq!(sweep(a, b, h, n)["ok"], "false");
    }
}

#[test]
fn sweep_handles_finite_frames_even_when_subtraction_or_multiplication_overflows() {
    for (a, b, h) in [(-f64::MAX, f64::MAX, f64::MAX), (1e308, -1e308, -1e308)] {
        for (i, v) in [a, 0.0, b].into_iter().enumerate() {
            let answer = sweep(a, b, h, i as u32);
            assert_eq!(answer["ok"], "true", "{answer}");
            assert_eq!(answer["result"]["frameCount"], 3);
            assert_eq!(answer["result"]["parameterValue"].as_f64(), Some(v));
        }
    }
}

#[test]
fn sweep_rejects_duplicate_rounded_frames_even_before_playback_starts() {
    // Adding one to 2^53 produces 2^53. In the second case the first
    // addition works and the later one is lost. Check the whole sweep.
    let a = 9007199254740992.0;
    for (start, end, step) in [
        (a, a + 4.0, 1.0),
        (a - 1.0, a + 2.0, 1.0),
        (-a, -a - 2.0, -1.0),
    ] {
        let answer = sweep(start, end, step, 0);
        assert_eq!(answer["ok"], "false");
        assert_eq!(answer["error"]["field"], "parameter.step");
    }
}

#[test]
fn sweep_validates_direction_before_dividing_and_respects_the_cap() {
    let tiny = f64::from_bits(1);
    for (start, end, step) in [
        (0.0, 1.0, 0.0),
        (1.0, 0.0, 1.0),
        (0.0, tiny, -f64::MAX),
        (0.0, -tiny, f64::MAX),
        (0.0, 200.0, 1.0),
        (0.0, 1.0, tiny),
    ] {
        assert_eq!(
            sweep(start, end, step, 0)["ok"],
            "false",
            "{start} {end} {step}"
        );
    }
    let single = sweep(0.0, tiny, f64::MAX, 0);
    assert_eq!(single["result"]["frameCount"], 1);
    assert_eq!(single["result"]["parameterValue"].as_f64(), Some(0.0));
    let small = sweep(tiny, 4.0 * tiny, tiny, 3);
    assert_eq!(small["result"]["frameCount"], 4);
    assert_eq!(small["result"]["parameterValue"].as_f64(), Some(4.0 * tiny));
}

#[test]
fn decimal_sweep_reaches_zero_in_both_directions() {
    for (i, expected) in [-0.3, -0.2, -0.1, 0.0, 0.1, 0.2, 0.3]
        .into_iter()
        .enumerate()
    {
        for (a, b, h, j) in [(-0.3, 0.3, 0.1, i), (0.3, -0.3, -0.1, 6 - i)] {
            let reply = sweep(a, b, h, j as u32);
            assert_eq!(reply["result"]["frameCount"], 7);
            assert_eq!(reply["result"]["parameterValue"].as_f64(), Some(expected));
        }
    }
}
