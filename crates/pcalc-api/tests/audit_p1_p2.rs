//! GPT-6 Pro Audit P1/P2 regression tests for Graph, 3D, Conics, Statistics,
//! Distributions, Calculus, Financial, and pcalc-api wiring.
use serde_json::{json, Value};

fn call(op: &str, req: Value) -> Value {
    let raw = pcalc_api::call(op, &req.to_string());
    serde_json::from_str(&raw).expect("valid JSON envelope")
}

fn near(actual: f64, expected: f64, tol: f64, label: &str) {
    assert!(
        (actual - expected).abs() <= tol,
        "{label}: got {actual}, expected {expected} (diff {}, tol {tol})",
        (actual - expected).abs()
    );
}

fn rel_near(actual: f64, expected: f64, rel: f64, label: &str) {
    let diff = (actual - expected).abs();
    let bound = rel * expected.abs().max(1e-300);
    assert!(
        diff <= bound,
        "{label}: got {actual:e}, expected {expected:e} (rel {}, tol {rel:e})",
        diff / expected.abs().max(1e-300)
    );
}

#[test]
fn mg01_implicit_vs_explicit_multiplication_precedence_matches_calculate() {
    // Calculate returns 1 for 6/2(1+2) and 9 for 6/2*(1+2)
    let calc_imp = call(
        "calc.scientific.eval",
        json!({"expression": "6/2(1+2)", "angleUnit": "rad"}),
    );
    assert_eq!(calc_imp["ok"], "true");
    assert_eq!(calc_imp["result"]["value"], "1");

    // graph.trace
    let tr = call(
        "graph.trace",
        json!({
            "functions": [
                {"id": "f1", "expression": "6/2(1+2)", "enabled": true},
                {"id": "f2", "expression": "6/2*(1+2)", "enabled": true},
                {"id": "f3", "expression": "1/2x", "enabled": true}
            ],
            "x": 2.0,
            "angleUnit": "rad"
        }),
    );
    assert_eq!(tr["ok"], "true");
    assert_eq!(tr["result"]["values"][0]["y"], 1.0);
    assert_eq!(tr["result"]["values"][1]["y"], 9.0);
    assert_eq!(tr["result"]["values"][2]["y"], 0.25);

    // graph.table
    let tb = call(
        "graph.table",
        json!({
            "functions": [{"id": "f1", "expression": "6/2(1+2)", "enabled": true}],
            "xStart": 0.0,
            "xStep": 1.0,
            "count": 2
        }),
    );
    assert_eq!(tb["ok"], "true");
    assert_eq!(tb["result"]["rows"][0]["values"][0], 1.0);

    // graph.explore
    let ex = call(
        "graph.explore",
        json!({
            "functions": [
                {"id": "f1", "expression": "6/2(1+2)", "enabled": true},
                {"id": "f2", "expression": "1/Ax", "enabled": true}
            ],
            "window": {"xMin": -5, "xMax": 5, "yMin": -5, "yMax": 5},
            "coefficient": 2.0,
            "xs": [3.0],
            "trace": 3.0,
            "selected": 0
        }),
    );
    assert_eq!(ex["ok"], "true");
    assert_eq!(ex["result"]["table"]["rows"][0]["values"][0], 1.0);
    near(
        ex["result"]["table"]["rows"][0]["values"][1]
            .as_f64()
            .unwrap(),
        1.0 / 6.0,
        1e-12,
        "1/Ax with A=2, x=3",
    );

    // graph.solve (yCal)
    let sv = call(
        "graph.solve",
        json!({
            "functions": [{"id": "f1", "expression": "6/2(1+2)", "enabled": true}],
            "window": {"xMin": -5, "xMax": 5, "yMin": -5, "yMax": 5},
            "selectedId": "f1",
            "action": "yCal",
            "input": 0.0
        }),
    );
    assert_eq!(sv["ok"], "true");
    assert_eq!(sv["result"]["points"][0][1], 1.0);

    // graph3d.trace
    let g3 = call(
        "graph3d.trace",
        json!({
            "object": {"kind": "explicit", "z": "6/2(1+2)"},
            "s": 0.0,
            "t": 0.0
        }),
    );
    assert_eq!(g3["ok"], "true");
    assert_eq!(g3["result"]["point"][2], 1.0);
}

