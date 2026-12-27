//! Which side of the negative real axis a complex answer lies on.
//!
//! Arg, ln, roots and powers jump there, so a part that rounding hides decides the answer.
//! Decimals come from mpmath 1.4 at 2,500 digits. Other values follow by hand: where two
//! angles add up to a half turn, (a∠α)·(b∠β) is the real number −a·b.
use calc_num::Dec;
use serde_json::{json, Value};

const UNDECIDED: &str =
    "This line can't be decided. A part of the number is too close to zero to tell its sign.";

fn reply(expression: &str, unit: &str, letters: &Value, exact: &Value) -> Value {
    let request = json!({"expression": expression, "angleUnit": unit,
        "bindings": letters, "exact": exact});
    let reply = pcalc_api::call("calc.complex.eval", &request.to_string());
    serde_json::from_str(&reply).unwrap()
}
/// The answer, or the message of a refusal.
fn with(expression: &str, unit: &str, letters: Value, exact: Value) -> Value {
    let reply = reply(expression, unit, &letters, &exact);
    match reply["ok"].as_str() {
        Some("true") => reply["result"].clone(),
        _ => reply["error"]["message"].clone(),
    }
}
fn eval(expression: &str, unit: &str) -> Value {
    with(expression, unit, json!({}), json!({}))
}
fn value(expression: &str, unit: &str) -> String {
    let answer = eval(expression, unit);
    let text = answer["value"].as_str().or(answer.as_str());
    text.unwrap_or_default().to_owned()
}
fn all(unit: &str, lines: &[(&str, &str)]) {
    for (expression, expected) in lines {
        assert_eq!(value(expression, unit), *expected, "{expression} in {unit}");
    }
}
/// Equal to 30 digits.
fn close(got: &Value, expected: &str, line: &str) {
    let got = Dec::parse(got.as_str().unwrap_or("nothing")).unwrap_or_else(|_| panic!("{line}"));
    let expected = Dec::parse(expected).unwrap();
    let room = expected.abs().mul(Dec::parse("1e-30").unwrap()).unwrap();
    let gap = got.sub(expected).unwrap().abs();
    assert!(gap <= room, "{line}: {got:?} for {expected:?}");
}

/// −4.979 with a typed part of 1E-50 on either side, made from numbers near 10.
const ABOVE: &str = "((-9.979+1E-50i)-(5∠-91.209)*(1∠-88.791))";
const BELOW: &str = "((-9.979-1E-50i)-(5∠-91.209)*(1∠-88.791))";

#[test]
fn a_typed_part_keeps_its_side_when_larger_numbers_cancel() {
    all(
        "deg",
        &[
            (ABOVE, "-4.979+1e-50i"),
            (BELOW, "-4.979-1e-50i"),
            (&format!("ImP({ABOVE})"), "1e-50"),
            (&format!("Arg({ABOVE})"), "180"),
            (&format!("Arg({BELOW})"), "-180"),
            (&format!("Arg(Conjg({ABOVE}))"), "-180"),
            (&format!("Arg({ABOVE}^(-1))"), "-180"),
            (&format!("Arg({BELOW}^(-1))"), "180"),
            (&format!("Arg({ABOVE}+4.979)"), "90"),
            (&format!("Arg({BELOW}+4.979)"), "-90"),
            (&format!("{ABOVE}-{ABOVE}"), "0"),
        ],
    );
    // The side reaches everything that is made from the angle.
    for (function, re, im) in [
        (
            "ln(z)",
            "1.6052290676600456739925676146647",
            "3.1415926535897932384626433832795",
        ),
        (
            "sqrt(z)",
            "2.2407785638037530375259445508018e-51",
            "2.2313672938357772747683355836884",
        ),
        (
            "z^0.3",
            "0.95139600441452150425779731723182",
            "1.3094842596846602055478273305070",
        ),
        (
            "z^(1/3)",
            "0.85378931047811982793711859678787",
            "1.4788064647073023560086448024961",
        ),
        (
            "z^(-1/2)",
            "4.5004590556411991113194307105880e-52",
            "-0.44815571276075060750518891016036",
        ),
    ] {
        for (z, sign) in [(ABOVE, ""), (BELOW, "-")] {
            let line = function.replace('z', z);
            let answer = eval(&line, "deg");
            close(&answer["re"], re, &line);
            close(
                &answer["im"],
                &format!("{sign}{im}").replace("--", ""),
                &line,
            );
        }
    }
    let line = format!("{BELOW}^i");
    let answer = eval(&line, "deg");
    close(&answer["re"], "-0.79664003320548531487188031359202", &line);
    close(&answer["im"], "23.126976027623220151975850918908", &line);
}

