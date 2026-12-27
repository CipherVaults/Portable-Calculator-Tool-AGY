use serde_json::{json, Value};

fn call(req: Value) -> Value {
    serde_json::from_str(&pcalc_api::call("financial.calculate", &req.to_string())).unwrap()
}

#[test]
fn signed_interest_and_exact_decimal_cost() {
    let out = call(json!({"mode":"simple","days":730,"rate":"5","pv":"-3000","basis":365}));
    assert_eq!(out["result"]["values"], json!({"si":"300","sfv":"3300"}));
    let out = call(
        json!({"mode":"margin","solve":"cost","sell":"1.000000000000000000000000000000001","margin":"0"}),
    );
    assert_eq!(
        out["result"]["values"]["cost"],
        "1.000000000000000000000000000000001"
    );
}

#[test]
fn first_payment_timing_controls_interest_and_balance() {
    for (begin, interest, balance) in [(true, "0", "900"), (false, "-10", "910")] {
        let out = call(
            json!({"mode":"amortization","rate":"12","pv":"1000","pmt":"-100","payments":12,
            "compounds":12,"begin":begin,"pm1":1,"pm2":1}),
        );
        assert_eq!(out["result"]["values"]["int"], interest);
        assert_eq!(out["result"]["values"]["sumInt"], interest);
        assert_eq!(out["result"]["values"]["bal"], balance);
    }
}

#[test]
fn zero_rate_annuity_and_negative_irr() {
    let out = call(
        json!({"mode":"tvm","solve":"pmt","n":"120","pv":"12000","fv":"0","rate":"0",
        "payments":12,"compounds":2,"begin":true}),
    );
    assert_eq!(out["result"]["values"]["pmt"], "-100");
    let out = call(json!({"mode":"cash","solve":"irr","flows":["-100","90"]}));
    let irr = calc_num::Dec::parse(out["result"]["values"]["irr"].as_str().unwrap()).unwrap();
    assert!(irr.add(calc_num::Dec::TEN).unwrap().abs() <= calc_num::Dec::parse("1e-30").unwrap());
}

#[test]
fn quadratic_irr_checks_both_discount_roots_and_the_repeated_root() {
    for (flows, expected) in [
        (["-100", "221", "-122.1"], "10"),
        (["-100", "220", "-121"], "10"),
        (["-100", "202", "-101.92"], "-2"),
        (["0", "-100", "125"], "25"),
        (["-100", "125", "0"], "25"),
    ] {
        let out = call(json!({"mode":"cash","solve":"irr","flows":flows}));
        assert_eq!(out["result"]["values"]["irr"], expected);
    }
    assert_eq!(
        call(json!({"mode":"cash","solve":"irr","flows":["-100","200","-101"]}))["error"]["code"],
        "domain_error"
    );
}

#[test]
fn rate_independent_annuity_reports_an_indeterminate_rate() {
    for (begin, pv, pmt, fv) in [(true, "-1000", "1000", "0"), (false, "0", "1000", "-1000")] {
        let out = call(
            json!({"mode":"tvm","solve":"rate","n":"1","pv":pv,"pmt":pmt,"fv":fv,"payments":12,"compounds":2,"begin":begin}),
        );
        assert_eq!(out["error"]["field"], "rate");
        assert_eq!(out["error"]["code"], "domain_error");
    }
}

#[test]
fn short_first_year_and_signed_coupon_memorandum() {
    let out = call(
        json!({"mode":"depreciation","solve":"sl","life":2,"cost":"1000","salvage":"200","months":3}),
    );
    assert_eq!(
        out["result"]["schedule"],
        json!([
            {"year":1,"charge":"100","remaining":"700","book":"900"},
            {"year":2,"charge":"400","remaining":"300","book":"500"},
            {"year":3,"charge":"300","remaining":"0","book":"200"}
        ])
    );
    // Settlement on the coupon date excludes that coupon from the buyer's payments.
    let out = call(
        json!({"mode":"bond","solve":"price","start":"2025-06-30","end":"2025-12-31","basis":365,
        "redemption":"100","coupon":"4","frequency":2,"rate":"4"}),
    );
    assert_eq!(out["result"]["values"]["int"], "0");
    assert_eq!(out["result"]["values"]["price"], "-100");
    assert_eq!(out["result"]["coupons"], json!(["2025-12-31"]));
}

