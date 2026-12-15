//! Inference contract at the public entry point, including failure paths.
use pcalc_api::call;
use serde_json::{json, Value};

fn query(input: Value) -> Value {
    serde_json::from_str(&call("stats.inference", &input.to_string())).unwrap()
}
fn result(input: Value) -> Value {
    let answer = query(input);
    assert_eq!(answer["ok"], "true", "{answer}");
    answer["result"].clone()
}
fn close(x: &Value, wanted: f64) {
    assert!(
        (x.as_f64().unwrap() - wanted).abs() < 1e-10,
        "{x} differs from {wanted}"
    );
}

#[test]
fn weighted_and_summary_samples_match_and_tail_does_not_cancel() {
    let req = json!({"kind":"t1","sample":{"values":[1,3,5],"freq":[1,2,1]},"null":1});
    let actual = result(req);
    let summary =
        result(json!({"kind":"t1","sample":{"mean":3,"sd":(8.0_f64/3.0).sqrt(),"n":4},"null":1}));
    for key in ["statistic", "df", "p", "se"] {
        close(&actual[key], summary[key].as_f64().unwrap());
    }
    let extreme =
        result(json!({"kind":"z1","sigma":1,"sample":{"mean":13,"n":1},"alternative":"greater"}));
    let p = extreme["p"].as_f64().unwrap();
    assert!(p > 0.0 && (p / 6.11716439954988e-39 - 1.0).abs() < 1e-12);
    close(&extreme["plot"]["right"], 13.0);
    assert!(extreme["plot"]["points"]
        .as_array()
        .unwrap()
        .iter()
        .any(|p| p[0].as_f64().is_some_and(|x| x > 13.0)));
}

#[test]
fn ordinary_intervals_match_counts_binary_lists_and_reference_critical() {
    let a = result(json!({"kind":"propZ1","interval":true,"sample":{"n":10,"successes":4}}));
    let b = result(json!({"kind":"propZ1","interval":true,"sample":{"values":[0,1],"freq":[6,4]}}));
    for key in ["lower", "upper", "se", "estimate"] {
        assert_eq!(a[key], b[key]);
    }
    close(&a["critical"], 1.959963984540054);
    close(&a["lower"], 0.0963636851484016);
    let w = result(
        json!({"kind":"t2","sample":{"mean":2,"sd":1,"n":5},"sample2":{"mean":0,"sd":3,"n":7},"interval":true}),
    );
    let pooled = result(
        json!({"kind":"t2","sample":{"mean":2,"sd":1,"n":5},"sample2":{"mean":0,"sd":3,"n":7},"pooled":true,"interval":true}),
    );
    assert!(w["df"].as_f64().unwrap() < 10.0);
    close(&pooled["df"], 10.0);
}

#[test]
fn pearson_expected_values_contributions_and_asymmetric_f_tails() {
    let chi = result(json!({"kind":"chiInd","table":[[20,30],[40,10]]}));
    assert_eq!(chi["expected"], json!([[30.0, 20.0], [30.0, 20.0]]));
    close(&chi["statistic"], 50.0 / 3.0);
    let gof = result(json!({"kind":"chiGof","observed":[8,12,10],"expected":[10,10,10]}));
    close(&gof["contributions"][0], 0.4);
    close(&gof["statistic"], 0.8);
    let f = result(json!({"kind":"f2","sample":{"n":5,"sd":2},"sample2":{"n":9,"sd":1}}));
    assert!(f["plot"]["left"].as_f64().unwrap() > 0.0);
    close(&f["plot"]["right"], 4.0);
    assert!(f["plot"]["points"]
        .as_array()
        .unwrap()
        .windows(2)
        .all(|w| w[0][0].as_f64() < w[1][0].as_f64()));
}

#[test]
fn factorial_design_handles_interaction_and_unreplicated_residual() {
    let input = json!({"kind":"anova2","factorA":[1,1,1,1,2,2,2,2],"factorB":[0,0,1,1,0,0,1,1],"values":[1,3,3,5,3,5,9,11]});
    let out = result(input);
    assert_eq!(
        out["interaction"]["means"],
        json!([[2.0, 4.0], [4.0, 10.0]])
    );
    close(&out["rows"][2]["ss"], 8.0);
    close(&out["rows"][2]["f"], 4.0);
    close(&out["rows"][3]["ss"], 8.0);
    close(&out["rows"][4]["ss"], 80.0);
    let no_reps = result(
        json!({"kind":"anova2","factorA":[1,1,2,2],"factorB":[1,2,1,2],"values":[2,4,4,10]}),
    );
    assert_eq!(no_reps["rows"].as_array().unwrap().len(), 4);
    assert_eq!(no_reps["rows"][2]["source"], "error");
}

