//! Programmer calculator state machine (`QWORD`, `DWORD`, `WORD`, `BYTE`).
//!
//! Invariants:
//! - `#![forbid(unsafe_code)]`
//! - Zero panicking calls in non-test code
//! - Exact masked two's-complement integer arithmetic across 64/32/16/8-bit widths
//! - Non-wrapping shifts (`LSH`, arithmetic/logical `RSH`), circular rotates (`ROL`, `ROR`),
//!   and explicit 1-bit carry rotates (`RoL_C`, `RoR_C`)
//! - Lossless string serialization for all 64-bit integer state (never loses > 2^53 bits in JS)
#![forbid(unsafe_code)]

use calc_num::group_decimal_str;
use serde::{Deserialize, Serialize};

use crate::{CalcError, StepKind, TraceStep};

/// Maximum keys accepted in a single `prog.eval` batch.
pub const MAX_PROG_KEYS: usize = 512;

/// Word width for Programmer mode masked two's-complement arithmetic.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum WordWidth {
    #[default]
    Qword,
    Dword,
    Word,
    Byte,
}

impl WordWidth {
    pub const fn bits(self) -> u32 {
        match self {
            WordWidth::Qword => 64,
            WordWidth::Dword => 32,
            WordWidth::Word => 16,
            WordWidth::Byte => 8,
        }
    }

    pub const fn mask(self) -> u64 {
        match self {
            WordWidth::Qword => u64::MAX,
            WordWidth::Dword => 0xFFFF_FFFF,
            WordWidth::Word => 0xFFFF,
            WordWidth::Byte => 0xFF,
        }
    }

    pub const fn label(self) -> &'static str {
        match self {
            WordWidth::Qword => "QWORD (64-bit)",
            WordWidth::Dword => "DWORD (32-bit)",
            WordWidth::Word => "WORD (16-bit)",
            WordWidth::Byte => "BYTE (8-bit)",
        }
    }

    pub const fn truncate(self, v: u64) -> u64 {
        v & self.mask()
    }

    pub const fn to_signed(self, v: u64) -> i64 {
        let masked = v & self.mask();
        let shift = 64 - self.bits();
        ((masked << shift) as i64) >> shift
    }

    pub const fn from_signed(self, s: i64) -> u64 {
        (s as u64) & self.mask()
    }

    pub const fn min_signed(self) -> i64 {
        match self {
            WordWidth::Qword => i64::MIN,
            WordWidth::Dword => i32::MIN as i64,
            WordWidth::Word => i16::MIN as i64,
            WordWidth::Byte => i8::MIN as i64,
        }
    }

    pub const fn max_signed(self) -> i64 {
        match self {
            WordWidth::Qword => i64::MAX,
            WordWidth::Dword => i32::MAX as i64,
            WordWidth::Word => i16::MAX as i64,
            WordWidth::Byte => i8::MAX as i64,
        }
    }
}

/// Active input radix for Programmer mode.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Radix {
    Hex,
    #[default]
    Dec,
    Oct,
    Bin,
}

impl Radix {
    pub const fn base(self) -> u32 {
        match self {
            Radix::Hex => 16,
            Radix::Dec => 10,
            Radix::Oct => 8,
            Radix::Bin => 2,
        }
    }

    pub const fn prefix(self) -> &'static str {
        match self {
            Radix::Hex => "0x",
            Radix::Dec => "",
            Radix::Oct => "0o",
            Radix::Bin => "0b",
        }
    }

    pub const fn label(self) -> &'static str {
        match self {
            Radix::Hex => "HEX",
            Radix::Dec => "DEC",
            Radix::Oct => "OCT",
            Radix::Bin => "BIN",
        }
    }
}

/// Right-shift mode for `RSH`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ShiftMode {
    /// Sign-extending arithmetic right shift (default).
    #[default]
    Arithmetic,
    /// Zero-filling logical right shift.
    Logical,
}

/// Binary operator for Programmer calculator immediate execution.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ProgOp {
    Add,
    Sub,
    Mul,
    Div,
    Mod,
    And,
    Or,
    Xor,
    Xnor,
    Nand,
    Nor,
    Lsh,
    Rsh,
    RshLogical,
    RolBy,
    RorBy,
    RolCBy,
    RorCBy,
}

impl ProgOp {
    pub const fn symbol(self) -> &'static str {
        match self {
            ProgOp::Add => "+",
            ProgOp::Sub => "−",
            ProgOp::Mul => "×",
            ProgOp::Div => "÷",
            ProgOp::Mod => "mod",
            ProgOp::And => "AND",
            ProgOp::Or => "OR",
            ProgOp::Xor => "XOR",
            ProgOp::Xnor => "XNOR",
            ProgOp::Nand => "NAND",
            ProgOp::Nor => "NOR",
            ProgOp::Lsh => "LSH",
            ProgOp::Rsh => "RSH",
            ProgOp::RshLogical => "RSH(L)",
            ProgOp::RolBy => "ROL",
            ProgOp::RorBy => "ROR",
            ProgOp::RolCBy => "RoL C",
            ProgOp::RorCBy => "RoR C",
        }
    }
}

/// Input event for the Programmer calculator reducer.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ProgKey {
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
    #[serde(rename = "a")]
    Da,
    #[serde(rename = "b")]
    Db,
    #[serde(rename = "c")]
    Dc,
    #[serde(rename = "d")]
    Dd,
    #[serde(rename = "e")]
    De,
    #[serde(rename = "f")]
    Df,
    Add,
    Sub,
    Mul,
    Div,
    Mod,
    And,
    Or,
    Xor,
    Xnor,
    Nand,
    Nor,
    Not,
    Lsh,
    Rsh,
    RshLogical,
    Rol,
    Ror,
    RolC,
    RorC,
    RolBy,
    RorBy,
    RolCBy,
    RorCBy,
    Negate,
    Equals,
    ClearEntry,
    Clear,
    Backspace,
    ToggleCarry,
    SetWidth {
        width: WordWidth,
    },
    SetRadix {
        radix: Radix,
    },
    SetShiftMode {
        mode: ShiftMode,
    },
    ToggleBit {
        index: u8,
    },
    SetValue {
        value: String,
        radix: Option<Radix>,
    },
}