#[test]
fn mg02_explore_and_trace_classify_cusps_verticals_and_domain_errors() {
    let win = json!({"xMin": -5, "xMax": 5, "yMin": -5, "yMax": 5});

    // abs(x) at x=0 -> cusp, null slope (NEVER 0!)
    let tr_abs = call(
        "graph.trace",
        json!({
            "functions": [
                {"id": "f1", "expression": "abs(x)", "enabled": true},
                {"id": "f2", "expression": "cbrt(x)", "enabled": true},
                {"id": "f3", "expression": "sqrt(x)", "enabled": true},
                {"id": "f4", "expression": "floor(x)", "enabled": true}
            ],
            "x": 0.0
        }),
    );
    assert_eq!(tr_abs["ok"], "true");
    assert_eq!(tr_abs["result"]["values"][0]["y"], 0.0);
    assert!(tr_abs["result"]["values"][0]["dyDx"].is_null());
    assert_eq!(tr_abs["result"]["values"][0]["derivativeStatus"], "cusp");
    assert!(tr_abs["result"]["values"][1]["dyDx"].is_null());
    assert_eq!(
        tr_abs["result"]["values"][1]["derivativeStatus"],
        "vertical"
    );
    assert!(tr_abs["result"]["values"][2]["dyDx"].is_null());
    assert_eq!(
        tr_abs["result"]["values"][2]["derivativeStatus"],
        "domain_error"
    );
    assert!(tr_abs["result"]["values"][3]["dyDx"].is_null());
    assert_eq!(
        tr_abs["result"]["values"][3]["derivativeStatus"],
        "domain_error"
    );

    // graph.explore on abs(x) and abs(x)+A (at A=0) at x=0
    for expr in ["abs(x)", "abs(x)+A"] {
        let ex = call(
            "graph.explore",
            json!({
                "functions": [{"id": "f1", "expression": expr, "enabled": true}],
                "window": win,
                "coefficient": 0.0,
                "trace": 0.0,
                "selected": 0
            }),
        );
        assert_eq!(ex["ok"], "true", "explore {expr} failed: {ex}");
        assert_eq!(ex["result"]["tracePoint"], json!([0.0, 0.0]));
        assert!(
            ex["result"]["slope"].is_null(),
            "{expr} at 0 must have null slope, got {ex}"
        );
        assert_eq!(ex["result"]["derivativeStatus"], "cusp");
    }

    // cbrt(x) in explore -> vertical tangent
    let ex_cbrt = call(
        "graph.explore",
        json!({
            "functions": [{"id": "f1", "expression": "cbrt(x)", "enabled": true}],
            "window": win,
            "trace": 0.0,
            "selected": 0
        }),
    );
    assert_eq!(ex_cbrt["ok"], "true");
    assert!(ex_cbrt["result"]["slope"].is_null());
    assert_eq!(ex_cbrt["result"]["derivativeStatus"], "vertical");

    // Horizontal relation x = y^2 at y = 0 -> dx/dy = 0 -> vertical tangent
    let ex_horiz = call(
        "graph.explore",
        json!({
            "functions": [{"id": "f1", "expression": "x=y^2", "enabled": true}],
            "window": win,
            "trace": 0.0,
            "selected": 0
        }),
    );
    assert_eq!(ex_horiz["ok"], "true");
    assert!(ex_horiz["result"]["slope"].is_null());
    assert_eq!(ex_horiz["result"]["derivativeStatus"], "vertical");
}

#[test]
fn mg03_coincident_intersections_respect_common_real_domain() {
    let win = json!({"xMin": -1, "xMax": 1, "yMin": -5, "yMax": 5});

    // Two identical sqrt(-1) curves -> NO real intersection
    let empty = call(
        "graph.solve",
        json!({
            "functions": [
                {"id": "f1", "expression": "sqrt(-1)", "enabled": true},
                {"id": "f2", "expression": "sqrt(-1)", "enabled": true}
            ],
            "window": win,
            "selectedId": "f1",
            "otherId": "f2",
            "action": "intersection"
        }),
    );
    assert_eq!(empty["ok"], "true");
    assert_eq!(empty["result"]["intervals"].as_array().unwrap().len(), 0);
    assert_eq!(empty["result"]["points"].as_array().unwrap().len(), 0);
    assert!(empty["result"]["work"].as_u64().unwrap() > 0);

    // Two identical sqrt(x) curves on [-1, 1] -> [0, 1] closed
    let sq = call(
        "graph.solve",
        json!({
            "functions": [
                {"id": "f1", "expression": "sqrt(x)", "enabled": true},
                {"id": "f2", "expression": "sqrt(x)", "enabled": true}
            ],
            "window": win,
            "selectedId": "f1",
            "otherId": "f2",
            "action": "intersection"
        }),
    );
    assert_eq!(sq["ok"], "true");
    assert_eq!(sq["result"]["intervals"], json!([[0.0, 1.0]]));
    assert_eq!(
        sq["result"]["domainIntervals"],
        json!([{"start": 0.0, "end": 1.0, "startInclusive": true, "endInclusive": true}])
    );

    // Two identical 1/x curves on [-1, 1] -> [-1, 0) U (0, 1]
    let inv = call(
        "graph.solve",
        json!({
            "functions": [
                {"id": "f1", "expression": "1/x", "enabled": true},
                {"id": "f2", "expression": "1/x", "enabled": true}
            ],
            "window": win,
            "selectedId": "f1",
            "otherId": "f2",
            "action": "intersection"
        }),
    );
    assert_eq!(inv["ok"], "true");
    assert_eq!(inv["result"]["intervals"], json!([[-1.0, 0.0], [0.0, 1.0]]));
    assert_eq!(
        inv["result"]["domainIntervals"],
        json!([
            {"start": -1.0, "end": 0.0, "startInclusive": true, "endInclusive": false},
            {"start": 0.0, "end": 1.0, "startInclusive": false, "endInclusive": true}
        ])
    );

    // Off-grid pole 1/(x - 0.1) on [-1, 1] -> excludes 0.1
    let off = call(
        "graph.solve",
        json!({
            "functions": [
                {"id": "f1", "expression": "1/(x-0.1)", "enabled": true},
                {"id": "f2", "expression": "1/(x-0.1)", "enabled": true}
            ],
            "window": win,
            "selectedId": "f1",
            "otherId": "f2",
            "action": "intersection"
        }),
    );
    assert_eq!(off["ok"], "true");
    let doms = off["result"]["domainIntervals"].as_array().unwrap();
    assert_eq!(doms.len(), 2, "expected split at x=0.1: {off}");
    near(doms[0]["end"].as_f64().unwrap(), 0.1, 1e-9, "pole left end");
    assert_eq!(doms[0]["endInclusive"], false);
    near(
        doms[1]["start"].as_f64().unwrap(),
        0.1,
        1e-9,
        "pole right start",
    );
    assert_eq!(doms[1]["startInclusive"], false);

    // Algebraically equivalent non-identical strings: x+x vs 2*x
    let alg = call(
        "graph.solve",
        json!({
            "functions": [
                {"id": "f1", "expression": "x + x", "enabled": true},
                {"id": "f2", "expression": "2*x", "enabled": true}
            ],
            "window": win,
            "selectedId": "f1",
            "otherId": "f2",
            "action": "intersection"
        }),
    );
    assert_eq!(alg["ok"], "true");
    assert_eq!(alg["result"]["intervals"], json!([[-1.0, 1.0]]));
}

