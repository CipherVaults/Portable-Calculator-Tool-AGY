use serde_json::{json, Value};
fn invoke(op: &str, req: Value) -> Value {
    serde_json::from_str(&pcalc_api::call(op, &req.to_string())).unwrap()
}
fn ok(op: &str, req: Value) -> Value {
    let v = invoke(op, req);
    assert_eq!(v["ok"], "true", "{v}");
    v["result"].clone()
}
fn line(p: [f64; 3], u: [f64; 3]) -> Value {
    json!({"kind":"line","point":p,"direction":u})
}
fn relation(a: Value, b: Value) -> Value {
    ok("graph3d.relate", json!({"first":a,"second":b}))
}
fn near(value: &Value, want: f64) {
    let x = value.as_f64().unwrap();
    assert!(
        (x - want).abs() <= 1e-12 * (1.0 + want.abs()),
        "{x} != {want}"
    );
}
#[test]
fn incidence_is_independent_of_translations_and_direction_scales() {
    let x = line([0., 0., 0.], [1., 0., 0.]);
    let p = relation(x.clone(), line([1e16, 1., 0.], [-1e-60, 0., 0.]));
    assert_eq!(p["classification"], "PARALLEL");
    near(&p["distance"], 1.);
    let c = relation(x.clone(), line([0., 1., 0.], [1., 1e-18, 0.]));
    assert_eq!(c["classification"], "INTERSECT");
    near(&c["point"][0], -1e18);
    assert_eq!(
        relation(x.clone(), line([0., 0., 1e-90], [0., 1e-70, 0.]))["classification"],
        "SKEW LINES"
    );
    assert_eq!(
        relation(
            x.clone(),
            json!({"kind":"plane","normal":[0,1,0],"offset":0})
        )["classification"],
        "ON THE PLANE"
    );
    let c = relation(x, json!({"kind":"plane","normal":[3,0,0],"offset":8}));
    assert_eq!(c["classification"], "ORTHOGONAL");
    near(&c["point"][0], 8. / 3.);
    assert_eq!(c["exactPoint"], json!(["8/3", "0", "0"]));
}
#[test]
fn plane_plane_line_respects_both_equations() {
    let r = relation(
        json!({"kind":"planePoints","a":[2,0,0],"b":[0,2,0],"c":[0,0,2]}),
        json!({"kind":"plane","normal":[2,0,0],"offset":3}),
    );
    let p = &r["line"]["point"];
    let d = &r["line"]["direction"];
    near(&p[0], 1.5);
    near(&json!(p[1].as_f64().unwrap() + p[2].as_f64().unwrap()), 0.5);
    near(&d[0], 0.);
    near(&json!(d[1].as_f64().unwrap() + d[2].as_f64().unwrap()), 0.);
    assert_eq!(
        relation(
            json!({"kind":"plane","normal":[2,-4,1],"offset":8}),
            json!({"kind":"plane","normal":[-6,12,-3],"offset":-24})
        )["classification"],
        "COINCIDENT"
    );
}
fn cut(object: Value, axis: &str, value: f64) -> Value {
    ok(
        "graph3d.slice",
        json!({"objects":[object],"axis":axis,"value":value}),
    )["sections"][0]
        .clone()
}
#[test]
fn analytic_boundaries_include_tangencies_caps_and_clipped_conics() {
    let s = cut(
        json!({"kind":"sphere","center":[3,-1,2],"radius":2}),
        "y",
        1.,
    );
    assert_eq!(s["kind"], "point");
    assert_eq!(s["polylines"], json!([[[3.0, 2.0]]]));
    let s = cut(
        json!({"kind":"cone","apex":[-1,2,0],"radius":4,"height":8,"axis":[0,0,7]}),
        "z",
        3.,
    );
    near(&s["radius"], 1.5);
    for object in [
        json!({"kind":"cylinder","center":[0,0,0],"axis":[3,0,4],"height":2,"radius":2}),
        json!({"kind":"cone","apex":[0,0,-1],"axis":[3,0,4],"height":2,"radius":2}),
    ] {
        let s = cut(object, "z", 0.);
        let paths = s["polylines"][0].as_array().unwrap();
        assert_eq!(paths.first(), paths.last());
        let q = s["coefficients"].as_array().unwrap();
        let v = |i: usize| q[i].as_f64().unwrap();
        for p in paths {
            let (x, y) = (p[0].as_f64().unwrap(), p[1].as_f64().unwrap());
            assert!(
                (v(0) * x * x + v(1) * x * y + v(2) * y * y + v(3) * x + v(4) * y + v(5)).abs()
                    < 2e-12
            );
        }
    }
    assert_eq!(
        cut(json!({"kind":"plane","normal":[0,1,0],"offset":4}), "y", 4.)["polylines"][0]
            .as_array()
            .unwrap()
            .len(),
        5
    );
}
#[test]
fn original_equations_drive_trace_and_contours() {
    let obj = json!({"kind":"explicit","z":"Z = X^2 + Y^2"});
    let point = ok("graph3d.trace", json!({"object":obj,"s":-2,"t":3}));
    near(&point["point"][2], 13.);
    let s = cut(obj, "z", 1.25);
    let lines = s["polylines"].as_array().unwrap();
    assert!(!lines.is_empty());
    for p in lines.iter().flat_map(|l| l.as_array().unwrap()) {
        let x = p[0].as_f64().unwrap();
        let y = p[1].as_f64().unwrap();
        assert!((x * x + y * y - 1.25).abs() < 1e-12);
    }
    let obj = json!({"kind":"parametric","x":"cos(s)","y":"sin(s)","z":"s","sRange":[-3,3]});
    let s = cut(obj, "z", 1.);
    near(&s["polylines"][0][0][0], 1_f64.cos());
    let obj = json!({"kind":"revolveY","expression":"x=2*y","range":[0,3]});
    near(&cut(obj, "y", 2.)["radius"], 4.);
}
#[test]
fn invalid_geometry_and_nested_unrecognized_fields_are_rejected() {
    for object in [
        json!({"kind":"planePoints","a":[0,1,0],"b":[0,2,0],"c":[0,3,0]}),
        json!({"kind":"line","point":[1,1,1],"direction":[0,0,0]}),
        json!({"kind":"sphere","center":[0,0,0],"radius":-2}),
        json!({"kind":"explicit","z":"y+unknown(1)"}),
        json!({"kind":"line","point":[1,2,3],"direction":[1,1,0],"typo":1}),
    ] {
        assert_eq!(
            invoke("graph3d.scene", json!({"objects":[object]}))["ok"],
            "false"
        );
    }
    let object = json!({"kind":"explicit","z":"x+y"});
    assert_eq!(
        invoke("graph3d.scene", json!({"objects":vec![object;4]}))["ok"],
        "false"
    );
}