#[test]
fn a_real_negative_has_the_angle_of_half_a_turn() {
    all(
        "deg",
        &[
            ("Arg(-1)", "180"),
            ("Arg(-1-0i)", "180"),
            ("Arg(-1+0i)", "180"),
            ("Arg(-1E9999)", "180"),
            ("Arg(-1E-9999)", "180"),
            ("Arg(2∠180)", "180"),
            ("Arg(2∠-180)", "180"),
            ("Arg((-2)∠0)", "180"),
            ("Arg(-e^2)", "180"),
            ("Arg(i^2)", "180"),
            ("Arg(sqrt(-3)*sqrt(-3))", "180"),
            ("sqrt(-4)", "2i"),
            ("(-4)^0.5", "2i"),
            ("(-4)^(1/2)", "2i"),
            ("(-4)^(-0.5)", "-0.5i"),
        ],
    );
    all(
        "rad",
        &[
            ("2∠π", "-2"),
            ("e^(i*π)", "-1"),
            ("(e^(i*π/7))^7", "-1"),
            ("Arg(2∠π)", "3.141592653589793238462643383279503"),
            ("Arg(2∠-π)", "3.141592653589793238462643383279503"),
            ("ImP(ln(-5))", "3.141592653589793238462643383279503"),
        ],
    );
    assert_eq!(value("Arg(2∠-200)", "grad"), "200");
}

#[test]
fn products_and_sums_of_polar_conjugates_are_real() {
    for angle in [
        "0.7", "12.34", "37.3", "89.999", "91.209", "100.3", "179.9", "-154.06",
    ] {
        let z = format!("(2.5∠{angle})");
        all(
            "deg",
            &[
                (&format!("ImP({z}*Conjg({z}))"), "0"),
                (&format!("ImP({z}+Conjg({z}))"), "0"),
                (&format!("Arg(-{z}*Conjg({z}))"), "180"),
                (&format!("Arg({z}+Conjg({z})-9)"), "180"),
                (&format!("Arg(sqrt(-{z}*Conjg({z})))"), "90"),
                (&format!("Arg({z}*(3∠(180-({angle}))))"), "180"),
                (&format!("Arg({z}*(3∠(-180-({angle}))))"), "180"),
                (&format!("Arg({z}/(3∠({angle}+180)))"), "180"),
                // A typed part next to the same numbers.
                (&format!("Arg(-{z}*Conjg({z})-1E-60i)"), "-180"),
                (&format!("Arg(-{z}*Conjg({z})+1E-60i)"), "180"),
            ],
        );
    }
}