impl ProgKey {
    fn hex_digit(&self) -> Option<u8> {
        match self {
            ProgKey::D0 => Some(0),
            ProgKey::D1 => Some(1),
            ProgKey::D2 => Some(2),
            ProgKey::D3 => Some(3),
            ProgKey::D4 => Some(4),
            ProgKey::D5 => Some(5),
            ProgKey::D6 => Some(6),
            ProgKey::D7 => Some(7),
            ProgKey::D8 => Some(8),
            ProgKey::D9 => Some(9),
            ProgKey::Da => Some(10),
            ProgKey::Db => Some(11),
            ProgKey::Dc => Some(12),
            ProgKey::Dd => Some(13),
            ProgKey::De => Some(14),
            ProgKey::Df => Some(15),
            _ => None,
        }
    }

    fn binary_op(&self) -> Option<ProgOp> {
        match self {
            ProgKey::Add => Some(ProgOp::Add),
            ProgKey::Sub => Some(ProgOp::Sub),
            ProgKey::Mul => Some(ProgOp::Mul),
            ProgKey::Div => Some(ProgOp::Div),
            ProgKey::Mod => Some(ProgOp::Mod),
            ProgKey::And => Some(ProgOp::And),
            ProgKey::Or => Some(ProgOp::Or),
            ProgKey::Xor => Some(ProgOp::Xor),
            ProgKey::Xnor => Some(ProgOp::Xnor),
            ProgKey::Nand => Some(ProgOp::Nand),
            ProgKey::Nor => Some(ProgOp::Nor),
            ProgKey::Lsh => Some(ProgOp::Lsh),
            ProgKey::Rsh => Some(ProgOp::Rsh),
            ProgKey::RshLogical => Some(ProgOp::RshLogical),
            ProgKey::RolBy => Some(ProgOp::RolBy),
            ProgKey::RorBy => Some(ProgOp::RorBy),
            ProgKey::RolCBy => Some(ProgOp::RolCBy),
            ProgKey::RorCBy => Some(ProgOp::RorCBy),
            _ => None,
        }
    }
}

/// Simultaneous exact formatted readouts across all four bases.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProgReadouts {
    pub hex: String,
    pub hex_raw: String,
    pub dec_signed: String,
    pub dec_signed_grouped: String,
    pub dec_unsigned: String,
    pub dec_unsigned_grouped: String,
    pub oct: String,
    pub oct_raw: String,
    pub bin: String,
    pub bin_raw: String,
}

impl Default for ProgReadouts {
    fn default() -> Self {
        format_readouts(0, WordWidth::Qword)
    }
}

/// Complete serializable state of the Programmer calculator.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProgState {
    /// Active word width (`qword`, `dword`, `word`, `byte`).
    #[serde(default)]
    pub width: WordWidth,
    /// Active input radix (`hex`, `dec`, `oct`, `bin`).
    #[serde(default)]
    pub radix: Radix,
    /// Right-shift mode (`arithmetic` or `logical`).
    #[serde(default)]
    pub shift_mode: ShiftMode,
    /// Explicit 1-bit carry flag used by `RoL_C` and `RoR_C`.
    #[serde(default)]
    pub carry: bool,
    /// Lossless current raw masked value encoded as uppercase hex string (`0`..`FFFFFFFFFFFFFFFF`).
    #[serde(default = "default_zero_str")]
    pub raw_hex: String,
    /// Display string in the active radix (grouped for readability).
    #[serde(default = "default_zero_str")]
    pub display: String,
    /// Live expression tape line.
    #[serde(default)]
    pub expression: String,
    /// Simultaneous exact readouts in HEX / DEC (signed & unsigned) / OCT / BIN.
    #[serde(default)]
    pub readouts: ProgReadouts,
    /// 64-element bit array (`bits[0]` = LSB, `bits[63]` = MSB; masked to active width).
    #[serde(default = "default_zero_bits")]
    pub bits: Vec<u8>,
    /// Pending left-hand accumulator (uppercase hex string).
    #[serde(default)]
    pub accumulator_hex: Option<String>,
    /// Active pending binary operator.
    #[serde(default)]
    pub pending_op: Option<ProgOp>,
    /// Last operator used by `=`, enabling repeat `=`.
    #[serde(default)]
    pub last_op: Option<ProgOp>,
    /// Last right-hand operand used by `=` (uppercase hex string).
    #[serde(default)]
    pub last_rhs_hex: Option<String>,
    /// True after pressing an operator when the next digit starts a fresh operand.
    #[serde(default)]
    pub awaiting_operand: bool,
    /// True immediately after pressing `=`.
    #[serde(default)]
    pub just_evaluated: bool,
    /// Structured trace steps for the `LIVE FORMULA` console.
    #[serde(default)]
    pub steps: Vec<TraceStep>,
    /// Non-fatal calculation error (e.g. divide by zero, `INT_MIN / -1`).
    #[serde(default)]
    pub error: Option<CalcError>,
}

fn default_zero_str() -> String {
    "0".to_string()
}

fn default_zero_bits() -> Vec<u8> {
    vec![0u8; 64]
}

impl Default for ProgState {
    fn default() -> Self {
        let mut s = Self {
            width: WordWidth::Qword,
            radix: Radix::Dec,
            shift_mode: ShiftMode::Arithmetic,
            carry: false,
            raw_hex: "0".to_string(),
            display: "0".to_string(),
            expression: String::new(),
            readouts: format_readouts(0, WordWidth::Qword),
            bits: default_zero_bits(),
            accumulator_hex: None,
            pending_op: None,
            last_op: None,
            last_rhs_hex: None,
            awaiting_operand: false,
            just_evaluated: false,
            steps: Vec::new(),
            error: None,
        };
        s.sync_from_raw(0);
        s
    }
}

fn group_from_right(s: &str, group_size: usize, sep: char) -> String {
    if s.len() <= group_size || group_size == 0 {
        return s.to_string();
    }
    let bytes = s.as_bytes();
    let mut out = String::with_capacity(s.len() + s.len() / group_size);
    let rem = bytes.len() % group_size;
    let mut i = 0usize;
    if rem > 0 {
        for &b in &bytes[..rem] {
            out.push(b as char);
        }
        i = rem;
    }
    while i < bytes.len() {
        if !out.is_empty() {
            out.push(sep);
        }
        for &b in &bytes[i..i + group_size] {
            out.push(b as char);
        }
        i += group_size;
    }
    out
}