#[test]
fn mg05_and_mg10_3d_angle_unit_and_asymptote_discontinuity_mask() {
    // MG-05: 3D sin(30) in DEG == 0.5 vs RAD == sin(30 rad)
    let deg = call(
        "graph3d.trace",
        json!({
            "object": {"kind": "explicit", "z": "sin(x)"},
            "s": 30.0,
            "t": 0.0,
            "extent": 50.0,
            "angleUnit": "deg"
        }),
    );
    assert_eq!(deg["ok"], "true");
    near(
        deg["result"]["point"][2].as_f64().unwrap(),
        0.5,
        1e-12,
        "3D sin(30 deg)",
    );

    let rad = call(
        "graph3d.trace",
        json!({
            "object": {"kind": "explicit", "z": "sin(x)"},
            "s": 30.0,
            "t": 0.0,
            "extent": 50.0
        }),
    );
    assert_eq!(rad["ok"], "true");
    near(
        rad["result"]["point"][2].as_f64().unwrap(),
        30.0_f64.sin(),
        1e-12,
        "3D sin(30 rad default)",
    );

    // MG-10: z = 1/(x - 0.1), extent = 5, resolution = 24 -> 625 finite points,
    // but EVERY cell & horizontal edge straddling x = 0.1 (col 12 -> 13) MUST be invalid!
    let pole = call(
        "graph3d.scene",
        json!({
            "objects": [{"kind": "explicit", "z": "1/(x-0.1)"}],
            "extent": 5.0,
            "resolution": 24
        }),
    );
    assert_eq!(pole["ok"], "true");
    let mesh = &pole["result"]["meshes"][0];
    assert_eq!(mesh["rows"], 25);
    assert_eq!(mesh["cols"], 25);
    let valid_cells = mesh["validCells"].as_array().unwrap();
    let valid_row_edges = mesh["validRowEdges"].as_array().unwrap();
    assert_eq!(valid_cells.len(), 24 * 24);
    assert_eq!(valid_row_edges.len(), 25 * 24);
    assert!(mesh["discontinuityCount"].as_u64().unwrap() >= 24);
    for r in 0..24 {
        assert_eq!(
            valid_cells[r * 24 + 12],
            false,
            "cell straddling pole at row {r}, col 12 must be invalid"
        );
        assert_eq!(
            valid_cells[r * 24],
            true,
            "smooth cell at row {r}, col 0 must be valid"
        );
    }
    for r in 0..25 {
        assert_eq!(
            valid_row_edges[r * 24 + 12],
            false,
            "row edge straddling pole at row {r}, col 12 must be invalid"
        );
    }

    // Even-order pole z = 1/(x - 0.1)^2, tan(x), log(x), sqrt(x)
    for expr in ["1/(x-0.1)^2", "tan(x)", "ln(x)", "sqrt(x)"] {
        let sc = call(
            "graph3d.scene",
            json!({
                "objects": [{"kind": "explicit", "z": expr}],
                "extent": 5.0,
                "resolution": 24
            }),
        );
        assert_eq!(sc["ok"], "true", "3D {expr}: {sc}");
        let m = &sc["result"]["meshes"][0];
        assert!(
            m["discontinuityCount"].as_u64().unwrap() > 0,
            "expected discontinuity flags for {expr}: {m}"
        );
    }

    // Smooth surface z = x^2 - y^2 has ZERO false discontinuities
    let smooth = call(
        "graph3d.scene",
        json!({
            "objects": [{"kind": "explicit", "z": "x^2 - y^2"}],
            "extent": 5.0,
            "resolution": 24
        }),
    );
    assert_eq!(smooth["ok"], "true");
    assert_eq!(smooth["result"]["meshes"][0]["discontinuityCount"], 0);
    assert!(smooth["result"]["meshes"][0]["validCells"]
        .as_array()
        .unwrap()
        .iter()
        .all(|v| v == true));
}

#[test]
fn c04_c05_conic_exposes_radius_intercepts_symmetry_axes_and_latus_rectum() {
    // Circle (x - 1)^2 + (y - 2)^2 = 4  =>  x^2 + y^2 - 2x - 4y + 1 = 0
    // Tangent to x-axis at (1, 0), intersects y-axis at (0, 2 - sqrt(3)) and (0, 2 + sqrt(3)).
    let circ = call(
        "graph.conic.analyze",
        json!({
            "model": "general",
            "coefficients": [1.0, 0.0, 1.0, -2.0, -4.0, 1.0],
            "window": {"xMin": -5, "xMax": 5, "yMin": -5, "yMax": 5},
            "pixelWidth": 128
        }),
    );
    assert_eq!(circ["ok"], "true");
    assert_eq!(circ["result"]["kind"], "circle");
    assert_eq!(circ["result"]["arithmeticTier"], "binary64");
    let feat = &circ["result"]["features"];
    near(
        feat["radius"].as_f64().unwrap(),
        2.0,
        1e-12,
        "circle radius",
    );
    near(
        feat["latusRectum"].as_f64().unwrap(),
        4.0,
        1e-12,
        "circle latus rectum",
    );
    assert_eq!(feat["symmetryAxes"].as_array().unwrap().len(), 2);
    let x_icpt = feat["xIntercepts"].as_array().unwrap();
    assert_eq!(x_icpt.len(), 1, "tangent x-intercept: {feat}");
    near(x_icpt[0][0].as_f64().unwrap(), 1.0, 1e-12, "x intercept");
    let y_icpt = feat["yIntercepts"].as_array().unwrap();
    assert_eq!(y_icpt.len(), 2, "two y-intercepts: {feat}");
    near(
        y_icpt[0][1].as_f64().unwrap(),
        2.0 - 3.0_f64.sqrt(),
        1e-12,
        "y intercept 1",
    );
    near(
        y_icpt[1][1].as_f64().unwrap(),
        2.0 + 3.0_f64.sqrt(),
        1e-12,
        "y intercept 2",
    );

    // No-intercept circle (x - 5)^2 + (y - 5)^2 = 1
    let no_icpt = call(
        "graph.conic.analyze",
        json!({
            "model": "general",
            "coefficients": [1.0, 0.0, 1.0, -10.0, -10.0, 49.0],
            "window": {"xMin": -10, "xMax": 10, "yMin": -10, "yMax": 10},
            "pixelWidth": 64
        }),
    );
    assert_eq!(no_icpt["ok"], "true");
    near(
        no_icpt["result"]["features"]["radius"].as_f64().unwrap(),
        1.0,
        1e-12,
        "radius 1",
    );
    assert_eq!(
        no_icpt["result"]["features"]["xIntercepts"]
            .as_array()
            .unwrap()
            .len(),
        0
    );
    assert_eq!(
        no_icpt["result"]["features"]["yIntercepts"]
            .as_array()
            .unwrap()
            .len(),
        0
    );
}

