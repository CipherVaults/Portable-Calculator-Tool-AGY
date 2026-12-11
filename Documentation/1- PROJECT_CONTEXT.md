# 1. Project Context — Portable Calculator Tool (Antigravity Edition)

**Project:** Portable Calculator Tool (Antigravity Edition)
**Repository:** `https://github.com/CipherVaults/Portable-Calculator-Tool-AGY` (public)
**Owner:** Ahmed Emara (sole owner; published by CipherVaults)
**App Identifier:** `com.portablecalculator.tool`
**Current Version:** `0.1.0` (`v0.1.0-dev` on `dev`)
**PBS Version:** AI PBS v1.1

## Mission

Deliver a single, fully offline, deterministic, cross-platform calculator suite for Windows, Linux, and phone/web that replaces CipherVaults' standalone **Date Calculator Tool** and **Percentage Calculator Tool** while expanding cleanly into Standard, Scientific, Programmer, Unit Converters, Graphing, shared History, and Notes — all powered by one pure Rust engine compiled natively and to raw-ABI WebAssembly.

## Provenance of Inherited Engines

This clean repository incorporates and hardens two proven CipherVaults pure Rust engines without modifying their upstream repositories:

1. **`crates/date-core` (`1.0.0`)** — ported from `CipherVaults/Date-Calculator-Tool` (`dev` commit `f0feb2e7d4cc07f74345c0c7907df905262d0d53`), preserving `#![forbid(unsafe_code)]`, serde-only runtime dependency, `tests/fixtures/vectors.json` (195 vectors), `tests/fixtures/golden.json` (13,965 cases), `examples/gen_golden.rs`, and the full core test suite (`oracle_chrono`, `golden_parity`, `vectors`, `holiday_tables`, `properties`, `business_properties`, `calendar_api`, `copy_text_limits`, `safety_evaluations`).
2. **`crates/percent-core` (`2.3.0`)** — ported from `CipherVaults/Percentage-Calculator-Tool` (`main` / `v2.3.0` commit `6edbfff8a48c3767ec04188cfd3f0465d3ee22da`), hardened with `#![forbid(unsafe_code)]` and total non-panicking code (all `.expect()` / `.unwrap()` removed from `src/lib.rs`) while preserving 100% byte-identical output across all 10,661 cases in `tests/fixtures/golden.json`.

## Non-Negotiable Constraints

- **100% offline & zero telemetry:** No network calls, desktop CSP `connect-src 'none'`, Tauri capability `permissions: []`.
- **Single source of math truth:** No JavaScript engine mirrors. Web and mobile execute the exact same Rust crates via raw-ABI WebAssembly (`pcalc-wasm`).
- **User data integrity first:** History, notes, countdowns, settings, and state use strict validation, atomic writes, cross-process locking, newer-schema read-only protection, and clock-setback-safe backups.
- **No legacy migration:** Clean start for user storage; legacy AppData folders from standalone tools are never read or modified.
- **10-point UI Fidelity Contract:** Enforced across every UI milestone (M2 onward); documented in [Architecture](2-%20ARCHITECTURE.md) and [Roadmap](3-%20ROADMAP.md).