/// Format all four simultaneous exact readouts for a masked value at `width`.
pub fn format_readouts(raw: u64, width: WordWidth) -> ProgReadouts {
    let v = width.truncate(raw);
    let hex_raw = format!("{v:X}");
    let hex = group_from_right(&hex_raw, 4, ' ');
    let signed = width.to_signed(v);
    let dec_signed = signed.to_string();
    let dec_signed_grouped = group_decimal_str(&dec_signed, ',');
    let dec_unsigned = v.to_string();
    let dec_unsigned_grouped = group_decimal_str(&dec_unsigned, ',');
    let oct_raw = format!("{v:o}");
    let oct = group_from_right(&oct_raw, 3, ' ');
    let bin_raw = format!("{v:b}");
    let padded_len = if bin_raw.len() % 4 == 0 {
        bin_raw.len()
    } else {
        bin_raw.len() + (4 - (bin_raw.len() % 4))
    };
    let mut bin_padded = String::with_capacity(padded_len);
    for _ in 0..(padded_len.saturating_sub(bin_raw.len())) {
        bin_padded.push('0');
    }
    bin_padded.push_str(&bin_raw);
    let bin = group_from_right(&bin_padded, 4, ' ');

    ProgReadouts {
        hex,
        hex_raw,
        dec_signed,
        dec_signed_grouped,
        dec_unsigned,
        dec_unsigned_grouped,
        oct,
        oct_raw,
        bin,
        bin_raw,
    }
}

fn format_in_radix(raw: u64, width: WordWidth, radix: Radix) -> String {
    let r = format_readouts(raw, width);
    match radix {
        Radix::Hex => r.hex,
        Radix::Dec => r.dec_signed_grouped,
        Radix::Oct => r.oct,
        Radix::Bin => r.bin,
    }
}

fn format_prefixed(raw: u64, width: WordWidth, radix: Radix) -> String {
    let r = format_readouts(raw, width);
    match radix {
        Radix::Hex => format!("0x{}", r.hex_raw),
        Radix::Dec => r.dec_signed,
        Radix::Oct => format!("0o{}", r.oct_raw),
        Radix::Bin => format!("0b{}", r.bin_raw),
    }
}

fn bits_array(raw: u64, width: WordWidth) -> Vec<u8> {
    let v = width.truncate(raw);
    let mut out = Vec::with_capacity(64);
    for i in 0..64u32 {
        out.push(((v >> i) & 1) as u8);
    }
    out
}

fn parse_raw_hex(hex_str: &str, width: WordWidth) -> Result<u64, CalcError> {
    let clean = hex_str.trim();
    if clean.is_empty() {
        return Ok(0);
    }
    u64::from_str_radix(clean, 16)
        .map(|v| width.truncate(v))
        .map_err(|_| CalcError::new("invalid_number", None, "Invalid hex state value.", None))
}

fn parse_value_str(
    raw_str: &str,
    radix: Radix,
    width: WordWidth,
    checked_signed: bool,
) -> Result<u64, CalcError> {
    let trimmed = raw_str.trim();
    if trimmed.is_empty() {
        return Err(CalcError::new(
            "invalid_number",
            Some("value".to_string()),
            "Value cannot be empty.",
            None,
        ));
    }
    let clean: String = trimmed
        .chars()
        .filter(|&c| c != '_' && c != ' ' && c != ',')
        .collect();
    if clean.is_empty() {
        return Err(CalcError::new(
            "invalid_number",
            Some("value".to_string()),
            "Value cannot be empty.",
            None,
        ));
    }
    match radix {
        Radix::Dec => {
            if let Ok(signed) = clean.parse::<i128>() {
                if signed >= (width.min_signed() as i128) && signed <= (width.max_signed() as i128)
                {
                    return Ok(width.from_signed(signed as i64));
                }
                if !checked_signed && signed >= 0 && signed <= (width.mask() as i128) {
                    return Ok(width.truncate(signed as u64));
                }
                return Err(CalcError::new(
                    "overflow",
                    Some("value".to_string()),
                    format!("Value exceeds {} range.", width.label()),
                    None,
                ));
            }
            Err(CalcError::new(
                "invalid_number",
                Some("value".to_string()),
                "Invalid decimal integer.",
                None,
            ))
        }
        Radix::Hex | Radix::Oct | Radix::Bin => {
            let body = clean
                .strip_prefix("0x")
                .or_else(|| clean.strip_prefix("0X"))
                .or_else(|| clean.strip_prefix("0o"))
                .or_else(|| clean.strip_prefix("0O"))
                .or_else(|| clean.strip_prefix("0b"))
                .or_else(|| clean.strip_prefix("0B"))
                .unwrap_or(&clean);
            let parsed = u128::from_str_radix(body, radix.base()).map_err(|_| {
                CalcError::new(
                    "invalid_number",
                    Some("value".to_string()),
                    format!("Invalid {} integer.", radix.label()),
                    None,
                )
            })?;
            if parsed > (width.mask() as u128) {
                return Err(CalcError::new(
                    "overflow",
                    Some("value".to_string()),
                    format!("Value exceeds {} range.", width.label()),
                    None,
                ));
            }
            Ok(width.truncate(parsed as u64))
        }
    }
}

/// Rotate `val` left by 1 bit within `width` (no carry).
pub const fn rol1(val: u64, width: WordWidth) -> u64 {
    let w = width.bits();
    let v = width.truncate(val);
    let msb = (v >> (w - 1)) & 1;
    ((v << 1) | msb) & width.mask()
}

/// Rotate `val` right by 1 bit within `width` (no carry).
pub const fn ror1(val: u64, width: WordWidth) -> u64 {
    let w = width.bits();
    let v = width.truncate(val);
    let lsb = v & 1;
    ((v >> 1) | (lsb << (w - 1))) & width.mask()
}

/// Rotate `val` left by 1 bit through explicit 1-bit `carry` flag.
pub const fn rol_carry1(val: u64, carry: bool, width: WordWidth) -> (u64, bool) {
    let w = width.bits();
    let v = width.truncate(val);
    let next_carry = ((v >> (w - 1)) & 1) != 0;
    let c_in = if carry { 1u64 } else { 0u64 };
    let next_val = ((v << 1) | c_in) & width.mask();
    (next_val, next_carry)
}

/// Rotate `val` right by 1 bit through explicit 1-bit `carry` flag.
pub const fn ror_carry1(val: u64, carry: bool, width: WordWidth) -> (u64, bool) {
    let w = width.bits();
    let v = width.truncate(val);
    let next_carry = (v & 1) != 0;
    let c_in = if carry { 1u64 << (w - 1) } else { 0u64 };
    let next_val = ((v >> 1) | c_in) & width.mask();
    (next_val, next_carry)
}

