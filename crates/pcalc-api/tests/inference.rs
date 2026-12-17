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

fn decimal(tail: &Value, coefficient: f64, power: &str) {
    // Parsing the whole decimal as f64 would test zero against zero.
    let text = tail["decimal"].as_str().unwrap();
    let (m, e) = text.split_once('e').unwrap();
    assert_eq!(e, power);
    assert!((m.parse::<f64>().unwrap() / coefficient - 1.0).abs() < 1e-10);
    assert!(tail.get("upperBound").is_none());
}

#[test]
fn tiny_normal_densities_keep_the_scale_and_the_decimal_exponent() {
    let run = |req: Value| {
        let answer: Value = serde_json::from_str(&call("calc.stats", &req.to_string())).unwrap();
        assert_eq!(answer["ok"], "true", "{answer}");
        answer["result"].clone()
    };
    for (x, sigma, coefficient, exponent) in [
        (38.0, 1.0, 1.097221052007593, "-314"),
        (-40.0, 1.0, 1.463270250838303, "-348"),
        (80.0, 2.0, 7.316351254191516, "-349"),
        (0.0, 1e308, 3.989422804014327, "-309"),
        (2.15e-98, 1e-100, 9.32603577119, "-9939"),
    ] {
        let panel = run(
            json!({"action":"distribution","family":{"kind":"normal","mean":0,"sigma":sigma},
            "query":{"kind":"density","x":x}}),
        );
        let catalog = run(json!({"action":"normalPdf","x":x,"mean":0,"sigma":sigma}));
        assert_eq!(panel["normalTail"], catalog["normalTail"]);
        assert_eq!(panel["value"], catalog["value"]);
        decimal(&catalog["normalTail"], coefficient, exponent);
    }
    let center = run(json!({"action":"normalPdf","x":0,"mean":0,"sigma":1}));
    assert!(center.get("normalTail").is_none());
    for x in [215.0, -220.0, 1e308] {
        let far = run(json!({"action":"normalPdf","x":x,"mean":0,"sigma":1}));
        assert_eq!(far["normalTail"], json!({"upperBound":"1e-9999"}));
    }
}

#[test]
fn tiny_normal_probabilities_survive_the_public_api() {
    let sample = |z: f64, alt: &str| {
        result(json!({"kind":"z1","sigma":10,"sample":{"mean":z,"n":100},"alternative":alt}))
    };
    let two = sample(-40.0, "twoSided");
    assert_eq!(two["p"], 0.0);
    decimal(&two["normalTail"], 7.31178708183006, "-350");
    let lower = sample(-38.0, "less");
    assert!(lower["p"].as_f64().unwrap() > 0.0);
    decimal(&lower["normalTail"], 2.88542836006878, "-316");
    let bound = json!({"upperBound":"1e-9999"});
    assert_eq!(sample(215.0, "greater")["normalTail"], bound);
    // The one-sided 1e-9999 crossing lies between adjacent binary64 inputs.
    let over = 214.556_569_748_682_28_f64;
    let under = f64::from_bits(over.to_bits() - 1);
    decimal(
        &sample(under, "greater")["normalTail"],
        1.000_000_000_004,
        "-9999",
    );
    assert_eq!(sample(over, "greater")["normalTail"], bound);
    assert!(sample(-40.0, "greater").get("normalTail").is_none());
    assert!(sample(8.0, "greater").get("normalTail").is_none());

    let prob = |q| {
        let req = json!({
            "action":"distribution","family":{"kind":"normal","mean":0,"sigma":1},"query":q
        });
        let answer: Value = serde_json::from_str(&call("calc.stats", &req.to_string())).unwrap();
        assert_eq!(answer["ok"], "true", "{answer}");
        answer["result"].clone()
    };
    let tail = prob(json!({"kind":"survival","x":40}));
    decimal(&tail["normalTail"], 3.65589354091503, "-350");
    assert_eq!(tail["value"], 0.0);
    let reflected = prob(json!({"kind":"cdf","x":-40}));
    assert_eq!(tail["normalTail"], reflected["normalTail"]);
    assert_eq!(
        prob(json!({"kind":"survival","x":1e200}))["normalTail"],
        bound
    );
    let interval = |lo, hi| prob(json!({"kind":"interval","lo":lo,"hi":hi}));
    assert!(interval(40.0, 40.0).get("normalTail").is_none());
    // The two rounded CDFs are identical even though the interval is not empty.
    let center = interval(0.0, 1e-29);
    let v = center["value"].as_f64().unwrap();
    assert!((v / 3.989422804014327e-30 - 1.0).abs() < 1e-12);
    assert!(center.get("normalTail").is_none());
    decimal(
        &interval(0.0, f64::from_bits(1))["normalTail"],
        1.971036754199135,
        "-324",
    );
    let adjacent = f64::from_bits(40.0_f64.to_bits() + 1);
    let narrow = interval(40.0, adjacent);
    assert_eq!(
        narrow["normalTail"],
        interval(-adjacent, -40.0)["normalTail"]
    );
    decimal(&narrow["normalTail"], 1.0397160471868682, "-362");
}