#[test]
fn num04_num15_num16_shifted_variance_summary_modes_quartiles_and_regression_r2() {
    // NUM-04: [1e16, 1e16 + 2] -> populationStd = 1.0, sampleStd = sqrt(2)
    let sum = call(
        "calc.stats",
        json!({"action": "summary", "values": [10000000000000000.0, 10000000000000002.0]}),
    );
    assert_eq!(sum["ok"], "true");
    near(
        sum["result"]["populationStd"].as_f64().unwrap(),
        1.0,
        1e-12,
        "N045 populationStd",
    );
    near(
        sum["result"]["sampleStd"].as_f64().unwrap(),
        2.0_f64.sqrt(),
        1e-12,
        "N045 sampleStd",
    );

    // NUM-04: one-sample t-test against null = 1e16 -> t = 1.0, two-sided p = 0.5
    let t1 = call(
        "stats.inference",
        json!({
            "kind": "t1",
            "null": 10000000000000000.0,
            "alternative": "twoSided",
            "sample": {"values": [10000000000000000.0, 10000000000000002.0]}
        }),
    );
    assert_eq!(t1["ok"], "true", "t1 failed: {t1}");
    near(
        t1["result"]["statistic"].as_f64().unwrap(),
        1.0,
        1e-12,
        "N046 t",
    );
    near(t1["result"]["p"].as_f64().unwrap(), 0.5, 1e-12, "N046 p");

    // NUM-15: mode, modeCount, modeFrequency, quartileMode (standard vs onData), weighted frequency, paired sumXY
    let std_q = call(
        "calc.stats",
        json!({
            "action": "summary",
            "values": [1.0, 2.0, 3.0, 4.0, 5.0],
            "quartileMode": "standard"
        }),
    );
    assert_eq!(std_q["ok"], "true");
    assert_eq!(std_q["result"]["q1"], 1.5);
    assert_eq!(std_q["result"]["median"], 3.0);
    assert_eq!(std_q["result"]["q3"], 4.5);

    let on_data = call(
        "calc.stats",
        json!({
            "action": "summary",
            "values": [1.0, 2.0, 3.0, 4.0, 5.0],
            "quartileMode": "onData"
        }),
    );
    assert_eq!(on_data["ok"], "true");
    assert_eq!(on_data["result"]["q1"], 2.0);
    assert_eq!(on_data["result"]["median"], 3.0);
    assert_eq!(on_data["result"]["q3"], 4.0);
    assert_eq!(on_data["result"]["quartileMode"], "onData");

    // Weighted summary matches expanded data and ignores frequency 0
    let weighted = call(
        "calc.stats",
        json!({
            "action": "summary",
            "values": [100.0, 1.0, 2.0, 3.0],
            "frequency": [0.0, 2.0, 2.0, 1.0]
        }),
    );
    assert_eq!(weighted["ok"], "true");
    assert_eq!(weighted["result"]["n"], 5);
    assert_eq!(weighted["result"]["min"], 1.0);
    assert_eq!(weighted["result"]["max"], 3.0);
    assert_eq!(weighted["result"]["mode"], json!([1.0, 2.0]));
    assert_eq!(weighted["result"]["modeCount"], 2);
    assert_eq!(weighted["result"]["modeFrequency"], 2.0);

    let paired = call(
        "calc.stats",
        json!({
            "action": "paired",
            "x": [1.0, 2.0, 3.0],
            "y": [4.0, 5.0, 6.0]
        }),
    );
    assert_eq!(paired["ok"], "true");
    near(
        paired["result"]["sumXY"].as_f64().unwrap(),
        32.0,
        1e-12,
        "paired sumXY",
    );

    // NUM-16: unified labeled R^2 across calc.stats and stats.regression
    let legacy = call(
        "calc.stats",
        json!({
            "action": "regression",
            "model": "exponential",
            "x": [1.0, 2.0, 3.0, 4.0],
            "y": [1.0, 2.0, 4.0, 12.0]
        }),
    );
    let lab = call(
        "stats.regression",
        json!({
            "model": "exponentialE",
            "x": [1.0, 2.0, 3.0, 4.0],
            "y": [1.0, 2.0, 4.0, 12.0]
        }),
    );
    assert_eq!(legacy["ok"], "true");
    assert_eq!(lab["ok"], "true");
    near(
        legacy["result"]["rSquaredOriginal"].as_f64().unwrap(),
        0.967_920_728_316_713_6,
        1e-12,
        "calc.stats rSquaredOriginal",
    );
    near(
        lab["result"]["rSquaredOriginal"].as_f64().unwrap(),
        0.967_920_728_316_713_6,
        1e-12,
        "stats.regression rSquaredOriginal",
    );
    near(
        legacy["result"]["transformedRSquared"].as_f64().unwrap(),
        0.985_359_196_128_169_6,
        1e-12,
        "calc.stats transformedRSquared",
    );
    near(
        lab["result"]["transformedRSquared"].as_f64().unwrap(),
        0.985_359_196_128_169_6,
        1e-12,
        "stats.regression transformedRSquared",
    );
    assert_eq!(legacy["result"]["rSquaredScale"], "original");
    assert_eq!(lab["result"]["rSquaredScale"], "transformed");
}