/// Evaluate a binary Programmer operation at `width` (with optional carry update).
pub fn apply_binary_op(
    op: ProgOp,
    lhs_raw: u64,
    rhs_raw: u64,
    width: WordWidth,
    shift_mode: ShiftMode,
    carry: bool,
) -> Result<(u64, bool), CalcError> {
    let mask = width.mask();
    let bits = width.bits();
    let a = width.truncate(lhs_raw);
    let b = width.truncate(rhs_raw);

    let out = match op {
        ProgOp::Add => (a.wrapping_add(b) & mask, carry),
        ProgOp::Sub => (a.wrapping_sub(b) & mask, carry),
        ProgOp::Mul => (a.wrapping_mul(b) & mask, carry),
        ProgOp::Div => {
            let sa = width.to_signed(a);
            let sb = width.to_signed(b);
            if sb == 0 {
                return Err(CalcError::new(
                    "divide_by_zero",
                    None,
                    "Cannot divide by zero.",
                    None,
                ));
            }
            if sa == width.min_signed() && sb == -1 {
                return Err(CalcError::new(
                    "overflow",
                    None,
                    format!("Signed {} division overflow (INT_MIN ÷ −1).", width.label()),
                    None,
                ));
            }
            let Some(q) = sa.checked_div(sb) else {
                return Err(CalcError::new(
                    "overflow",
                    None,
                    "Signed integer division overflow.",
                    None,
                ));
            };
            (width.from_signed(q), carry)
        }
        ProgOp::Mod => {
            let sa = width.to_signed(a);
            let sb = width.to_signed(b);
            if sb == 0 {
                return Err(CalcError::new(
                    "divide_by_zero",
                    None,
                    "Cannot compute remainder modulo zero.",
                    None,
                ));
            }
            let r = if sa == width.min_signed() && sb == -1 {
                0
            } else {
                sa.checked_rem(sb).unwrap_or(0)
            };
            (width.from_signed(r), carry)
        }
        ProgOp::And => ((a & b) & mask, carry),
        ProgOp::Or => ((a | b) & mask, carry),
        ProgOp::Xor => ((a ^ b) & mask, carry),
        ProgOp::Xnor => (!(a ^ b) & mask, carry),
        ProgOp::Nand => ((!(a & b)) & mask, carry),
        ProgOp::Nor => ((!(a | b)) & mask, carry),
        ProgOp::Lsh => {
            // Non-wrapping logical left shift: count >= width yields 0.
            let val = if b >= (bits as u64) {
                0
            } else {
                (a << (b as u32)) & mask
            };
            (val, carry)
        }
        ProgOp::Rsh => {
            let val = match shift_mode {
                ShiftMode::Arithmetic => {
                    let sa = width.to_signed(a);
                    if b >= (bits as u64) {
                        if sa < 0 {
                            mask
                        } else {
                            0
                        }
                    } else {
                        width.from_signed(sa >> (b as u32))
                    }
                }
                ShiftMode::Logical => {
                    if b >= (bits as u64) {
                        0
                    } else {
                        a >> (b as u32)
                    }
                }
            };
            (val, carry)
        }
        ProgOp::RshLogical => {
            let val = if b >= (bits as u64) {
                0
            } else {
                a >> (b as u32)
            };
            (val, carry)
        }
        ProgOp::RolBy => {
            let r = (b % (bits as u64)) as u32;
            let val = if r == 0 {
                a
            } else {
                ((a << r) | (a >> (bits - r))) & mask
            };
            (val, carry)
        }
        ProgOp::RorBy => {
            let r = (b % (bits as u64)) as u32;
            let val = if r == 0 {
                a
            } else {
                ((a >> r) | (a << (bits - r))) & mask
            };
            (val, carry)
        }
        ProgOp::RolCBy => {
            let cycle = (bits as u64) + 1;
            let steps = (b % cycle) as u32;
            let mut cur_v = a;
            let mut cur_c = carry;
            for _ in 0..steps {
                let (nv, nc) = rol_carry1(cur_v, cur_c, width);
                cur_v = nv;
                cur_c = nc;
            }
            (cur_v, cur_c)
        }
        ProgOp::RorCBy => {
            let cycle = (bits as u64) + 1;
            let steps = (b % cycle) as u32;
            let mut cur_v = a;
            let mut cur_c = carry;
            for _ in 0..steps {
                let (nv, nc) = ror_carry1(cur_v, cur_c, width);
                cur_v = nv;
                cur_c = nc;
            }
            (cur_v, cur_c)
        }
    };
    Ok(out)
}

impl ProgState {
    fn sync_from_raw(&mut self, raw: u64) {
        let masked = self.width.truncate(raw);
        self.raw_hex = format!("{masked:X}");
        self.readouts = format_readouts(masked, self.width);
        self.display = format_in_radix(masked, self.width, self.radix);
        self.bits = bits_array(masked, self.width);
    }

    fn set_error(&mut self, err: CalcError) {
        self.display = "Error".to_string();
        self.steps = vec![TraceStep {
            kind: StepKind::Note,
            text: err.message.clone(),
        }];
        self.error = Some(err);
        self.accumulator_hex = None;
        self.pending_op = None;
        self.awaiting_operand = true;
        self.just_evaluated = false;
    }

    fn reset_all(&mut self) {
        self.carry = false;
        self.expression.clear();
        self.accumulator_hex = None;
        self.pending_op = None;
        self.last_op = None;
        self.last_rhs_hex = None;
        self.awaiting_operand = false;
        self.just_evaluated = false;
        self.steps.clear();
        self.error = None;
        self.sync_from_raw(0);
    }

    fn current_raw(&self) -> Result<u64, CalcError> {
        parse_raw_hex(&self.raw_hex, self.width)
    }

