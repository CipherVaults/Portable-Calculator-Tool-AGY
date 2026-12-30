use serde_json::{json, Value};

fn call(op: &str, req: Value) -> Value {
    serde_json::from_str(&pcalc_api::call(op, &req.to_string())).unwrap()
}
fn ok(op: &str, req: Value) -> Value {
    let out = call(op, req);
    assert_eq!(out["ok"], "true", "{out}");
    out["result"].clone()
}
fn close(actual: &Value, expected: f64, tolerance: f64) {
    let actual = actual.as_f64().unwrap();
    assert!(
        (actual - expected).abs() <= tolerance,
        "{actual} vs {expected}"
    );
}

#[test]
fn capability_matrix_and_host_command_preflight() {
    let meta = ok("meta.versions", json!({}));
    assert_eq!(meta["api"], 1);
    assert_eq!(meta["app"], pcalc_api::APP_VERSION);
    for key in [
        "dateCore",
        "percentCore",
        "calcNum",
        "calcCore",
        "unitsCore",
        "graphCore",
    ] {
        assert!(meta["engines"][key].is_string(), "{key}");
    }
    let profiles = meta["platformProfiles"].as_object().unwrap();
    assert_eq!(profiles.len(), 4);
    for host in [
        "native_desktop",
        "browser_pwa",
        "single_file",
        "native_mobile",
    ] {
        let profile = &profiles[host];
        assert!(!profile["layoutClasses"].as_array().unwrap().is_empty());
        for capability in [
            "miniWindows",
            "windowChrome",
            "osCalcKey",
            "workerCancellation",
            "scientificMath",
            "geometry",
            "graph3d",
            "offlineManual",
        ] {
            assert!(matches!(
                profile[capability].as_str(),
                Some("available" | "unavailable" | "preview" | "requires_permission")
            ));
        }
        for command in [
            "open_mini_window",
            "open_new_mini_window",
            "close_mini_window",
            "windowChrome",
            "appkey_set_enabled",
        ] {
            let out = call("meta.versions", json!({"host":host,"command":command}));
            if host == "native_desktop" {
                assert_eq!(out["result"], meta);
            } else {
                assert_eq!(out["ok"], "false");
                assert_eq!(out["error"]["code"], "unsupported_platform");
                assert_eq!(out["error"]["field"], "host");
            }
        }
    }
    assert_eq!(ok("meta.versions", json!({})), meta);
    for req in [
        json!({"command":"miniWindows"}),
        json!({"host":"desktop"}),
        json!({"extra":false}),
    ] {
        assert_eq!(
            call("meta.versions", req)["error"]["code"],
            "invalid_request"
        );
    }
}

#[test]
fn sa_ex_05_shifted_standard_deviations_and_missing_diagnostics() {
    let out = ok(
        "calc.stats",
        json!({"action":"summary","values":[1e16,10000000000000002.0]}),
    );
    close(&out["populationStd"], 1.0, 0.0);
    close(&out["sampleStd"], std::f64::consts::SQRT_2, 2.3e-16);
    assert_eq!(out["method"], "shiftedWeightedMoments");
    assert_eq!(out["arithmeticTier"], "binary64");
    for key in [
        "errorEstimate",
        "residual",
        "rigorousBound",
        "conditionEstimate",
    ] {
        assert_eq!(out.get(key), Some(&Value::Null), "{key}");
    }
}

#[test]
fn sa_ex_12_quantile_at_and_just_above_an_exact_cdf_step() {
    let family = json!({"kind":"binomial","n":2,"p":0.5});
    let out = ok(
        "calc.stats",
        json!({"action":"distributionBatch","family":family,"queries":[
            {"kind":"inverse","p":0.25},{"kind":"cdf","x":0},{"kind":"cdf","x":-1},
            {"kind":"inverse","p":0.25000000000000006}
        ]}),
    );
    for (row, expected) in out["probabilities"]
        .as_array()
        .unwrap()
        .iter()
        .zip([0., 0.25, 0., 1.])
    {
        close(&row["value"], expected, 0.);
    }
}