#[test]
fn num11_num12_num13_num14_distributions_tails_scales_caps_and_aliases() {
    // NUM-11: F(df1 = 2e-20, df2 = 4).survival(1) == 4.5744849040440858979e-19
    let f_sf = call(
        "calc.stats",
        json!({
            "action": "distribution",
            "family": {"kind": "f", "df1": 2e-20, "df2": 4.0},
            "query": {"kind": "survival", "x": 1.0}
        }),
    );
    assert_eq!(f_sf["ok"], "true");
    rel_near(
        f_sf["result"]["value"].as_f64().unwrap(),
        4.574_484_904_044_086e-19,
        1e-12,
        "N015 F survival",
    );

    // Roundtrip via direct upper-tail inverse (InvFCD)
    let f_inv = call(
        "calc.stats",
        json!({
            "action": "distribution",
            "family": {"kind": "f", "df1": 2e-20, "df2": 4.0},
            "query": {"kind": "invFCD", "p": 4.574_484_904_044_086e-19}
        }),
    );
    assert_eq!(f_inv["ok"], "true");
    rel_near(
        f_inv["result"]["value"].as_f64().unwrap(),
        1.0,
        1e-11,
        "N015 InvFCD roundtrip",
    );

    // NUM-12: Scale-safe Normal (mean = -1e308, sigma = 1e308, x = 1e308 => z = 2)
    let norm_cdf = call(
        "calc.stats",
        json!({
            "action": "distribution",
            "family": {"kind": "normal", "mean": -1e308, "sigma": 1e308},
            "query": {"kind": "cdf", "x": 1e308}
        }),
    );
    assert_eq!(norm_cdf["ok"], "true");
    rel_near(
        norm_cdf["result"]["value"].as_f64().unwrap(),
        0.977_249_868_051_820_8,
        1e-12,
        "N016 Normal CDF z=2",
    );

    let norm_pdf = call(
        "calc.stats",
        json!({
            "action": "distribution",
            "family": {"kind": "normal", "mean": -1e308, "sigma": 1e308},
            "query": {"kind": "density", "x": 1e308}
        }),
    );
    assert_eq!(norm_pdf["ok"], "true");
    rel_near(
        norm_pdf["result"]["value"].as_f64().unwrap(),
        5.399_096_651_318_8e-310,
        1e-10,
        "N017 Normal PDF z=2",
    );

    // NUM-12: Student-t (df = 1) Cauchy large-x tail at x = 1e155
    let t_tail = call(
        "calc.stats",
        json!({
            "action": "distribution",
            "family": {"kind": "studentT", "df": 1.0},
            "query": {"kind": "survival", "x": 1e155}
        }),
    );
    assert_eq!(t_tail["ok"], "true");
    rel_near(
        t_tail["result"]["value"].as_f64().unwrap(),
        3.183_098_861_837_907e-156,
        1e-12,
        "N018 Student-t Cauchy large-x tail",
    );

    // NUM-13: Poisson(lambda = 100000).cdf(100000) converges cleanly via Temme gamma
    let pois = call(
        "calc.stats",
        json!({
            "action": "distribution",
            "family": {"kind": "poisson", "lambda": 100000.0},
            "query": {"kind": "cdf", "x": 100000.0}
        }),
    );
    assert_eq!(pois["ok"], "true", "Poisson(100000) failed: {pois}");
    // Exact value for Poisson(100000) CDF at 100000: Q(100001, 100000) ~= 1/2 + 2/(3*sqrt(2*pi*100000))
    near(
        pois["result"]["value"].as_f64().unwrap(),
        0.500_841_043_099_340_2,
        1e-12,
        "N019 Poisson(100000) CDF",
    );

    // NUM-13: Two-sample pooled t-test with two n = 100000 samples (df = 199998) succeeds!
    let t2_large = call(
        "stats.inference",
        json!({
            "kind": "t2",
            "pooled": true,
            "sample": {"n": 100000, "mean": 10.0, "sd": 2.0},
            "sample2": {"n": 100000, "mean": 10.0, "sd": 2.0}
        }),
    );
    assert_eq!(t2_large["ok"], "true", "T2 df=199998 failed: {t2_large}");
    assert_eq!(t2_large["result"]["df"], 199_998.0);
    near(
        t2_large["result"]["p"].as_f64().unwrap(),
        1.0,
        1e-12,
        "T2 df=199998 p",
    );

    // NUM-13: Large F (df1 = 2_000_000, df2 = 2_000_000) & ChiSquare (df = 1e12) succeed
    let f_big = call(
        "calc.stats",
        json!({
            "action": "distribution",
            "family": {"kind": "f", "df1": 2_000_000.0, "df2": 2_000_000.0},
            "query": {"kind": "cdf", "x": 1.0}
        }),
    );
    assert_eq!(f_big["ok"], "true", "F(2e6, 2e6) failed: {f_big}");
    near(
        f_big["result"]["value"].as_f64().unwrap(),
        0.5,
        1e-12,
        "F(2e6, 2e6) CDF(1)",
    );

    let chi_big = call(
        "calc.stats",
        json!({
            "action": "distribution",
            "family": {"kind": "chiSquare", "df": 1e12},
            "query": {"kind": "cdf", "x": 1e12}
        }),
    );
    assert_eq!(chi_big["ok"], "true", "ChiSquare(1e12) failed: {chi_big}");
    near(
        chi_big["result"]["value"].as_f64().unwrap(),
        0.5,
        1e-5,
        "ChiSquare(1e12) CDF(1e12)",
    );

    // NUM-14: InvTCD(0.25, 1) == +1, lower inverse(0.25) == -1, InvChiCD, rightInclusive discrete tail
    let inv_t_up = call(
        "calc.stats",
        json!({
            "action": "distribution",
            "family": {"kind": "studentT", "df": 1.0},
            "query": {"kind": "invTCD", "p": 0.25}
        }),
    );
    let inv_t_lo = call(
        "calc.stats",
        json!({
            "action": "distribution",
            "family": {"kind": "studentT", "df": 1.0},
            "query": {"kind": "inverse", "p": 0.25}
        }),
    );
    assert_eq!(inv_t_up["ok"], "true");
    assert_eq!(inv_t_lo["ok"], "true");
    near(
        inv_t_up["result"]["value"].as_f64().unwrap(),
        1.0,
        1e-12,
        "InvTCD(0.25, 1)",
    );
    near(
        inv_t_lo["result"]["value"].as_f64().unwrap(),
        -1.0,
        1e-12,
        "lower inverse(0.25, 1)",
    );

    let inv_chi = call(
        "calc.stats",
        json!({
            "action": "distribution",
            "family": {"kind": "chiSquare", "df": 2.0},
            "query": {"kind": "invChiCD", "p": 0.05}
        }),
    );
    assert_eq!(inv_chi["ok"], "true");
    near(
        inv_chi["result"]["value"].as_f64().unwrap(),
        -2.0 * 0.05_f64.ln(),
        1e-12,
        "InvChiCD(0.05, 2)",
    );

    let bin_ge = call(
        "calc.stats",
        json!({
            "action": "distribution",
            "family": {"kind": "binomial", "n": 4, "p": 0.5},
            "query": {"kind": "rightInclusive", "x": 2.0}
        }),
    );
    let bin_gt = call(
        "calc.stats",
        json!({
            "action": "distribution",
            "family": {"kind": "binomial", "n": 4, "p": 0.5},
            "query": {"kind": "survival", "x": 2.0}
        }),
    );
    assert_eq!(bin_ge["ok"], "true");
    assert_eq!(bin_gt["ok"], "true");
    near(
        bin_ge["result"]["value"].as_f64().unwrap(),
        11.0 / 16.0,
        1e-12,
        "P[X >= 2]",
    );
    near(
        bin_gt["result"]["value"].as_f64().unwrap(),
        5.0 / 16.0,
        1e-12,
        "P[X > 2]",
    );

    let center = call(
        "calc.stats",
        json!({
            "action": "distribution",
            "family": {"kind": "normal", "mean": 0.0, "sigma": 1.0},
            "query": {"kind": "inverseCenter", "p": 0.95}
        }),
    );
    assert_eq!(center["ok"], "true");
    near(
        center["result"]["lower"].as_f64().unwrap(),
        -1.959_963_984_540_054,
        1e-12,
        "center lower",
    );
    near(
        center["result"]["upper"].as_f64().unwrap(),
        1.959_963_984_540_054,
        1e-12,
        "center upper",
    );
}