    fn push_digit(&mut self, digit: u8, checked_signed: bool) -> Result<(), CalcError> {
        if (digit as u32) >= self.radix.base() {
            if checked_signed {
                return Err(CalcError::new(
                    "invalid_number",
                    None,
                    "Digit outside the chosen base.",
                    None,
                ));
            }
            // The Programmer keypad ignores disabled keys.
            return Ok(());
        }
        if self.error.is_some() {
            self.reset_all();
        }
        let cur = if self.just_evaluated {
            self.expression.clear();
            self.last_op = None;
            self.last_rhs_hex = None;
            self.just_evaluated = false;
            self.awaiting_operand = false;
            0u64
        } else if self.awaiting_operand {
            self.awaiting_operand = false;
            0u64
        } else {
            self.current_raw()?
        };

        let next_opt: Option<u64> = match self.radix {
            Radix::Dec => {
                let signed = self.width.to_signed(cur) as i128;
                let next_i128 = if signed < 0 {
                    signed * 10 - (digit as i128)
                } else {
                    signed * 10 + (digit as i128)
                };
                if next_i128 >= (self.width.min_signed() as i128)
                    && next_i128 <= (self.width.max_signed() as i128)
                {
                    Some(self.width.from_signed(next_i128 as i64))
                } else {
                    None
                }
            }
            Radix::Hex | Radix::Oct | Radix::Bin => {
                let base = self.radix.base() as u128;
                let next_u128 = (cur as u128) * base + (digit as u128);
                if next_u128 <= (self.width.mask() as u128) {
                    Some(self.width.truncate(next_u128 as u64))
                } else {
                    None
                }
            }
        };

        if let Some(next_raw) = next_opt {
            self.sync_from_raw(next_raw);
        } else if checked_signed {
            return Err(signed_overflow(self.width));
        }
        Ok(())
    }

    fn handle_backspace(&mut self) -> Result<(), CalcError> {
        if self.error.is_some() {
            self.reset_all();
            return Ok(());
        }
        if self.awaiting_operand || self.just_evaluated {
            return Ok(());
        }
        let cur = self.current_raw()?;
        let next = match self.radix {
            Radix::Dec => {
                let signed = self.width.to_signed(cur);
                self.width.from_signed(signed / 10)
            }
            Radix::Hex => cur >> 4,
            Radix::Oct => cur >> 3,
            Radix::Bin => cur >> 1,
        };
        self.sync_from_raw(next);
        Ok(())
    }

    // Programmer intentionally wraps words. The handheld's signed Base-N
    // calculations must instead stop at the first out-of-range operation.
    fn binary(
        &self,
        op: ProgOp,
        a: u64,
        b: u64,
        checked_signed: bool,
    ) -> Result<(u64, bool), CalcError> {
        if checked_signed {
            // Signed 64-bit operands always fit an i128 sum, difference and product.
            let x = i128::from(self.width.to_signed(a));
            let y = i128::from(self.width.to_signed(b));
            let exact = match op {
                ProgOp::Add => x + y,
                ProgOp::Sub => x - y,
                ProgOp::Mul => x * y,
                _ => return apply_binary_op(op, a, b, self.width, self.shift_mode, self.carry),
            };
            if exact < i128::from(self.width.min_signed())
                || exact > i128::from(self.width.max_signed())
            {
                return Err(signed_overflow(self.width));
            }
        }
        apply_binary_op(op, a, b, self.width, self.shift_mode, self.carry)
    }

    fn handle_binary(&mut self, op: ProgOp, checked_signed: bool) -> Result<(), CalcError> {
        if self.error.is_some() {
            self.reset_all();
        }
        let cur = self.current_raw()?;
        if let (Some(acc_hex), Some(prev_op)) = (self.accumulator_hex.clone(), self.pending_op) {
            if !self.awaiting_operand {
                let acc = parse_raw_hex(&acc_hex, self.width)?;
                match self.binary(prev_op, acc, cur, checked_signed) {
                    Ok((res, next_carry)) => {
                        self.carry = next_carry;
                        let lhs_fmt = format_prefixed(acc, self.width, self.radix);
                        let rhs_fmt = format_prefixed(cur, self.width, self.radix);
                        let res_fmt = format_prefixed(res, self.width, self.radix);
                        self.sync_from_raw(res);
                        self.accumulator_hex = Some(format!("{res:X}"));
                        self.pending_op = Some(op);
                        self.expression = format!("{res_fmt} {}", op.symbol());
                        self.steps = vec![
                            TraceStep {
                                kind: StepKind::Input,
                                text: format!("{} · {}", self.width.label(), self.radix.label()),
                            },
                            TraceStep {
                                kind: StepKind::Step,
                                text: format!(
                                    "{lhs_fmt} {} {rhs_fmt} = {res_fmt}",
                                    prev_op.symbol()
                                ),
                            },
                            TraceStep {
                                kind: StepKind::Result,
                                text: format!(
                                    "HEX {} · DEC {} · CF={}",
                                    self.readouts.hex,
                                    self.readouts.dec_signed,
                                    if self.carry { 1 } else { 0 }
                                ),
                            },
                        ];
                        self.awaiting_operand = true;
                        self.just_evaluated = false;
                        return Ok(());
                    }
                    Err(e) => {
                        self.set_error(e);
                        return Ok(());
                    }
                }
            }
            // User changed pending operator before entering next operand
            let acc = parse_raw_hex(&acc_hex, self.width)?;
            self.pending_op = Some(op);
            self.expression = format!(
                "{} {}",
                format_prefixed(acc, self.width, self.radix),
                op.symbol()
            );
            return Ok(());
        }

        self.accumulator_hex = Some(format!("{cur:X}"));
        self.pending_op = Some(op);
        self.expression = format!(
            "{} {}",
            format_prefixed(cur, self.width, self.radix),
            op.symbol()
        );
        self.awaiting_operand = true;
        self.just_evaluated = false;
        Ok(())
    }

