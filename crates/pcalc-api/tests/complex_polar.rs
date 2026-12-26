//! Complex and polar numbers in Calculate, after the calculator guide v2.20 (p.22, p.281, p.299).
//! Exact values are worked out by hand. Decimals come from mpmath 1.4 at 60 digits.
use serde_json::{json, Value};

fn call(op: &str, request: Value) -> Value {
    serde_json::from_str(&pcalc_api::call(op, &request.to_string())).unwrap()
}

fn eval(expression: &str, unit: &str) -> Value {
    let reply = call(
        "calc.complex.eval",
        json!({"expression": expression, "angleUnit": unit}),
    );
    assert_eq!(reply["ok"], "true", "{expression} in {unit}: {reply}");
    reply["result"].clone()
}

fn refusal(expression: &str, unit: &str) -> String {
    let reply = call(
        "calc.complex.eval",
        json!({"expression": expression, "angleUnit": unit}),
    );
    assert_eq!(reply["ok"], "false", "{expression} in {unit}: {reply}");
    reply["error"]["message"].as_str().unwrap().to_owned()
}

/// Rectangular and polar exact text of an answer.
fn exact(expression: &str, unit: &str, rect: &str, polar: &str) {
    let r = eval(expression, unit);
    assert_eq!(
        (r["exact"].as_str(), r["polar"]["exact"].as_str()),
        (Some(rect), Some(polar)),
        "{expression} in {unit}: {r}"
    );
}

fn polar(expression: &str, unit: &str) -> (String, String) {
    let r = eval(expression, unit);
    let part = |name: &str| r["polar"][name].as_str().unwrap_or_default().to_owned();
    (part("r"), part("theta"))
}

#[test]
fn the_guide_examples() {
    // p.22: 2∠π, and √(−1) in polar form. p.281 and 282: 1+√3i and 2∠⅓π.
    exact("2∠π", "rad", "-2", "2∠pi");
    exact("sqrt(-1)", "rad", "i", "1∠(1/2)pi");
    exact("√(−1)", "deg", "i", "1∠90");
    exact("sqrt(-1)", "grad", "i", "1∠100");
    exact("1+sqrt(3)i", "rad", "1+sqrt(3)i", "2∠(1/3)pi");
    exact("2∠(1/3)π", "rad", "1+sqrt(3)i", "2∠(1/3)pi");
    exact("abs(1+i)", "rad", "sqrt(2)", "sqrt(2)∠0");
    exact("Arg(1+i)", "rad", "pi/4", "(pi/4)∠0");
}

#[test]
fn polar_entry_in_every_angle_unit() {
    for (expression, unit, rect, form) in [
        ("1∠(π/2)", "rad", "i", "1∠(1/2)pi"),
        ("1∠90", "deg", "i", "1∠90"),
        ("1∠100", "grad", "i", "1∠100"),
        ("2∠180", "deg", "-2", "2∠180"),
        ("2∠200", "grad", "-2", "2∠200"),
        ("2∠30", "deg", "sqrt(3)+i", "2∠30"),
        ("2∠-30", "deg", "sqrt(3)-i", "2∠-30"),
        ("2∠390", "deg", "sqrt(3)+i", "2∠30"),
        ("2∠(100/3)", "grad", "sqrt(3)+i", "2∠(100/3)"),
        ("1∠45", "deg", "sqrt(2)/2+(sqrt(2)/2)i", "1∠45"),
        ("2sqrt(2)∠45", "deg", "2+2i", "2sqrt(2)∠45"),
        ("2πi/π", "rad", "2i", "2∠(1/2)pi"),
        ("-1-i", "rad", "-1-i", "sqrt(2)∠-(3/4)pi"),
        ("1/2+i/3*0", "deg", "1/2", "(1/2)∠0"),
        // A negative radius points the other way.
        ("(-2)∠30", "deg", "-sqrt(3)-i", "2∠-150"),
    ] {
        exact(expression, unit, rect, form);
    }
    // cos and sin of 50 degrees, one radian and 70 gradians.
    for (expression, unit, re, im) in [
        (
            "1∠50",
            "deg",
            "0.64278760968653932632264340990",
            "0.76604444311897803520239265055",
        ),
        (
            "1∠1",
            "rad",
            "0.54030230586813971740093660744",
            "0.84147098480789650665250232163",
        ),
        (
            "1∠70",
            "grad",
            "0.45399049973954679156040836635",
            "0.89100652418836786235970957141",
        ),
    ] {
        let r = eval(expression, unit);
        assert!(r["re"].as_str().unwrap().starts_with(re), "{r}");
        assert!(r["im"].as_str().unwrap().starts_with(im), "{r}");
        assert!(r["exact"].is_null(), "{r}");
        assert_eq!(
            polar(expression, unit),
            ("1".to_owned(), expression[4..].to_owned())
        );
    }
}

