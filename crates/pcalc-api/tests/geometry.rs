use serde_json::{json, Value};

fn response(op: &str, req: &Value) -> Value {
    serde_json::from_str(&pcalc_api::call(op, &req.to_string())).unwrap()
}
fn ok(op: &str, req: Value) -> Value {
    let result = response(op, &req);
    assert_eq!(result["ok"], "true", "{result}");
    result["result"].clone()
}
fn point(id: &str, x: f64, y: f64) -> Value {
    json!({"id":id,"kind":"point","x":x,"y":y})
}
fn obj(id: &str, kind: &str, refs: &[&str]) -> Value {
    json!({"id":id,"kind":kind,"refs":refs})
}
fn measure(kind: &str, refs: &[&str]) -> Value {
    json!({"kind":kind,"refs":refs})
}
fn near(v: &Value, want: f64) {
    let x = v.as_f64().unwrap();
    assert!((x - want).abs() < 1e-8 * (1. + want.abs()), "{x} vs {want}");
}

#[test]
fn right_angle_and_length_locks_hold_when_each_vertex_is_dragged() {
    let objects = vec![point("A", 0., 0.), point("B", 3., 0.), point("C", 3., 4.)];
    for id in ["A", "B", "C"] {
        for (x, y) in [(-4.5, 6.25), (7.5, -1.25), (3., 3.)] {
            let s = ok(
                "geometry.scene",
                json!({"objects":objects,"drag":{"id":id,"x":x,"y":y},
            "constraints":[{"kind":"length","refs":["A","B"],"value":5},{"kind":"angle","refs":["A","B","C"],"value":90}],
            "measures":[measure("angle",&["A","B","C"]),measure("distance",&["A","B"]),measure("distance",&["B","C"]),measure("distance",&["A","C"]),{"kind":"expression","expression":"@2^2+@3^2-@4^2"}]}),
            );
            near(&s["values"][0], 90.);
            near(&s["values"][1], 5.);
            near(&s["values"][4], 0.);
            let dragged = s["objects"]
                .as_array()
                .unwrap()
                .iter()
                .find(|o| o["id"] == id)
                .unwrap();
            near(&dragged["points"][0][0], x);
            near(&dragged["points"][0][1], y);
        }
    }
}
#[test]
fn shared_endpoints_in_equal_parallel_and_perpendicular_locks() {
    let objects = vec![
        point("A", 0., 0.),
        point("B", 2., 0.),
        point("C", 3., 2.),
        point("D", 0., 2.),
    ];
    let s = ok(
        "geometry.scene",
        json!({"objects":objects,
        "constraints":[{"kind":"parallel","refs":["A","B","D","C"]},{"kind":"perpendicular","refs":["A","B","B","C"]},{"kind":"congruent","refs":["A","B","B","C"]}],
        "drag":{"id":"C","x":4,"y":4},"measures":[measure("angle",&["A","B","C"]),measure("distance",&["A","B"]),measure("distance",&["B","C"])]}),
    );
    near(&s["values"][0], 90.);
    near(&s["values"][1], s["values"][2].as_f64().unwrap());
    let p = |i: usize| {
        s["objects"][i]["points"][0]
            .as_array()
            .unwrap()
            .iter()
            .map(|v| v.as_f64().unwrap())
            .collect::<Vec<_>>()
    };
    let (a, b, c, d) = (p(0), p(1), p(2), p(3));
    near(
        &json!((a[0] - b[0]) * (c[1] - d[1]) - (a[1] - b[1]) * (c[0] - d[0])),
        0.,
    );
}
#[test]
fn euler_line_concurrency_of_independent_constructions() {
    let mut o = vec![point("A", 0., 0.), point("B", 6., 0.), point("C", 2., 4.)];
    for (id, k, r) in [
        ("ab", "line", vec!["A", "B"]),
        ("bc", "line", vec!["B", "C"]),
        ("ca", "line", vec!["C", "A"]),
        ("ma", "midpoint", vec!["B", "C"]),
        ("mb", "midpoint", vec!["A", "C"]),
        ("medianA", "line", vec!["A", "ma"]),
        ("medianB", "line", vec!["B", "mb"]),
        ("G", "intersection", vec!["medianA", "medianB"]),
        ("p1", "perpendicularBisector", vec!["A", "B"]),
        ("p2", "perpendicularBisector", vec!["B", "C"]),
        ("O", "intersection", vec!["p1", "p2"]),
        ("altA", "perpendicular", vec!["bc", "A"]),
        ("altB", "perpendicular", vec!["ca", "B"]),
        ("H", "intersection", vec!["altA", "altB"]),
    ] {
        o.push(obj(id, k, &r));
    }
    let s = ok(
        "geometry.scene",
        json!({"objects":o,"measures":[measure("collinear",&["O","G","H"]),measure("distance",&["G","H"]),measure("distance",&["O","G"]),{"kind":"expression","expression":"@2/@3"}]}),
    );
    near(&s["values"][0], 1.);
    near(&s["values"][3], 2.);
}

