//! 20-slot calculator memory bank (`MC`, `MR`, `M+`, `M-`, `MS`, list/recall/clear slot).
#![forbid(unsafe_code)]

use calc_num::{Dec, NumError};
use serde::{Deserialize, Serialize};

/// Maximum number of stored memory slots.
pub const MEMORY_SLOTS: usize = 20;

/// Maximum UTF-8 byte length of an optional slot label.
pub const MAX_LABEL_BYTES: usize = 64;

/// Single slot in the calculator memory bank.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MemorySlot {
    /// Canonical 34-digit decimal string value.
    pub value: String,
    /// Human-readable grouped display string.
    #[serde(default)]
    pub display: String,
    /// Optional user label.
    #[serde(default)]
    pub label: Option<String>,
}

impl MemorySlot {
    pub fn from_dec(val: Dec, label: Option<String>) -> Self {
        Self {
            value: val.to_canonical_string(),
            display: val.to_display_string(),
            label: sanitize_label(label),
        }
    }

    pub fn parse_dec(&self) -> Result<Dec, NumError> {
        Dec::parse(&self.value)
    }
}

fn sanitize_label(label: Option<String>) -> Option<String> {
    let raw = label?;
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    if trimmed.len() <= MAX_LABEL_BYTES {
        return Some(trimmed.to_string());
    }
    let mut end = MAX_LABEL_BYTES;
    while end > 0 && !trimmed.is_char_boundary(end) {
        end -= 1;
    }
    Some(trimmed.get(..end).unwrap_or("").to_string())
}

/// Ordered 20-slot calculator memory bank (slot `0` is the most recent / active top slot).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MemoryBank {
    #[serde(default)]
    pub slots: Vec<MemorySlot>,
}

/// Memory bank action for `calc.memory` or keypad reducers.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case", tag = "action")]
pub enum MemoryAction {
    /// Clear all slots (`slot: None`) or a single slot (`slot: Some(i)`).
    Mc {
        #[serde(default)]
        slot: Option<usize>,
    },
    /// Recall top slot (`slot: None`) or a specific slot (`slot: Some(i)`).
    Mr {
        #[serde(default)]
        slot: Option<usize>,
    },
    /// Store `value` into a new top slot (`slot: None`, capped at 20) or overwrite `slot`.
    Ms {
        value: String,
        #[serde(default)]
        slot: Option<usize>,
        #[serde(default)]
        label: Option<String>,
    },
    /// Add `value` to top slot (or `slot`; creates a new slot if bank is empty).
    MPlus {
        value: String,
        #[serde(default)]
        slot: Option<usize>,
    },
    /// Subtract `value` from top slot (or `slot`; creates a new `-value` slot if bank is empty).
    MMinus {
        value: String,
        #[serde(default)]
        slot: Option<usize>,
    },
    /// Return normalized bank state without mutating values.
    List,
}

/// Result of executing a [`MemoryAction`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryResult {
    pub memory: MemoryBank,
    pub recalled: Option<String>,
    pub recalled_display: Option<String>,
    pub active_slot: Option<usize>,
}

impl MemoryBank {
    /// Validate and normalize an incoming bank (enforcing `<= MEMORY_SLOTS` and valid decimals).
    pub fn normalize(&mut self) -> Result<(), (Option<&'static str>, NumError)> {
        if self.slots.len() > MEMORY_SLOTS {
            return Err((
                Some("memory.slots"),
                NumError::Domain(format!("Memory bank cannot exceed {MEMORY_SLOTS} slots.")),
            ));
        }
        for slot in &mut self.slots {
            let d = slot.parse_dec().map_err(|e| (Some("memory.slots"), e))?;
            slot.value = d.to_canonical_string();
            slot.display = d.to_display_string();
            slot.label = sanitize_label(slot.label.take());
        }
        Ok(())
    }

    pub fn is_empty(&self) -> bool {
        self.slots.is_empty()
    }

    pub fn clear_all(&mut self) {
        self.slots.clear();
    }

    pub fn clear_slot(&mut self, idx: usize) -> Result<(), NumError> {
        if idx >= self.slots.len() {
            return Err(NumError::Domain(format!(
                "Memory slot {idx} does not exist."
            )));
        }
        self.slots.remove(idx);
        Ok(())
    }

    pub fn recall(&self, slot: Option<usize>) -> Result<Dec, NumError> {
        match slot {
            None => match self.slots.first() {
                Some(s) => s.parse_dec(),
                None => Ok(Dec::ZERO),
            },
            Some(idx) => match self.slots.get(idx) {
                Some(s) => s.parse_dec(),
                None => Err(NumError::Domain(format!(
                    "Memory slot {idx} does not exist."
                ))),
            },
        }
    }

