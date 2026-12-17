use serde_json::{json, Value};

fn invoke(op: &str, req: Value) -> Value {
    serde_json::from_str(&pcalc_api::call(op, &req.to_string())).unwrap()
}

fn result(op: &str, req: Value) -> Value {
    let v = invoke(op, req);
    assert_eq!(v["ok"], "true", "{v}");
    v["result"].clone()
}

fn conic(model: &str, params: Value) -> Value {
    let mut req = json!({"model": model, "pixelWidth": 32,
        "window":{"xMin":-8,"xMax":8,"yMin":-8,"yMax":8}});
    req[if model == "general" {
        "coefficients"
    } else {
        "params"
    }] = params;
    result("graph.conic.analyze", req)
}

#[test]
fn every_conic_template_matches_its_implicit_equation() {
    let cases = [
        ("parabolaY", json!([2, 1, -1]), json!([2, 0, 0, 1, -1, -1])),
        ("parabolaX", json!([2, 1, -1]), json!([0, 0, 2, -1, 1, -1])),
        (
            "circleCenter",
            json!([1, 2, 3]),
            json!([1, 0, 1, -2, -4, -4]),
        ),
        ("ellipse", json!([1, 2, 3, 2]), json!([4, 0, 9, -8, -36, 4])),
        (
            "hyperbolaX",
            json!([1, 2, 3, 2]),
            json!([4, 0, -9, -8, 36, -68]),
        ),
        (
            "hyperbolaY",
            json!([1, 2, 3, 2]),
            json!([-9, 0, 4, 18, -16, -29]),
        ),
        ("polarConic", json!([2]), json!([1, 0, 1, -4, 0, 0])),
        ("polarConic", json!([3, 1]), json!([0, 0, 1, 6, 0, -9])),
        (
            "parametricConic",
            json!([1, 2, 3, 2]),
            json!([4, 0, 9, -8, -36, 4]),
        ),
    ];
    for (model, params, q) in cases {
        let r = conic(model, params);
        assert_eq!(r, conic("general", q), "{model}");
        assert_eq!(r["arithmeticTier"], "binary64");
        assert_eq!(r["rigorousBound"], Value::Null);
    }
    for (model, key, params) in [
        ("general", "coefficients", json!([1, 2, 3])),
        ("ellipse", "params", json!([1, 2, 0, 4])),
        ("parametricConic", "params", json!([4, 2])),
    ] {
        let r = invoke(
            "graph.conic.analyze",
            json!({"model":model,(key):params,"pixelWidth":32,
                "window":{"xMin":-8,"xMax":8,"yMin":-8,"yMax":8}}),
        );
        assert_eq!(r["ok"], "false");
    }
}

#[test]
fn independent_grid_axes_clip_points_edges_and_sections() {
    let obj = json!({"kind":"explicit","z":"x+y"});
    let scene = result(
        "graph3d.scene",
        json!({"objects":[obj],"xRange":[1,3],
        "yRange":[-2,2],"zRange":[-1,2],"uResolution":2,"vResolution":4}),
    );
    let m = &scene["meshes"][0];
    assert_eq!((m["rows"].as_u64(), m["cols"].as_u64()), (Some(5), Some(3)));
    assert_eq!(m["points"][0], json!([1., -2., -1.]));
    assert_eq!(m["points"][8], Value::Null);
    assert_eq!(m["validCells"][3], false);
    assert_eq!(m["validRowEdges"][5], false);
    assert_eq!(m["validColEdges"][5], false);
    let s = result(
        "graph3d.slice",
        json!({"objects":[obj],"axis":"x","value":2,
        "xRange":[1,3],"yRange":[-2,2],"zRange":[1,3],"uResolution":2,"vResolution":5}),
    );
    let line = s["sections"][0]["polylines"][0].as_array().unwrap();
    assert_eq!(line.first().unwrap(), &json!([-1., 1.]));
    assert_eq!(line.last().unwrap(), &json!([1., 3.]));
    for n in [2, 50] {
        let s = result("graph3d.scene", json!({"objects":[obj],"resolution":n}));
        assert_eq!(s["meshes"][0]["cols"], n + 1);
        assert_eq!(s["meshes"][0]["rows"], n + 1);
    }
    for (key, value) in [
        ("uResolution", json!(1)),
        ("vResolution", json!(51)),
        ("resolution", json!(0)),
        ("zRange", json!([2, 1])),
        ("xRange", json!([2, 2])),
    ] {
        for (op, mut req) in [
            ("graph3d.scene", json!({"objects":[obj]})),
            (
                "graph3d.slice",
                json!({"objects":[obj],"axis":"z","value":0}),
            ),
        ] {
            req[key] = value.clone();
            assert_eq!(invoke(op, req)["ok"], "false");
        }
    }
}