/// z = (R ± t·i) − (a∠α)·(b∠β) with α + β = ±180 is R + a·b ± t·i, for any numbers.
#[test]
fn many_typed_parts_of_every_size_keep_their_side() {
    let mut seed = 20_261_227_u64;
    let mut next = |below: u64| {
        seed ^= seed << 13;
        seed ^= seed >> 7;
        seed ^= seed << 17;
        seed % below
    };
    let thousandths = |n: u64| format!("{}.{:03}", n / 1000, n % 1000);
    for _ in 0..100 {
        let (a, b, extra) = (next(9) + 1, next(9) + 1, next(9000) + 1);
        let (alpha, half) = (next(179_000) + 500, [180_000, -180_000][next(2) as usize]);
        let (alpha, beta) = match half > 0 {
            true => (thousandths(alpha), thousandths(180_000 - alpha)),
            false => (
                format!("-{}", thousandths(alpha)),
                format!("-{}", thousandths(180_000 - alpha)),
            ),
        };
        let (above, size) = (
            next(2) == 0,
            [37 + next(40), 37 + next(300)][next(2) as usize],
        );
        let sign = if above { "+" } else { "-" };
        let digit = next(9) + 1;
        // R + a·b is negative.
        let real = format!("(-{}-{})", a * b, thousandths(extra));
        let z = format!("(({real}{sign}{digit}E-{size}i)-({a}∠{alpha})*({b}∠{beta}))");
        let (side, other) = if above {
            ("180", "-180")
        } else {
            ("-180", "180")
        };
        let part = format!("{}{digit}e-{size}", if above { "" } else { "-" });
        all(
            "deg",
            &[
                (&format!("Arg({z})"), side),
                (&format!("ImP({z})"), &part),
                (&format!("Arg(1/{z})"), other),
                (&format!("Arg(sqrt({z}))"), if above { "90" } else { "-90" }),
            ],
        );
    }
}

/// In the app, an answer goes on as Ans, with no exact text here.
#[test]
fn steps_through_ans_agree_with_one_line() {
    for (z, first, side) in [(ABOVE, "1e-50", "180"), (BELOW, "-1e-50", "-180")] {
        let one = eval(z, "deg");
        assert_eq!(one["im"], first);
        let step = |line: &str| {
            let letters = json!({"Ans": one["value"], "A": "0.3333333333333333333333333333333333"});
            with(line, "deg", letters, json!({"Ans": null, "A": null}))["value"].clone()
        };
        assert_eq!(step("Arg(Ans)"), side);
        assert_eq!(step("ImP(Ans)"), first);
        assert_eq!(step("Arg(Ans*2)"), side);
        // A third of a letter that has lost its later digits still adds up to a whole.
        assert_eq!(step("Arg(-1+(3A-1)*i)"), "180");
        assert_eq!(step("Ans*0"), "0");
    }
}

/// Three or four polar numbers, multiplied one by one through Ans. Their angles add up to a
/// half turn, so the last product is a real negative number.
#[test]
fn a_chain_of_polar_factors_ends_on_the_axis() {
    let chains: [&[&str]; 6] = [
        &["(7.28∠-49.159)*(2.07∠-39.154)", "2.97∠268.313"],
        &[
            "3.83∠142.828",
            "4.01∠-17.436",
            "8.89∠145.942",
            "4.15∠-91.334",
        ],
        &["2.26∠129.802", "3.74∠-129.065", "5.98∠179.263"],
        &["1.05∠166.462", "2.25∠-166.359", "3.72∠-180.103"],
        &["5∠-91.209", "1∠-88.791"],
        &["1.5E22∠12.34", "2.5E-19∠167.66"],
    ];
    for chain in chains {
        let mut ans = eval(chain[0], "deg");
        for (step, factor) in chain.iter().enumerate().skip(1) {
            let letters = json!({"Ans": ans["value"]});
            let claims = json!({"Ans": ans["exact"]});
            if step + 1 == chain.len() {
                let line = format!("Arg(Ans*({factor}))");
                let angle = with(&line, "deg", letters.clone(), claims.clone());
                assert_eq!(angle["value"], "180", "{chain:?}");
            }
            ans = with(&format!("Ans*({factor})"), "deg", letters, claims);
        }
        assert_eq!(ans["im"], "0", "{chain:?}: {ans}");
        assert!(ans["re"].as_str().unwrap().starts_with('-'), "{ans}");
    }
}

