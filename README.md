# Portable Calculator Tool (Antigravity Edition)

Offline all-in-one calculator for Windows, Linux, and phone/web — powered by one pure Rust calculation engine.

## Overview

Portable Calculator Tool unifies CipherVaults' standalone calculators (**Date Calculator Tool** and **Percentage Calculator Tool**) and extends them with Standard, Scientific, Programmer, Unit Converters, Graphing, shared History, and Notes — all running completely offline with zero third-party telemetry or network dependencies.

- **Single Rust Engine:** Pure `#![forbid(unsafe_code)]` calculation crates (`date-core`, `percent-core`, and upcoming `calc-num`, `calc-core`, `units-core`, `graph-core`) exposed through one closed-op API (`pcalc-api`).
- **Desktop & Phone/Web Parity:** Native Tauri v2 desktop shells (Windows and Linux) and raw-ABI WebAssembly (`pcalc-wasm`, zero `wasm-bindgen`) share the exact same Rust engine and byte-identical outputs across time zones.
- **Hardened Offline Storage:** Atomic document storage (`pcalc-store`) with cross-process locking, symlink refusal, schema-version safety, and clock-setback-safe backup pruning.

## Branching & Development

Active development takes place on the `dev` branch. The `main` branch serves as the clean pull-request integration base.

## License

See [LICENSE](LICENSE). Copyright (c) 2026 Mohamed Sayed and Ahmed Emara. All rights reserved.
