//! Unified `percent.*` operations wrapping `percent-core` in `ApiOutcome<T>`.
#![forbid(unsafe_code)]

use std::borrow::Cow;
use std::fmt;

use percent_core::{
    calculate_discount, calculate_discount_decimal, calculate_markup_margin,
    calculate_markup_margin_decimal, calculate_original_value, calculate_original_value_decimal,
    calculate_percentage_change, calculate_percentage_change_decimal,
    calculate_percentage_of_total, calculate_percentage_of_total_decimal,
    calculate_percentage_portion, calculate_percentage_portion_decimal, calculate_tax,
    calculate_tax_decimal, calculate_tip_split, calculate_tip_split_decimal, CalcResult,
    DecimalDiscountResult, DecimalError, DecimalMarkupMarginResult, DecimalScalarResult,
    DecimalTaxResult, DecimalTipSplitResult, DiscountResult, MarkupMarginResult, TaxMode,
    TaxResult, TipSplitResult,
};
use serde::de::{self, Visitor};
use serde::{Deserialize, Deserializer, Serialize};

use crate::{parse_strict_json, serialize_ok, ApiError};

/// Wire number for `percent.*` operations (`ROOT-04`).
///
/// - Browser JSON numbers use the legacy IEEE-754 `f64` path (`binary64`).
///   For a pair of integer tokens, percentage change also preserves digits
///   which a binary64 client cannot send. See `preserve_integer_pair`.
/// - Canonical decimal strings route through `percent-core`'s 34-digit decimal
///   arithmetic (`decimal34` tier), preserving differences beyond `2^53`.
#[derive(Debug, Clone)]
enum PercentInput {
    Float(f64),
    Unsigned(u64),
    Signed(i64),
    Str(String),
}

impl PercentInput {
    fn is_decimal(&self) -> bool {
        matches!(self, Self::Str(_))
    }

    fn integer_token(&self) -> Option<i128> {
        match self {
            Self::Unsigned(v) => Some(i128::from(*v)),
            Self::Signed(v) => Some(i128::from(*v)),
            Self::Float(_) | Self::Str(_) => None,
        }
    }

    fn as_f64(&self) -> f64 {
        match self {
            Self::Float(v) => *v,
            Self::Unsigned(v) => *v as f64,
            Self::Signed(v) => *v as f64,
            Self::Str(_) => f64::NAN,
        }
    }

    fn as_decimal_str(&self, field: &str) -> Result<Cow<'_, str>, ApiError> {
        match self {
            Self::Str(s) => Ok(Cow::Borrowed(s.as_str())),
            Self::Unsigned(v) => Ok(Cow::Owned(v.to_string())),
            Self::Signed(v) => Ok(Cow::Owned(v.to_string())),
            Self::Float(v) => {
                if !v.is_finite() {
                    return Err(ApiError::new(
                        "invalid_number",
                        Some(field.to_string()),
                        "Input values must be finite numbers.",
                    ));
                }
                let abs = v.abs();
                if abs >= 1e15 || (abs > 0.0 && abs < 1e-6) {
                    Ok(Cow::Owned(format!("{v:e}")))
                } else {
                    Ok(Cow::Owned(format!("{v}")))
                }
            }
        }
    }
}

impl<'de> Deserialize<'de> for PercentInput {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        struct PercentInputVisitor;

        impl<'de> Visitor<'de> for PercentInputVisitor {
            type Value = PercentInput;

            fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
                f.write_str("a finite JSON number or canonical decimal string")
            }

            fn visit_f64<E: de::Error>(self, v: f64) -> Result<Self::Value, E> {
                Ok(PercentInput::Float(v))
            }

            fn visit_u64<E: de::Error>(self, v: u64) -> Result<Self::Value, E> {
                Ok(PercentInput::Unsigned(v))
            }

            fn visit_i64<E: de::Error>(self, v: i64) -> Result<Self::Value, E> {
                Ok(PercentInput::Signed(v))
            }

            fn visit_str<E: de::Error>(self, v: &str) -> Result<Self::Value, E> {
                Ok(PercentInput::Str(v.to_owned()))
            }

