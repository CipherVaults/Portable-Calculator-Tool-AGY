//! An answer the engine proved exact stays exact when Ans or a letter reuses it.
//! Exact values are worked out by hand. Decimals come from mpmath 1.4 at 60 digits.
use serde_json::{json, Map, Value};

fn call(op: &str, request: Value) -> Value {
    serde_json::from_str(&pcalc_api::call(op, &request.to_string())).unwrap()
}

/// The part of the calculator that remembers answers: a decimal per name, with
/// the `exact` text of the same reply beside it.
#[derive(Default)]
struct Memory {
    decimals: Map<String, Value>,
    exact: Map<String, Value>,
    unit: Option<&'static str>,
}

impl Memory {
    fn reply(&self, source: &str) -> Value {
        call(
            "calc.scientific.document",
            json!({"version":1,"root":{"kind":"expression","source":source},
                "bindings":self.decimals,"exact":self.exact,"angleUnit":self.unit.unwrap_or("deg")}),
        )
    }
    fn put(&mut self, name: &str, value: &Value, exact: &Value) {
        self.decimals.insert(name.into(), value.clone());
        self.exact.insert(name.into(), exact.clone());
    }
    /// One line and EXE. Returns the exact text, or None for a decimal answer.
    fn exe(&mut self, source: &str) -> (Option<String>, String) {
        let (source, store) = match source.split_once('→') {
            Some((left, name)) => (left, Some(name)),
            None => (source, None),
        };
        let reply = self.reply(source);
        assert_eq!(reply["ok"], "true", "{source}: {reply}");
        let (value, exact) = (&reply["result"]["value"], &reply["result"]["exact"]);
        self.put("Ans", value, exact);
        if let Some(name) = store {
            self.put(name, value, exact);
        }
        (
            exact.as_str().map(str::to_owned),
            value.as_str().unwrap().to_owned(),
        )
    }
}

fn last(unit: &'static str, lines: &[&str]) -> (Option<String>, String) {
    let mut memory = Memory {
        unit: Some(unit),
        ..Memory::default()
    };
    lines
        .iter()
        .fold(Default::default(), |_, line| memory.exe(line))
}

fn check(unit: &'static str, lines: &[&str], exact: Option<&str>, value: &str) {
    let got = last(unit, lines);
    assert_eq!(
        (got.0.as_deref(), got.1.as_str()),
        (exact, value),
        "{lines:?}"
    );
}

/// Roots and pi are rounded before the last product, so the 34th digit may
/// differ by one. The exact text must still match.
fn check_near(unit: &'static str, lines: &[&str], exact: &str, value: &str) {
    let got = last(unit, lines);
    assert_eq!(got.0.as_deref(), Some(exact), "{lines:?}");
    let digits = |text: &str| text.chars().take(34).collect::<String>();
    assert_eq!(digits(&got.1), digits(value), "{lines:?}");
}

#[test]
fn fractions_stay_exact_through_ans_and_letters() {
    for (lines, exact, value) in [
        (&["1/3", "Ans*3"][..], "1", "1"),
        (&["-1/3", "Ans*3"], "-1", "-1"),
        (&["1/3", "-Ans*3"], "-1", "-1"),
        (
            &["5/30", "Ans/4"],
            "1/24",
            "0.04166666666666666666666666666666667",
        ),
        (
            &["-5/30", "Ans/4"],
            "-1/24",
            "-0.04166666666666666666666666666666667",
        ),
        (
            &["1/3", "Ans+1"],
            "4/3",
            "1.333333333333333333333333333333333",
        ),
        (
            &["-1/3", "Ans+1"],
            "2/3",
            "0.6666666666666666666666666666666667",
        ),
        (&["1/3→A", "A*3"], "1", "1"),
        (&["-1/3→A", "A*3"], "-1", "-1"),
        (&["1/3→A", "1/7→B", "2/21→C", "A-B-2C"], "0", "0"),
        (&["2/3", "Ans^2", "Ans*9"], "4", "4"),
        (&["1/3", "Ans^(-1)"], "3", "3"),
        (&["1/3", "8^Ans"], "2", "2"),
        (&["1/3", "(-8)^Ans"], "-2", "-2"),
        (&["1/3", "Ans", "Ans", "Ans*3"], "1", "1"),
        (&["2/3→A", "3A"], "2", "2"),
        (&["1/3", "ans*3"], "1", "1"),
    ] {
        check("deg", lines, Some(exact), value);
    }
}