#[test]
fn small_student_probabilities_survive_the_public_api() {
    let two = |mean: f64, alternative: &str| {
        result(json!({
            "kind":"t2", "sample":{"mean":mean,"sd":1,"n":50000},
            "sample2":{"mean":0,"sd":1,"n":50000}, "pooled":true, "alternative":alternative
        }))
    };
    let p = two(1.0, "twoSided");
    assert_eq!(p["p"], 0.0);
    assert_eq!(p["df"].as_f64(), Some(99998.0));
    assert!(p.get("normalTail").is_none());
    decimal(&p["studentTail"], 1.82309107232251, "-4848");
    let one = two(1.0, "greater");
    decimal(&one["studentTail"], 9.11545536161256, "-4849");
    assert_eq!(one["studentTail"], two(-1.0, "less")["studentTail"]);
    assert!(two(1.0, "less").get("studentTail").is_none());
    assert!(two(0.0, "twoSided").get("studentTail").is_none());
    let bound = json!({"upperBound":"1e-9999"});
    assert_eq!(two(3.0, "twoSided")["studentTail"], bound);

    let prob = |df: f64, q: Value| {
        let req = json!({"action":"distribution","family":{"kind":"studentT","df":df},"query":q});
        let answer: Value = serde_json::from_str(&call("calc.stats", &req.to_string())).unwrap();
        assert_eq!(answer["ok"], "true", "{answer}");
        assert!(answer["result"].get("normalTail").is_none());
        answer["result"].clone()
    };
    let right = |df, x| prob(df, json!({"kind":"survival","x":x}));
    decimal(&right(2., 1e200)["studentTail"], 5., "-401");
    decimal(&right(1.5, 1e308)["studentTail"], 3.77085243201625, "-463");
    // Fractional df. The old intermediate x / sqrt(df) overflows even though Q is ordinary.
    let diffuse = right(0.01, 1e308);
    assert!((diffuse["value"].as_f64().unwrap() / 0.000_403_624_420_537_975_5 - 1.).abs() < 1e-12);
    assert!(diffuse.get("studentTail").is_none());
    // Consecutive binary64 inputs on different sides of 10^-9999.
    for (df, edge) in [
        (34.0, 6.601_173_633_387_27e294_f64),
        (2e6, 215.797_163_962_664),
    ] {
        let previous = f64::from_bits(edge.to_bits() - 1);
        decimal(&right(df, previous)["studentTail"], 1.0, "-9999");
        assert_eq!(right(df, edge)["studentTail"], bound);
    }
    let reflected = prob(2e6, json!({"kind":"cdf","x":-40}));
    decimal(&reflected["studentTail"], 5.03578632380561, "-350");
    assert_eq!(right(2e6, 40.)["studentTail"], reflected["studentTail"]);
    assert_eq!(right(2e6, 500.)["studentTail"], bound);
    let interval = |df, lo, hi| prob(df, json!({"kind":"interval","lo":lo,"hi":hi}));
    let empty = interval(2e6, 40., 40.);
    assert_eq!(empty["value"], 0.);
    assert!(empty.get("studentTail").is_none());
    let next = f64::from_bits(40_f64.to_bits() + 1);
    let segment = interval(2e6, 40., next);
    decimal(&segment["studentTail"], 1.43100517211635, "-362");
    assert_eq!(
        segment["studentTail"],
        interval(2e6, -next, -40.)["studentTail"]
    );
    let center = interval(1., -1e-30, 1e-30);
    assert!(
        (center["value"].as_f64().unwrap() / (2e-30 / core::f64::consts::PI) - 1.).abs() < 1e-12
    );
    assert!(center.get("studentTail").is_none());

    let batch = json!({
        "action":"distributionBatch","family":{"kind":"studentT","df":2000000},
        "queries":[{"kind":"survival","x":0},{"kind":"survival","x":40},{"kind":"survival","x":500}]
    });
    let answer: Value = serde_json::from_str(&call("calc.stats", &batch.to_string())).unwrap();
    let rows = &answer["result"]["probabilities"];
    assert_eq!(rows[0]["value"], 0.5, "{answer}");
    assert!(rows[0].get("studentTail").is_none());
    assert_eq!(rows[1]["studentTail"], reflected["studentTail"]);
    assert_eq!(rows[2]["studentTail"], bound);
}