    pub fn store(
        &mut self,
        val: Dec,
        slot: Option<usize>,
        label: Option<String>,
    ) -> Result<usize, NumError> {
        match slot {
            None => {
                self.slots.insert(0, MemorySlot::from_dec(val, label));
                if self.slots.len() > MEMORY_SLOTS {
                    self.slots.truncate(MEMORY_SLOTS);
                }
                Ok(0)
            }
            Some(idx) => {
                if idx >= MEMORY_SLOTS {
                    return Err(NumError::Domain(format!(
                        "Memory slot index must be < {MEMORY_SLOTS}."
                    )));
                }
                if let Some(existing) = self.slots.get_mut(idx) {
                    let keep_label = label.or_else(|| existing.label.clone());
                    *existing = MemorySlot::from_dec(val, keep_label);
                    Ok(idx)
                } else {
                    Err(NumError::Domain(format!(
                        "Memory slot {idx} does not exist."
                    )))
                }
            }
        }
    }

    pub fn add_to(&mut self, delta: Dec, slot: Option<usize>) -> Result<(usize, Dec), NumError> {
        match slot {
            None => {
                if let Some(first) = self.slots.first_mut() {
                    let next = first.parse_dec()?.add(delta)?;
                    let label = first.label.clone();
                    *first = MemorySlot::from_dec(next, label);
                    Ok((0, next))
                } else {
                    self.slots.push(MemorySlot::from_dec(delta, None));
                    Ok((0, delta))
                }
            }
            Some(idx) => {
                if let Some(target) = self.slots.get_mut(idx) {
                    let next = target.parse_dec()?.add(delta)?;
                    let label = target.label.clone();
                    *target = MemorySlot::from_dec(next, label);
                    Ok((idx, next))
                } else {
                    Err(NumError::Domain(format!(
                        "Memory slot {idx} does not exist."
                    )))
                }
            }
        }
    }

    pub fn sub_from(&mut self, delta: Dec, slot: Option<usize>) -> Result<(usize, Dec), NumError> {
        self.add_to(delta.neg(), slot)
    }

    /// Apply a [`MemoryAction`] cleanly without panicking.
    pub fn apply(
        &mut self,
        action: &MemoryAction,
    ) -> Result<MemoryResult, (Option<&'static str>, NumError)> {
        self.normalize()?;
        match action {
            MemoryAction::Mc { slot } => {
                match slot {
                    None => self.clear_all(),
                    Some(idx) => self.clear_slot(*idx).map_err(|e| (Some("slot"), e))?,
                }
                Ok(MemoryResult {
                    memory: self.clone(),
                    recalled: None,
                    recalled_display: None,
                    active_slot: None,
                })
            }
            MemoryAction::Mr { slot } => {
                let d = self.recall(*slot).map_err(|e| (Some("slot"), e))?;
                let active = if self.slots.is_empty() {
                    None
                } else {
                    Some(slot.unwrap_or(0))
                };
                Ok(MemoryResult {
                    memory: self.clone(),
                    recalled: Some(d.to_canonical_string()),
                    recalled_display: Some(d.to_display_string()),
                    active_slot: active,
                })
            }
            MemoryAction::Ms { value, slot, label } => {
                let d = Dec::parse(value).map_err(|e| (Some("value"), e))?;
                let idx = self
                    .store(d, *slot, label.clone())
                    .map_err(|e| (Some("slot"), e))?;
                Ok(MemoryResult {
                    memory: self.clone(),
                    recalled: Some(d.to_canonical_string()),
                    recalled_display: Some(d.to_display_string()),
                    active_slot: Some(idx),
                })
            }
            MemoryAction::MPlus { value, slot } => {
                let d = Dec::parse(value).map_err(|e| (Some("value"), e))?;
                let (idx, next) = self.add_to(d, *slot).map_err(|e| (Some("slot"), e))?;
                Ok(MemoryResult {
                    memory: self.clone(),
                    recalled: Some(next.to_canonical_string()),
                    recalled_display: Some(next.to_display_string()),
                    active_slot: Some(idx),
                })
            }
            MemoryAction::MMinus { value, slot } => {
                let d = Dec::parse(value).map_err(|e| (Some("value"), e))?;
                let (idx, next) = self.sub_from(d, *slot).map_err(|e| (Some("slot"), e))?;
                Ok(MemoryResult {
                    memory: self.clone(),
                    recalled: Some(next.to_canonical_string()),
                    recalled_display: Some(next.to_display_string()),
                    active_slot: Some(idx),
                })
            }
            MemoryAction::List => Ok(MemoryResult {
                memory: self.clone(),
                recalled: None,
                recalled_display: None,
                active_slot: if self.slots.is_empty() { None } else { Some(0) },
            }),
        }
    }
}