#[test]
fn inverse_limits_must_not_collapse_to_the_mean() {
    let ask = |mean: f64, sigma: f64, query: Value| {
        json!({
            "action":"distribution", "family":{"kind":"normal","mean":mean,"sigma":sigma}, "query":query
        })
    };
    for query in [
        json!({"kind":"invNormCenter","area":0.95}),
        json!({"kind":"invNormCenter","p":0.95}),
        json!({"kind":"inverseCenter","p":0.95}),
        json!({"kind":"inverse","p":0.975}),
        json!({"kind":"inverseSurvival","p":0.975}),
    ] {
        let reply = call("calc.stats", ask(1e20, 1.0, query));
        assert_eq!(reply["error"]["code"], "precision_loss", "{reply}");
        assert!(reply.get("result").is_none());
    }
    // At a power of two one side can round to the center while the
    // other still differs. Merely testing lower == upper misses it.
    let half = ask(
        2.0_f64.powi(53),
        1.0,
        json!({"kind":"invNormCenter","area":0.5}),
    );
    assert_eq!(call("calc.stats", half)["error"]["code"], "precision_loss");
    for kind in ["inverse", "inverseSurvival"] {
        let answer = ok("calc.stats", ask(1e20, 1.0, json!({"kind":kind,"p":0.5})));
        close(&answer["value"], 1e20, 0.0);
    }
    for kind in ["inverseCenter", "invNormCenter"] {
        let zero = ok("calc.stats", ask(1e20, 1.0, json!({"kind":kind,"p":0})));
        close(&zero["lower"], 1e20, 0.0);
        close(&zero["upper"], 1e20, 0.0);
        let narrow = ok("calc.stats", ask(0.0, 2.0, json!({"kind":kind,"p":1e-20})));
        close(&narrow["lower"], -2.506_628_274_631e-20, 2e-34);
        close(&narrow["upper"], 2.506_628_274_631e-20, 2e-34);
    }
    let failed = call(
        "calc.stats",
        json!({
            "action":"distributionBatch","family":{"kind":"normal","mean":1e20,"sigma":1},
            "queries":[{"kind":"inverse","p":0.5},{"kind":"invNormCenter","area":0.95}]
        }),
    );
    assert_eq!(failed["error"]["code"], "precision_loss");
    assert!(failed.get("result").is_none());
}

#[test]
fn normal_median_neighbors_keep_their_distance_from_zero() {
    // Independent 75-place sqrt(2) * erfinv(2p - 1) using the exact binary
    // inputs. Check both sides of the median and the two algorithm joins.
    for (p, z) in [
        (0.5_f64.next_down(), -1.391_458_212_335_883_5e-16),
        (0.5_f64.next_up(), 2.782_916_424_671_767e-16),
        (0.25, -0.674_489_750_196_081_7),
        (0.75, 0.674_489_750_196_081_7),
    ] {
        for (kind, expected) in [("inverse", z), ("inverseSurvival", -z)] {
            let answer = ok(
                "calc.stats",
                json!({
                    "action":"distribution", "family":{"kind":"normal","mean":0,"sigma":1},
                    "query":{"kind":kind,"p":p}
                }),
            );
            close(&answer["value"], expected, expected.abs() * 1e-14);
        }
    }
    // Here the unshifted product overflows. Its sum with the mean fits.
    let answer = ok(
        "calc.stats",
        json!({
            "action":"distribution", "family":{"kind":"normal","mean":1.2e308,"sigma":1.6e308},
            "query":{"kind":"inverse","p":0.1}
        }),
    );
    close(&answer["value"], -8.504_825_048_713_607e307, 2e294);
}

#[test]
fn tiny_normal_inputs_retain_tail_and_scaled_interval_precision() {
    // mpmath at 435 digits, evaluated at the exact received probabilities.
    // Scale the central width before rounding it to a binary64 number.
    for (p, left, width) in [
        (
            f64::from_bits(1),
            -38.467_405_617_144_344,
            6.192_194_586_947_474e-224,
        ),
        (1e-320, -38.269_125_343_032_65, 1.253_300_184_398_168_8e-220),
        (
            1e-310,
            -37.663_060_331_949_524,
            1.253_314_137_315_496_5e-210,
        ),
        (1e-300, -37.047_096_299_361_2, 1.253_314_137_315_500_4e-200),
    ] {
        let ask = |sigma: f64, query: Value| {
            ok(
                "calc.stats",
                json!({
                    "action":"distribution","family":{"kind":"normal","mean":0,"sigma":sigma},
                    "query":query
                }),
            )
        };
        for (kind, expected) in [("inverse", left), ("inverseSurvival", -left)] {
            let answer = ask(1.0, json!({"kind":kind,"p":p}));
            close(&answer["value"], expected, 3e-14);
        }
        let answer = ask(1e100, json!({"kind":"invNormCenter","area":p}));
        close(&answer["low"], -width, width * 1e-14);
        close(&answer["high"], width, width * 1e-14);
        let limits = ask(1e100, json!({"kind":"inverseCenter","p":p}));
        assert_eq!(limits["lower"], answer["low"]);
        assert_eq!(limits["upper"], answer["high"]);
        let standard = ask(1.0, json!({"kind":"inverseCenter","p":p}));
        assert_eq!(standard["lower"], answer["zLow"]);
        assert_eq!(standard["upper"], answer["zUp"]);
    }
}