/// A letter that is only known to 34 digits goes in and out again. The answer is that of z,
/// for any letter. Where the letter's own rounding hides a typed part, the line is refused.
#[test]
fn a_letter_hides_a_typed_part_only_with_a_refusal() {
    let complex = "-2.879599532237961491200849048932649+1.918203986528782443649814566013261i";
    for a in ["1.234", "-7.1e-19", "1.5e22+2.5e22i", complex] {
        for shape in [
            "(z*A)/A",
            "(z*A*Conjg(A))/(Conjg(A)*A)",
            "z*(A/A)",
            "z+sqrt(A)-sqrt(A)",
            "z+ln(A)-ln(A)",
        ] {
            let angle = |z: &str| {
                let line = format!("Arg({})", shape.replace('z', z));
                let answer = with(&line, "deg", json!({"A": a}), json!({"A": null}));
                answer["value"]
                    .as_str()
                    .or(answer.as_str())
                    .unwrap()
                    .to_owned()
            };
            if !(a.contains("e22") && shape.contains("sqrt")) {
                assert_eq!(angle("(-99)"), "180", "{shape} with {a}");
                assert_eq!(angle("(-99+99i)"), "135", "{shape} with {a}");
                assert_eq!(angle("(-99-99i)"), "-135", "{shape} with {a}");
            }
            for size in [34, 36, 38, 40, 50, 90] {
                for (sign, side) in [("+", "180"), ("-", "-180")] {
                    let got = angle(&format!("(-99{sign}1E-{size}i)"));
                    assert!(
                        got == side || got == UNDECIDED,
                        "{shape} {sign}{size} {a}: {got}"
                    );
                }
            }
        }
        let line =
            |line: &str| with(line, "deg", json!({"A": a}), json!({"A": null}))["im"].clone();
        assert_eq!(line("A*Conjg(A)"), "0", "{a}");
        assert_eq!(line("A+Conjg(A)"), "0", "{a}");
        assert_eq!(
            line("(A/1.602176634E-19)*Conjg(A/1.602176634E-19)"),
            "0",
            "{a}"
        );
    }
    // The letter's last digits are about as large as all of z here.
    let letters = json!({"A": "-9.298856896286097976431529910678648e+31"});
    let line = "Arg((-64.3-0.23i)*(A+1)-(-64.3-0.23i)*A)";
    assert_eq!(with(line, "deg", letters, json!({"A": null})), UNDECIDED);
}

/// A letter with 34 digits must not make other parts of the line count as zero.
#[test]
fn an_answer_in_memory_changes_no_other_line() {
    let line = |line: &str| {
        let answer = with(line, "rad", json!({"Ans": "1.234"}), json!({"Ans": null}));
        assert_eq!(answer["value"], eval(line, "rad")["value"], "{line}");
        answer["re"].clone()
    };
    for (expression, expected) in [
        ("(1-cos(1E-50))/(1E-50)^2", "0.5"),
        ("(e^(1E-50)-1-1E-50)/(1E-50)^2", "0.5"),
        (
            "((e^(200)+1)-e^(200))*e^(3)",
            "20.085536923187667740928529654582",
        ),
        (
            "Arg(-1-(1-cos(1E-50))/(1E-50)^2*i)",
            "-2.6779450445889871222483871518183",
        ),
    ] {
        close(&line(expression), expected, expression);
    }
}

