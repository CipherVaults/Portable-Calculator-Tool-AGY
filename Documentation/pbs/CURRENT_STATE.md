# Current State — Portable Calculator Tool (Antigravity Edition)

**Last updated:** 2026-11-29
**PBS Version:** AI PBS v1.1
**Repository:** `https://github.com/CipherVaults/Portable-Calculator-Tool-AGY` (public)

## Current Authority

- **Authorized bounded scope:** Execute **M0 (`v0.1.0-dev` Bootstrap)** and **M1 (Unified Rust Engine, Raw-ABI WASM & Atomic Store)** on branch `dev` in `Portable-Calculator-Tool`, push `dev`, verify CI green, and hand off to `@verifier`.
- **Out of scope:** Modifying sibling repositories, merging `dev` into `main`, creating release tags, or enabling GitHub Pages.

## Branch & Repository Identity

| Branch | Local SHA | Remote SHA (`origin`) | Notes |
|---|---|---|---|
| `main` | `3882e61ed6e63a7d132c4edd6653703cb201b67e` | `3882e61ed6e63a7d132c4edd6653703cb201b67e` | Workflow-free root (`README.md`, `LICENSE`, `.gitignore`, `.gitattributes`); verified zero `.github/workflows/` |
| `dev` | *(updating during M0/M1)* | *(pending final push)* | Active M0 + M1 implementation branch |

## Component Status

| Component | Version | Status | Notes |
|---|---|---|---|
| `crates/date-core` | `1.0.0` | In progress | Ported from `Date-Calculator-Tool` SHA `f0feb2e7d4cc07f74345c0c7907df905262d0d53`, `#![forbid(unsafe_code)]` |
| `crates/percent-core` | `2.3.0` | In progress | Ported from `Percentage-Calculator-Tool` SHA `6edbfff8a48c3767ec04188cfd3f0465d3ee22da`, hardened total non-panicking + `#![forbid(unsafe_code)]` |
| `crates/pcalc-api` | `0.1.0` | In progress | Closed-op dispatcher, pre-parse byte caps, `float_roundtrip`, incremental history validation |
| `crates/pcalc-wasm` | `0.1.0` | In progress | Raw-ABI cdylib (`pc_abi`/`pc_in`/`pc_call`/`pc_out`), `--max-memory=67108864` |
| `crates/pcalc-store` | `0.1.0` | In progress | Atomic cross-platform `DocStore` + `docs.lock` + `notes/` + FI-05/FI-13 protections |
| `src-tauri` | `0.1.0` | In progress | Minimal Tauri v2 skeleton (`permissions: []`, `connect-src 'none'`, `--smoke-test`) |
| CI & Hygiene Scripts | — | In progress | SHA-pinned `.github/workflows/ci.yml`, `check-unsafe`, `check-unicode`, `check-versions`, `build-wasm`, `check-wasm` |

## Acceptance Posture

- **Owner acceptance:** Not yet requested or granted (M0/M1 in active engineering verification).