#[test]
fn num19_derivative_handles_large_constant_offsets_without_cancellation() {
    let d1 = call(
        "calc.calculus",
        json!({"action": "derivative", "expression": "1e20 + x", "x0": 0.0}),
    );
    assert_eq!(d1["ok"], "true", "N056 failed: {d1}");
    assert_eq!(d1["result"]["value"], 1.0);
    assert_eq!(d1["result"]["method"], "automaticDifferentiation");
    assert_eq!(d1["result"]["arithmeticTier"], "binary64");

    let d2 = call(
        "calc.calculus",
        json!({"action": "secondDerivative", "expression": "1e20 + x^2", "x0": 0.0}),
    );
    assert_eq!(d2["ok"], "true");
    near(
        d2["result"]["value"].as_f64().unwrap(),
        2.0,
        1e-10,
        "secondDerivative(1e20 + x^2, 0)",
    );

    // Non-smooth cusp with huge offset must still reject, NEVER return 0!
    let cusp = call(
        "calc.calculus",
        json!({"action": "derivative", "expression": "1e20 + abs(x)", "x0": 0.0}),
    );
    assert_eq!(cusp["ok"], "false");
    assert_eq!(cusp["error"]["code"], "domain_error");
}

#[test]
fn num21_num22_financial_irr_invariance_even_roots_and_depreciation_rate() {
    // NUM-21: IRR([-100, 220, -121]) == IRR([-100, 220, -121, 0]) == 10%
    let irr3 = call(
        "financial.calculate",
        json!({"mode": "cash", "solve": "irr", "flows": ["-100", "220", "-121"]}),
    );
    let irr4_zero = call(
        "financial.calculate",
        json!({"mode": "cash", "solve": "irr", "flows": ["-100", "220", "-121", "0"]}),
    );
    assert_eq!(irr3["ok"], "true", "N030 failed: {irr3}");
    assert_eq!(irr4_zero["ok"], "true", "N031 failed: {irr4_zero}");
    assert_eq!(irr3["result"]["values"]["irr"], "10");
    assert_eq!(irr4_zero["result"]["values"]["irr"], "10");
    assert_eq!(irr4_zero["result"]["status"], "tangent");
    assert_eq!(irr4_zero["result"]["roots"], json!(["10"]));
    assert_eq!(irr4_zero["result"]["arithmeticTier"], "decimal34");

    // NUM-21: N029 [100, -120, -99, 121] has multiplicity-2 positive discount root 10/11 (IRR 10%)
    let irr_cubic = call(
        "financial.calculate",
        json!({"mode": "cash", "solve": "irr", "flows": ["100", "-120", "-99", "121"]}),
    );
    assert_eq!(irr_cubic["ok"], "true", "N029 failed: {irr_cubic}");
    near(
        irr_cubic["result"]["values"]["irr"]
            .as_str()
            .unwrap()
            .parse::<f64>()
            .unwrap(),
        10.0,
        1e-12,
        "N029 cubic tangent IRR",
    );
    assert_eq!(irr_cubic["result"]["status"], "tangent");

    // Multiple IRRs: [-100, 230, -132] -> 10% and 20%
    let irr_multi = call(
        "financial.calculate",
        json!({"mode": "cash", "solve": "irr", "flows": ["-100", "230", "-132"]}),
    );
    assert_eq!(irr_multi["ok"], "true");
    assert_eq!(irr_multi["result"]["values"]["irr"], "10");
    assert_eq!(irr_multi["result"]["status"], "multiple");
    assert_eq!(irr_multi["result"]["roots"], json!(["10", "20"]));

    // NUM-22: Fixed-Percent Depreciation solve: "rate" (OS 2.20 p. 151)
    let dep_exact = call(
        "financial.calculate",
        json!({
            "mode": "depreciation",
            "solve": "rate",
            "life": 4,
            "cost": "1600",
            "salvage": "100",
            "months": 12
        }),
    );
    assert_eq!(dep_exact["ok"], "true", "N050 failed: {dep_exact}");
    assert_eq!(dep_exact["result"]["values"]["rate"], "50");
    assert_eq!(dep_exact["result"]["values"]["first"], "800");
    assert_eq!(dep_exact["result"]["schedule"][3]["book"], "100");

    let dep_partial = call(
        "financial.calculate",
        json!({
            "mode": "depreciation",
            "solve": "rate",
            "life": 5,
            "cost": "10000",
            "salvage": "2000",
            "months": 6
        }),
    );
    assert_eq!(
        dep_partial["ok"], "true",
        "partial-year rate: {dep_partial}"
    );
    let rate_pct: f64 = dep_partial["result"]["values"]["rate"]
        .as_str()
        .unwrap()
        .parse()
        .unwrap();
    near(
        rate_pct,
        100.0 * (1.0 - 0.2_f64.powf(0.2)),
        1e-12,
        "FP rate (10000 -> 2000 over 5y)",
    );
    let sched = dep_partial["result"]["schedule"].as_array().unwrap();
    assert_eq!(sched.len(), 6);
    assert_eq!(sched[5]["book"], "2000");
}