            fn visit_string<E: de::Error>(self, v: String) -> Result<Self::Value, E> {
                Ok(PercentInput::Str(v))
            }
        }

        deserializer.deserialize_any(PercentInputVisitor)
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ChangeReq {
    original_value: PercentInput,
    new_value: PercentInput,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct PercentReq {
    part: PercentInput,
    total: PercentInput,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct WhatReq {
    percent: PercentInput,
    number: PercentInput,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct DiscountReq {
    price: PercentInput,
    discount_percent: PercentInput,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct BaseReq {
    value: PercentInput,
    percent: PercentInput,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct MarkupReq {
    cost: PercentInput,
    selling_price: PercentInput,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct TaxReq {
    amount: PercentInput,
    rate_percent: PercentInput,
    mode: TaxMode,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct TipReq {
    bill: PercentInput,
    tip_percent: PercentInput,
    people: PercentInput,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct ScalarPercentResult {
    value: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    value_exact: Option<String>,
    label: String,
    live_result: String,
    arithmetic_tier: &'static str,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct DiscountApiResult {
    final_price: f64,
    saved: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    final_exact: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    saved_exact: Option<String>,
    final_text: String,
    saved_text: String,
    label: String,
    copy_text: String,
    arithmetic_tier: &'static str,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct MarkupApiResult {
    profit: f64,
    markup: f64,
    margin: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    profit_exact: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    markup_exact: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    margin_exact: Option<String>,
    profit_text: String,
    markup_text: String,
    margin_text: String,
    label: String,
    live_result: String,
    copy_text: String,
    arithmetic_tier: &'static str,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct TaxApiResult {
    net: f64,
    tax: f64,
    total: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    net_exact: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    tax_exact: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    total_exact: Option<String>,
    net_text: String,
    tax_text: String,
    total_text: String,
    label: String,
    live_result: String,
    copy_text: String,
    arithmetic_tier: &'static str,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct TipApiResult {
    tip_amount: f64,
    total_bill: f64,
    per_person: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    tip_exact: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    total_exact: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    per_person_exact: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    payment_groups: Option<[percent_core::PaymentGroup; 2]>,
    tip_text: String,
    total_text: String,
    per_person_text: String,
    label: String,
    live_result: String,
    copy_text: String,
    arithmetic_tier: &'static str,
}

fn decimal_err_to_api(err: DecimalError) -> ApiError {
    ApiError::new(err.code, err.field.map(str::to_string), err.message)
}

fn check_finite(v: f64, field: &str) -> Result<f64, ApiError> {
    if v.is_finite() {
        Ok(v)
    } else {
        Err(ApiError::new(
            "invalid_number",
            Some(field.to_string()),
            "Input values must be finite numbers.",
        ))
    }
}

fn check_finite_output(values: &[f64]) -> Result<(), ApiError> {
    if values.iter().all(|v| v.is_finite()) {
        Ok(())
    } else {
        Err(ApiError::new(
            "result_out_of_range",
            None,
            "Calculation result is outside finite floating-point range.",
        ))
    }
}

fn map_calc_result(res: CalcResult, zero_field: Option<&str>) -> String {
    match res {
        CalcResult::Ok {
            value,
            label,
            live_result,
        } => {
            if let Err(err) = check_finite_output(&[value]) {
                return err.to_json();
            }
            serialize_ok(&ScalarPercentResult {
                value,
                value_exact: None,
                label,
                live_result,
                arithmetic_tier: "binary64",
            })
        }
        CalcResult::Err { error } => {
            ApiError::new("domain_error", zero_field.map(str::to_string), error).to_json()
        }
    }
}

fn map_decimal_scalar(res: Result<DecimalScalarResult, DecimalError>) -> String {
    match res {
        Ok(r) => {
            if let Err(err) = check_finite_output(&[r.value]) {
                return err.to_json();
            }
            serialize_ok(&ScalarPercentResult {
                value: r.value,
                value_exact: Some(r.value_exact),
                label: r.label,
                live_result: r.live_result,
                arithmetic_tier: "decimal34",
            })
        }
        Err(e) => decimal_err_to_api(e).to_json(),
    }
}

// Only the signed/unsigned integer visitors still have the original digits.
// A browser prints a binary64 number as a shortest round-trip decimal. In
// this integer range that spelling is plain digits. Keep that route intact,
// even when the printed number differs from the exact stored binary value.
// A different integer spelling carries information that converting both
// operands to binary64 would discard before subtraction.
fn preserve_integer_pair(original: &PercentInput, new: &PercentInput) -> bool {
    let (Some(a), Some(b)) = (original.integer_token(), new.integer_token()) else {
        return false;
    };
    [a, b]
        .into_iter()
        .any(|n| n.unsigned_abs() > (1_u128 << 53) && (n as f64).to_string() != n.to_string())
}

pub(crate) fn call_change(req: &str) -> String {
    let r: ChangeReq = match parse_strict_json(req) {
        Ok(v) => v,
        Err(e) => return e.to_json(),
    };
    if r.original_value.is_decimal()
        || r.new_value.is_decimal()
        || preserve_integer_pair(&r.original_value, &r.new_value)
    {
        let orig = match r.original_value.as_decimal_str("originalValue") {
            Ok(v) => v,
            Err(e) => return e.to_json(),
        };
        let next = match r.new_value.as_decimal_str("newValue") {
            Ok(v) => v,
            Err(e) => return e.to_json(),
        };
        return map_decimal_scalar(calculate_percentage_change_decimal(&orig, &next));
    }
    let orig = r.original_value.as_f64();
    let next = r.new_value.as_f64();
    if let Err(e) = check_finite(orig, "originalValue").and_then(|_| check_finite(next, "newValue"))
    {
        return e.to_json();
    }
    map_calc_result(
        calculate_percentage_change(orig, next),
        Some("originalValue"),
    )
}

pub(crate) fn call_percent(req: &str) -> String {
    let r: PercentReq = match parse_strict_json(req) {
        Ok(v) => v,
        Err(e) => return e.to_json(),
    };
    if r.part.is_decimal() || r.total.is_decimal() {
        let part = match r.part.as_decimal_str("part") {
            Ok(v) => v,
            Err(e) => return e.to_json(),
        };
        let total = match r.total.as_decimal_str("total") {
            Ok(v) => v,
            Err(e) => return e.to_json(),
        };
        return map_decimal_scalar(calculate_percentage_of_total_decimal(&part, &total));
    }
    let part = r.part.as_f64();
    let total = r.total.as_f64();
    if let Err(e) = check_finite(part, "part").and_then(|_| check_finite(total, "total")) {
        return e.to_json();
    }
    map_calc_result(calculate_percentage_of_total(part, total), Some("total"))
}

pub(crate) fn call_what(req: &str) -> String {
    let r: WhatReq = match parse_strict_json(req) {
        Ok(v) => v,
        Err(e) => return e.to_json(),
    };
    if r.percent.is_decimal() || r.number.is_decimal() {
        let percent = match r.percent.as_decimal_str("percent") {
            Ok(v) => v,
            Err(e) => return e.to_json(),
        };
        let number = match r.number.as_decimal_str("number") {
            Ok(v) => v,
            Err(e) => return e.to_json(),
        };
        return map_decimal_scalar(calculate_percentage_portion_decimal(&percent, &number));
    }
    let percent = r.percent.as_f64();
    let number = r.number.as_f64();
    if let Err(e) = check_finite(percent, "percent").and_then(|_| check_finite(number, "number")) {
        return e.to_json();
    }
    map_calc_result(calculate_percentage_portion(percent, number), None)
}

pub(crate) fn call_discount(req: &str) -> String {
    let r: DiscountReq = match parse_strict_json(req) {
        Ok(v) => v,
        Err(e) => return e.to_json(),
    };
    if r.price.is_decimal() || r.discount_percent.is_decimal() {
        let price = match r.price.as_decimal_str("price") {
            Ok(v) => v,
            Err(e) => return e.to_json(),
        };
        let discount = match r.discount_percent.as_decimal_str("discountPercent") {
            Ok(v) => v,
            Err(e) => return e.to_json(),
        };
        return match calculate_discount_decimal(&price, &discount) {
            Ok(DecimalDiscountResult {
                final_price,
                saved,
                final_exact,
                saved_exact,
                final_text,
                saved_text,
                label,
                copy_text,
            }) => {
                if let Err(err) = check_finite_output(&[final_price, saved]) {
                    return err.to_json();
                }
                serialize_ok(&DiscountApiResult {
                    final_price,
                    saved,
                    final_exact: Some(final_exact),
                    saved_exact: Some(saved_exact),
                    final_text,
                    saved_text,
                    label,
                    copy_text,
                    arithmetic_tier: "decimal34",
                })
            }
            Err(e) => decimal_err_to_api(e).to_json(),
        };
    }
    let price = r.price.as_f64();
    let discount_percent = r.discount_percent.as_f64();
    if let Err(e) =
        check_finite(price, "price").and_then(|_| check_finite(discount_percent, "discountPercent"))
    {
        return e.to_json();
    }
    let DiscountResult {
        final_price,
        saved,
        final_text,
        saved_text,
        label,
        copy_text,
        ..
    } = calculate_discount(price, discount_percent);
    if let Err(err) = check_finite_output(&[final_price, saved]) {
        return err.to_json();
    }
    serialize_ok(&DiscountApiResult {
        final_price,
        saved,
        final_exact: None,
        saved_exact: None,
        final_text,
        saved_text,
        label,
        copy_text,
        arithmetic_tier: "binary64",
    })
}

pub(crate) fn call_base(req: &str) -> String {
    let r: BaseReq = match parse_strict_json(req) {
        Ok(v) => v,
        Err(e) => return e.to_json(),
    };
    if r.value.is_decimal() || r.percent.is_decimal() {
        let value = match r.value.as_decimal_str("value") {
            Ok(v) => v,
            Err(e) => return e.to_json(),
        };
        let percent = match r.percent.as_decimal_str("percent") {
            Ok(v) => v,
            Err(e) => return e.to_json(),
        };
        return map_decimal_scalar(calculate_original_value_decimal(&value, &percent));
    }
    let value = r.value.as_f64();
    let percent = r.percent.as_f64();
    if let Err(e) = check_finite(value, "value").and_then(|_| check_finite(percent, "percent")) {
        return e.to_json();
    }
    map_calc_result(calculate_original_value(value, percent), Some("percent"))
}

pub(crate) fn call_markup(req: &str) -> String {
    let r: MarkupReq = match parse_strict_json(req) {
        Ok(v) => v,
        Err(e) => return e.to_json(),
    };
    if r.cost.is_decimal() || r.selling_price.is_decimal() {
        let cost = match r.cost.as_decimal_str("cost") {
            Ok(v) => v,
            Err(e) => return e.to_json(),
        };
        let selling_price = match r.selling_price.as_decimal_str("sellingPrice") {
            Ok(v) => v,
            Err(e) => return e.to_json(),
        };
        return match calculate_markup_margin_decimal(&cost, &selling_price) {
            Ok(DecimalMarkupMarginResult {
                profit,
                markup,
                margin,
                profit_exact,
                markup_exact,
                margin_exact,
                profit_text,
                markup_text,
                margin_text,
                label,
                live_result,
                copy_text,
            }) => {
                if let Err(err) = check_finite_output(&[profit, markup, margin]) {
                    return err.to_json();
                }
                serialize_ok(&MarkupApiResult {
                    profit,
                    markup,
                    margin,
                    profit_exact: Some(profit_exact),
                    markup_exact: Some(markup_exact),
                    margin_exact: Some(margin_exact),
                    profit_text,
                    markup_text,
                    margin_text,
                    label,
                    live_result,
                    copy_text,
                    arithmetic_tier: "decimal34",
                })
            }
            Err(e) => decimal_err_to_api(e).to_json(),
        };
    }
    let cost = r.cost.as_f64();
    let selling_price = r.selling_price.as_f64();
    if let Err(e) =
        check_finite(cost, "cost").and_then(|_| check_finite(selling_price, "sellingPrice"))
    {
        return e.to_json();
    }
    match calculate_markup_margin(cost, selling_price) {
        MarkupMarginResult::Ok {
            profit,
            markup,
            margin,
            profit_text,
            markup_text,
            margin_text,
            label,
            live_result,
            copy_text,
        } => {
            if let Err(err) = check_finite_output(&[profit, markup, margin]) {
                return err.to_json();
            }
            serialize_ok(&MarkupApiResult {
                profit,
                markup,
                margin,
                profit_exact: None,
                markup_exact: None,
                margin_exact: None,
                profit_text,
                markup_text,
                margin_text,
                label,
                live_result,
                copy_text,
                arithmetic_tier: "binary64",
            })
        }
        MarkupMarginResult::Err { error } => {
            let field = if cost == 0.0 { "cost" } else { "sellingPrice" };
            ApiError::new("domain_error", Some(field.to_string()), error).to_json()
        }
    }
}

pub(crate) fn call_tax(req: &str) -> String {
    let r: TaxReq = match parse_strict_json(req) {
        Ok(v) => v,
        Err(e) => return e.to_json(),
    };
    if r.amount.is_decimal() || r.rate_percent.is_decimal() {
        let amount = match r.amount.as_decimal_str("amount") {
            Ok(v) => v,
            Err(e) => return e.to_json(),
        };
        let rate = match r.rate_percent.as_decimal_str("ratePercent") {
            Ok(v) => v,
            Err(e) => return e.to_json(),
        };
        return match calculate_tax_decimal(&amount, &rate, r.mode) {
            Ok(DecimalTaxResult {
                net,
                tax,
                total,
                net_exact,
                tax_exact,
                total_exact,
                net_text,
                tax_text,
                total_text,
                label,
                live_result,
                copy_text,
            }) => {
                if let Err(err) = check_finite_output(&[net, tax, total]) {
                    return err.to_json();
                }
                serialize_ok(&TaxApiResult {
                    net,
                    tax,
                    total,
                    net_exact: Some(net_exact),
                    tax_exact: Some(tax_exact),
                    total_exact: Some(total_exact),
                    net_text,
                    tax_text,
                    total_text,
                    label,
                    live_result,
                    copy_text,
                    arithmetic_tier: "decimal34",
                })
            }
            Err(e) => decimal_err_to_api(e).to_json(),
        };
    }
    let amount = r.amount.as_f64();
    let rate_percent = r.rate_percent.as_f64();
    if let Err(e) =
        check_finite(amount, "amount").and_then(|_| check_finite(rate_percent, "ratePercent"))
    {
        return e.to_json();
    }
    match calculate_tax(amount, rate_percent, r.mode) {
        TaxResult::Ok {
            net,
            tax,
            total,
            net_text,
            tax_text,
            total_text,
            label,
            live_result,
            copy_text,
        } => {
            if let Err(err) = check_finite_output(&[net, tax, total]) {
                return err.to_json();
            }
            serialize_ok(&TaxApiResult {
                net,
                tax,
                total,
                net_exact: None,
                tax_exact: None,
                total_exact: None,
                net_text,
                tax_text,
                total_text,
                label,
                live_result,
                copy_text,
                arithmetic_tier: "binary64",
            })
        }
        TaxResult::Err { error } => {
            ApiError::new("domain_error", Some("ratePercent".to_string()), error).to_json()
        }
    }
}

pub(crate) fn call_tip(req: &str) -> String {
    let r: TipReq = match parse_strict_json(req) {
        Ok(v) => v,
        Err(e) => return e.to_json(),
    };
    if r.bill.is_decimal() || r.tip_percent.is_decimal() || r.people.is_decimal() {
        let bill = match r.bill.as_decimal_str("bill") {
            Ok(v) => v,
            Err(e) => return e.to_json(),
        };
        let tip = match r.tip_percent.as_decimal_str("tipPercent") {
            Ok(v) => v,
            Err(e) => return e.to_json(),
        };
        let people = match r.people.as_decimal_str("people") {
            Ok(v) => v,
            Err(e) => return e.to_json(),
        };
        return match calculate_tip_split_decimal(&bill, &tip, &people) {
            Ok(DecimalTipSplitResult {
                tip_amount,
                total_bill,
                per_person,
                tip_exact,
                total_exact,
                per_person_exact,
                tip_text,
                total_text,
                per_person_text,
                label,
                live_result,
                copy_text,
            }) => {
                if let Err(err) = check_finite_output(&[tip_amount, total_bill, per_person]) {
                    return err.to_json();
                }
                serialize_ok(&TipApiResult {
                    tip_amount,
                    total_bill,
                    per_person,
                    tip_exact: Some(tip_exact),
                    total_exact: Some(total_exact),
                    per_person_exact: Some(per_person_exact),
                    payment_groups: percent_core::payment_groups(&total_text, &people),
                    tip_text,
                    total_text,
                    per_person_text,
                    label,
                    live_result,
                    copy_text,
                    arithmetic_tier: "decimal34",
                })
            }
            Err(e) => decimal_err_to_api(e).to_json(),
        };
    }
    let bill = r.bill.as_f64();
    let tip_percent = r.tip_percent.as_f64();
    let people = r.people.as_f64();
    if let Err(e) = check_finite(bill, "bill")
        .and_then(|_| check_finite(tip_percent, "tipPercent"))
        .and_then(|_| check_finite(people, "people"))
    {
        return e.to_json();
    }
    match calculate_tip_split(bill, tip_percent, people) {
        TipSplitResult::Ok {
            tip_amount,
            total_bill,
            per_person,
            tip_text,
            total_text,
            per_person_text,
            label,
            live_result,
            copy_text,
        } => {
            if let Err(err) = check_finite_output(&[tip_amount, total_bill, per_person]) {
                return err.to_json();
            }
            serialize_ok(&TipApiResult {
                tip_amount,
                total_bill,
                per_person,
                tip_exact: None,
                total_exact: None,
                per_person_exact: None,
                payment_groups: percent_core::payment_groups(&total_text, &people.to_string()),
                tip_text,
                total_text,
                per_person_text,
                label,
                live_result,
                copy_text,
                arithmetic_tier: "binary64",
            })
        }
        TipSplitResult::Err { error } => {
            let field = if bill < 0.0 {
                "bill"
            } else if tip_percent < 0.0 {
                "tipPercent"
            } else {
                "people"
            };
            ApiError::new("domain_error", Some(field.to_string()), error).to_json()
        }
    }
}