/// p.299: powers, fractions, implied products and the sign come before ∠.
/// Then ×, ÷, + and −. A series of ∠ is worked from right to left.
#[test]
fn precedence_and_chains() {
    for (expression, same) in [
        ("-2∠30", "(-2)∠30"),
        ("2∠30*3", "(2∠30)*3"),
        ("3*2∠30", "3*(2∠30)"),
        ("2∠90/2", "(2∠90)/2"),
        ("2∠30^2", "2∠900"),
        ("2^2∠30", "4∠30"),
        ("2∠3(10)", "2∠30"),
        ("2∠30+3∠60", "(2∠30)+(3∠60)"),
        ("2∠30-3∠60", "(2∠30)-(3∠60)"),
        ("5-2∠30", "5-(2∠30)"),
        ("2∠3∠0", "2∠3"),
        ("2∠abs(3∠40)", "2∠3"),
        ("4ᴇ3∠30", "4000∠30"),
        ("4ᴇ(-3)∠30", "0.004∠30"),
    ] {
        let (a, b) = (eval(expression, "deg"), eval(same, "deg"));
        assert_eq!(a["value"], b["value"], "{expression}");
    }
    exact("2∠2π", "rad", "2", "2∠0");
    exact("(2∠30)^2", "deg", "2+2sqrt(3)i", "4∠60");
    exact("2∠30*3∠60", "deg", "6i", "6∠90");
    exact("6∠60/2∠30", "deg", "3*sqrt(3)/2+(3/2)i", "3∠30");
    // The angle of this sum is not a special one, so only the rectangular form is exact.
    let sum = eval("2∠30+3∠60", "deg");
    assert_eq!(sum["exact"], "3/2+sqrt(3)+(1+3*sqrt(3)/2)i");
    assert!(sum["polar"]["exact"].is_null(), "{sum}");
}

#[test]
fn both_sides_of_the_angle_sign_must_be_real() {
    for expression in ["2∠i", "i∠30", "2∠30i", "2∠3∠4", "(1+i)∠30", "2∠(1∠1)"] {
        assert_eq!(
            refusal(expression, "deg"),
            "The angle form needs a real number on each side.",
            "{expression}"
        );
    }
    for expression in ["2∠", "∠30", "∠", "2∠+", "2∠∠3", "2∠)", "(2∠", "2∠*3"] {
        assert_eq!(refusal(expression, "deg"), "Missing formula operand.");
    }
    // The internal spellings of the grammar are not input.
    for expression in ["2@30", "2~3", "_0", "2_0", "i+_1"] {
        refusal(expression, "deg");
    }
    // ∠ belongs to complex numbers only.
    for (op, request) in [
        ("calc.scientific.eval", json!({"expression":"2∠30"})),
        ("calc.scientific.eval", json!({"expression":"2@30"})),
    ] {
        assert_eq!(call(op, request)["ok"], "false");
    }
}

/// The displayed angle lies in −half turn < θ ≤ half turn. Rounding must not
/// push an answer on the negative real axis over to the other side.
#[test]
fn rounding_never_flips_an_angle_or_leaves_a_stray_part() {
    for (expression, unit, value, theta) in [
        (
            "2*(cos(π)+i*sin(π))",
            "rad",
            "-2",
            "3.141592653589793238462643383279503",
        ),
        ("e^(i*π)", "rad", "-1", "3.14159265358979323846264338328"),
        (
            "sin(π)+i",
            "rad",
            "i",
            "1.570796326794896619231321691639751",
        ),
        ("(1+3i)/(1/3+i)", "rad", "3", "0"),
        ("sqrt(-3)*sqrt(-3)", "deg", "-3", "180"),
        ("2∠30-2∠30", "deg", "0", ""),
        ("0∠30", "deg", "0", ""),
        ("(-1)*(0-0i)", "deg", "0", ""),
        ("-(2∠180)-(2+0i)", "deg", "0", ""),
    ] {
        let r = eval(expression, unit);
        assert_eq!(r["value"], value, "{expression}: {r}");
        assert_eq!(
            r["polar"]["theta"].as_str().unwrap_or_default(),
            theta,
            "{expression}: {r}"
        );
    }
    for (expression, unit, half) in [
        ("exp(i*π/7)^7", "rad", "3.14159265358979323846264338328"),
        ("(1∠50)*(1∠130)", "deg", "180"),
        ("(1∠-50)*(1∠-130)", "deg", "180"),
        ("(1∠-55)*(1∠-145)", "grad", "200"),
        ("(3∠-7)^2*(1∠-166)", "deg", "180"),
    ] {
        let r = eval(expression, unit);
        assert_eq!(r["im"], "0", "{expression}: {r}");
        assert!(r["re"].as_str().unwrap().starts_with('-'), "{r}");
        assert_eq!(polar(expression, unit).1, half, "{expression}");
    }
    // The logarithm and the root see the same side of the cut.
    let log = eval("ln(2∠π)", "rad");
    assert_eq!(log["im"], "3.141592653589793238462643383279503");
    exact("sqrt(4∠π)", "rad", "2i", "2∠(1/2)pi");
    exact("sqrt(4∠-180)", "deg", "2i", "2∠90");
}