    fn handle_equals(&mut self, checked_signed: bool) -> Result<(), CalcError> {
        if self.error.is_some() {
            self.reset_all();
            return Ok(());
        }
        let cur = self.current_raw()?;
        let (lhs, op, rhs) =
            if let (Some(acc_hex), Some(op)) = (self.accumulator_hex.clone(), self.pending_op) {
                let acc = parse_raw_hex(&acc_hex, self.width)?;
                (acc, op, cur)
            } else if let (Some(op), Some(rhs_hex)) = (self.last_op, self.last_rhs_hex.clone()) {
                let rhs = parse_raw_hex(&rhs_hex, self.width)?;
                (cur, op, rhs)
            } else {
                let cur_fmt = format_prefixed(cur, self.width, self.radix);
                self.expression = format!("{cur_fmt} =");
                self.steps = vec![
                    TraceStep {
                        kind: StepKind::Input,
                        text: format!("{} · {}", self.width.label(), self.radix.label()),
                    },
                    TraceStep {
                        kind: StepKind::Result,
                        text: format!(
                            "HEX {} · DEC {} · OCT {} · BIN {}",
                            self.readouts.hex,
                            self.readouts.dec_signed,
                            self.readouts.oct,
                            self.readouts.bin
                        ),
                    },
                ];
                self.just_evaluated = true;
                self.awaiting_operand = true;
                return Ok(());
            };

        match self.binary(op, lhs, rhs, checked_signed) {
            Ok((res, next_carry)) => {
                let prev_carry = self.carry;
                self.carry = next_carry;
                let lhs_fmt = format_prefixed(lhs, self.width, self.radix);
                let rhs_fmt = format_prefixed(rhs, self.width, self.radix);
                let res_fmt = format_prefixed(res, self.width, self.radix);
                self.sync_from_raw(res);
                self.expression = format!("{lhs_fmt} {} {rhs_fmt} =", op.symbol());
                let mut steps = vec![
                    TraceStep {
                        kind: StepKind::Input,
                        text: format!(
                            "{} · {} · mask 0x{:X}",
                            self.width.label(),
                            self.radix.label(),
                            self.width.mask()
                        ),
                    },
                    TraceStep {
                        kind: StepKind::Step,
                        text: format!("{lhs_fmt} {} {rhs_fmt} = {res_fmt}", op.symbol()),
                    },
                ];
                if matches!(op, ProgOp::RolCBy | ProgOp::RorCBy) {
                    steps.push(TraceStep {
                        kind: StepKind::Note,
                        text: format!(
                            "Carry flag: CF {} → {}",
                            if prev_carry { 1 } else { 0 },
                            if self.carry { 1 } else { 0 }
                        ),
                    });
                }
                steps.push(TraceStep {
                    kind: StepKind::Result,
                    text: format!(
                        "HEX {} · DEC {} (unsigned {}) · CF={}",
                        self.readouts.hex,
                        self.readouts.dec_signed,
                        self.readouts.dec_unsigned,
                        if self.carry { 1 } else { 0 }
                    ),
                });
                self.steps = steps;
                self.accumulator_hex = None;
                self.pending_op = None;
                self.last_op = Some(op);
                self.last_rhs_hex = Some(format!("{rhs:X}"));
                self.awaiting_operand = true;
                self.just_evaluated = true;
            }
            Err(e) => self.set_error(e),
        }
        Ok(())
    }

    fn handle_unary(&mut self, label: &str, next_val: u64, next_carry: bool, carry_changed: bool) {
        let cur = self.current_raw().unwrap_or(0);
        let cur_fmt = format_prefixed(cur, self.width, self.radix);
        let prev_carry = self.carry;
        self.carry = next_carry;
        self.sync_from_raw(next_val);
        let res_fmt = format_prefixed(next_val, self.width, self.radix);
        self.expression = format!("{label}({cur_fmt})");
        let mut steps = vec![
            TraceStep {
                kind: StepKind::Input,
                text: format!("{} · {}", self.width.label(), self.radix.label()),
            },
            TraceStep {
                kind: StepKind::Step,
                text: format!("{label}({cur_fmt}) = {res_fmt}"),
            },
        ];
        if carry_changed {
            steps.push(TraceStep {
                kind: StepKind::Note,
                text: format!(
                    "Carry flag: CF {} → {}",
                    if prev_carry { 1 } else { 0 },
                    if self.carry { 1 } else { 0 }
                ),
            });
        }
        steps.push(TraceStep {
            kind: StepKind::Result,
            text: format!(
                "HEX {} · DEC {} · CF={}",
                self.readouts.hex,
                self.readouts.dec_signed,
                if self.carry { 1 } else { 0 }
            ),
        });
        self.steps = steps;
        self.awaiting_operand = false;
        self.just_evaluated = false;
    }
}

/// Apply one key event to `ProgState`.
pub fn prog_press(state: ProgState, key: &ProgKey) -> Result<ProgState, CalcError> {
    press(state, key, false)
}

fn signed_overflow(width: WordWidth) -> CalcError {
    CalcError::new(
        "overflow",
        None,
        format!("Value exceeds the signed {} range.", width.label()),
        None,
    )
}