#[test]
fn ux09_and_mg08_twenty_graph_slots_and_472_cell_spreadsheet_cap() {
    // UX-09: 20 simultaneous functions succeed, 21 fail
    let fns_20: Vec<Value> = (1..=20)
        .map(|i| json!({"id": format!("f{i}"), "expression": format!("{i}*x"), "enabled": true}))
        .collect();
    let ok20 = call(
        "graph.sample",
        json!({
            "functions": fns_20,
            "xMin": -2,
            "xMax": 2,
            "yMin": -10,
            "yMax": 10,
            "pixelWidth": 64
        }),
    );
    assert_eq!(ok20["ok"], "true");
    assert_eq!(ok20["result"]["curves"].as_array().unwrap().len(), 20);

    let fns_21: Vec<Value> = (1..=21)
        .map(|i| json!({"id": format!("f{i}"), "expression": "x", "enabled": true}))
        .collect();
    let err21 = call(
        "graph.sample",
        json!({
            "functions": fns_21,
            "xMin": -2,
            "xMax": 2,
            "yMin": -10,
            "yMax": 10,
            "pixelWidth": 64
        }),
    );
    assert_eq!(err21["ok"], "false");
    assert_eq!(err21["error"]["code"], "too_many_functions");

    // MG-08: 118x4 = 472-cell Periodic Table spreadsheet transfer cleanly succeeds
    let mut cells = Vec::with_capacity(472);
    for row in 1..=118 {
        cells.push(json!({"address": format!("A{row}"), "source": row.to_string()}));
        cells.push(json!({"address": format!("B{row}"), "source": format!("'El{row}")}));
        cells.push(json!({"address": format!("C{row}"), "source": format!("{}.01", row * 2)}));
        cells.push(json!({"address": format!("D{row}"), "source": format!("=A{row}+C{row}")}));
    }
    let sheet = call(
        "calc.sheet.recalculate",
        json!({"version": 1, "revision": 1, "cells": cells, "edits": []}),
    );
    assert_eq!(sheet["ok"], "true", "472-cell sheet failed: {sheet}");
    assert_eq!(sheet["result"]["cells"].as_array().unwrap().len(), 472);
}

#[test]
fn root04_percent_decimal_strings_preserve_large_integer_difference_and_legacy_parity() {
    // ROOT-04: canonical decimal strings preserve nonzero change past 2^53
    let dec_change = call(
        "percent.change",
        json!({
            "originalValue": "9007199254740992",
            "newValue": "9007199254740993"
        }),
    );
    assert_eq!(dec_change["ok"], "true", "ROOT-04 failed: {dec_change}");
    assert_eq!(dec_change["result"]["arithmeticTier"], "decimal34");
    assert_eq!(
        dec_change["result"]["valueExact"],
        "1.11022302462515654042363166809082e-14"
    );
    near(
        dec_change["result"]["value"].as_f64().unwrap(),
        1.1102230246251565e-14,
        1e-26,
        "ROOT-04 f64 projection",
    );
    assert_eq!(dec_change["result"]["label"], "0.00% increase");

    // Other decimal percent ops return exact fields and decimal34 provenance
    let disc = call(
        "percent.discount",
        json!({"price": "1.005", "discountPercent": "0"}),
    );
    assert_eq!(disc["ok"], "true");
    assert_eq!(disc["result"]["arithmeticTier"], "decimal34");
    assert_eq!(disc["result"]["finalExact"], "1.005");
    assert_eq!(disc["result"]["finalText"], "1.01");

    let tax = call(
        "percent.tax",
        json!({"amount": "100", "ratePercent": "15", "mode": "add"}),
    );
    assert_eq!(tax["ok"], "true");
    assert_eq!(tax["result"]["arithmeticTier"], "decimal34");
    assert_eq!(tax["result"]["totalExact"], "115");

    let tip = call(
        "percent.tip",
        json!({"bill": "100", "tipPercent": "20", "people": "3"}),
    );
    assert_eq!(tip["ok"], "true");
    assert_eq!(tip["result"]["arithmeticTier"], "decimal34");
    assert_eq!(tip["result"]["perPersonExact"], "40");

    // Non-finite strings rejected cleanly with invalid_number
    let bad_nan = call(
        "percent.change",
        json!({"originalValue": "NaN", "newValue": "10"}),
    );
    assert_eq!(bad_nan["ok"], "false");
    assert_eq!(bad_nan["error"]["code"], "invalid_number");

    // Legacy JSON numeric inputs keep binary64 tier & exact legacy parity (1.005 in IEEE-754 -> 1.00)
    let legacy = call(
        "percent.discount",
        json!({"price": 1.005, "discountPercent": 0}),
    );
    assert_eq!(legacy["ok"], "true");
    assert_eq!(legacy["result"]["arithmeticTier"], "binary64");
    assert!(legacy["result"].get("finalExact").is_none());
    assert_eq!(legacy["result"]["finalText"], "1.00");
}