#[test]
fn tangent_levels_do_not_depend_on_the_parameter_mesh() {
    let torus = json!({"kind":"parametric","x":"(3+cos(t))*cos(s)","y":"(3+cos(t))*sin(s)","z":"sin(t)","sRange":[-4,4],"tRange":[-4,4]});
    let ring = cut(torus, "z", 1.);
    assert_eq!(ring["method"], "analytic");
    assert_eq!(ring["polylines"].as_array().unwrap().len(), 1);
    let points = ring["polylines"][0].as_array().unwrap();
    assert!(points.len() > 24);
    for p in points {
        near(
            &json!(p[0].as_f64().unwrap().hypot(p[1].as_f64().unwrap())),
            3.,
        );
    }
    let helix = json!({"kind":"parametric","x":"1+2*cos(s)","y":"sin(s)","z":"s","sRange":[-1,4]});
    let tangent = cut(helix, "x", -1.);
    assert_eq!(tangent["kind"], "point");
    near(&tangent["polylines"][0][0][0], 0.);
    near(&tangent["polylines"][0][0][1], std::f64::consts::PI);

    let cyl = json!({"kind":"revolveX","expression":"1","range":[-2,2]});
    let r = ok(
        "graph3d.slice",
        json!({"objects":[cyl],"axis":"y","value":-1,"resolution":7,"extent":4}),
    );
    assert_eq!(r["extent"], 4.0);
    assert_eq!(r["resolution"], 7);
    assert_eq!(
        r["sections"][0]["polylines"],
        json!([[[-2.0, 0.0], [2.0, 0.0]]])
    );
    let rev = json!({"kind":"revolveY","expression":"1-(y-0.13)^2","range":[-0.8,0.8]});
    let tangent = cut(rev, "x", 1.);
    assert_eq!(tangent["kind"], "point");
    near(&tangent["polylines"][0][0][0], 0.13);
}

#[test]
fn manual_contours_split_poles_and_identify_inconclusive_searches() {
    let rational = json!({"kind":"explicit","z":"1/(y-0.1)"});
    let s = cut(rational, "x", 0.);
    let paths = s["polylines"].as_array().unwrap();
    assert_eq!(paths.len(), 2);
    for path in paths {
        let points = path.as_array().unwrap();
        assert!(points.len() > 8);
        assert!(
            points.iter().all(|p| p[0].as_f64().unwrap() < 0.1)
                || points.iter().all(|p| p[0].as_f64().unwrap() > 0.1)
        );
    }
    let unsolved = json!({"kind":"explicit","z":"sin(x)*cos(y)"});
    let s = cut(unsolved, "z", 4.);
    assert_eq!(s["kind"], "unresolved");
    assert_eq!(s["method"], "sampled");
    assert!(s["equation"].as_str().unwrap().contains("X,Y ∈ [-5, 5]"));
}
