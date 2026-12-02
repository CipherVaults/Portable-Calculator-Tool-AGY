//! Each fixture pins an independent mathematical predicate and doubles as a
//! byte-for-byte native/WASM replay case.
use serde_json::Value;

fn verify(source: &str) {
    let cases: Vec<Value> = serde_json::from_str(source).unwrap();
    for case in cases {
        let call = pcalc_api::call(case["op"].as_str().unwrap(), &case["req"].to_string());
        let out: Value = serde_json::from_str(&call).unwrap();
        let result = out
            .pointer(case["path"].as_str().unwrap())
            .unwrap_or_else(|| panic!("missing field in {call} for {case}"));
        if let Some(tolerance) = case["tol"].as_f64() {
            let actual = result
                .as_f64()
                .or_else(|| result.as_str()?.parse().ok())
                .expect("numeric field");
            let expected = case["expected"].as_f64().unwrap();
            assert!(
                (actual - expected).abs() <= tolerance,
                "{case}: {actual} vs {expected}"
            );
        } else {
            assert_eq!(result, &case["expected"], "{case}: {call}");
        }
    }
}
#[test]
fn instrument_calculation_fixtures() {
    verify(include_str!("fixtures/instrument.json"));
}