/// A small part that was typed is a real part of the answer, not noise.
#[test]
fn typed_small_parts_stay() {
    let r = eval("-1-1E-50i", "deg");
    assert_eq!((&r["re"], &r["im"]), (&json!("-1"), &json!("-1e-50")));
    // θ = −180° + 5.7e−49°. No 34-digit angle inside the range is nearer than 180°,
    // and both name the same direction. As a number, Arg keeps its own side of the
    // cut, and so do the root and the logarithm.
    for expression in ["-1-1E-50i", "-1+1E-50i"] {
        assert_eq!(polar(expression, "deg").1, "180");
    }
    assert_eq!(eval("Arg(-1-1E-50i)", "deg")["value"], "-180");
    assert_eq!(eval("Arg(-1+1E-50i)", "deg")["value"], "180");
    assert_eq!(eval("sqrt(-1-1E-50i)", "deg")["im"], "-1");
    assert_eq!(eval("sqrt(1/(-1-1E-50i))", "deg")["im"], "1");
    assert_eq!(
        eval("ln(-1-1E-50i)", "deg")["im"],
        "-3.141592653589793238462643383279503"
    );
    assert_eq!(
        polar("-1-1E-20i", "deg").1,
        "-179.999999999999999999427042205"
    );
    assert_eq!(
        polar("1-1E-50i", "deg").1,
        "-5.72957795130823208767981548141e-49"
    );
    assert_eq!(polar("1E-50-i", "deg").1, "-90");
    assert_eq!(eval("(1+1E-40i)*2", "deg")["im"], "2e-40");
    assert_eq!(eval("(1+1E-40i)^2", "deg")["im"], "2e-40");
    assert_eq!(eval("sqrt(-1-1E-60i)", "deg")["re"], "5e-61");
    let typed = eval("e^(3.141592653589793238462643383279503i)", "rad");
    assert!(typed["im"]
        .as_str()
        .unwrap()
        .starts_with("-1.158028306006248"));
}

fn reuse(expression: &str, bindings: Value, exact: Option<Value>) -> Value {
    let mut request = json!({"expression":expression,"angleUnit":"rad","bindings":bindings});
    if let Some(exact) = exact {
        request["exact"] = exact;
    }
    let reply = call("calc.complex.eval", request);
    assert_eq!(reply["ok"], "true", "{expression}: {reply}");
    reply["result"].clone()
}

