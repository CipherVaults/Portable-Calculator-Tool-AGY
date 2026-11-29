# Handoff Record — Portable Calculator Tool (Antigravity Edition)

**Repository:** `CipherVaults/Portable-Calculator-Tool-AGY` (public)
**Active branch:** `dev` (`main` is workflow-free PR base)
**PBS Method:** AI PBS v1.1
**Last updated:** 2026-11-29

## 1. Current Purpose & Authority

Build **Portable Calculator Tool (Antigravity Edition)** — an offline all-in-one calculator for Windows, Linux, and phone/web backed by a single pure Rust engine (`date-core`, `percent-core`, and planned `calc-num`, `calc-core`, `units-core`, `graph-core`), unified API (`pcalc-api`), raw-ABI WASM module (`pcalc-wasm`), hardened atomic document store (`pcalc-store`), and Tauri v2 desktop shell (`src-tauri`).

Current authorized scope: **M0 (`v0.1.0-dev` Bootstrap)** and **M1 (Unified Rust Engine, Raw-ABI WASM & Atomic Store)** on `dev`.

## 2. Live State Summary

- **`main` branch:** Initialized and pushed to `origin/main` with workflow-free root files (`README.md`, `LICENSE`, `.gitignore`, `.gitattributes`). No `.github/workflows/` exists on `main`.
- **`dev` branch:** Active development branch carrying AI PBS v1.1 governance docs, SHA-pinned CI workflow, hygiene scripts, unified Rust engine workspace, raw-ABI WASM build/parity suite, atomic `pcalc-store`, and minimal `src-tauri` skeleton.
- See [Current State](Documentation/pbs/CURRENT_STATE.md) and [Execution & Coding Ledger](Documentation/pbs/EXECUTION_AND_CODING_LEDGER.md) for exact verified commit SHAs, test counts, WASM sizes, and CI run links.

## 3. Exact Next Steps

1. Independent verification of M0 + M1 artifacts, CI status, WASM size, and parity checks on `dev`.
2. Proceed to **M2** (shared phone-first `web/` shell, theme tokens, i18n catalogs, IndexedDB store parity, hashed service worker, Date & Percentage tool views adhering to the 10-point UI Fidelity Contract).

## 4. Continuity & Guardrails

- Do not modify sibling repositories (`Date-Calculator-Tool`, `Percentage-Calculator-Tool`) from this workspace.
- Do not add `.github/workflows/` directly to `main` outside an approved release PR.
- Never write local paths, personal emails, or credentials into tracked files.
- Always run `scripts/build-wasm.mjs` (never raw `cargo build`) for shippable `engine.wasm` so path remapping and local-path leak checks run automatically.
