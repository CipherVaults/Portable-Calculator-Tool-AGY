//! Regression examples use the growth polynomial, not candidate rates from the solver.
use serde_json::{json, Value};

fn irr(flows: &[&str]) -> Value {
    let req = json!({"mode":"cash","solve":"irr","flows":flows});
    serde_json::from_str(&pcalc_api::call("financial.calculate", &req.to_string())).unwrap()
}

fn check(flows: &[&str], expected: &[&str], chosen: &str, status: &str) {
    let out = irr(flows);
    assert_eq!(out["ok"], "true", "{out}");
    let r = &out["result"];
    assert_eq!(r["roots"], json!(expected), "{flows:?}");
    assert_eq!(r["values"]["irr"], chosen);
    assert_eq!(r["status"], status);
    assert_eq!(r["selection"], "nearestZeroLowerTie");
    assert_eq!(r["arithmeticTier"], "decimal34");
    assert_eq!(r["exactness"], "approximate");
    assert_eq!(r["method"], "descartesSubdivision");
    assert!(r["residual"].is_string());
}

#[test]
fn repeated_root_uses_the_original_equation() {
    // (10g-11)^2(g+1). The old zero-residual result missed 10 by 1.43e-15.
    for f in [
        ["100", "-120", "-99", "121"],
        ["1e-9000", "-1.2e-9000", "-0.99e-9000", "1.21e-9000"],
        ["-1e9000", "1.2e9000", "0.99e9000", "-1.21e9000"],
    ] {
        check(&f, &["10"], "10", "tangent");
        assert_eq!(irr(&f)["result"]["residual"], "0");
    }
    check(
        &["0", "100", "-120", "-99", "121", "0"],
        &["10"],
        "10",
        "tangent",
    );
    check(
        &["1", "-5.5", "12.1", "-13.31", "7.3205", "-1.61051"],
        &["10"],
        "10",
        "tangent",
    );
    // (g² - 2)², with a repeated irrational positive root.
    let v = irr(&["1", "0", "-4", "0", "4"]);
    assert_eq!(v["result"]["status"], "tangent");
    assert_eq!(
        v["result"]["roots"],
        json!(["41.42135623730950488016887242096981"])
    );
}

#[test]
fn a_small_residual_alone_does_not_prove_a_root() {
    // This polynomial is nonnegative for g>0 and has its sole minimum at 1.1.
    // Raise it slightly and it has no root. Lower it and there are two.
    for c in [
        "121.0000000000000000001",
        "121.0000000000000000000000000000001",
    ] {
        let out = irr(&["100", "-120", "-99", c]);
        assert_eq!(out["error"]["code"], "domain_error", "{out}");
        assert_eq!(out["error"]["field"], "rate");
        assert!(out.get("result").is_none());
    }
    for c in [
        "120.9999999999999999999",
        "120.9999999999999999999999999999999",
    ] {
        let out = irr(&["100", "-120", "-99", c]);
        assert_eq!(out["result"]["status"], "multiple", "{out}");
        let roots = out["result"]["roots"].as_array().unwrap();
        assert_eq!(roots.len(), 2);
        assert!(roots[0].as_str().unwrap().starts_with("9.99999999"));
        assert!(roots[1].as_str().unwrap().starts_with("10.00000000"));
        assert_eq!(out["result"]["values"]["irr"], roots[0]);
    }
}

#[test]
fn separate_nearby_values_and_break_ties_consistently() {
    check(&["-100", "230", "-132"], &["10", "20"], "10", "multiple");
    check(
        &["-100", "360", "-431", "171.6"],
        &["10", "20", "30"],
        "10",
        "multiple",
    );
    check(&["1", "-2", "0.99"], &["-10", "10"], "-10", "multiple");
    check(
        &[
            "1",
            "-2.10000000000000000000001",
            "1.1025000000000000000000105",
        ],
        &["5", "5.000000000000000000001"],
        "5",
        "multiple",
    );
    check(
        &["1", "-2", "0.9999999999999999999999999999999999"],
        &["-1e-15", "1e-15"],
        "-1e-15",
        "multiple",
    );
    check(
        &["1e9000", "-2.3e9000", "1.32e9000"],
        &["10", "20"],
        "10",
        "multiple",
    );
    check(
        &["1e-9000", "-2.3e-9000", "1.32e-9000"],
        &["10", "20"],
        "10",
        "multiple",
    );
}

#[test]
fn report_limits_separately_from_no_solution_and_all_solutions() {
    assert_eq!(irr(&["0", "0", "0"])["error"]["code"], "irr_indeterminate");
    assert_eq!(irr(&["1", "2", "1"])["error"]["code"], "domain_error");
    assert_eq!(irr(&["-1", "1e-75"])["error"]["code"], "irr_unresolved");
    assert_eq!(
        irr(&["-1e-5000", "1e5000"])["error"]["code"],
        "irr_unresolved"
    );
    assert_eq!(irr(&["-20"])["error"]["field"], "flows");
    check(
        &["-1", "1.0000000000000000000000000001"],
        &["1e-26"],
        "1e-26",
        "unique",
    );
}

#[test]
fn keep_the_full_cash_flow_limit() {
    let mut flows = ["0"; 255];
    flows[0] = "-100";
    flows[254] = "100";
    check(&flows, &["0"], "0", "unique");
    flows[0] = "-1";
    flows[120] = "2";
    flows[240] = "-1";
    flows[254] = "0";
    check(&flows, &["0"], "0", "tangent");
}