#[test]
fn pcalc_api_wiring_covers_num06_num07_num09_num25_and_mg05_end_to_end() {
    // NUM-06: 2D cross product returns 3-component vector ["0", "0", "-2"]
    let cross = call(
        "calc.vector",
        json!({"action": "cross", "a": ["1", "2"], "b": ["3", "4"]}),
    );
    assert_eq!(cross["ok"], "true", "NUM-06 failed: {cross}");
    assert_eq!(cross["result"]["value"], json!(["0", "0", "-2"]));

    // NUM-07: 1x1 matrix determinant & inverse
    let det1 = call("calc.matrix", json!({"action": "det", "a": [["7"]]}));
    assert_eq!(det1["ok"], "true", "1x1 det failed: {det1}");
    assert_eq!(det1["result"]["value"], "7");

    let inv1 = call("calc.matrix", json!({"action": "inverse", "a": [["4"]]}));
    assert_eq!(inv1["ok"], "true", "1x1 inv failed: {inv1}");
    assert_eq!(inv1["result"]["value"], json!([["0.25"]]));

    // NUM-09: 6x6 simultaneous linear system & degree 5 / degree 6 polynomial roots
    let mut mat6 = Vec::new();
    let mut rhs6 = Vec::new();
    for i in 0..6 {
        let mut row = vec!["0".to_string(); 6];
        row[i] = "2".to_string();
        mat6.push(row);
        rhs6.push(((i + 1) * 2).to_string());
    }
    let lin6 = call(
        "calc.equation",
        json!({"action": "linear", "matrix": mat6, "rhs": rhs6}),
    );
    assert_eq!(lin6["ok"], "true", "6x6 linear failed: {lin6}");
    assert_eq!(lin6["result"]["arithmeticTier"], "decimal34");
    assert_eq!(
        lin6["result"]["values"],
        json!(["1", "2", "3", "4", "5", "6"])
    );

    // Degree 5: (x - 1)(x - 2)(x - 3)(x - 4)(x - 5) = x^5 - 15x^4 + 85x^3 - 225x^2 + 274x - 120
    let poly5 = call(
        "calc.equation",
        json!({
            "action": "polynomial",
            "coefficients": ["1", "-15", "85", "-225", "274", "-120"]
        }),
    );
    assert_eq!(poly5["ok"], "true", "deg-5 poly failed: {poly5}");
    assert_eq!(poly5["result"]["arithmeticTier"], "decimal34");
    assert_eq!(poly5["result"]["roots"].as_array().unwrap().len(), 5);

    // Degree 6: x^6 - 1 = 0 (6 roots of unity)
    let poly6 = call(
        "calc.equation",
        json!({
            "action": "polynomial",
            "coefficients": ["1", "0", "0", "0", "0", "0", "-1"]
        }),
    );
    assert_eq!(poly6["ok"], "true", "deg-6 poly failed: {poly6}");
    assert_eq!(poly6["result"]["roots"].as_array().unwrap().len(), 6);

    // NUM-25 / MG-05: Seq and Recurrence angleUnit propagation through pcalc-api
    let seq_deg = call(
        "calc.worksheet",
        json!({
            "action": "seq",
            "expression": "sin(k)",
            "variable": "k",
            "start": "30",
            "end": "30",
            "step": "1",
            "angleUnit": "deg"
        }),
    );
    assert_eq!(seq_deg["ok"], "true", "seq deg failed: {seq_deg}");
    assert_eq!(seq_deg["result"]["values"], json!(["0.5"]));

    let seq_rad = call(
        "calc.worksheet",
        json!({
            "action": "seq",
            "expression": "sin(k)",
            "variable": "k",
            "start": "30",
            "end": "30",
            "step": "1",
            "angleUnit": "rad"
        }),
    );
    assert_eq!(seq_rad["ok"], "true", "seq rad failed: {seq_rad}");
    near(
        seq_rad["result"]["values"][0]
            .as_str()
            .unwrap()
            .parse::<f64>()
            .unwrap(),
        30.0_f64.sin(),
        1e-12,
        "seq rad sin(30)",
    );

    let rec_deg = call(
        "calc.recurrence.table",
        json!({
            "rules": [{"id": "a", "order": 0, "rhs": "sin(30)", "seeds": []}],
            "initialIndex": 0,
            "start": 0,
            "count": 1,
            "step": 1,
            "angleUnit": "deg"
        }),
    );
    assert_eq!(rec_deg["ok"], "true", "rec deg failed: {rec_deg}");
    assert_eq!(rec_deg["result"]["rows"][0]["values"]["a"], "0.5");

    let rec_rad = call(
        "calc.recurrence.table",
        json!({
            "rules": [{"id": "a", "order": 0, "rhs": "sin(30)", "seeds": []}],
            "initialIndex": 0,
            "start": 0,
            "count": 1,
            "step": 1,
            "angleUnit": "rad"
        }),
    );
    assert_eq!(rec_rad["ok"], "true", "rec rad failed: {rec_rad}");
    near(
        rec_rad["result"]["rows"][0]["values"]["a"]
            .as_str()
            .unwrap()
            .parse::<f64>()
            .unwrap(),
        30.0_f64.sin(),
        1e-12,
        "rec rad sin(30)",
    );
}