#[test]
fn roots_and_pi_stay_exact_in_every_angle_unit() {
    check_near(
        "rad",
        &["pi", "Ans/2"],
        "pi/2",
        "1.570796326794896619231321691639751",
    );
    check_near(
        "rad",
        &["-pi", "Ans/2"],
        "-pi/2",
        "-1.570796326794896619231321691639751",
    );
    check_near("rad", &["pi/6", "sin(Ans)"], "1/2", "0.5");
    check_near("deg", &["100/3", "Ans*9/10"], "30", "30");
    check_near("deg", &["90/3", "sin(Ans)"], "1/2", "0.5");
    check_near("grad", &["100/3", "sin(Ans)"], "1/2", "0.5");
    // The exact value is a plain number. It keeps no memory of the unit.
    assert_eq!(last("deg", &["pi/6", "sin(Ans)"]).0, None);
    check_near(
        "deg",
        &["sqrt(3)", "Ans*2"],
        "2*sqrt(3)",
        "3.464101615137754587054892683011745",
    );
    check_near(
        "deg",
        &["-sqrt(3)", "Ans*2"],
        "-2*sqrt(3)",
        "-3.464101615137754587054892683011745",
    );
    check_near("deg", &["sqrt(3)", "Ans^2"], "3", "3");
    check_near("deg", &["1+sqrt(2)→A", "A*(A-2)"], "1", "1");
    check_near("deg", &["sin(60)", "Ans^2"], "3/4", "0.75");
}

#[test]
fn a_rounded_answer_never_turns_into_a_fraction() {
    for lines in [
        &["sin(1)", "Ans*2"][..],
        &["ln(2)", "Ans/3"],
        &["e", "Ans*2"],
        &["2^(1/3)", "Ans^3"],
        &["ln(2)→A", "1/3", "A*Ans"],
        &["ln(2)", "Ans+1/3", "Ans*3"],
    ] {
        assert_eq!(last("rad", lines).0, None, "{lines:?}");
    }
    check(
        "rad",
        &["ln(2)", "Ans*2"],
        None,
        "1.386294361119890618834464242916353",
    );
}

#[test]
fn a_typed_decimal_means_its_own_digits() {
    // 0.3333333333 is not one third, however close it is.
    check(
        "deg",
        &["0.3333333333", "Ans*3"],
        Some("9999999999/10000000000"),
        "0.9999999999",
    );
    check(
        "deg",
        &["0.3333333333333333333333333333333333", "Ans*3"],
        Some("9999999999999999999999999999999999/10000000000000000000000000000000000"),
        "0.9999999999999999999999999999999999",
    );
    check(
        "deg",
        &["1/3", "Ans+0.5"],
        Some("5/6"),
        "0.8333333333333333333333333333333333",
    );
    check(
        "deg",
        &["0.1→A", "1/3→B", "A+B"],
        Some("13/30"),
        "0.4333333333333333333333333333333333",
    );
    check("deg", &["-2.5", "Ans/3", "Ans*3"], Some("-5/2"), "-2.5");
}

#[test]
fn long_fractions_reach_the_integer_limit_and_then_become_decimals() {
    // 2^127 - 1 is the largest numerator the engine can hold.
    let top = "170141183460469231731687303715884105727";
    let mut memory = Memory::default();
    let first = memory.exe(&format!("{top}/3"));
    assert_eq!(first.0.as_deref(), Some(format!("{top}/3").as_str()));
    assert_eq!(memory.exe("Ans*3").0.as_deref(), Some(top));
    assert_eq!(memory.exe("Ans+1").0, None);
    assert_eq!(memory.exe("Ans/2").0, None);
}

