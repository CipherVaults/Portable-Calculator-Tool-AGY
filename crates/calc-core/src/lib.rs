//! Pure, deterministic Standard and Scientific calculator engine built on `calc-num`.
//!
//! Invariants:
//! - `#![forbid(unsafe_code)]`
//! - Zero panicking calls in non-test source
//! - Zero system I/O, clock, time zone, or locale access
#![forbid(unsafe_code)]

pub mod algebra;
pub use calc_num::assurance;
pub mod database;
pub mod format;
mod formula;
mod fraction;
pub mod matrix_bank;
pub mod memory;
pub mod prog;
pub mod recurrence;
pub mod scientific;
pub mod sheet;
pub mod standard;
pub mod worksheet;

use calc_num::NumError;
use serde::{Deserialize, Serialize};

/// Decoupled engine crate version reported by `meta.versions`.
pub const ENGINE_VERSION: &str = "1.0.0";

/// Byte span inside an expression string for structured error highlighting.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CalcSpan {
    pub start: usize,
    pub end: usize,
}

/// Structured trace row kind matching the 10-point UI Fidelity Contract.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum StepKind {
    Input,
    Step,
    Result,
    Note,
}

/// Single step row in a calculator live trace console.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TraceStep {
    pub kind: StepKind,
    pub text: String,
}

/// Structured error returned by Standard, Scientific, or Memory operations.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CalcError {
    pub code: String,
    pub field: Option<String>,
    pub message: String,
    #[serde(default)]
    pub span: Option<CalcSpan>,
}

impl CalcError {
    pub fn new(
        code: &'static str,
        field: Option<String>,
        message: impl Into<String>,
        span: Option<CalcSpan>,
    ) -> Self {
        Self {
            code: code.to_string(),
            field,
            message: message.into(),
            span,
        }
    }

    pub fn from_num(err: NumError, field: Option<String>, span: Option<CalcSpan>) -> Self {
        Self {
            code: err.code().to_string(),
            field,
            message: err.message(),
            span,
        }
    }
}

#[cfg(test)]
mod tests {
    use calc_num::AngleUnit;

    use crate::memory::{MemoryAction, MemoryBank, MEMORY_SLOTS};
    use crate::scientific::{scientific_eval, scientific_press, SciKey, SciState, MAX_PAREN_DEPTH};
    use crate::standard::{standard_eval, StandardKey, StandardState};

    #[test]
    fn standard_windows_percent_immediate_exec_and_repeat_equals() {
        use StandardKey::*;
        // 200 + 10% = 220
        let s = standard_eval(None, &[D2, D0, D0, Add, D1, D0, Percent, Equals]).unwrap();
        assert_eq!(s.display, "220");
        assert!(s.error.is_none());

        // 200 * 10% = 20
        let s = standard_eval(None, &[D2, D0, D0, Mul, D1, D0, Percent, Equals]).unwrap();
        assert_eq!(s.display, "20");

        // 50% = 0.5
        let s = standard_eval(None, &[D5, D0, Percent]).unwrap();
        assert_eq!(s.display, "0.5");

        // Immediate execution: 2 + 3 * 4 = 20
        let s = standard_eval(None, &[D2, Add, D3, Mul, D4, Equals]).unwrap();
        assert_eq!(s.display, "20");

        // Repeat equals: 5 + 3 = 8 = 11 = 14
        let s = standard_eval(None, &[D5, Add, D3, Equals]).unwrap();
        assert_eq!(s.display, "8");
        let s = standard_eval(Some(s), &[Equals]).unwrap();
        assert_eq!(s.display, "11");
        let s = standard_eval(Some(s), &[Equals]).unwrap();
        assert_eq!(s.display, "14");

        // Unary ops & editing: 2 + 9 sqrt = 5; 4 1/x = 0.25; 5 x^2 = 25; backspace & CE
        let s = standard_eval(None, &[D2, Add, D9, Sqrt, Equals]).unwrap();
        assert_eq!(s.display, "5");
        let s = standard_eval(None, &[D4, Reciprocal]).unwrap();
        assert_eq!(s.display, "0.25");
        let s = standard_eval(None, &[D5, Square]).unwrap();
        assert_eq!(s.display, "25");
        let s = standard_eval(None, &[D1, D2, D3, Backspace, Negate]).unwrap();
        assert_eq!(s.display, "-12");
        let s = standard_eval(None, &[D5, Add, D9, ClearEntry, D3, Equals]).unwrap();
        assert_eq!(s.display, "8");

        // Divide by zero enters clean error state and recovers on next digit
        let s = standard_eval(None, &[D5, Div, D0, Equals]).unwrap();
        assert_eq!(s.error.as_ref().unwrap().code, "divide_by_zero");
        let s = standard_eval(Some(s), &[D7]).unwrap();
        assert!(s.error.is_none());
        assert_eq!(s.display, "7");
    }