#[test]
fn invalid_designs_and_ambiguous_sample_shapes_are_refused() {
    for req in [
        json!({"kind":"z1","sample":{"mean":2,"n":4,"values":[2,2,2,2]},"sigma":1}),
        json!({"kind":"t1","sample":{"values":[1,2],"freq":[1]}}),
        json!({"kind":"t1","sample":{"values":[1,1]}}),
        json!({"kind":"t2","sample":{"n":0,"sd":1,"mean":4}}),
        json!({"kind":"propZ1","sample":{"n":4,"successes":5}}),
        json!({"kind":"propZ1","sample":{"values":[1,2]}}),
        json!({"kind":"z1","sample":{"values":[1,2]},"sigma":2,"interval":true,"level":1}),
        json!({"kind":"chiGof","observed":[4,8],"expected":[5,5]}),
        json!({"kind":"chiInd","table":[[1,0],[5,0]]}),
        json!({"kind":"regT","x":[1,1,1],"y":[2,3,4]}),
        json!({"kind":"anova2","factorA":[1,1,2,1],"factorB":[1,2,2,1],"values":[1,2,3,4]}),
        json!({"kind":"anova1","factorA":[1,1,2,2],"values":[3,3,4,4]}),
        json!({"kind":"z1","unknownInput":1}),
    ] {
        let res = query(req);
        assert_eq!(res["ok"], "false", "{res}");
    }
}

#[test]
fn concentrated_f_density_preserves_tail_area_on_a_log_axis() {
    // Two equal groups with means 2 and 5 and sample variances 1.
    // For F(1,4) the CDF is 3u/2 - u^3/2 where u = sqrt(x/(x+4)).
    let r = result(json!({"kind":"anova1","factorA":[1,1,1,2,2,2],"values":[1,2,3,4,5,6]}));
    let plot = &r["plot"];
    assert_eq!(plot["xScale"], "log10");
    let cut = plot["right"].as_f64().unwrap();
    close(&plot["right"], 13.5);
    let cdf = |x: f64| {
        let u = (x / (x + 4.0)).sqrt();
        (3.0 * u - u * u * u) / 2.0
    };
    close(&r["p"], 1.0 - cdf(cut));
    let points: Vec<_> = plot["points"]
        .as_array()
        .unwrap()
        .iter()
        .map(|p| {
            let x = p[0].as_f64().unwrap();
            let density = p[1].as_f64().unwrap();
            assert!(x > 0.0 && density >= 0.0);
            let expected = 3.0 / (x.sqrt() * (x + 4.0).powf(2.5)) * 4.0;
            assert!(
                (density / expected - 1.0).abs() < 1e-11,
                "x {x}, f {density} vs {expected}"
            );
            (x, density * x * std::f64::consts::LN_10)
        })
        .collect();
    assert!(points.len() <= 330);
    assert!(points.windows(2).all(|w| w[1].0 > w[0].0));
    assert!(points.iter().any(|p| p.0 == cut));
    let integral = |from: f64| {
        points
            .windows(2)
            .filter(|w| w[0].0 >= from)
            .map(|w| (w[1].0.log10() - w[0].0.log10()) * (w[0].1 + w[1].1) / 2.0)
            .sum::<f64>()
    };
    assert!((integral(0.0) - 1.0).abs() < 0.0005);
    assert!((integral(cut) - (1.0 - cdf(cut))).abs() < 0.0002);
}

#[test]
fn signed_tests_stay_linear_and_positive_tests_keep_cutoff_semantics() {
    let normal =
        result(json!({"kind":"z1","sample":{"mean":-1,"n":4},"sigma":1,"alternative":"less"}));
    assert!(normal["plot"].get("xScale").is_none());
    close(&normal["plot"]["left"], -2.0);
    let f = result(json!({"kind":"f2","sample":{"sd":2,"n":32},"sample2":{"sd":1,"n":40}}));
    assert_eq!(f["plot"]["xScale"], "positive");
    let chi = result(json!({"kind":"chiGof","observed":[5,5],"expected":[5,5]}));
    close(&chi["plot"]["right"], 0.0);
    assert_eq!(chi["plot"]["xScale"], "log10");
    assert!(chi["plot"]["points"]
        .as_array()
        .unwrap()
        .iter()
        .all(|p| p[0].as_f64().unwrap() > 0.0));
}