#[test]
fn day_count_uses_endpoint_rules_and_actual_calendar_days() {
    for (start, end, basis, days) in [
        ("2024-02-29", "2024-03-31", 360, "30"),
        ("2024-01-15", "2024-01-31", 360, "16"),
        ("2024-01-30", "2024-02-29", 360, "29"),
        ("2024-02-28", "2024-03-01", 365, "2"),
    ] {
        let out =
            call(json!({"mode":"days","solve":"between","basis":basis,"start":start,"end":end}));
        assert_eq!(out["result"]["values"]["days"], days);
    }
}

#[test]
fn invalid_requests_return_errors_through_the_wire() {
    for req in [
        json!({"mode":"conversion","solve":"apr","rate":"5","compounds":0}),
        json!({"mode":"simple","pv":"1","days":1,"rate":"3","basis":364}),
        json!({"mode":"cash","solve":"irr","flows":["1","3"]}),
        json!({"mode":"cash","solve":"pbp","flows":["-100","1"],"rate":"0"}),
        json!({"mode":"margin","solve":"sell","cost":"1","margin":"100"}),
        json!({"mode":"days","solve":"between","start":"2025-02-29","end":"2025-03-01","basis":365}),
        json!({"mode":"depreciation","solve":"fp","life":1001,"cost":"10","salvage":"2","rate":"5","months":12}),
        json!({"mode":"bond","solve":"price","start":"2026-05-04","end":"2026-05-04","redemption":"100","coupon":"0","rate":"0","frequency":1,"basis":360}),
    ] {
        assert_eq!(call(req)["ok"], "false");
    }
    let misspelled =
        call(json!({"mode":"conversion","solve":"eff","rate":"4","compounds":4,"spare":false}));
    assert_eq!(misspelled["error"]["code"], "invalid_request");
    let over = pcalc_api::call_bytes(
        b"financial.calculate",
        &vec![b'!'; pcalc_api::CAP_ENGINE + 1],
    );
    assert!(over.contains("request_too_large"));
}

#[test]
fn rate_conversion_and_long_schedules_keep_34_digits() {
    use calc_num::Dec;
    // Expected values: mpmath at 60 digits, rounded to 34 significant digits.
    let close = |got: &Value, want: &str| {
        let (g, w) = (
            Dec::parse(got.as_str().unwrap()).unwrap(),
            Dec::parse(want).unwrap(),
        );
        let rel = g.sub(w).unwrap().div(w).unwrap().abs();
        assert!(rel <= Dec::parse("1e-33").unwrap(), "{got} vs {want}");
    };
    // FIN-01: (1 + 5%/365)^365 - 1 used to miss by 2e-30.
    let out = call(json!({"mode":"conversion","solve":"eff","rate":"5","compounds":365}));
    close(
        &out["result"]["values"]["eff"],
        "5.126749646746255045496814977379546",
    );
    // FIN-02: a payment count at a 1e-12 % rate used to come back as
    // 360.000000000000000144 instead of 360.
    let out = call(
        json!({"mode":"tvm","solve":"n","rate":"1e-12","pv":"300000",
        "pmt":"-833.3333333334586805555555618055074","fv":"0",
        "payments":12,"compounds":12,"begin":false}),
    );
    close(&out["result"]["values"]["n"], "360");
}