fn press(
    mut state: ProgState,
    key: &ProgKey,
    checked_signed: bool,
) -> Result<ProgState, CalcError> {
    // Normalize incoming state against width mask on entry so tampered states stay clean.
    if state.error.is_none() {
        let cur = state.current_raw()?;
        state.sync_from_raw(cur);
    }

    if let Some(d) = key.hex_digit() {
        state.push_digit(d, checked_signed)?;
        return Ok(state);
    }
    if let Some(op) = key.binary_op() {
        state.handle_binary(op, checked_signed)?;
        return Ok(state);
    }

    match key {
        ProgKey::Equals => state.handle_equals(checked_signed)?,
        ProgKey::Clear => state.reset_all(),
        ProgKey::ClearEntry => {
            if state.error.is_some() {
                state.reset_all();
            } else {
                state.sync_from_raw(0);
                state.awaiting_operand = false;
                state.just_evaluated = false;
            }
        }
        ProgKey::Backspace => state.handle_backspace()?,
        ProgKey::Not => {
            if state.error.is_some() {
                state.reset_all();
            }
            let cur = state.current_raw()?;
            let res = (!cur) & state.width.mask();
            state.handle_unary("NOT", res, state.carry, false);
        }
        ProgKey::Negate => {
            if state.error.is_some() {
                state.reset_all();
            }
            let cur = state.current_raw()?;
            if checked_signed && state.width.to_signed(cur) == state.width.min_signed() {
                return Err(signed_overflow(state.width));
            }
            let res = 0u64.wrapping_sub(cur) & state.width.mask();
            state.handle_unary("NEG", res, state.carry, false);
        }
        ProgKey::Rol => {
            if state.error.is_some() {
                state.reset_all();
            }
            let cur = state.current_raw()?;
            let res = rol1(cur, state.width);
            state.handle_unary("ROL", res, state.carry, false);
        }
        ProgKey::Ror => {
            if state.error.is_some() {
                state.reset_all();
            }
            let cur = state.current_raw()?;
            let res = ror1(cur, state.width);
            state.handle_unary("ROR", res, state.carry, false);
        }
        ProgKey::RolC => {
            if state.error.is_some() {
                state.reset_all();
            }
            let cur = state.current_raw()?;
            let (res, next_c) = rol_carry1(cur, state.carry, state.width);
            state.handle_unary("RoL C", res, next_c, true);
        }
        ProgKey::RorC => {
            if state.error.is_some() {
                state.reset_all();
            }
            let cur = state.current_raw()?;
            let (res, next_c) = ror_carry1(cur, state.carry, state.width);
            state.handle_unary("RoR C", res, next_c, true);
        }
        ProgKey::ToggleCarry => {
            state.carry = !state.carry;
            state.steps = vec![TraceStep {
                kind: StepKind::Note,
                text: format!(
                    "Carry flag toggled → CF={}",
                    if state.carry { 1 } else { 0 }
                ),
            }];
        }
        ProgKey::SetWidth { width } => {
            let cur = if state.error.is_some() {
                0
            } else {
                state.current_raw()?
            };
            state.error = None;
            state.width = *width;
            let masked = width.truncate(cur);
            if let Some(acc_hex) = state.accumulator_hex.clone() {
                if let Ok(acc) = parse_raw_hex(&acc_hex, *width) {
                    state.accumulator_hex = Some(format!("{acc:X}"));
                }
            }
            state.sync_from_raw(masked);
            state.steps = vec![
                TraceStep {
                    kind: StepKind::Input,
                    text: format!("Word width → {} (mask 0x{:X})", width.label(), width.mask()),
                },
                TraceStep {
                    kind: StepKind::Result,
                    text: format!(
                        "HEX {} · DEC {} (unsigned {})",
                        state.readouts.hex, state.readouts.dec_signed, state.readouts.dec_unsigned
                    ),
                },
            ];
        }
        ProgKey::SetRadix { radix } => {
            let cur = if state.error.is_some() {
                0
            } else {
                state.current_raw()?
            };
            state.radix = *radix;
            if state.error.is_none() {
                state.sync_from_raw(cur);
            }
        }
        ProgKey::SetShiftMode { mode } => {
            state.shift_mode = *mode;
            state.steps = vec![TraceStep {
                kind: StepKind::Note,
                text: match mode {
                    ShiftMode::Arithmetic => "RSH mode → Arithmetic (sign-extending)".to_string(),
                    ShiftMode::Logical => "RSH mode → Logical (zero-fill)".to_string(),
                },
            }];
        }
        ProgKey::ToggleBit { index } => {
            return prog_toggle_bit(state, *index);
        }
        ProgKey::SetValue { value, radix } => {
            let target_radix = radix.unwrap_or(state.radix);
            let parsed = parse_value_str(value, target_radix, state.width, checked_signed)?;
            state.error = None;
            state.sync_from_raw(parsed);
            state.awaiting_operand = false;
            state.just_evaluated = false;
            state.steps = vec![
                TraceStep {
                    kind: StepKind::Input,
                    text: format!(
                        "Set {} ({}) in {}",
                        format_prefixed(parsed, state.width, target_radix),
                        target_radix.label(),
                        state.width.label()
                    ),
                },
                TraceStep {
                    kind: StepKind::Result,
                    text: format!(
                        "HEX {} · DEC {} · OCT {} · BIN {}",
                        state.readouts.hex,
                        state.readouts.dec_signed,
                        state.readouts.oct,
                        state.readouts.bin
                    ),
                },
            ];
        }
        _ => {}
    }

    Ok(state)
}

/// Toggle a single bit `index` (`0..width.bits()`) on the current value.
pub fn prog_toggle_bit(mut state: ProgState, index: u8) -> Result<ProgState, CalcError> {
    if (index as u32) >= state.width.bits() {
        return Err(CalcError::new(
            "domain_error",
            Some("index".to_string()),
            format!(
                "Bit index {index} is out of range for {} (valid: 0..{}).",
                state.width.label(),
                state.width.bits() - 1
            ),
            None,
        ));
    }
    if state.error.is_some() {
        state.reset_all();
    }
    let cur = state.current_raw()?;
    let bit_mask = 1u64 << (index as u32);
    let next = (cur ^ bit_mask) & state.width.mask();
    let new_bit = (next >> (index as u32)) & 1;
    state.sync_from_raw(next);
    state.awaiting_operand = false;
    state.just_evaluated = false;
    state.expression = format!("bit[{index}] → {new_bit}");
    state.steps = vec![
        TraceStep {
            kind: StepKind::Input,
            text: format!(
                "Toggle bit {index} (mask 0x{bit_mask:X}) in {}",
                state.width.label()
            ),
        },
        TraceStep {
            kind: StepKind::Result,
            text: format!(
                "HEX {} · DEC {} (unsigned {}) · BIN {}",
                state.readouts.hex,
                state.readouts.dec_signed,
                state.readouts.dec_unsigned,
                state.readouts.bin
            ),
        },
    ];
    Ok(state)
}

/// Replay a sequence of Programmer keys against an optional initial state.
pub fn prog_eval(initial: Option<ProgState>, keys: &[ProgKey]) -> Result<ProgState, CalcError> {
    eval(initial, keys, false)
}

/// Evaluate signed Base-N input without changing Programmer's wraparound policy.
/// Non-decimal input still describes a two's-complement bit pattern.
pub fn prog_eval_signed(
    initial: Option<ProgState>,
    keys: &[ProgKey],
) -> Result<ProgState, CalcError> {
    eval(initial, keys, true)
}