#[test]
fn added_spatial_templates_work_in_scene_trace_and_relationship() {
    let line = json!({"kind":"lineSymmetric","point":[1,2,3],"direction":[0,0,2]});
    let plane = json!({"kind":"planeVectors","point":[0,0,5],"u":[1,0,0],"v":[0,2,0]});
    let sphere = json!({"kind":"sphereExpanded","coefficients":[-2,-4,0,-20]});
    let r = result("graph3d.relate", json!({"first":line,"second":plane}));
    assert_eq!(r["classification"], "ORTHOGONAL");
    assert_eq!(r["exactPoint"], json!(["1", "2", "5"]));
    assert_eq!(r["arithmeticTier"], "mixed");
    assert_eq!(r["exactness"], "approximate");
    let scene = result(
        "graph3d.scene",
        json!({"objects":[line,plane,sphere],"resolution":2}),
    );
    assert_eq!(scene["meshes"][1]["rows"], 3);
    let s = result(
        "graph3d.slice",
        json!({"objects":[sphere],"axis":"z","value":3}),
    );
    assert_eq!(s["sections"][0]["center"], json!([1., 2.]));
    assert_eq!(s["sections"][0]["radius"], 4.);
    let point = json!({"kind":"point3d","point":[1,2,3]});
    let vector = json!({"kind":"vector3d","origin":[1,1,1],"direction":[3,0,2]});
    let scene = result("graph3d.scene", json!({"objects":[point,vector]}));
    assert_eq!(scene["meshes"][0]["points"], json!([[1., 2., 3.]]));
    assert_eq!(
        scene["meshes"][1]["points"],
        json!([[1., 1., 1.], [4., 1., 3.]])
    );
    let slice = result(
        "graph3d.slice",
        json!({"objects":[point,vector],"axis":"z","value":2}),
    );
    assert_eq!(slice["sections"][0]["kind"], "empty");
    assert_eq!(slice["sections"][1]["polylines"], json!([[[2.5, 1.]]]));
    for (axis, expr, want) in [
        ("yOfX", "y=x^2", json!([2., 4., 0.])),
        ("xOfY", "x=y^2", json!([4., 2., 0.])),
    ] {
        let trace = result(
            "graph3d.trace",
            json!({"object":{"kind":"revolveY","expression":expr,
                "profileAxis":axis,"range":[0,4]},"s":2,"t":0}),
        );
        assert_eq!(trace["point"], want);
    }
}

#[test]
fn sa_ex_10_sphere_area_is_independent_of_contour_resolution() {
    for resolution in [2, 17, 50] {
        let r = result(
            "graph3d.slice",
            json!({"objects":[{"kind":"sphere","center":[0,0,0],"radius":5},
            {"kind":"explicit","z":"sin(x)*cos(y)"}],"axis":"z","value":3,"resolution":resolution}),
        );
        let s = &r["sections"][0];
        assert_eq!(s["method"], "analytic");
        assert_eq!(s["areaExact"], "16*pi");
        assert_eq!(s["radius"], 4.);
        assert_eq!(s["area"], 16. * std::f64::consts::PI);
        assert_eq!(
            s["polylines"][0].as_array().unwrap().len(),
            (4 * resolution + 1) as usize
        );
        let sampled = &r["sections"][1];
        assert_eq!(sampled["kind"], "unresolved");
        assert_eq!(sampled["method"], "sampled");
        assert_eq!(sampled["exactness"], "inconclusive");
        assert_eq!(r["exactness"], "inconclusive");
        for entry in [&r, s, sampled] {
            for field in [
                "errorEstimate",
                "rigorousBound",
                "conditionEstimate",
                "residual",
            ] {
                assert_eq!(entry.get(field), Some(&Value::Null));
            }
            assert_eq!(entry["provenance"]["engine"], "graph-core");
            assert!(entry["limitations"]
                .as_array()
                .is_some_and(|l| !l.is_empty()));
        }
    }
}

#[test]
fn translated_expanded_sphere_and_radial_profile_use_analytic_sections() {
    let s = result(
        "graph3d.slice",
        json!({"axis":"z","value":0,"objects":[{
        "kind":"sphereExpanded","a":-268435456,"b":-2,"c":0,"d":18014398509481984_u64}]}),
    );
    assert_eq!(s["sections"][0]["radius"], 1.);
    assert_eq!(s["sections"][0]["areaExact"], "1*pi");
    let s = result(
        "graph3d.slice",
        json!({"axis":"y","value":4,"resolution":2,"objects":[{
        "kind":"revolveY","expression":"y=x^2","profileAxis":"yOfX","range":[-4,4]}]}),
    );
    assert_eq!(s["method"], "analytic");
    assert_eq!(s["sections"][0]["kind"], "circle");
    assert_eq!(s["sections"][0]["radius"], 2.);
    let s = result(
        "graph3d.slice",
        json!({"axis":"z","value":0,"resolution":2,
        "objects":[{"kind":"explicit","z":"x-floor(x)"}]}),
    );
    assert_eq!(s["method"], "sampled");
    assert_eq!(s["sections"][0]["kind"], "unresolved");
    assert_eq!(s["exactness"], "inconclusive");
}
