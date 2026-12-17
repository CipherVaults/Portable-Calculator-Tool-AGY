//! Public decimal statistics contract. The old numeric inputs remain binary64.
use serde_json::{json, Value};

fn call(input: Value) -> Value {
    serde_json::from_str(&pcalc_api::call("stats.inference", &input.to_string())).unwrap()
}
fn result(input: Value) -> Value {
    let reply = call(input);
    assert_eq!(reply["ok"], "true", "{reply}");
    let v = &reply["result"];
    assert_eq!(v["inputTreatment"], "decimal34_moments");
    assert_eq!(v["arithmeticTier"], "mixed");
    assert_eq!(v["exactness"], "approximate");
    v.clone()
}
fn near(value: &Value, expected: f64) {
    let v = value.as_f64().unwrap();
    assert!(
        (v - expected).abs() <= 2e-13 * expected.abs(),
        "{v} vs {expected}"
    );
}

#[test]
fn translating_a_sample_and_the_hypothesis_keeps_the_same_t_and_p() {
    for base in [
        0_i128,
        1_000_000,
        10_i128.pow(16),
        -10_i128.pow(23),
        10_i128.pow(32),
    ] {
        let data: Vec<_> = (1..=4).map(|i| (base + i).to_string()).collect();
        let r = result(
            json!({"kind":"t1","decimalNull":base.to_string(),"sample":{"decimalValues":data}}),
        );
        near(&r["statistic"], 15_f64.sqrt());
        near(&r["p"], 0.030466291662170977);
        near(&r["df"], 3.);
        assert_eq!(r["location"]["difference"], "2.5");
        if base == 10_i128.pow(16) {
            assert_eq!(r["location"]["estimate"], "10000000000000002.5");
        }
    }
}

#[test]
fn unrounded_means_and_intervals_survive_a_large_offset() {
    let s = json!({"n":4,"decimalMean":"100000000000000000000.25","sd":1});
    let a = result(
        json!({"kind":"t1","sample":s,"decimalNull":"100000000000000000001.25","alternative":"less"}),
    );
    near(&a["statistic"], -2.);
    assert_eq!(a["location"]["difference"], "-1");
    let b = result(json!({"kind":"z1","interval":true,"level":0.95,"sigma":1,"sample":s}));
    near(&b["se"], 0.5);
    let loc = &b["location"];
    let d = |k: &str| calc_num::Dec::parse(loc[k].as_str().unwrap()).unwrap();
    assert!(d("lower") < d("estimate") && d("upper") > d("estimate"));
    assert_eq!(loc["estimate"], "100000000000000000000.25");
    let width = d("upper").sub(d("lower")).unwrap();
    near(
        &json!(width.to_canonical_string().parse::<f64>().unwrap()),
        1.959963984540054,
    );
}

#[test]
fn paired_inputs_stay_independent_and_zero_weights_do_not_count() {
    let first =
        json!({"decimalValues":["1e300","9007199254740994","9007199254740996"],"freq":[0,2,2]});
    let second = json!({"decimalValues":["9007199254740992","9007199254740994"],"freq":[2,2]});
    for pooled in [true, false] {
        let a = result(
            json!({"kind":"t2","sample":first,"sample2":second,"pooled":pooled,"decimalNull":"1"}),
        );
        near(&a["statistic"], (1.5_f64).sqrt());
        near(&a["df"], 6.);
        assert_eq!(a["location"]["estimate"], "2");
        assert_eq!(a["location"]["difference"], "1");
        assert_eq!(a["samples"][0]["n"], 4);
    }
    let b = result(json!({"kind":"z2","sample":first,"sample2":second,"sigma":1,"sigma2":2}));
    near(&b["statistic"], 4. / 5.0_f64.sqrt());
    let c = result(json!({"kind":"f2","sample":first,"sample2":second}));
    near(&c["statistic"], 1.);
    assert!(c.get("location").is_none());
}

