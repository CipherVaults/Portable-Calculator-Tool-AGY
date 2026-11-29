//! Standard calculator state machine with Windows Calculator `%` semantics,
//! immediate execution, repeat `=`, unary ops, editing keys, 20-slot memory,
//! and structured live expression + trace steps.
#![forbid(unsafe_code)]

use calc_num::{group_decimal_str, Dec, NumError, PRECISION};
use serde::{Deserialize, Serialize};

use crate::memory::MemoryBank;
use crate::{CalcError, StepKind, TraceStep};

/// Binary operator for Standard calculator immediate execution.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum StandardOp {
    Add,
    Sub,
    Mul,
    Div,
}

impl StandardOp {
    pub const fn symbol(self) -> &'static str {
        match self {
            StandardOp::Add => "+",
            StandardOp::Sub => "−",
            StandardOp::Mul => "×",
            StandardOp::Div => "÷",
        }
    }

    pub fn apply(self, lhs: Dec, rhs: Dec) -> Result<Dec, NumError> {
        match self {
            StandardOp::Add => lhs.add(rhs),
            StandardOp::Sub => lhs.sub(rhs),
            StandardOp::Mul => lhs.mul(rhs),
            StandardOp::Div => lhs.div(rhs),
        }
    }
}

/// Keypad input event for the Standard calculator reducer.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum StandardKey {
    #[serde(rename = "0")]
    D0,
    #[serde(rename = "1")]
    D1,
    #[serde(rename = "2")]
    D2,
    #[serde(rename = "3")]
    D3,
    #[serde(rename = "4")]
    D4,
    #[serde(rename = "5")]
    D5,
    #[serde(rename = "6")]
    D6,
    #[serde(rename = "7")]
    D7,
    #[serde(rename = "8")]
    D8,
    #[serde(rename = "9")]
    D9,
    Decimal,
    Add,
    Sub,
    Mul,
    Div,
    Percent,
    Equals,
    Negate,
    Reciprocal,
    Square,
    Sqrt,
    ClearEntry,
    Clear,
    Backspace,
    Mc,
    Mr,
    MPlus,
    MMinus,
    Ms,
}

impl StandardKey {
    fn digit_char(&self) -> Option<char> {
        match self {
            StandardKey::D0 => Some('0'),
            StandardKey::D1 => Some('1'),
            StandardKey::D2 => Some('2'),
            StandardKey::D3 => Some('3'),
            StandardKey::D4 => Some('4'),
            StandardKey::D5 => Some('5'),
            StandardKey::D6 => Some('6'),
            StandardKey::D7 => Some('7'),
            StandardKey::D8 => Some('8'),
            StandardKey::D9 => Some('9'),
            _ => None,
        }
    }

    fn binary_op(&self) -> Option<StandardOp> {
        match self {
            StandardKey::Add => Some(StandardOp::Add),
            StandardKey::Sub => Some(StandardOp::Sub),
            StandardKey::Mul => Some(StandardOp::Mul),
            StandardKey::Div => Some(StandardOp::Div),
            _ => None,
        }
    }
}

/// Complete serializable state of the Standard calculator.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct StandardState {
    /// Raw current input/display value (canonical decimal or active typing string like `"0."`).
    #[serde(default = "default_zero_str")]
    pub entry: String,
    /// Canonical numeric display value (or `"Error"` when `error.is_some()`).
    #[serde(default = "default_zero_str")]
    pub display: String,
    /// Thousands-grouped display value for UI rendering.
    #[serde(default = "default_zero_str")]
    pub display_grouped: String,
    /// Live expression tape line (e.g. `"200 + 20 ="`).
    #[serde(default)]
    pub expression: String,
    /// Pending left-hand accumulator value (canonical decimal string).
    #[serde(default)]
    pub accumulator: Option<String>,
    /// Active pending binary operator.
    #[serde(default)]
    pub pending_op: Option<StandardOp>,
    /// Last operator used by `=`, enabling repeat `=`.
    #[serde(default)]
    pub last_op: Option<StandardOp>,
    /// Last right-hand operand used by `=`, enabling repeat `=`.
    #[serde(default)]
    pub last_rhs: Option<String>,
    /// True after pressing an operator or unary/memory action when next digit replaces `entry`.
    #[serde(default)]
    pub awaiting_operand: bool,
    /// True immediately after pressing `=`.
    #[serde(default)]
    pub just_evaluated: bool,
    /// True while user is actively typing digits/decimal into `entry`.
    #[serde(default)]
    pub is_typing: bool,
    /// Structured trace rows for the live formula console.
    #[serde(default)]
    pub steps: Vec<TraceStep>,
    /// 20-slot memory bank (preserved across `C` / `CE`).
    #[serde(default)]
    pub memory: MemoryBank,
    /// Active error (cleared on `C`, `CE`, or next digit/decimal).
    #[serde(default)]
    pub error: Option<CalcError>,
}