#[test]
fn an_exact_complex_answer_stays_exact_when_reused() {
    let root = eval("1+sqrt(3)i", "rad");
    let kept = |claim: Value| {
        reuse(
            "Ans*A",
            json!({"Ans":root["value"],"A":root["value"]}),
            Some(json!({"Ans":root["exact"],"A":claim})),
        )
    };
    let square = kept(root["exact"].clone());
    assert_eq!(square["exact"], "-2+2sqrt(3)i");
    assert_eq!(square["polar"]["exact"], "4∠(2/3)pi");
    // Anything but the engine's own text for this value is only a decimal.
    for claim in [
        json!(null),
        json!("1+sqrt(2)i"),
        json!("sqrt(3)i+1"),
        json!("1+sqrt(3)*i"),
        json!("(1+sqrt(3)i)"),
        json!("1+sqrt(3)i)+(1"),
        json!("Ans"),
        json!("2∠60"),
        json!("1/3"),
        json!(""),
        json!(7),
        json!(["i"]),
        json!("i".repeat(400)),
        json!("9^9^9^9^9i"),
    ] {
        let r = kept(claim.clone());
        assert!(r["exact"].is_null(), "{claim}: {r}");
        assert!(
            r["value"]
                .as_str()
                .unwrap()
                .contains("3.46410161513775458705489268301"),
            "{r}"
        );
    }
    // Real letters keep the contract of calc.scientific.document.
    let third = json!({"A":"0.3333333333333333333333333333333333"});
    let r = reuse("A*3i", third.clone(), Some(json!({"A":"1/3"})));
    assert_eq!((&r["value"], &r["exact"]), (&json!("i"), &json!("i")));
    for claims in [json!({}), json!({"A":"1/4"}), json!({"A":null})] {
        let r = reuse("A*3i", third.clone(), Some(claims));
        assert!(r["exact"].is_null(), "{r}");
        assert_eq!(r["value"], "0.9999999999999999999999999999999999i");
    }
    // A letter named like a constant wins only in its own case.
    let r = reuse("E+I*i+e*0", json!({"E":"2","I":"3"}), None);
    assert_eq!(r["value"], "2+3i");
    assert_eq!(reuse("2A(3)+i", json!({"A":"5"}), None)["value"], "30+i");
    assert_eq!(reuse("1E3+E", json!({"E":"2"}), None)["value"], "1002");
}

#[test]
fn a_complex_answer_never_passes_as_an_exact_real_one() {
    for claim in ["i", "2i", "1+sqrt(3)i", "(1/3)i", "1∠90"] {
        let reply = call(
            "calc.scientific.document",
            json!({"version":1,"root":{"kind":"expression","source":"Ans*2"},
                "bindings":{"Ans":"1"},"exact":{"Ans":claim}}),
        );
        assert_eq!(reply["result"]["value"], "2", "{claim}");
        assert!(reply["result"]["exact"].is_null(), "{claim}: {reply}");
    }
    // π less its own first 34 digits isn't 0, but its decimal is. No proof may stand there.
    let reply = call(
        "calc.complex.eval",
        json!({"expression":"i*(π-3.141592653589793238462643383279503)","ans":"0","angleUnit":"rad"}),
    );
    assert_eq!(reply["result"]["value"], "0");
    assert!(reply["result"]["exact"].is_null(), "{reply}");
    // Real mode still has no square root of a negative number.
    let reply = call("calc.scientific.eval", json!({"expression":"sqrt(-1)"}));
    assert_eq!(reply["ok"], "false");
}

#[test]
fn requests_from_before_this_change_still_work() {
    let old = |request: Value| call("calc.complex.eval", request)["result"]["value"].clone();
    assert_eq!(old(json!({"expression":"sqrt(-1)"})), "i");
    assert_eq!(old(json!({"expression":"Ans*2","ans":"1.5-2i"})), "3-4i");
    assert_eq!(
        old(json!({"expression":"(1+2i)*(0.5)","ans":"0","angleUnit":"deg"})),
        "0.5+i"
    );
    let reply = call("calc.complex.eval", json!({"expression":"1","letters":{}}));
    assert_eq!(reply["ok"], "false");
}

/// ᴇ takes only its sign and digits, so a sign must not pull in what follows.
#[test]
fn a_signed_exponent_ends_with_its_digits() {
    for (expression, same) in [
        ("1ᴇ-50i", "1ᴇ(-50)*i"),
        ("1ᴇ−50i", "1ᴇ(-50)*i"),
        ("2ᴇ+3i", "2000i"),
        ("2ᴇ-3i+1", "1+0.002i"),
        ("5-2ᴇ-3i", "5-0.002i"),
        ("-2ᴇ-3i", "-0.002i"),
        ("2ᴇ-3π", "0.002*π"),
        ("2ᴇ-3(4)i", "0.008i"),
        ("2ᴇ-3sqrt(4)i", "0.004i"),
        ("2ᴇ-3^2", "0.000004"),
        ("4ᴇ-2ᴇ1", "0.4"),
        ("2ᴇ-3∠30", "0.002∠30"),
        ("2∠3ᴇ-1", "2∠0.3"),
        ("2^1ᴇ-1i", "2^0.1*i"),
    ] {
        let (a, b) = (eval(expression, "deg"), eval(same, "deg"));
        assert_eq!(a["value"], b["value"], "{expression}");
        assert_eq!(a["exact"], b["exact"], "{expression}");
    }
}