#[test]
fn tangent_orthogonality_function_derivative_and_both_branches() {
    let o = vec![
        point("O", 0., 0.),
        point("R", 0., 2.),
        point("P", 4., 0.),
        obj("c", "circle", &["O", "R"]),
        obj("t1", "tangent", &["c", "P"]),
        json!({"id":"t2","kind":"tangent","refs":["c","P"],"branch":1}),
        json!({"id":"f","kind":"function","expression":"sin(x)+x^3","x":-5,"y":5}),
        obj("tf", "tangent", &["f", "P"]),
        json!({"id":"non","kind":"function","expression":"abs(x)"}),
        obj("cusp", "tangent", &["non", "O"]),
    ];
    let s = ok(
        "geometry.scene",
        json!({"objects":o,"measures":[measure("slope",&["tf"])]}),
    );
    for i in [4, 5] {
        let p = &s["objects"][i]["points"];
        let (x, y) = (p[0][0].as_f64().unwrap(), p[0][1].as_f64().unwrap());
        let (u, v) = (p[1][0].as_f64().unwrap() - x, p[1][1].as_f64().unwrap() - y);
        near(&json!(x * x + y * y), 4.);
        near(&json!(u * x + v * y), 0.);
        near(&json!((4. - x) * v + y * u), 0.);
        assert_eq!(y > 0., i == 4);
    }
    near(&s["values"][0], 48. + 4_f64.cos());
    assert_eq!(s["objects"][9]["kind"], "undefined");
}
#[test]
fn transformations_preserve_distances_and_scale_area() {
    let mut o = vec![
        point("A", 0., 0.),
        point("B", 3., 0.),
        point("C", 0., 4.),
        obj("tri", "polygon", &["A", "B", "C"]),
        obj("axis", "line", &["B", "C"]),
        obj("v", "vector", &["C", "A"]),
    ];
    let mut m = vec![];
    for (kind, guide, value, area) in [
        ("reflect", "axis", 0., 6.),
        ("central", "B", 0., 6.),
        ("translate", "v", 0., 6.),
        ("rotate", "C", 37., 6.),
        ("dilate", "B", -2., 24.),
    ] {
        o.push(json!({"id":kind,"kind":kind,"refs":["tri",guide],"value":value}));
        m.push(measure("area", &[kind]));
        m.push(measure("congruent", &["tri", kind]));
        let s = ok("geometry.scene", json!({"objects":o,"measures":m}));
        near(&s["values"][m.len() - 2], area);
        near(
            &s["values"][m.len() - 1],
            if kind == "dilate" { 0. } else { 1. },
        );
    }
}
#[test]
fn shaded_intersections_handle_shared_boundaries_and_concavity() {
    let mut o = vec![
        point("O", 0., 0.),
        point("R", 1., 0.),
        point("S", 2., 0.),
        obj("c", "circle", &["O", "R"]),
        obj("d", "circle", &["R", "S"]),
    ];
    for (id, x, y) in [
        ("A", 0., 0.),
        ("B", 3., 0.),
        ("C", 3., 1.),
        ("D", 1., 1.),
        ("E", 1., 3.),
        ("F", 0., 3.),
    ] {
        o.push(point(id, x, y));
    }
    o.push(obj("L", "polygon", &["A", "B", "C", "D", "E", "F"]));
    o.push(obj("rev", "polygon", &["F", "E", "D", "C", "B", "A"]));
    let s = ok(
        "geometry.scene",
        json!({"objects":o,"measures":[measure("intersectionArea",&["c","d"]),measure("intersectionArea",&["L","rev"]),measure("intersectionArea",&["c","L"])]}),
    );
    near(
        &s["values"][0],
        2. * std::f64::consts::PI / 3. - 3_f64.sqrt() / 2.,
    );
    near(&s["values"][1], 5.);
    near(&s["values"][2], std::f64::consts::FRAC_PI_4);
}
#[test]
fn animated_midpoint_is_on_exact_half_radius_and_table_matches_point() {
    let o = vec![
        point("O", 1., 2.),
        point("R", 4., 2.),
        obj("circle", "circle", &["O", "R"]),
        obj("P", "attached", &["circle"]),
        obj("M", "midpoint", &["O", "P"]),
    ];
    let result = ok(
        "geometry.animate",
        json!({"objects":o,"measures":[measure("x",&["M"]),measure("y",&["M"]),measure("distance",&["M","O"])],"animation":{"driver":"P","trace":"M","steps":101,"start":1,"end":0}}),
    );
    assert_eq!(result["curve"]["kind"], "circle");
    near(&result["curve"]["radius"], 1.5);
    for (i, p) in result["locus"].as_array().unwrap().iter().enumerate() {
        let row = &result["rows"][i];
        let t = 1. - i as f64 / 100.;
        near(&row[0], t);
        near(&p[0], 1. + 1.5 * (t * std::f64::consts::TAU).cos());
        near(&p[1], 2. + 1.5 * (t * std::f64::consts::TAU).sin());
        near(&row[3], 1.5);
        assert_eq!(p[0], row[1]);
        assert_eq!(p[1], row[2]);
    }
}
#[test]
fn invalid_dependencies_conflicts_and_vertical_measurements_are_explicit() {
    let o = vec![
        point("A", 0., 0.),
        point("B", 0., 2.),
        obj("ab", "line", &["A", "B"]),
    ];
    let s = ok(
        "geometry.scene",
        json!({"objects":o,"measures":[measure("slope",&["ab"]),{"kind":"expression","expression":"@1*2"}]}),
    );
    assert_eq!(s["values"], json!([null, null]));
    for (req, code) in [
        (
            json!({"objects":[{"id":"A","kind":"point","x":1,"y":1,"extra":true}]}),
            "invalid_request",
        ),
        (
            json!({"objects":[obj("L","line",&["X","Y"])]}),
            "domain_error",
        ),
        (
            json!({"objects":o,"constraints":[{"kind":"length","refs":["A","B"],"value":3},{"kind":"length","refs":["A","B"],"value":2}]}),
            "constraint_conflict",
        ),
        (
            json!({"objects":o,"measures":[{"kind":"expression","expression":"@2+7"}]}),
            "domain_error",
        ),
    ] {
        assert_eq!(response("geometry.scene", &req)["error"]["code"], code);
    }
}
#[test]
fn focus_directrix_locus_reprojects_derived_constraints_at_every_step() {
    let o = vec![
        point("A", -3., 0.),
        point("B", 3., 0.),
        point("F", 0., 2.),
        point("D", -2., 2.),
        obj("ground", "segment", &["A", "B"]),
        obj("E", "attached", &["ground"]),
    ];
    let mut locks = vec![
        measure("perpendicular", &["A", "B", "D", "E"]),
        measure("congruent", &["D", "E", "D", "F"]),
    ];
    for (id, x, y) in [("A", -3., 0.), ("B", 3., 0.), ("F", 0., 2.)] {
        locks.push(json!({"kind":"x","refs":[id],"value":x}));
        locks.push(json!({"kind":"y","refs":[id],"value":y}));
    }
    let table = ok(
        "geometry.animate",
        json!({"objects":o,"constraints":locks,"measures":[measure("distance",&["D","F"]),measure("distance",&["D","E"])],"animation":{"driver":"E","trace":"D","steps":41}}),
    );
    for (i, p) in table["locus"].as_array().unwrap().iter().enumerate() {
        let x = -3. + 6. * i as f64 / 40.;
        near(&p[0], x);
        near(&p[1], 1. + x * x / 4.);
        let row = &table["rows"][i];
        near(&row[1], row[2].as_f64().unwrap());
    }
}
#[test]
fn coordinate_and_slope_locks_project_drag_to_allowed_axis() {
    let s = ok(
        "geometry.scene",
        json!({"objects":[point("A",1.,2.),point("B",4.,4.),obj("L","line",&["A","B"])],
        "constraints":[{"kind":"x","refs":["A"],"value":1},{"kind":"slope","refs":["A","B"],"value":2}],
        "drag":{"id":"A","x":10,"y":3},"measures":[measure("x",&["A"]),measure("y",&["A"]),measure("slope",&["L"])]}),
    );
    near(&s["values"][0], 1.);
    near(&s["values"][1], 3.);
    near(&s["values"][2], 2.);
}