#[test]
fn whole_numbers_and_exact_forms_with_more_digits_than_a_decimal() {
    all(
        "deg",
        &[
            ("Arg(-1-((1E50+1)-1E50)*i)", "-135"),
            ("Arg(-1-((1E50+1)-1E50)*1E-50*i)", "-180"),
            ("(1E50+1)^2-1E100-2E50", "1"),
            ("98765432109876543210^2-98765432109876543209*98765432109876543211", "1"),
            // √2 is 1.41421356237309504880168872420969807…
            ("Arg(√(2)-1.41421356237309504880168872420969-8.0785E-33)", "0"),
            ("Arg(√(2)-1.41421356237309504880168872420969-8.0786E-33)", "180"),
            ("Arg(-1+(√(2)-1.41421356237309504880168872420969-8.0785E-33)*i)", "180"),
            // The product is −1E-66 + 2i.
            (
                "Arg((1.000000000000000000000000000000001+i)*(0.999999999999999999999999999999999+i)*i)",
                "-180",
            ),
            // The fifth power of 1E-300, by the binomial theorem.
            (
                "Arg(-1-((1+1E-300)^5-5*(1+1E-300)^4+10*(1+1E-300)^3-10*(1+1E-300)^2+5*(1+1E-300)-1)*i)",
                "-180",
            ),
        ],
    );
    // An exponent or a base that only rounds to 2 or to e.
    for (line, re, im) in [
        (
            "(e+1E-50)^2-e^2",
            "5.4365636569180904707205749427053e-50",
            "0",
        ),
        (
            "(-1)^(√(2)+0.585786437626904951198311275790302)",
            "1",
            "2.4683390395864481289258020493003e-34",
        ),
        // The angle of that power is π·ln(e + 1E-50), just past π.
        (
            "Arg((e+1E-50)^(i*π))+π",
            "1.1557273497909217179100931833127e-50",
            "0",
        ),
        (
            "√(2)-1.414213562373095048801688724209698+1E-30",
            "1.0000785696718753769480731766797380e-30",
            "0",
        ),
        // 27 digits cancel here, and the 34 that are left are right.
        (
            "e*1E5-271828.1828459045235360287471",
            "3.5266249775724709369995957496697e-23",
            "0",
        ),
        ("sin(e^(50))", "0.032542294088683190571416669304232", "0"),
        ("0^((1+1E-50)-1)", "0", "0"),
        // tanh(3000) is 1 − 2·e^(−6000).
        (
            "tan(3000i)-i",
            "0",
            "-3.4208857988257977217328648739763e-2606",
        ),
        ("tan(2+50i)", "-5.6307255627752906380461701393127e-44", "1"),
        (
            "(√(2)-1.414213562373095048801688724209698)*1E33",
            "0.078569671875376948073176679737991",
            "0",
        ),
    ] {
        let answer = eval(line, "rad");
        close(&answer["re"], re, line);
        close(&answer["im"], im, line);
    }
}

#[test]
fn zero_and_the_ends_of_the_range_still_have_answers() {
    all(
        "deg",
        &[
            ("Arg(0^0.3+(2∠31)*(3∠-31)-7)", "180"),
            ("(ln(5)-ln(5))^1.7", "0"),
            ("Arg(-1E9000-1E-9000i)", "-180"),
            ("Arg(-1E-9000+1E9000i)", "90"),
            ("Arg((1E400∠31)*(2∠-31)*(3∠41)*(4∠-41)*(5∠17)*(6∠-17))", "0"),
            ("Arg((2∠31)*(3∠-31))+tan(1E20*i)", "i"),
            ("cos(90)", "0"),
            // Far outside the range of any decimal on the way.
            (
                "ln((1E-7000-1E-7000)^4000000000000000001*((7E9207)^(1+1E-50i)-(7E9207)^(1+1E-50i)))",
                "The argument of zero is undefined.",
            ),
            ("i*(π-3.141592653589793238462643383279503)", "0"),
            ("1/((2∠31)*(3∠-31)-6)", "Cannot divide by zero."),
            (
                "Arg((2∠31)*(3∠-31)-6)",
                "The argument of zero is undefined.",
            ),
            (
                "2∠(30+(1E-50i+i-i))",
                "The angle form needs a real number on each side.",
            ),
        ],
    );
}

/// No precision settles these, so the line says so instead of taking a side.
#[test]
fn a_side_that_cannot_be_known_is_refused() {
    all(
        "rad",
        &[
            // The part is about 10^(−8.7E19).
            ("Arg(i*tan(2+1E20*i))", UNDECIDED),
            // (1E9999 + 1E-9999) − 1E9999 needs 20,000 digits.
            ("Arg(-1-((1E9999+1E-9999)-1E9999)*i)", UNDECIDED),
        ],
    );
    // A typed part that is smaller than what the letter lost when it was stored.
    let letter =
        json!({"Ans": "-2.879599532237961491200849048932649+1.918203986528782443649814566013261i"});
    let answer = with(
        "Arg(((-99-1E-50i)*Ans)/Ans)",
        "deg",
        letter,
        json!({"Ans": null}),
    );
    assert_eq!(answer, UNDECIDED);
}
