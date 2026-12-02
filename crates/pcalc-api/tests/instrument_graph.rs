use pcalc_api::call;
use serde_json::{json, Value};

fn window() -> Value {
    json!({"xMin":-4,"xMax":4,"yMin":-3,"yMax":3})
}
fn run(op: &str, r: &Value) -> Value {
    serde_json::from_str(&call(op, &r.to_string())).unwrap()
}
fn result(op: &str, r: &Value) -> Value {
    let out = run(op, r);
    assert_eq!(out["ok"], "true", "{out}");
    out["result"].clone()
}
fn near(v: &Value, expected: f64) {
    assert!(
        (v.as_f64().unwrap() - expected).abs() < 1e-6,
        "{v} != {expected}"
    );
}
fn solve(action: &str, left: &str, right: &str, args: Value) -> Value {
    let mut req = json!({"functions":[{"id":"u","expression":left},{"id":"v","expression":right}],
        "selectedId":"u","window":window(),"action":action});
    req.as_object_mut()
        .unwrap()
        .extend(args.as_object().unwrap().clone());
    run("graph.solve", &req)
}
#[test]
fn x_cal_crossing_tangency_and_pole() {
    let res = solve("xCal", "x^2", "0", json!({"input":1}))["result"].clone();
    assert_eq!(res["points"].as_array().unwrap().len(), 2);
    near(&res["points"][0][0], -1.0);
    near(&res["points"][1][0], 1.0);
    let tangent = solve("root", "(x-0.37)^2", "0", json!({}));
    near(&tangent["result"]["points"][0][0], 0.37);
    let pole = solve("root", "1/(x-0.37)", "0", json!({}));
    assert_eq!(pole["result"]["points"], json!([]));
    let curves = solve("intersection", "x^2", "1", json!({"otherId":"v"}));
    near(&curves["result"]["points"][0][0], -1.0);
    let overlap = solve("intersection", "x^2", "x^2", json!({"otherId":"v"}));
    assert_eq!(overlap["result"]["intervals"], json!([[-4.0, 4.0]]));
}
#[test]
fn addressed_extrema_intercept_and_integral() {
    for (action, expression, x, y) in [
        ("minimum", "x^2-4*x+1", 2.0, -3.0),
        ("maximum", "-x^2+6*x-5", 3.0, 4.0),
    ] {
        let point = solve(action, expression, "0", json!({}))["result"]["points"][0].clone();
        assert!((point[0].as_f64().unwrap() - x).abs() <= 1e-12);
        assert!((point[1].as_f64().unwrap() - y).abs() <= 1e-12);
    }
    for (action, expr, input, y) in [
        ("maximum", "-x^2+3", json!({}), 3.0),
        ("minimum", "x^2-2", json!({}), -2.0),
        ("yIntercept", "2x+5", json!({}), 5.0),
        ("yCal", "x/5-0.5", json!({"input":-0.5}), -0.6),
    ] {
        near(
            &solve(action, expr, "0", input)["result"]["points"][0][1],
            y,
        );
    }
    near(
        &solve("integral", "x^3-x", "0", json!({"bounds":[0,-1]}))["result"]["integral"],
        -0.25,
    );
    let area = solve(
        "areaBetween",
        "x",
        "-x",
        json!({"otherId":"v","bounds":[-1,1]}),
    );
    near(&area["result"]["integral"], 2.0);
    assert_eq!(area["result"]["polygons"].as_array().unwrap().len(), 2);
    assert_eq!(
        solve("integral", "1/x", "0", json!({"bounds":[-1,1]}))["ok"],
        "false"
    );
    assert_eq!(
        solve("root", "x", "0", json!({"bounds":[-1,1]}))["ok"],
        "false"
    );
}
#[test]
fn conic_features_and_separate_branches() {
    let conic = |c: [f64; 6]| {
        result(
            "graph.conic.analyze",
            &json!({"model":"general","coefficients":c,"pixelWidth":64,"window":window()}),
        )
    };
    let ellipse = conic([4., 0., 9., 0., 0., -36.]);
    assert_eq!(ellipse["kind"], "ellipse");
    near(&ellipse["features"]["eccentricity"], 5f64.sqrt() / 3.);
    near(
        &ellipse["features"]["foci"][0][0]
            .as_f64()
            .unwrap()
            .abs()
            .into(),
        5f64.sqrt(),
    );
    let rotated = conic([6.5, -5., 6.5, 0., 0., -36.]);
    assert_eq!(rotated["kind"], "ellipse");
    near(&rotated["features"]["eccentricity"], 5f64.sqrt() / 3.);
    let parabola = conic([0., 0., 1., -4., 0., 0.]);
    assert_eq!(parabola["kind"], "parabola");
    near(&parabola["features"]["foci"][0][0], 1.);
    let line = &parabola["features"]["directrices"][0];
    near(
        &(-line[2].as_f64().unwrap() / line[0].as_f64().unwrap()).into(),
        -1.,
    );
    let hyperbola = conic([1., 0., -1., 0., 0., -1.]);
    assert_eq!(hyperbola["segments"].as_array().unwrap().len(), 2);
    assert_eq!(
        hyperbola["features"]["asymptotes"]
            .as_array()
            .unwrap()
            .len(),
        2
    );
    assert_eq!(conic([1., 0., 1., 0., 0., -4.])["kind"], "circle");
    assert_eq!(
        conic([1., 0., -1., 0., 0., 0.])["kind"],
        "intersectingLines"
    );
    assert_eq!(conic([1., 0., 1., 0., 0., 1.])["kind"], "empty");
}
#[test]
fn dynamic_binding_and_projected_coordinates() {
    for (i, y) in [-4., 0., 4.].into_iter().enumerate() {
        let q = json!({"functions":[{"id":"u","expression":"A*x^2"}],"window":window(),"pixelWidth":32,
            "parameter":{"id":"A","start":-1,"end":1,"step":1},"frameIndex":i});
        let res = result("graph.dynamic.frame", &q);
        let points = res["sample"]["curves"][0]["segments"]
            .as_array()
            .unwrap()
            .iter()
            .flat_map(|seg| seg.as_array().unwrap());
        let at_two = points.into_iter().find(|p| p[0] == 2.0).unwrap();
        near(&at_two[1], y);
    }
    let q = json!({"plotType":"parametric","functions":[{"id":"c","xExpression":"cos(t)","expression":"sin(t)"}],
        "parameterStart":90,"parameterStep":45,"count":2,"angleUnit":"deg"});
    let p = result("graph.projectedTable", &q);
    near(&p["rows"][0]["values"][0]["xCoordinate"], 0.);
    near(&p["rows"][0]["values"][0]["y"], 1.);
}