#[test]
fn normal_inverse_recovers_the_sign_after_nearly_cancelling_the_mean() {
    // Independent mpmath results at 115 decimal places for the exact
    // binary64 inputs. The second example needs the low part of z
    // even to determine which side of zero contains the answer.
    let ask = |mean: f64, sigma: f64, query: Value| {
        ok(
            "calc.stats",
            json!({
                "action":"distribution","family":{"kind":"normal","mean":mean,"sigma":sigma},
                "query":query
            }),
        )
    };
    for (p, mean, sigma, expected) in [
        (
            0.75,
            -0.674_489_750_196_081_7,
            1.0,
            3.775_551_135_505_029e-17_f64,
        ),
        (
            0.9,
            -1.281_551_565_544_600_6e100,
            1e100,
            1.263_691_126_642_658_8e81,
        ),
        (
            0.01,
            2.326_347_874_040_841,
            1.0,
            1.084_732_499_703_272_5e-16,
        ),
        (
            1e-20,
            9.262_340_089_798_407,
            1.0,
            -6.293_776_186_647_849e-16,
        ),
    ] {
        let a = ask(mean, sigma, json!({"kind":"inverse","p":p}));
        let b = ask(-mean, sigma, json!({"kind":"inverseSurvival","p":p}));
        close(&a["value"], expected, expected.abs() * 1e-12);
        close(&b["value"], -expected, expected.abs() * 1e-12);
    }
    for kind in ["inverse", "inverseSurvival"] {
        let median = ask(-8., 2., json!({"kind":kind,"p":0.5}));
        close(&median["value"], -8., 0.);
    }
    let moderate = ask(-0.67, 1., json!({"kind":"inverse","p":0.75}));
    close(&moderate["value"], 0.004_489_750_196_081_7, 1e-16);
    let center = ask(
        -1.959_963_984_540_053_8,
        1.,
        json!({"kind":"invNormCenter","area":0.95}),
    );
    close(&center["high"], 2.821_657_963_445_305e-17, 3e-29);
    close(&center["low"], -3.919_927_969_080_107_6, 5e-15);
}

#[test]
fn normal_cancellation_rounds_only_once_at_the_subnormal_limit() {
    // At p=0.75 these three successive locations give signed distances
    // +1.56133, +0.56133, -0.43867 in units of the smallest subnormal.
    let sigma = f64::from_bits(2_845_518_689_969_679);
    for (kind, sign) in [("inverse", 1.), ("inverseSurvival", -1.)] {
        for units in 0..=2 {
            let mean = -sign * f64::from_bits(1_919_273_190_375_931 - units);
            let result = call(
                "calc.stats",
                json!({
                    "action":"distribution","family":{"kind":"normal","mean":mean,"sigma":sigma},
                    "query":{"kind":kind,"p":0.75}
                }),
            );
            if units == 0 {
                assert_eq!(result["error"]["code"], "precision_loss");
            } else {
                close(&result["result"]["value"], sign * f64::from_bits(units), 0.);
            }
        }
    }
}

#[test]
fn normal_sign_guard_is_limited_to_unresolved_coordinates() {
    // Integer locations and scales bracketing the 1e-29 relative
    // boundary. At this limit only the sign and leading digits survive.
    let ask = |mean: f64, sigma: f64| {
        call(
            "calc.stats",
            json!({
                "action":"distribution","family":{"kind":"normal","mean":mean,"sigma":sigma},
                "query":{"kind":"inverse","p":0.75}
            }),
        )
    };
    for (mean, sigma) in [
        (-5_700_961_239_283_008., 8_452_257_780_975_433.),
        (-4_662_066_314_229_906., 6_911_989_860_297_493.),
        (-4_608_204_544_461_920., 6_832_134_280_946_839.),
    ] {
        let result = ask(mean, sigma);
        assert_eq!(result["error"]["code"], "precision_loss");
        assert!(result.get("result").is_none());
    }
    for (mean, sigma, expected) in [
        (
            -2_504_880_813_109_217.,
            3_713_741_850_607_841.,
            -2.760_408_117_714_193_3e-14_f64,
        ),
        (
            -3_592_049_493_380_329.,
            5_325_580_547_867_599.,
            3.958_063_003_684_439e-14,
        ),
    ] {
        let result = ask(mean, sigma);
        close(&result["result"]["value"], expected, 0.01 * expected.abs());
    }
}