#[test]
fn replacing_a_letter_and_an_error_leave_no_stale_value() {
    let mut memory = Memory::default();
    memory.exe("1/3→A");
    assert_eq!(memory.exe("A*3").0.as_deref(), Some("1"));
    memory.exe("ln(2)→A");
    assert_eq!(memory.exe("A*3").0, None);
    memory.exe("2/7→A");
    assert_eq!(memory.exe("A*7").0.as_deref(), Some("2"));
    memory.exe("1/3");
    assert_eq!(memory.reply("Ans/0")["ok"], "false");
    assert_eq!(memory.reply("Ans*")["ok"], "false");
    assert_eq!(memory.exe("Ans*3").0.as_deref(), Some("1"));
}

/// One request with a chosen decimal and a chosen claim about its exact value.
fn claimed(source: &str, decimal: &str, claim: Value) -> Value {
    let reply = call(
        "calc.scientific.document",
        json!({"version":1,"root":{"kind":"expression","source":source},
            "bindings":{"Ans":decimal},"exact":{"Ans":claim}}),
    );
    assert_eq!(reply["ok"], "true", "{reply}");
    reply["result"].clone()
}

#[test]
fn a_damaged_or_conflicting_exact_value_counts_as_absent() {
    let third = "0.3333333333333333333333333333333333";
    let long = format!("1/3{}", " ".repeat(300));
    for claim in [
        json!(null),
        json!(3),
        json!(true),
        json!([1, 3]),
        json!({"n":1}),
        json!(""),
        json!("1/4"),
        json!("-1/3"),
        json!("2/6"),
        json!("+1/3"),
        json!(" 1/3"),
        json!("1/3 "),
        json!("01/3"),
        json!("1/03"),
        json!("1/-3"),
        json!("-1/-3"),
        json!("1/0"),
        json!("0/1"),
        json!("1//3"),
        json!("1/3+0"),
        json!("1/6+1/6"),
        json!("1/3)*3+(0"),
        json!("Ans"),
        json!("ln(2)"),
        json!("0.3333333333333333333333333333333333"),
        json!("١/٣"),
        json!("sqrt(1)/3"),
        json!("99999999999999999999999999999999999999999999/3"),
        json!(long),
        json!("1/3+"),
        json!("*1/3"),
        json!("1*1/3"),
        json!("pi^9/3"),
        json!("pi^-1"),
        json!("sqrt()"),
    ] {
        let got = claimed("Ans*3", third, claim.clone());
        assert_eq!(got["exact"], Value::Null, "{claim}");
        assert_eq!(
            got["value"], "0.9999999999999999999999999999999999",
            "{claim}"
        );
    }
    assert_eq!(claimed("Ans*3", third, json!("1/3"))["exact"], "1");
    // Right number, but not a form the engine writes.
    for (decimal, claim) in [
        ("2", "sqrt(4)"),
        ("2.828427124746190097603377448419396", "sqrt(8)"),
        ("3.146264369941972342329135065715571", "sqrt(3)+sqrt(2)"),
        ("0", "-0"),
        ("0", "sqrt(2)-sqrt(2)"),
        ("1000003", "sqrt(1000006000009)"),
    ] {
        assert_eq!(
            claimed("Ans", decimal, json!(claim))["exact"],
            Value::Null,
            "{claim}"
        );
    }
    for (decimal, claim) in [
        ("0", "0"),
        ("3.146264369941972342329135065715571", "sqrt(2)+sqrt(3)"),
        ("-9.869604401089358618834490999876151", "-pi^2"),
        ("2.720699046351326775891117386463234", "sqrt(3)*pi/2"),
    ] {
        assert_eq!(
            claimed("Ans", decimal, json!(claim))["exact"],
            claim,
            "{claim}"
        );
    }
}