#[test]
fn payment_counts_are_exact_or_refused_when_the_payment_decides() {
    use calc_num::Dec;
    let solve = |rate: &str, pv: &str, pmt: &str, payments: u16, compounds: u16| {
        call(
            json!({"mode":"tvm","solve":"n","rate":rate,"pv":pv,"pmt":pmt,"fv":"0",
            "payments":payments,"compounds":compounds,"begin":false}),
        )
    };
    let close = |got: &Value, want: &str| {
        let (g, w) = (
            Dec::parse(got.as_str().unwrap()).unwrap(),
            Dec::parse(want).unwrap(),
        );
        let rel = g.sub(w).unwrap().div(w).unwrap().abs();
        assert!(rel <= Dec::parse("1e-33").unwrap(), "{got} vs {want}");
    };
    // mpmath at 120 digits.
    let out = solve("12.5", "300000", "-3200", 12, 365);
    close(
        &out["result"]["values"]["n"],
        "383.091323808281334314689756832222",
    );
    let out = solve("5", "1e6", "-4166.66666666666666666755828379", 12, 12);
    close(
        &out["result"]["values"]["n"],
        "11999.9999992860587699870761580423",
    );
    // An interest-only payment never repays the balance.
    let out = solve("12", "1000", "-10", 12, 12);
    assert_eq!(
        out["error"]["message"], "No positive payment count exists.",
        "{out}"
    );
    // Payment + pv * i is about -2.5e-31 here, about 34 digits of cancellation:
    // the 34th digit of the payment decides the answer (7538.05...). The
    // refusal starts near 27 digits of cancellation; loans up to 40 years in
    // fixFIN_payment_count.py cancel by at most 5.2 digits and none is refused.
    let out = solve(
        "12.5",
        "300000",
        "-3140.792121219618414315294558343816",
        12,
        365,
    );
    assert_eq!(out["error"]["field"], "n", "{out}");
    assert_eq!(out["error"]["code"], "domain_error", "{out}");
    assert!(out["result"].is_null(), "{out}");
}

#[test]
fn payment_counts_do_not_depend_on_the_scale_of_the_amounts() {
    // n depends only on the ratios of pv, pmt and fv. A zero amount has no
    // size, so it must not make tiny amounts look sensitive. mpmath, 120 digits.
    let solve = |rate: &str, pv: &str, pmt: &str, fv: &str, payments: u16, begin: bool| {
        call(
            json!({"mode":"tvm","solve":"n","rate":rate,"pv":pv,"pmt":pmt,"fv":fv,
            "payments":payments,"compounds":payments,"begin":begin}),
        )
    };
    for (rate, pv, pmt, fv, payments, n) in [
        (
            "12",
            "1",
            "0",
            "-2",
            12,
            "69.66071689357488922414190002355847",
        ),
        (
            "12",
            "0",
            "-1",
            "2",
            12,
            "1.990147623068710371170072513508065",
        ),
        (
            "1e-35",
            "1",
            "0",
            "-2",
            1,
            "6.931471805599453094172321214581766e+36",
        ),
    ] {
        for k in [-40, -29, 0, 29, 40] {
            let scaled = |v: &str| {
                if v == "0" {
                    "0".to_owned()
                } else {
                    format!("{v}e{k}")
                }
            };
            let out = solve(
                rate,
                &scaled(pv),
                &scaled(pmt),
                &scaled(fv),
                payments,
                false,
            );
            assert_eq!(
                out["result"]["values"]["n"], n,
                "{rate} {pv} {pmt} {fv} e{k}: {out}"
            );
        }
    }
    // Codex's begin-mode payment is still refused at every scale: its 34th
    // digit decides the count (exact 7529.396...).
    for k in [-40, 0, 40] {
        let out = solve(
            "12.5",
            &format!("3e{}", k + 5),
            &format!("-3092.783505154639175257731958762887e{k}"),
            "0",
            12,
            true,
        );
        assert_eq!(out["error"]["field"], "n", "e{k}: {out}");
        assert!(out["result"].is_null(), "{out}");
    }
}
