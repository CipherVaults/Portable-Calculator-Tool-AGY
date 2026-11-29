# Continuation State — Portable Calculator Tool (Antigravity Edition)

**Last updated:** 2026-11-29
**Status:** M0, M1, M2-A verified PASS; **M2-B (`v1.0.0` Release Preparation)** complete and CI-green on `dev` (`4d0c55a452fe3b0eb9311e9c2ceb19c71b542cd2`, CI run `46293946269` with Ubuntu Xvfb + Windows `--smoke-test`); awaiting independent `@verifier` sign-off before coordinator promotes `dev` → `main` via PR and tags `v1.0.0`.

## Remaining Work Before `v1.0.0` Tag & Live Release

1. Independent `@verifier` check of M2-B on `dev`:
   - Verify every `uses:` entry in `.github/workflows/{ci,release,pages}.yml` is 40-char SHA-pinned with `persist-credentials: false` and least-privilege `permissions`.
   - Verify version bump `app=1.0.0`, `date-core=1.0.0`, `percent-core=2.3.0` (`node scripts/check-versions.mjs`) and `Cargo.lock` (`--locked`).
   - Verify CI run `46293946269` (Ubuntu Xvfb `--smoke-test` + Windows `--smoke-test`) and tip CI green on `dev`.
   - Re-run local gates on `dev` tip and confirm `main` remains untouched (`3882e61ed6e63a7d132c4edd6653703cb201b67e`).
2. Coordinator promotes `dev` → `main` via PR, tags `v1.0.0`, and verifies live `release.yml` (Windows NSIS/MSI/Portable + Linux `.deb`/`.AppImage` + Web PWA `.zip` + Single-File HTML + `SHA256SUMS.txt`) and `pages.yml` (`target/web/`).

## Do Not Repeat (Inherited & Local Guardrails)

- Never push directly to `main`; promote `dev` → `main` via verified PR.
- Never build shippable `engine.wasm` with bare `cargo build`; always use `scripts/build-wasm.mjs`.
- Always run `node scripts/build-web.mjs` before `cargo clippy --workspace` / `cargo test --workspace` / Tauri builds (`frontendDist: "../target/web"`).
- Always pin every GitHub Action in `.github/workflows/*.yml` to a verified 40-char commit SHA.
- Always run Cargo/Tauri commands in PowerShell on Windows (never Git Bash).