    #[test]
    fn memory_20_slot_lifecycle() {
        let mut bank = MemoryBank::default();
        for i in 1..=25 {
            bank.apply(&MemoryAction::Ms {
                value: i.to_string(),
                slot: None,
                label: Some(format!("s{i}")),
            })
            .unwrap();
        }
        assert_eq!(bank.slots.len(), MEMORY_SLOTS);
        assert_eq!(bank.slots[0].value, "25");
        assert_eq!(bank.slots[MEMORY_SLOTS - 1].value, "6");

        let r = bank
            .apply(&MemoryAction::MPlus {
                value: "5".to_string(),
                slot: Some(0),
            })
            .unwrap();
        assert_eq!(r.recalled.as_deref(), Some("30"));

        let r = bank.apply(&MemoryAction::Mr { slot: Some(0) }).unwrap();
        assert_eq!(r.recalled.as_deref(), Some("30"));

        bank.apply(&MemoryAction::Mc { slot: Some(0) }).unwrap();
        assert_eq!(bank.slots.len(), MEMORY_SLOTS - 1);

        bank.apply(&MemoryAction::Mc { slot: None }).unwrap();
        assert!(bank.is_empty());

        // C in Standard preserves memory
        use StandardKey::*;
        let s = standard_eval(Some(StandardState::default()), &[D4, D2, Ms, Clear, Mr]).unwrap();
        assert_eq!(s.display, "42");
    }

    #[test]
    fn scientific_precedence_implicit_mul_trig_and_bounds() {
        // Precedence & right-associative ^ & unary minus
        assert_eq!(
            scientific_eval("2 + 3 * 4", AngleUnit::Deg, None)
                .unwrap()
                .value,
            "14"
        );
        assert_eq!(
            scientific_eval("2^3^2", AngleUnit::Deg, None)
                .unwrap()
                .value,
            "512"
        );
        assert_eq!(
            scientific_eval("-2^2", AngleUnit::Deg, None).unwrap().value,
            "-4"
        );
        assert_eq!(
            scientific_eval("2^-3", AngleUnit::Deg, None).unwrap().value,
            "0.125"
        );
        // Implicit multiplication
        assert_eq!(
            scientific_eval("3(4+5)", AngleUnit::Deg, None)
                .unwrap()
                .value,
            "27"
        );
        assert_eq!(
            scientific_eval("2pi", AngleUnit::Rad, None).unwrap().value,
            calc_num::Dec::PI
                .mul(calc_num::Dec::TWO)
                .unwrap()
                .to_canonical_string()
        );
        assert_eq!(
            scientific_eval("2sin(30)", AngleUnit::Deg, None)
                .unwrap()
                .value,
            "1"
        );
        // Exact trig in Deg & Grad
        assert_eq!(
            scientific_eval("sin(30)", AngleUnit::Deg, None)
                .unwrap()
                .value,
            "0.5"
        );
        assert_eq!(
            scientific_eval("cos(90)", AngleUnit::Deg, None)
                .unwrap()
                .value,
            "0"
        );
        assert_eq!(
            scientific_eval("tan(45)", AngleUnit::Deg, None)
                .unwrap()
                .value,
            "1"
        );
        assert_eq!(
            scientific_eval("cos(100)", AngleUnit::Grad, None)
                .unwrap()
                .value,
            "0"
        );
        assert_eq!(
            scientific_eval("tan(90)", AngleUnit::Deg, None)
                .unwrap_err()
                .code,
            "domain_error"
        );
        // Factorial, roots, mod, nPr, nCr, Ans
        assert_eq!(
            scientific_eval("5! + √16 + ∛(-8) + (10 mod 3)", AngleUnit::Deg, None)
                .unwrap()
                .value,
            "123"
        );
        assert_eq!(
            scientific_eval("nCr(10, 3) + nPr(5, 2)", AngleUnit::Deg, None)
                .unwrap()
                .value,
            "140"
        );
        assert_eq!(
            scientific_eval("Ans * 2", AngleUnit::Deg, Some("21"))
                .unwrap()
                .value,
            "42"
        );
        // Bounded parenthesis depth prevents stack overflow
        let deep = format!(
            "{}1{}",
            "(".repeat(MAX_PAREN_DEPTH + 5),
            ")".repeat(MAX_PAREN_DEPTH + 5)
        );
        let err = scientific_eval(&deep, AngleUnit::Deg, None).unwrap_err();
        assert_eq!(err.code, "expression_too_deep");
        assert!(err.span.is_some());

        // Interactive scientific press with auto-close & post-= continuation
        let mut st = SciState::default();
        st = scientific_press(
            st,
            &SciKey::Func {
                name: "sin".to_string(),
            },
        )
        .unwrap();
        st = scientific_press(
            st,
            &SciKey::Insert {
                text: "30".to_string(),
            },
        )
        .unwrap();
        st = scientific_press(st, &SciKey::Equals).unwrap();
        assert_eq!(st.display, "0.5");
        st = scientific_press(
            st,
            &SciKey::Insert {
                text: "+".to_string(),
            },
        )
        .unwrap();
        st = scientific_press(
            st,
            &SciKey::Insert {
                text: "1.5".to_string(),
            },
        )
        .unwrap();
        st = scientific_press(st, &SciKey::Equals).unwrap();
        assert_eq!(st.display, "2");
    }