#[test]
fn symmetric_student_median_and_explicit_zero_width_are_exact() {
    let request = |query: Value| {
        json!({
            "action":"distribution","family":{"kind":"studentT","df":3},"query":query
        })
    };
    for kind in ["inverse", "inverseSurvival"] {
        let median = ok("calc.stats", request(json!({"kind":kind,"p":0.5})));
        close(&median["value"], 0., 0.);
    }
    let point = ok("calc.stats", request(json!({"kind":"inverseCenter","p":0})));
    close(&point["lower"], 0., 0.);
    close(&point["upper"], 0., 0.);
    // The density at zero for df=3 is 2/(pi sqrt(3)). At this scale
    // the first omitted term in the quantile is of order p cubed.
    let width = std::f64::consts::PI * 3_f64.sqrt() * 0.25e-20;
    for kind in ["inverseCenter", "centerInverse", "invNormCenter"] {
        let tiny = ok("calc.stats", request(json!({"kind":kind,"p":1e-20})));
        close(&tiny["lower"], -width, 2e-34);
        close(&tiny["upper"], width, 2e-34);
    }
}

#[test]
fn student_quantiles_use_the_central_area_before_rounding() {
    // The df=1 Student law is Cauchy, with quantile tan(pi * (p - 1/2)).
    let before = 0.5_f64.next_down();
    let after = 0.5_f64.next_up();
    let batch = ok(
        "calc.stats",
        json!({
            "action":"distributionBatch","family":{"kind":"studentT","df":1},
            "queries":[
                {"kind":"inverse","p":before},
                {"kind":"invTCD","p":before},
                {"kind":"inverse","p":after},
                {"kind":"inverseSurvival","p":after},
                {"kind":"inverseCenter","p":1e-16}
            ]
        }),
    );
    let rows = &batch["probabilities"];
    let half_step = std::f64::consts::PI * (0.5 - before);
    close(&rows[0]["value"], -half_step, 2e-30);
    close(&rows[1]["value"], half_step, 2e-30);
    close(&rows[2]["value"], 2.0 * half_step, 4e-30);
    close(&rows[3]["value"], -2.0 * half_step, 4e-30);
    let limit = std::f64::consts::FRAC_PI_2 * 1e-16;
    close(&rows[4]["lower"], -limit, 2e-30);
    close(&rows[4]["upper"], limit, 2e-30);
}

#[test]
fn student_limits_can_fit_even_when_the_unscaled_exponential_overflows() {
    // At these subnormal degrees of freedom the correction to
    // sqrt(df) sinh(area/df) is below 1e-300 relative. Inputs are
    // exact binary64 values, evaluated with mpmath at 100 digits.
    let df = 1e-320;
    let request = |ratio: f64| {
        json!({
            "action":"distribution","family":{"kind":"studentT","df":df},
            "query":{"kind":"inverseCenter","p":ratio * df}
        })
    };
    for (ratio, width) in [
        (18.0, 3.282_980_182_304_626_5e-153),
        (19.0, 8.924_065_372_749_832e-153),
        (1000.0, 9.850_300_738_828_093e273),
    ] {
        let answer = ok("calc.stats", request(ratio));
        close(&answer["lower"], -width, width * 1e-14);
        close(&answer["upper"], width, width * 1e-14);
    }
    let outside = call("calc.stats", request(1200.0));
    assert_eq!(outside["error"]["code"], "domain_error");
    assert!(outside.get("result").is_none());
}