/// An edge tangent to the circle at its midpoint bounds a sector, not a
/// triangle. Expected values are closed forms (disk inside the polygon touching
/// its edges: pi r^2; disk outside touching an edge: 0), independent of PCT.
#[test]
fn polygon_disk_overlap_with_edges_tangent_at_their_midpoints() {
    let disk_and_polygon = |poly: &[(f64, f64)], cx: f64, cy: f64, r: f64| {
        let mut o = Vec::new();
        let mut refs = Vec::new();
        for (i, &(x, y)) in poly.iter().enumerate() {
            o.push(point(&format!("P{i}"), x, y));
            refs.push(format!("P{i}"));
        }
        let refs: Vec<&str> = refs.iter().map(String::as_str).collect();
        o.push(obj("S", "polygon", &refs));
        o.push(point("O", cx, cy));
        o.push(point("R", cx + r, cy));
        o.push(obj("K", "circle", &["O", "R"]));
        let s = ok(
            "geometry.scene",
            json!({"objects":o,"measures":[measure("intersectionArea",&["K","S"]),measure("intersectionArea",&["S","K"])]}),
        );
        (s["values"][0].clone(), s["values"][1].clone())
    };
    let pi = std::f64::consts::PI;
    let square = [(-1., -1.), (1., -1.), (1., 1.), (-1., 1.)];
    let (a, b) = disk_and_polygon(&square, 0., 0., 1.);
    near(&a, pi); // was 4 (the square's area)
    near(&b, pi);
    let strip = [(0., 0.), (10., 0.), (10., 2.), (0., 2.)];
    let (a, _) = disk_and_polygon(&strip, 5., 1., 1.);
    near(&a, pi); // was 10.39
    let (a, _) = disk_and_polygon(&[(0., 0.), (2., 0.), (2., 2.), (0., 2.)], 1., -1., 1.);
    near(&a, 0.); // touching from outside, was 0.2146
    let hexagon: Vec<(f64, f64)> = (0..6)
        .map(|k| {
            let t = f64::from(k) * pi / 3.;
            (t.cos(), t.sin())
        })
        .collect();
    let (a, _) = disk_and_polygon(&hexagon, 0., 0., 3_f64.sqrt() / 2.);
    near(&a, 0.75 * pi); // was 2.4368
                         // Rotated, mirrored and translated copies of the strip: rounding moves
                         // the touch point slightly inside the circle (17 degrees gave 6.768).
    for (degrees, mirror, dx, dy) in [
        (17., 1., 0., 0.),
        (123., 1., 0., 0.),
        (17., -1., 0., 0.),
        (30., 1., 1234.5, -987.25),
        (200., -1., 1234.5, -987.25),
    ] {
        {
            let t = f64::to_radians(degrees);
            let (c, s) = (t.cos(), t.sin());
            let place = |x: f64, y: f64| {
                let x = mirror * x;
                (x * c - y * s + dx, x * s + y * c + dy)
            };
            let strip: Vec<(f64, f64)> = [(0., 0.), (10., 0.), (10., 2.), (0., 2.)]
                .iter()
                .map(|&(x, y)| place(x, y))
                .collect();
            let (cx, cy) = place(5., 1.);
            let (a, b) = disk_and_polygon(&strip, cx, cy, 1.);
            near(&a, pi);
            near(&b, pi);
        }
    }
}