#[test]
fn malformed_ambiguous_and_incompatible_requests_are_refused() {
    let s = json!({"decimalValues":["1","2"]});
    for input in [
        json!({"kind":"t1","decimalNull":1,"sample":s}),
        json!({"kind":"t1","null":0,"sample":s}),
        json!({"kind":"t1","sample":s,"sample2":s}),
        json!({"kind":"z2","sample":s,"sigma":1,"sigma2":1}),
        json!({"kind":"t1","sample":{"decimalValues":["1","2"],"values":[1,2]}}),
        json!({"kind":"t1","sample":{"decimalValues":["1","2"],"freq":[1]}}),
        json!({"kind":"t1","sample":{"decimalValues":["1","2"],"freq":[0,0]}}),
        json!({"kind":"t1","sample":{"decimalValues":["1","2"],"freq":[100000,1]}}),
        json!({"kind":"t1","sample":{"decimalValues":["1","2"],"freq":[1,4294967295_u32]}}),
        json!({"kind":"t1","sample":{"decimalValues":["a","2"]}}),
        json!({"kind":"t1","sample":{"n":2,"decimalMean":"42","sd":-1}}),
        json!({"kind":"t1","sample":s,"unrelated":1}),
        json!({"kind":"propZ1","sample":s}),
        json!({"kind":"t2","sample":s,"sample2":s,"interval":true,"decimalNull":"1"}),
        json!({"kind":"f2","sample":s,"sample2":s,"interval":true}),
    ] {
        assert_eq!(call(input.clone())["ok"], "false", "{input}");
    }
    let a = call(
        json!({"kind":"t1","sample":{"decimalValues":["0","12345678901234567890123456789012345"]}}),
    );
    assert_eq!(a["error"]["code"], "precision_loss");
    let b =
        call(json!({"kind":"z1","interval":true,"sigma":1,"sample":{"n":4,"decimalMean":"1e80"}}));
    assert_eq!(b["error"]["code"], "precision_loss");
    let c = call(json!({"kind":"t1","sample":{"values":[1,2,3,4]},"null":0}));
    assert_eq!(c["ok"], "true");
    assert!(c["result"].get("inputTreatment").is_none());
}

// Integrate the polyline after the same change of coordinates as the
// published scale. A correct numeric p alone cannot validate the picture.
#[test]
fn signed_density_tracks_area_and_is_centered_even_for_one_degree_of_freedom() {
    for (kind, n, t) in [
        ("t1", 2, 1.0),
        ("t1", 2, 0.0),
        ("t1", 3, -2.0),
        ("t1", 4, 3.0),
        ("t1", 30, 1.5),
        ("z1", 1, 1e-16),
        ("z1", 1, 38.0),
    ] {
        let mut req = json!({"kind":kind,"sample":{"n":n,"mean":t/f64::from(n).sqrt(),"sd":1}});
        if kind == "z1" {
            req["sigma"] = json!(1);
        }
        let r = call(req);
        let data = &r["result"];
        let plot = &data["plot"];
        let compressed = plot["xScale"] == "asinh";
        let raw = plot["points"].as_array().unwrap();
        let pts: Vec<_> = raw
            .iter()
            .map(|p| {
                let x = p[0].as_f64().unwrap();
                let y = p[1].as_f64().unwrap();
                if compressed {
                    (x, (x / 2.0).asinh(), y * 2.0_f64.hypot(x))
                } else {
                    (x, x, y)
                }
            })
            .collect();
        assert!(pts.len() <= 330 && pts.iter().any(|p| p.0 == 0.));
        assert_eq!(pts.first().unwrap().0, -pts.last().unwrap().0);
        let cutoff = plot["right"].as_f64().unwrap();
        if t != 0.0 {
            assert!(cutoff > 0.);
        }
        assert!(pts.iter().any(|p| p.0 == cutoff));
        let mut total = 0.0;
        let mut shaded = 0.0;
        for pair in pts.windows(2) {
            let (a, b) = (pair[0], pair[1]);
            assert!(b.0 > a.0);
            let area = (b.1 - a.1) * (a.2 + b.2) / 2.;
            total += area;
            if b.0 <= -cutoff || a.0 >= cutoff {
                shaded += area;
            }
        }
        let p = data["p"].as_f64().unwrap();
        assert!((total - 1.).abs() < 0.0003, "{n} {t} {total}");
        assert!(
            (shaded / total - p).abs() < 0.0003,
            "{n} {t} {shaded} {total} {p}"
        );
    }
}