    #[test]
    fn num03_exact_radians_special_trig_and_odd_rational_powers() {
        // cos(pi/3) = exact 1/2 and numerical value 0.5
        let cos_pi3 = scientific_eval("cos(pi/3)", AngleUnit::Rad, None).unwrap();
        assert_eq!(cos_pi3.exact.as_deref(), Some("1/2"));
        assert_eq!(cos_pi3.value, "0.5");

        // sin(pi/3) = exact sqrt(3)/2
        let sin_pi3 = scientific_eval("sin(pi/3)", AngleUnit::Rad, None).unwrap();
        assert_eq!(sin_pi3.exact.as_deref(), Some("sqrt(3)/2"));
        assert_eq!(sin_pi3.value, "0.8660254037844386467637231707529362");

        // asin(0.5) in Rad = exact pi/6; in Deg = 30; in Grad = 100/3
        let asin_rad = scientific_eval("asin(0.5)", AngleUnit::Rad, None).unwrap();
        assert_eq!(asin_rad.exact.as_deref(), Some("pi/6"));
        assert_eq!(asin_rad.value, "0.5235987755982988730771072305465838");

        let asin_deg = scientific_eval("asin(0.5)", AngleUnit::Deg, None).unwrap();
        assert_eq!(asin_deg.exact.as_deref(), Some("30"));
        assert_eq!(asin_deg.value, "30");

        let acos_rad = scientific_eval("acos(-0.5)", AngleUnit::Rad, None).unwrap();
        assert_eq!(acos_rad.exact.as_deref(), Some("2*pi/3"));

        let atan_rad = scientific_eval("atan(1/sqrt(3))", AngleUnit::Rad, None).unwrap();
        assert_eq!(atan_rad.exact.as_deref(), Some("pi/6"));

        let roundtrip = scientific_eval("cos(2*asin(0.5))", AngleUnit::Rad, None).unwrap();
        assert_eq!(roundtrip.exact.as_deref(), Some("1/2"));
        assert_eq!(roundtrip.value, "0.5");

        // Arbitrary decimal argument remains approximate
        let approx = scientific_eval("sin(0.5)", AngleUnit::Rad, None).unwrap();
        assert_eq!(approx.exact, None);

        // Pole at tan(pi/2) in Rad
        assert_eq!(
            scientific_eval("tan(pi/2)", AngleUnit::Rad, None)
                .unwrap_err()
                .code,
            "domain_error"
        );

        // Real odd-denominator negative-base rational exponents
        let cbrt_neg8 = scientific_eval("(-8)^(1/3)", AngleUnit::Rad, None).unwrap();
        assert_eq!(cbrt_neg8.exact.as_deref(), Some("-2"));
        assert_eq!(cbrt_neg8.value, "-2");

        let neg8_2_3 = scientific_eval("(-8)^(2/3)", AngleUnit::Rad, None).unwrap();
        assert_eq!(neg8_2_3.exact.as_deref(), Some("4"));
        assert_eq!(neg8_2_3.value, "4");

        let neg8_inv3 = scientific_eval("(-8)^(-1/3)", AngleUnit::Rad, None).unwrap();
        assert_eq!(neg8_inv3.exact.as_deref(), Some("-1/2"));
        assert_eq!(neg8_inv3.value, "-0.5");

        let non_perfect_neg = scientific_eval("(-2)^(1/3)", AngleUnit::Rad, None).unwrap();
        assert_eq!(non_perfect_neg.exact, None);
        assert_eq!(
            non_perfect_neg.value,
            "-1.259921049894873164767210607278228"
        );

        // Even-denominator negative-base rational exponents MUST remain domain errors in real mode
        assert_eq!(
            scientific_eval("(-1)^(1/2)", AngleUnit::Rad, None)
                .unwrap_err()
                .code,
            "domain_error"
        );
        assert_eq!(
            scientific_eval("(-8)^(1/4)", AngleUnit::Rad, None)
                .unwrap_err()
                .code,
            "domain_error"
        );

        // Classic exact identities preserved
        assert_eq!(
            scientific_eval("2/6+1/3", AngleUnit::Deg, None)
                .unwrap()
                .exact
                .as_deref(),
            Some("2/3")
        );
        assert_eq!(
            scientific_eval("sqrt(8)/3+2^3", AngleUnit::Deg, None)
                .unwrap()
                .exact
                .as_deref(),
            Some("8+2*sqrt(2)/3")
        );
    }
}
