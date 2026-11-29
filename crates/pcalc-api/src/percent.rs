//! Unified `percent.*` operations wrapping `percent-core` in `ApiOutcome<T>`.
#![forbid(unsafe_code)]

use percent_core::{
    calculate_discount, calculate_markup_margin, calculate_original_value,
    calculate_percentage_change, calculate_percentage_of_total, calculate_percentage_portion,
    calculate_tax, calculate_tip_split, CalcResult, DiscountResult, MarkupMarginResult, TaxMode,
    TaxResult, TipSplitResult,
};
use serde::{Deserialize, Serialize};

use crate::{parse_strict_json, serialize_ok, ApiError};

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ChangeReq {
    original_value: f64,
    new_value: f64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct PercentReq {
    part: f64,
    total: f64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct WhatReq {
    percent: f64,
    number: f64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct DiscountReq {
    price: f64,
    discount_percent: f64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct BaseReq {
    value: f64,
    percent: f64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct MarkupReq {
    cost: f64,
    selling_price: f64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct TaxReq {
    amount: f64,
    rate_percent: f64,
    mode: TaxMode,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct TipReq {
    bill: f64,
    tip_percent: f64,
    people: f64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct ScalarPercentResult {
    value: f64,
    label: String,
    live_result: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct DiscountApiResult {
    final_price: f64,
    saved: f64,
    final_text: String,
    saved_text: String,
    label: String,
    copy_text: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct MarkupApiResult {
    profit: f64,
    markup: f64,
    margin: f64,
    profit_text: String,
    markup_text: String,
    margin_text: String,
    label: String,
    live_result: String,
    copy_text: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct TaxApiResult {
    net: f64,
    tax: f64,
    total: f64,
    net_text: String,
    tax_text: String,
    total_text: String,
    label: String,
    live_result: String,
    copy_text: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct TipApiResult {
    tip_amount: f64,
    total_bill: f64,
    per_person: f64,
    tip_text: String,
    total_text: String,
    per_person_text: String,
    label: String,
    live_result: String,
    copy_text: String,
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
                label,
                live_result,
            })
        }
        CalcResult::Err { error } => {
            ApiError::new("domain_error", zero_field.map(str::to_string), error).to_json()
        }
    }
}

pub(crate) fn call_change(req: &str) -> String {
    let r: ChangeReq = match parse_strict_json(req) {
        Ok(v) => v,
        Err(e) => return e.to_json(),
    };
    if let Err(e) = check_finite(r.original_value, "originalValue")
        .and_then(|_| check_finite(r.new_value, "newValue"))
    {
        return e.to_json();
    }
    map_calc_result(
        calculate_percentage_change(r.original_value, r.new_value),
        Some("originalValue"),
    )
}

pub(crate) fn call_percent(req: &str) -> String {
    let r: PercentReq = match parse_strict_json(req) {
        Ok(v) => v,
        Err(e) => return e.to_json(),
    };
    if let Err(e) = check_finite(r.part, "part").and_then(|_| check_finite(r.total, "total")) {
        return e.to_json();
    }
    map_calc_result(
        calculate_percentage_of_total(r.part, r.total),
        Some("total"),
    )
}

pub(crate) fn call_what(req: &str) -> String {
    let r: WhatReq = match parse_strict_json(req) {
        Ok(v) => v,
        Err(e) => return e.to_json(),
    };
    if let Err(e) =
        check_finite(r.percent, "percent").and_then(|_| check_finite(r.number, "number"))
    {
        return e.to_json();
    }
    map_calc_result(calculate_percentage_portion(r.percent, r.number), None)
}

pub(crate) fn call_discount(req: &str) -> String {
    let r: DiscountReq = match parse_strict_json(req) {
        Ok(v) => v,
        Err(e) => return e.to_json(),
    };
    if let Err(e) = check_finite(r.price, "price")
        .and_then(|_| check_finite(r.discount_percent, "discountPercent"))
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
    } = calculate_discount(r.price, r.discount_percent);
    if let Err(err) = check_finite_output(&[final_price, saved]) {
        return err.to_json();
    }
    serialize_ok(&DiscountApiResult {
        final_price,
        saved,
        final_text,
        saved_text,
        label,
        copy_text,
    })
}

pub(crate) fn call_base(req: &str) -> String {
    let r: BaseReq = match parse_strict_json(req) {
        Ok(v) => v,
        Err(e) => return e.to_json(),
    };
    if let Err(e) = check_finite(r.value, "value").and_then(|_| check_finite(r.percent, "percent"))
    {
        return e.to_json();
    }
    map_calc_result(
        calculate_original_value(r.value, r.percent),
        Some("percent"),
    )
}

pub(crate) fn call_markup(req: &str) -> String {
    let r: MarkupReq = match parse_strict_json(req) {
        Ok(v) => v,
        Err(e) => return e.to_json(),
    };
    if let Err(e) =
        check_finite(r.cost, "cost").and_then(|_| check_finite(r.selling_price, "sellingPrice"))
    {
        return e.to_json();
    }
    match calculate_markup_margin(r.cost, r.selling_price) {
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
                profit_text,
                markup_text,
                margin_text,
                label,
                live_result,
                copy_text,
            })
        }
        MarkupMarginResult::Err { error } => {
            let field = if r.cost == 0.0 {
                "cost"
            } else {
                "sellingPrice"
            };
            ApiError::new("domain_error", Some(field.to_string()), error).to_json()
        }
    }
}

pub(crate) fn call_tax(req: &str) -> String {
    let r: TaxReq = match parse_strict_json(req) {
        Ok(v) => v,
        Err(e) => return e.to_json(),
    };
    if let Err(e) =
        check_finite(r.amount, "amount").and_then(|_| check_finite(r.rate_percent, "ratePercent"))
    {
        return e.to_json();
    }
    match calculate_tax(r.amount, r.rate_percent, r.mode) {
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
                net_text,
                tax_text,
                total_text,
                label,
                live_result,
                copy_text,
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
    if let Err(e) = check_finite(r.bill, "bill")
        .and_then(|_| check_finite(r.tip_percent, "tipPercent"))
        .and_then(|_| check_finite(r.people, "people"))
    {
        return e.to_json();
    }
    match calculate_tip_split(r.bill, r.tip_percent, r.people) {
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
                tip_text,
                total_text,
                per_person_text,
                label,
                live_result,
                copy_text,
            })
        }
        TipSplitResult::Err { error } => {
            let field = if r.bill < 0.0 {
                "bill"
            } else if r.tip_percent < 0.0 {
                "tipPercent"
            } else {
                "people"
            };
            ApiError::new("domain_error", Some(field.to_string()), error).to_json()
        }
    }
}