#[test]
fn a_letter_without_a_claim_is_a_decimal_once_claims_are_sent() {
    let reply = call(
        "calc.scientific.document",
        json!({"version":1,"root":{"kind":"expression","source":"A*2+B"},
            "bindings":{"A":"0.25","B":"0.5"},"exact":{"B":"1/2","Z":"1/9"}}),
    );
    assert_eq!(reply["result"]["value"], "1");
    assert_eq!(reply["result"]["exact"], Value::Null);
}

#[test]
fn requests_without_claims_still_read_typed_decimals() {
    let reply = call(
        "calc.scientific.document",
        json!({"version":1,"root":{"kind":"expression","source":"A/3"},"bindings":{"A":"0.5"}}),
    );
    assert_eq!(reply["result"]["exact"], "1/6");
    let typed = call(
        "calc.scientific.eval",
        json!({"expression":"Ans/3","ans":"0.5"}),
    );
    assert_eq!(typed["result"]["exact"], "1/6");
}

#[test]
fn symbol_nodes_and_the_plain_evaluator_reuse_the_exact_value() {
    let third = "0.3333333333333333333333333333333333";
    let node = |id: &str| json!({"kind":"symbol","id":id});
    let reply = call(
        "calc.scientific.document",
        json!({"version":1,"root":{"kind":"binary","op":"*","left":node("Ans"),"right":node("A")},
            "bindings":{"Ans":third,"A":"3"},"exact":{"Ans":"1/3","A":"3"}}),
    );
    assert_eq!(reply["result"]["exact"], "1");
    for (claim, exact) in [
        (json!("1/3"), json!("1")),
        (json!(null), json!(null)),
        (json!("1/4"), json!(null)),
    ] {
        let reply = call(
            "calc.scientific.eval",
            json!({"expression":"Ans*3","ans":third,"ansExact":claim}),
        );
        assert_eq!(reply["result"]["exact"], exact, "{reply}");
    }
}

#[test]
fn the_decimal_beside_an_exact_answer_agrees_with_it() {
    // Adding and removing 10^30 used to leave 1.4142 beside sqrt(2).
    check(
        "deg",
        &["sqrt(2)+10^30-10^30", "Ans*1"],
        Some("sqrt(2)"),
        "1.414213562373095048801688724209698",
    );
}

#[test]
fn integer_functions_of_exact_values_are_exact() {
    for (lines, exact, value) in [
        (&["gcd(12,18)", "Ans/4"][..], "3/2", "1.5"),
        (&["lcm(-4,6)", "Ans/5"], "12/5", "2.4"),
        (
            &["10 nCr 3", "Ans/7"],
            "120/7",
            "17.14285714285714285714285714285714",
        ),
        (
            &["nPr(5,2)", "Ans/3"],
            "20/3",
            "6.666666666666666666666666666666667",
        ),
        (
            &["floor(-7/2)", "Ans/3"],
            "-4/3",
            "-1.333333333333333333333333333333333",
        ),
        (&["ceil(-7/2)"], "-3", "-3"),
        (&["int(-7/2)"], "-3", "-3"),
        (&["round(5/2)"], "2", "2"),
        (&["round(7/2)"], "4", "4"),
        (&["round(-5/2)"], "-2", "-2"),
        (&["mod(-17,3)"], "1", "1"),
        (&["-17 mod 3"], "-2", "-2"),
        (&["17 intdiv 3", "Ans/2"], "5/2", "2.5"),
        (&["1/3", "floor(Ans*3)"], "1", "1"),
    ] {
        check("deg", lines, Some(exact), value);
    }
    // Rounded operands and results beyond the exact range prove nothing.
    for lines in [
        &["floor(ln(20))"][..],
        &["200 nCr 100"],
        &["gcd(ln(2)*0+4,6)"],
        &["rndfix(1/3,2)"],
        &["frac(7/2)"],
    ] {
        assert_eq!(last("deg", lines).0, None, "{lines:?}");
    }
}