fn default_zero_str() -> String {
    "0".to_string()
}

impl Default for StandardState {
    fn default() -> Self {
        Self {
            entry: "0".to_string(),
            display: "0".to_string(),
            display_grouped: "0".to_string(),
            expression: String::new(),
            accumulator: None,
            pending_op: None,
            last_op: None,
            last_rhs: None,
            awaiting_operand: false,
            just_evaluated: false,
            is_typing: false,
            steps: Vec::new(),
            memory: MemoryBank::default(),
            error: None,
        }
    }
}

impl StandardState {
    fn reset_keep_memory(&mut self) {
        let mem = core::mem::take(&mut self.memory);
        *self = StandardState::default();
        self.memory = mem;
    }

    fn set_error(&mut self, err: NumError) {
        let ce = CalcError::from_num(err, None, None);
        self.error = Some(ce);
        self.display = "Error".to_string();
        self.display_grouped = "Error".to_string();
        self.accumulator = None;
        self.pending_op = None;
        self.last_op = None;
        self.last_rhs = None;
        self.awaiting_operand = true;
        self.just_evaluated = false;
        self.is_typing = false;
    }

    fn current_dec(&self) -> Result<Dec, NumError> {
        Dec::parse(&self.entry)
    }

    fn set_entry_from_dec(&mut self, val: Dec) {
        let canon = val.to_canonical_string();
        self.entry = canon.clone();
        self.display = canon;
        self.display_grouped = val.to_display_string();
    }

    fn sync_typing_display(&mut self) {
        self.display = self.entry.clone();
        self.display_grouped = group_decimal_str(&self.entry, ',');
    }

    fn push_step(&mut self, kind: StepKind, text: String) {
        const MAX_STEPS: usize = 64;
        if self.steps.len() >= MAX_STEPS {
            self.steps.remove(0);
        }
        self.steps.push(TraceStep { kind, text });
    }
}

fn count_sig_digits(entry: &str) -> usize {
    entry.bytes().filter(|b| b.is_ascii_digit()).count()
}