#[test]
fn central_normal_scales_limits_and_batch_count() {
    let family = json!({"kind":"normal","mean":8,"sigma":2});
    let query = |area| json!({"kind":"invNormCenter","area":area});
    let request = |q| json!({"action":"distribution","family":family,"query":q});
    let c = ok("calc.stats", request(query(0.95)));
    let z = 1.959_963_984_540_054;
    close(&c["zLow"], -z, 2e-14);
    close(&c["zUp"], z, 2e-14);
    close(&c["low"], 8. - 2. * z, 5e-14);
    close(&c["high"], 8. + 2. * z, 5e-14);
    assert_eq!(c["value"], c["high"]);
    assert_eq!(c["tail"], "center");
    // With mean 8 the exact limits lie on opposite sides of 8 but would
    // both print as 8. Preserve the standard-score check at mean zero,
    // where both original-unit limits are also representable.
    let tiny = ok(
        "calc.stats",
        json!({
            "action": "distribution", "family": {"kind": "normal", "mean": 0, "sigma": 2},
            "query": query(1e-20)
        }),
    );
    close(&tiny["zUp"], 1.253_314_137_315_5e-20, 1e-34);
    close(&tiny["low"], -2.506_628_274_631e-20, 2e-34);
    close(&tiny["high"], 2.506_628_274_631e-20, 2e-34);
    assert_eq!(
        call("calc.stats", request(query(1e-20)))["error"]["code"],
        "precision_loss"
    );
    for area in [0., 1., -0.1] {
        assert_eq!(
            call("calc.stats", request(query(area)))["error"]["code"],
            "domain_error"
        );
    }
    let old = ok(
        "calc.stats",
        request(json!({"kind":"invNormCenter","p":0.95})),
    );
    close(&old["lower"], c["low"].as_f64().unwrap(), 1e-14);
    assert_eq!(
        call(
            "calc.stats",
            request(json!({"kind":"invNormCenter","area":0.5,"p":0.1}))
        )["error"]["code"],
        "invalid_request"
    );
    let batch = |n| json!({"action":"distributionBatch","family":family,"queries":vec![json!({"kind":"cdf","x":8}); n]});
    let out = ok("calc.stats", batch(999));
    assert_eq!(out["probabilities"].as_array().unwrap().len(), 999);
    assert_eq!(
        call("calc.stats", batch(1000))["error"]["code"],
        "domain_error"
    );
}

#[test]
fn endpoint_singularities_and_divergent_improper_integrals() {
    let req = |expression: &str, a: f64, b: f64| {
        json!({
            "action":"improperIntegral","expression":expression,"a":a,"b":b,"tolerance":1e-12
        })
    };
    for (a, b, expected) in [(0., 1., 2.), (1., 0., -2.)] {
        let r = ok("calc.calculus", req("1/sqrt(x)", a, b));
        close(&r["value"], expected, 1e-10);
        assert_eq!(r["status"], "converged");
        assert_eq!(r["method"], "tanhSinh");
        assert_eq!(r.get("rigorousBound"), Some(&Value::Null));
        assert!(r["errorEstimate"].is_number() && r["evaluations"].as_u64().unwrap() > 0);
    }
    for (a, b) in [(0., 1.), (-1., 1.)] {
        assert_eq!(
            call("calc.calculus", req("1/x", a, b))["error"]["code"],
            "domain_error"
        );
    }
    assert_eq!(
        call("calc.calculus", req("1e-20/x", 0.0, 1.0))["error"]["code"],
        "domain_error"
    );
}

#[test]
fn unlocated_peak_reports_uncertainty_and_resolves_with_breakpoint() {
    // Substitute u = (x^3+x)/2. The cubic shift changes sign, so its root
    // is now an automatic landmark and the peak converges without help.
    let mut req = json!({"action":"integral","expression":
        "(3*x^2+1)/2*exp(-(((x^3+x)/2-0.12345)/0.00001)^2)","a":0,"b":1,"tolerance":1e-12});
    let automatic = ok("calc.calculus", req.clone());
    assert_eq!(automatic["status"], "converged");
    close(&automatic["value"], 1.772_453_850_905_516e-5, 1e-12);
    // A peak outside the landmark rules (a variable power of a base that
    // only touches 1): an all-zero sample still cannot establish zero area.
    let mut outside = req.clone();
    outside["expression"] = json!("(1+x^4-0.6*x^2+0.09)^(-1e14*(1+x))");
    let blind = ok("calc.calculus", outside);
    assert_eq!(blind["status"], "unresolved_narrow_feature");
    assert_eq!(blind["exactness"], "inconclusive");
    assert_eq!(blind.get("errorEstimate"), Some(&Value::Null));
    req["breakpoints"] = json!([0.23407480414425896]);
    let guided = ok("calc.calculus", req);
    assert_eq!(guided["status"], "converged");
    close(&guided["value"], 1.772_453_850_905_516e-5, 1e-12);
}