fn eval(
    initial: Option<ProgState>,
    keys: &[ProgKey],
    checked_signed: bool,
) -> Result<ProgState, CalcError> {
    if keys.len() > MAX_PROG_KEYS {
        return Err(CalcError::new(
            "too_many_keys",
            Some("keys".to_string()),
            format!("Programmer key sequence exceeds maximum of {MAX_PROG_KEYS} keys."),
            None,
        ));
    }
    let mut state = initial.unwrap_or_default();
    for k in keys {
        state = press(state, k, checked_signed)?;
        if checked_signed {
            if let Some(error) = state.error.take() {
                return Err(error);
            }
        }
    }
    Ok(state)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn word_widths_twos_complement_and_safe_int_min_div() {
        use ProgKey::*;
        // BYTE: 127 + 1 = -128 (0x80, unsigned 128)
        let s = prog_eval(
            None,
            &[
                SetWidth {
                    width: WordWidth::Byte,
                },
                D1,
                D2,
                D7,
                Add,
                D1,
                Equals,
            ],
        )
        .unwrap();
        assert_eq!(s.readouts.hex_raw, "80");
        assert_eq!(s.readouts.dec_signed, "-128");
        assert_eq!(s.readouts.dec_unsigned, "128");
        assert_eq!(s.readouts.oct_raw, "200");
        assert_eq!(s.readouts.bin, "1000 0000");

        // BYTE INT_MIN / -1 returns clean overflow error, NEVER panics!
        let s_div = prog_eval(Some(s.clone()), &[Div, D1, Negate, Equals]).unwrap();
        assert_eq!(s_div.error.as_ref().unwrap().code, "overflow");

        // QWORD INT_MIN / -1 returns clean overflow error, NEVER panics!
        let q_min = prog_eval(
            None,
            &[
                SetWidth {
                    width: WordWidth::Qword,
                },
                SetRadix { radix: Radix::Hex },
                SetValue {
                    value: "8000000000000000".to_string(),
                    radix: Some(Radix::Hex),
                },
                Div,
                SetValue {
                    value: "FFFFFFFFFFFFFFFF".to_string(),
                    radix: Some(Radix::Hex),
                },
                Equals,
            ],
        )
        .unwrap();
        assert_eq!(q_min.error.as_ref().unwrap().code, "overflow");

        // Divide by zero returns clean error
        let dz = prog_eval(None, &[D9, Div, D0, Equals]).unwrap();
        assert_eq!(dz.error.as_ref().unwrap().code, "divide_by_zero");
    }

    #[test]
    fn non_wrapping_shifts_rotates_carry_and_bit_toggle() {
        use ProgKey::*;
        // Non-wrapping LSH in BYTE: 1 << 8 == 0 (NOT 1!)
        let lsh = prog_eval(
            None,
            &[
                SetWidth {
                    width: WordWidth::Byte,
                },
                D1,
                Lsh,
                D8,
                Equals,
            ],
        )
        .unwrap();
        assert_eq!(lsh.readouts.dec_unsigned, "0");

        // Arithmetic RSH vs Logical RSH on BYTE 0x80 (-128) >> 1
        let rsh_arith = prog_eval(
            None,
            &[
                SetWidth {
                    width: WordWidth::Byte,
                },
                SetValue {
                    value: "80".to_string(),
                    radix: Some(Radix::Hex),
                },
                Rsh,
                D1,
                Equals,
            ],
        )
        .unwrap();
        assert_eq!(rsh_arith.readouts.hex_raw, "C0");
        assert_eq!(rsh_arith.readouts.dec_signed, "-64");

        let rsh_log = prog_eval(
            None,
            &[
                SetWidth {
                    width: WordWidth::Byte,
                },
                SetShiftMode {
                    mode: ShiftMode::Logical,
                },
                SetValue {
                    value: "80".to_string(),
                    radix: Some(Radix::Hex),
                },
                Rsh,
                D1,
                Equals,
            ],
        )
        .unwrap();
        assert_eq!(rsh_log.readouts.hex_raw, "40");

        // RoL_C and RoR_C round-trip with explicit carry flag on BYTE 0x81, CF=0 -> 0x02, CF=1 -> RoL_C -> 0x05, CF=0
        let r1 = prog_eval(
            None,
            &[
                SetWidth {
                    width: WordWidth::Byte,
                },
                SetValue {
                    value: "81".to_string(),
                    radix: Some(Radix::Hex),
                },
                RolC,
            ],
        )
        .unwrap();
        assert_eq!(r1.readouts.hex_raw, "2");
        assert!(r1.carry);

        let r2 = prog_press(r1, &RolC).unwrap();
        assert_eq!(r2.readouts.hex_raw, "5");
        assert!(!r2.carry);

        // Two RoR_C steps restore exact (0x81, CF=0)
        let r3 = prog_eval(Some(r2), &[RorC, RorC]).unwrap();
        assert_eq!(r3.readouts.hex_raw, "81");
        assert!(!r3.carry);

        // Bit toggle within width & out-of-range check
        let b0 = prog_toggle_bit(
            prog_press(
                ProgState::default(),
                &SetWidth {
                    width: WordWidth::Byte,
                },
            )
            .unwrap(),
            7,
        )
        .unwrap();
        assert_eq!(b0.readouts.hex_raw, "80");
        assert_eq!(b0.bits[7], 1);
        let bad = prog_toggle_bit(b0, 8);
        assert_eq!(bad.unwrap_err().code, "domain_error");
    }

    #[test]
    fn xnor_masks_the_complement_at_each_word_width() {
        use ProgKey::*;
        for width in [
            WordWidth::Byte,
            WordWidth::Word,
            WordWidth::Dword,
            WordWidth::Qword,
        ] {
            let lhs = prog_eval(None, &[SetWidth { width }, D1]).unwrap();
            let pending = prog_press(lhs, &Xnor).unwrap();
            assert_eq!(pending.pending_op, Some(ProgOp::Xnor));
            let out = prog_eval(Some(pending), &[D2, Equals]).unwrap();
            assert_eq!(out.readouts.dec_unsigned, (width.mask() & !3).to_string());
        }
    }

    #[test]
    fn bitwise_ops_nand_nor_xor_and_radix_guard() {
        use ProgKey::*;
        // BYTE: 0x0F NAND 0x33 = !(0x03) & 0xFF = 0xFC
        let nand = prog_eval(
            None,
            &[
                SetWidth {
                    width: WordWidth::Byte,
                },
                SetRadix { radix: Radix::Hex },
                Df,
                Nand,
                D3,
                D3,
                Equals,
            ],
        )
        .unwrap();
        assert_eq!(nand.readouts.hex_raw, "FC");

        // BYTE: 0x0F NOR 0xF0 = !(0xFF) & 0xFF = 0x00
        let nor = prog_eval(
            None,
            &[
                SetWidth {
                    width: WordWidth::Byte,
                },
                SetRadix { radix: Radix::Hex },
                Df,
                Nor,
                Df,
                D0,
                Equals,
            ],
        )
        .unwrap();
        assert_eq!(nor.readouts.hex_raw, "0");

        // Radix guard: pressing A-F in DEC or 2-9 in BIN is safely ignored
        let bin = prog_eval(
            None,
            &[SetRadix { radix: Radix::Bin }, D1, D2, D9, Da, D0, D1],
        )
        .unwrap();
        assert_eq!(bin.readouts.bin_raw, "101");
        assert_eq!(bin.readouts.dec_signed, "5");
    }
}