/// Apply one [`StandardKey`] transition to `state` (pure, deterministic, never panics).
pub fn standard_press(
    mut state: StandardState,
    key: &StandardKey,
) -> Result<StandardState, CalcError> {
    if let Err((field, err)) = state.memory.normalize() {
        return Err(CalcError::from_num(err, field.map(str::to_string), None));
    }

    // Clear / ClearEntry always work even from error state
    if matches!(key, StandardKey::Clear) {
        state.reset_keep_memory();
        return Ok(state);
    }
    if matches!(key, StandardKey::ClearEntry) {
        if state.error.is_some() || state.just_evaluated {
            state.reset_keep_memory();
        } else {
            state.entry = "0".to_string();
            state.display = "0".to_string();
            state.display_grouped = "0".to_string();
            state.is_typing = false;
            state.awaiting_operand = false;
        }
        return Ok(state);
    }

    // Recover from error state on digit/decimal/MR
    if state.error.is_some() {
        if key.digit_char().is_some() || matches!(key, StandardKey::Decimal | StandardKey::Mr) {
            state.reset_keep_memory();
        } else {
            return Ok(state);
        }
    }

    // Digits 0..9
    if let Some(ch) = key.digit_char() {
        if state.just_evaluated {
            state.reset_keep_memory();
        }
        if state.awaiting_operand || !state.is_typing {
            state.entry = ch.to_string();
            state.awaiting_operand = false;
            state.is_typing = true;
        } else if state.entry == "0" {
            state.entry = ch.to_string();
        } else if state.entry == "-0" {
            state.entry = format!("-{ch}");
        } else if count_sig_digits(&state.entry) < PRECISION as usize {
            state.entry.push(ch);
        }
        state.sync_typing_display();
        return Ok(state);
    }

    // Decimal point
    if matches!(key, StandardKey::Decimal) {
        if state.just_evaluated {
            state.reset_keep_memory();
        }
        if state.awaiting_operand || !state.is_typing {
            state.entry = "0.".to_string();
            state.awaiting_operand = false;
            state.is_typing = true;
        } else if !state.entry.contains('.') {
            state.entry.push('.');
        }
        state.sync_typing_display();
        return Ok(state);
    }

    // Backspace
    if matches!(key, StandardKey::Backspace) {
        if state.just_evaluated {
            state.expression.clear();
            return Ok(state);
        }
        if state.is_typing && !state.awaiting_operand {
            state.entry.pop();
            if state.entry.is_empty() || state.entry == "-" {
                state.entry = "0".to_string();
                state.is_typing = false;
            }
            state.sync_typing_display();
        }
        return Ok(state);
    }

    // Negate (±)
    if matches!(key, StandardKey::Negate) {
        if state.is_typing && !state.awaiting_operand {
            if state.entry == "0" {
                return Ok(state);
            }
            if let Some(rest) = state.entry.strip_prefix('-') {
                state.entry = rest.to_string();
            } else {
                state.entry.insert(0, '-');
            }
            state.sync_typing_display();
            return Ok(state);
        }
        let val = match state.current_dec() {
            Ok(v) => v,
            Err(e) => {
                state.set_error(e);
                return Ok(state);
            }
        };
        let neg_val = val.neg();
        state.set_entry_from_dec(neg_val);
        if state.just_evaluated {
            state.expression = format!("negate({})", val.to_canonical_string());
        }
        state.awaiting_operand = false;
        return Ok(state);
    }

    // Binary operators (+, -, *, /) — immediate execution!
    if let Some(op) = key.binary_op() {
        let cur = match state.current_dec() {
            Ok(v) => v,
            Err(e) => {
                state.set_error(e);
                return Ok(state);
            }
        };
        state.just_evaluated = false;
        state.is_typing = false;
        state.last_op = None;
        state.last_rhs = None;

        if let (Some(prev_op), Some(acc_str)) = (state.pending_op, state.accumulator.clone()) {
            if state.awaiting_operand {
                // Switching operator before entering rhs: e.g. `2 + * 4 =` -> `2 * 4 = 8`
                state.pending_op = Some(op);
                state.expression = format!("{acc_str} {}", op.symbol());
                return Ok(state);
            }
            let acc = match Dec::parse(&acc_str) {
                Ok(v) => v,
                Err(e) => {
                    state.set_error(e);
                    return Ok(state);
                }
            };
            match prev_op.apply(acc, cur) {
                Ok(res) => {
                    let res_str = res.to_canonical_string();
                    state.push_step(
                        StepKind::Step,
                        format!(
                            "{acc_str} {} {} = {res_str}",
                            prev_op.symbol(),
                            cur.to_canonical_string()
                        ),
                    );
                    state.set_entry_from_dec(res);
                    state.accumulator = Some(res_str.clone());
                    state.pending_op = Some(op);
                    state.awaiting_operand = true;
                    state.expression = format!("{res_str} {}", op.symbol());
                }
                Err(e) => state.set_error(e),
            }
        } else {
            let cur_str = cur.to_canonical_string();
            state.steps.clear();
            state.push_step(StepKind::Input, format!("{cur_str} {}", op.symbol()));
            state.set_entry_from_dec(cur);
            state.accumulator = Some(cur_str.clone());
            state.pending_op = Some(op);
            state.awaiting_operand = true;
            state.expression = format!("{cur_str} {}", op.symbol());
        }
        return Ok(state);
    }

    // Windows Calculator `%` semantics:
    // - `200 + 10%` -> `20` (200 * 10 / 100), so `=` yields `220`
    // - `200 - 10%` -> `20` (200 * 10 / 100), so `=` yields `180`
    // - `200 * 10%` -> `0.1` (10 / 100), so `=` yields `20`
    // - `200 / 50%` -> `0.5` (50 / 100), so `=` yields `400`
    // - `50%` (standalone) -> `0.5`
    if matches!(key, StandardKey::Percent) {
        let cur = match state.current_dec() {
            Ok(v) => v,
            Err(e) => {
                state.set_error(e);
                return Ok(state);
            }
        };
        state.is_typing = false;
        let pct_res = match (state.pending_op, state.accumulator.clone()) {
            (Some(StandardOp::Add | StandardOp::Sub), Some(acc_str)) => {
                let acc = match Dec::parse(&acc_str) {
                    Ok(v) => v,
                    Err(e) => {
                        state.set_error(e);
                        return Ok(state);
                    }
                };
                match cur.div(Dec::HUNDRED).and_then(|frac| acc.mul(frac)) {
                    Ok(v) => {
                        let op_sym = state.pending_op.map(StandardOp::symbol).unwrap_or("+");
                        let v_str = v.to_canonical_string();
                        state.push_step(
                            StepKind::Step,
                            format!("{}% of {acc_str} = {v_str}", cur.to_canonical_string()),
                        );
                        state.expression = format!("{acc_str} {op_sym} {v_str}");
                        Ok(v)
                    }
                    Err(e) => Err(e),
                }
            }
            (Some(op @ (StandardOp::Mul | StandardOp::Div)), Some(acc_str)) => {
                match cur.div(Dec::HUNDRED) {
                    Ok(v) => {
                        let v_str = v.to_canonical_string();
                        state.push_step(
                            StepKind::Step,
                            format!("{}% = {v_str}", cur.to_canonical_string()),
                        );
                        state.expression = format!("{acc_str} {} {v_str}", op.symbol());
                        Ok(v)
                    }
                    Err(e) => Err(e),
                }
            }
            _ => match cur.div(Dec::HUNDRED) {
                Ok(v) => {
                    let v_str = v.to_canonical_string();
                    state.steps.clear();
                    state.push_step(
                        StepKind::Result,
                        format!("{}% = {v_str}", cur.to_canonical_string()),
                    );
                    state.expression = format!("{}% =", cur.to_canonical_string());
                    state.just_evaluated = true;
                    Ok(v)
                }
                Err(e) => Err(e),
            },
        };
        match pct_res {
            Ok(v) => {
                state.set_entry_from_dec(v);
                state.awaiting_operand = false;
            }
            Err(e) => state.set_error(e),
        }
        return Ok(state);
    }

    // Immediate unary ops: 1/x, x², √x
    if matches!(
        key,
        StandardKey::Reciprocal | StandardKey::Square | StandardKey::Sqrt
    ) {
        let cur = match state.current_dec() {
            Ok(v) => v,
            Err(e) => {
                state.set_error(e);
                return Ok(state);
            }
        };
        let cur_str = cur.to_canonical_string();
        let (label, res) = match key {
            StandardKey::Reciprocal => (format!("1/({cur_str})"), Dec::ONE.div(cur)),
            StandardKey::Square => (format!("sqr({cur_str})"), cur.mul(cur)),
            StandardKey::Sqrt => (format!("√({cur_str})"), cur.sqrt()),
            _ => (cur_str.clone(), Ok(cur)),
        };
        state.is_typing = false;
        match res {
            Ok(v) => {
                let v_str = v.to_canonical_string();
                state.push_step(StepKind::Step, format!("{label} = {v_str}"));
                state.set_entry_from_dec(v);
                state.awaiting_operand = false;
                if let (Some(op), Some(acc_str)) = (state.pending_op, state.accumulator.as_deref())
                {
                    state.expression = format!("{acc_str} {} {label}", op.symbol());
                } else {
                    state.expression = format!("{label} =");
                    state.just_evaluated = true;
                }
            }
            Err(e) => state.set_error(e),
        }
        return Ok(state);
    }

    // Equals (`=`) including repeat `=`
    if matches!(key, StandardKey::Equals) {
        let cur = match state.current_dec() {
            Ok(v) => v,
            Err(e) => {
                state.set_error(e);
                return Ok(state);
            }
        };
        state.is_typing = false;

        if let (Some(op), Some(acc_str)) = (state.pending_op, state.accumulator.clone()) {
            let acc = match Dec::parse(&acc_str) {
                Ok(v) => v,
                Err(e) => {
                    state.set_error(e);
                    return Ok(state);
                }
            };
            // If user pressed `5 + =`, rhs defaults to acc (`5`), matching Windows Calculator
            let rhs = if state.awaiting_operand { acc } else { cur };
            let rhs_str = rhs.to_canonical_string();
            match op.apply(acc, rhs) {
                Ok(res) => {
                    let res_str = res.to_canonical_string();
                    state.expression = format!("{acc_str} {} {rhs_str} =", op.symbol());
                    state.push_step(
                        StepKind::Result,
                        format!("{acc_str} {} {rhs_str} = {res_str}", op.symbol()),
                    );
                    state.set_entry_from_dec(res);
                    state.accumulator = None;
                    state.pending_op = None;
                    state.last_op = Some(op);
                    state.last_rhs = Some(rhs_str);
                    state.awaiting_operand = true;
                    state.just_evaluated = true;
                }
                Err(e) => state.set_error(e),
            }
            return Ok(state);
        }

        // Repeat `=`: apply (last_op, last_rhs) to current value
        if let (Some(op), Some(rhs_str)) = (state.last_op, state.last_rhs.clone()) {
            let rhs = match Dec::parse(&rhs_str) {
                Ok(v) => v,
                Err(e) => {
                    state.set_error(e);
                    return Ok(state);
                }
            };
            let lhs_str = cur.to_canonical_string();
            match op.apply(cur, rhs) {
                Ok(res) => {
                    let res_str = res.to_canonical_string();
                    state.expression = format!("{lhs_str} {} {rhs_str} =", op.symbol());
                    state.push_step(
                        StepKind::Result,
                        format!("{lhs_str} {} {rhs_str} = {res_str}", op.symbol()),
                    );
                    state.set_entry_from_dec(res);
                    state.awaiting_operand = true;
                    state.just_evaluated = true;
                }
                Err(e) => state.set_error(e),
            }
            return Ok(state);
        }

        // Standalone `=`
        let cur_str = cur.to_canonical_string();
        state.expression = format!("{cur_str} =");
        state.set_entry_from_dec(cur);
        state.awaiting_operand = true;
        state.just_evaluated = true;
        return Ok(state);
    }

    // Memory keys: MC, MR, M+, M-, MS
    match key {
        StandardKey::Mc => {
            state.memory.clear_all();
        }
        StandardKey::Mr => {
            if let Ok(val) = state.memory.recall(None) {
                if state.just_evaluated {
                    state.expression.clear();
                    state.just_evaluated = false;
                }
                state.set_entry_from_dec(val);
                state.awaiting_operand = false;
                state.is_typing = false;
            }
        }
        StandardKey::Ms => {
            if let Ok(val) = state.current_dec() {
                let _ = state.memory.store(val, None, None);
                state.awaiting_operand = true;
                state.is_typing = false;
            }
        }
        StandardKey::MPlus => {
            if let Ok(val) = state.current_dec() {
                if let Err(e) = state.memory.add_to(val, None) {
                    state.set_error(e);
                } else {
                    state.awaiting_operand = true;
                    state.is_typing = false;
                }
            }
        }
        StandardKey::MMinus => {
            if let Ok(val) = state.current_dec() {
                if let Err(e) = state.memory.sub_from(val, None) {
                    state.set_error(e);
                } else {
                    state.awaiting_operand = true;
                    state.is_typing = false;
                }
            }
        }
        _ => {}
    }

    Ok(state)
}

/// Apply a sequence of [`StandardKey`] presses in order (bounded to prevent DoS).
pub fn standard_eval(
    initial: Option<StandardState>,
    keys: &[StandardKey],
) -> Result<StandardState, CalcError> {
    const MAX_KEYS: usize = 512;
    if keys.len() > MAX_KEYS {
        return Err(CalcError::new(
            "too_many_keys",
            Some("keys".to_string()),
            format!("Key sequence exceeds maximum of {MAX_KEYS} keys."),
            None,
        ));
    }
    let mut state = initial.unwrap_or_default();
    for k in keys {
        state = standard_press(state, k)?;
    }
    Ok(state)
}