#[test]
fn translated_peak_is_found_with_and_without_a_breakpoint() {
    let mut req = json!({"action":"integral","expression":"exp(-((x-0.12345)/0.00001)^2)","a":0,"b":1,"tolerance":1e-12});
    let automatic = ok("calc.calculus", req.clone());
    assert_eq!(automatic["status"], "converged");
    close(&automatic["value"], 1.772_453_850_905_516e-5, 1e-12);
    assert!(automatic["errorEstimate"].is_number());
    req["breakpoints"] = json!([0.12345]);
    let resolved = ok("calc.calculus", req.clone());
    assert_eq!(resolved["status"], "converged");
    close(&resolved["value"], 1.772_453_850_905_516e-5, 1e-12);
    assert!(resolved["errorEstimate"].is_number());
    req["breakpoints"] = json!([1.01]);
    assert_eq!(call("calc.calculus", req)["error"]["code"], "domain_error");
}

#[test]
fn inventory_continuation_matches_one_run_and_exports_cards() {
    let mut req = json!({"kind":"card","seed":184,"trials":32,"replacement":false,"sides":32});
    let full = ok("calc.probSim", req.clone());
    req["trials"] = json!(11);
    let first = ok("calc.probSim", req.clone());
    req["trials"] = json!(21);
    req["seed"] = first["nextSeed"].clone();
    req["pool"] = first["remainingPool"].clone();
    let rest = ok("calc.probSim", req.clone());
    assert_eq!(
        &full["trials"].as_array().unwrap()[11..],
        rest["trials"].as_array().unwrap()
    );
    assert_eq!(full["nextSeed"], rest["nextSeed"]);
    assert_eq!(rest["remainingPool"], json!(vec![0; 32]));
    let cols = &full["columns"];
    let (mut ranks, mut suits) = ([0; 14], [0; 5]);
    for i in 0..32 {
        ranks[cols["rank"][i].as_u64().unwrap() as usize] += 1;
        suits[cols["suit"][i].as_u64().unwrap() as usize] += 1;
    }
    assert_eq!(ranks, [0, 4, 0, 0, 0, 0, 0, 4, 4, 4, 4, 4, 4, 4]);
    assert_eq!(suits, [0, 8, 8, 8, 8]);
    assert_eq!(cols["card"], full["outcomes"]);
    req["pool"] = json!([2, 1]);
    assert_eq!(call("calc.probSim", req)["error"]["code"], "domain_error");
    assert_eq!(
        call(
            "calc.probSim",
            json!({"kind":"card","seed":0,"trials":1,"replacement":false,"pool":vec![2;52]})
        )["error"]["code"],
        "domain_error"
    );
}

#[test]
fn biased_coin_and_multicolumn_draws_are_replayable() {
    let mut req = json!({"kind":"coin","seed":1,"trials":6,"probabilities":[0.0001,0.9999]});
    let out = ok("calc.probSim", req.clone());
    assert_eq!(out["columns"]["cumulativeHeads"], json!([1, 2, 3, 4, 5, 6]));
    assert_eq!(out["columns"]["outcome"], out["outcomes"]);
    assert!(out["rngAlgorithm"].is_string() && out["seed"] == 1);
    req["probabilities"] = json!([0.12345, 0.87655]);
    assert_eq!(
        call("calc.probSim", req.clone())["error"]["code"],
        "domain_error"
    );
    req["probabilities"] = json!([1e-17, 1.0]);
    assert_eq!(call("calc.probSim", req)["error"]["code"], "domain_error");
    let dice = ok(
        "calc.probSim",
        json!({"kind":"dice","seed":123,"trials":4,"draws":3}),
    );
    let cols = &dice["columns"];
    for i in 0..4 {
        let sum: i64 = ["draw1", "draw2", "draw3"]
            .iter()
            .map(|k| cols[k][i].as_i64().unwrap())
            .sum();
        assert_eq!(cols["sum"][i], sum);
    }
}

#[test]
fn hidden_construction_points_still_define_measured_geometry() {
    let out = ok(
        "geometry.scene",
        json!({"objects":[
            {"id":"a","kind":"point","x":0,"y":0,"hidden":true,"color":"blue","label":"origin"},
            {"id":"b","kind":"point","x":3,"y":4},
            {"id":"s","kind":"segment","refs":["a","b"]}
        ]}),
    );
    let a = &out["objects"][0];
    assert_eq!(a["hidden"], true);
    assert_eq!(a["label"], "origin");
    assert_eq!(a["color"], "blue");
    assert_eq!(out["objects"][1]["hidden"], false);
    assert_eq!(out["objects"][2]["points"], json!([[0.0, 0.0], [3.0, 4.0]]));
    assert_eq!(out.get("residual"), Some(&Value::Null));
}

#[test]
fn cumulative_variable_bounds_match_the_finite_tails() {
    let batch = |family| {
        ok(
            "calc.stats",
            json!({
                "action":"distributionBatch","family":family,"queries":[
                    {"kind":"interval","lo":-2,"hi":8},
                    {"kind":"cdf","x":4},{"kind":"survival","x":6},
                    {"kind":"density","x":3},{"kind":"inverse","p":0.5}
                ]
            }),
        )["probabilities"]
            .clone()
    };
    let n = batch(json!({"kind":"normal","mean":4,"sigma":2}));
    let t = batch(json!({"kind":"studentT","df":10}));
    assert_eq!(n[0]["bounds"], json!({"zLow":-3.0,"zUp":2.0}));
    assert_eq!(n[1]["bounds"], json!({"zUp":0.0}));
    assert_eq!(n[2]["bounds"], json!({"zLow":1.0}));
    assert_eq!(t[0]["bounds"], json!({"tLow":-2.0,"tUp":8.0}));
    assert_eq!(t[1]["bounds"], json!({"tUp":4.0}));
    assert_eq!(t[2]["bounds"], json!({"tLow":6.0}));
    for row in [&n[3], &n[4], &t[3], &t[4]] {
        assert!(row.get("bounds").is_none());
    }
    let large = ok(
        "calc.stats",
        json!({
            "action":"distribution","family":{"kind":"normal","mean":-1e308,"sigma":1e308},
            "query":{"kind":"cdf","x":1e308}
        }),
    );
    close(&large["bounds"]["zUp"], 2., 0.);
    close(&large["value"], 0.977_249_868_051_820_8, 2e-14);
    let overflow = ok(
        "calc.stats",
        json!({
            "action":"distribution","family":{"kind":"normal","mean":0,"sigma":1e-300},
            "query":{"kind":"cdf","x":1e300}
        }),
    );
    assert!(overflow["bounds"].get("zUp").is_none());
    close(&overflow["value"], 1., 0.);
}

#[test]
fn worksheet_errors_only_point_into_actual_input() {
    let eval = |root| {
        call(
            "calc.scientific.document",
            json!({"version":1, "root":root}),
        )
    };
    for (source, start, end) in [("1+*2", 2, 3), ("  π+*2 ", 5, 6), ("π+🎲", 3, 7)] {
        let out = eval(json!({"kind":"expression","source":source}));
        assert_eq!(out["ok"], "false");
        assert_eq!(out["error"]["code"], "domain_error");
        assert_eq!(
            out["error"]["span"],
            json!({"start":start,"end":end}),
            "{source} {out}"
        );
    }
    let out = eval(
        json!({"kind":"fraction","numerator":{"kind":"number","value":"1"},
        "denominator":{"kind":"number","value":"0"}}),
    );
    assert_eq!(out["ok"], "false");
    assert!(out["error"]["span"].is_null());
}

#[test]
fn distribution_variables_in_scientific_documents_are_case_sensitive() {
    let mut req = json!({
        "version":1, "root":{"kind":"expression","source":"P+p+(x2InvN-x1InvN)+xInv+zLow+zUp+tLow+tUp"},
        "bindings":{"P":"9","p":"0.25","xInv":"1","x1InvN":"3","x2InvN":"7",
            "zLow":"-1","zUp":"2","tLow":"-3","tUp":"4"}
    });
    assert_eq!(
        ok("calc.scientific.document", req.clone())["value"],
        "16.25"
    );
    req["root"] = json!({"kind":"symbol","id":"p"});
    assert_eq!(ok("calc.scientific.document", req.clone())["value"], "0.25");
    req["bindings"]["xINV"] = json!("42");
    assert_eq!(call("calc.scientific.document", req)["ok"], "false");
}
