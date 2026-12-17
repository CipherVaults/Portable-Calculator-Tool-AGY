#!/usr/bin/env node
// Enforces decoupled app version (across tauri.conf.json, src-tauri,
// pcalc-api, pcalc-wasm, pcalc-store) separately from engine crate versions
// (date-core 1.0.0, percent-core 2.3.0).
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(join(ROOT, rel), "utf8");

function cargoPkgVersion(rel) {
  const txt = read(rel);
  const pkgSection = txt.split(/^\[/m).find((s) => s.startsWith("package]"));
  if (!pkgSection) throw new Error(`${rel}: missing [package] section`);
  const m = pkgSection.match(/^version\s*=\s*"([^"]+)"/m);
  if (!m) throw new Error(`${rel}: missing package version`);
  return m[1];
}

function engineConstVersion(rel) {
  const txt = read(rel);
  const m = txt.match(/\bpub const ENGINE_VERSION:\s*&str\s*=\s*"([^"]+)";/);
  if (!m) throw new Error(`${rel}: missing pub const ENGINE_VERSION`);
  return m[1];
}

const errors = [];
const semver = /^\d+\.\d+\.\d+$/;

// 1. App version group
const config = JSON.parse(read("src-tauri/tauri.conf.json"));
const tauriConfVer = config.version;
// Only the app has a beta channel. Keep engine contracts numeric and independent.
const appVersion = /^\d{1,3}\.\d{1,3}\.\d{1,3}(?:-beta\.[1-9]\d{0,2})?$/;
if (!appVersion.test(tauriConfVer || "")) {
  errors.push(`src-tauri/tauri.conf.json: invalid semver "${tauriConfVer}"`);
}
const wix = config.bundle?.windows?.wix?.version;
const baseVersion = tauriConfVer?.split("-")[0];
if ((wix || baseVersion !== tauriConfVer) && wix !== baseVersion) {
  errors.push("Windows Installer must use the three numeric parts of the app version");
}
const html = read("web/index.html");
if (!html.includes('id="aboutVersionPill" dir="ltr">v' + tauriConfVer + '</div>') ||
    !html.includes('id="appFooter">Portable Calculator Tool · v' + tauriConfVer + ' ·')) {
  errors.push("web/index.html has a stale About or footer version");
}
if (!read("web/src/main.js").includes('const FALLBACK_APP_VERSION = "' + tauriConfVer + '";')) {
  errors.push("web/src/main.js has a stale fallback app version");
}
const appCrates = [
  "src-tauri/Cargo.toml",
  "crates/pcalc-api/Cargo.toml",
  "crates/pcalc-wasm/Cargo.toml",
  "crates/pcalc-store/Cargo.toml",
];
for (const rel of appCrates) {
  const v = cargoPkgVersion(rel);
  if (v !== tauriConfVer) {
    errors.push(`${rel}: version ${v} does not match app version ${tauriConfVer} (src-tauri/tauri.conf.json)`);
  }
}

// 2. Engine version group: date-core (1.0.0)
const dateCargoVer = cargoPkgVersion("crates/date-core/Cargo.toml");
const dateConstVer = engineConstVersion("crates/date-core/src/lib.rs");
const dateGoldenVer = JSON.parse(read("crates/date-core/tests/fixtures/golden.json")).engine;
if (!semver.test(dateCargoVer)) {
  errors.push(`crates/date-core/Cargo.toml: invalid semver "${dateCargoVer}"`);
}
if (dateConstVer !== dateCargoVer) {
  errors.push(`date-core ENGINE_VERSION (${dateConstVer}) != Cargo.toml (${dateCargoVer})`);
}
if (dateGoldenVer !== dateCargoVer) {
  errors.push(`date-core golden.json engine (${dateGoldenVer}) != Cargo.toml (${dateCargoVer})`);
}

// 3. Engine version group: percent-core (2.3.0)
const pctCargoVer = cargoPkgVersion("crates/percent-core/Cargo.toml");
const pctConstVer = engineConstVersion("crates/percent-core/src/lib.rs");
if (!semver.test(pctCargoVer)) {
  errors.push(`crates/percent-core/Cargo.toml: invalid semver "${pctCargoVer}"`);
}
if (pctConstVer !== pctCargoVer) {
  errors.push(`percent-core ENGINE_VERSION (${pctConstVer}) != Cargo.toml (${pctCargoVer})`);
}

// 4. Engine version group: calc-num (1.0.0)
const calcNumCargoVer = cargoPkgVersion("crates/calc-num/Cargo.toml");
const calcNumConstVer = engineConstVersion("crates/calc-num/src/lib.rs");
if (!semver.test(calcNumCargoVer)) {
  errors.push(`crates/calc-num/Cargo.toml: invalid semver "${calcNumCargoVer}"`);
}
if (calcNumConstVer !== calcNumCargoVer) {
  errors.push(`calc-num ENGINE_VERSION (${calcNumConstVer}) != Cargo.toml (${calcNumCargoVer})`);
}

// 5. Engine version group: calc-core (1.0.0)
const calcCoreCargoVer = cargoPkgVersion("crates/calc-core/Cargo.toml");
const calcCoreConstVer = engineConstVersion("crates/calc-core/src/lib.rs");
if (!semver.test(calcCoreCargoVer)) {
  errors.push(`crates/calc-core/Cargo.toml: invalid semver "${calcCoreCargoVer}"`);
}
if (calcCoreConstVer !== calcCoreCargoVer) {
  errors.push(`calc-core ENGINE_VERSION (${calcCoreConstVer}) != Cargo.toml (${calcCoreCargoVer})`);
}

// 6. Engine version group: units-core (1.0.0)
const unitsCoreCargoVer = cargoPkgVersion("crates/units-core/Cargo.toml");
const unitsCoreConstVer = engineConstVersion("crates/units-core/src/lib.rs");
if (!semver.test(unitsCoreCargoVer)) {
  errors.push(`crates/units-core/Cargo.toml: invalid semver "${unitsCoreCargoVer}"`);
}
if (unitsCoreConstVer !== unitsCoreCargoVer) {
  errors.push(`units-core ENGINE_VERSION (${unitsCoreConstVer}) != Cargo.toml (${unitsCoreCargoVer})`);
}

// 7. Engine version group: graph-core (1.0.0)
const graphCoreCargoVer = cargoPkgVersion("crates/graph-core/Cargo.toml");
const graphCoreConstVer = engineConstVersion("crates/graph-core/src/lib.rs");
if (!semver.test(graphCoreCargoVer)) {
  errors.push(`crates/graph-core/Cargo.toml: invalid semver "${graphCoreCargoVer}"`);
}
if (graphCoreConstVer !== graphCoreCargoVer) {
  errors.push(`graph-core ENGINE_VERSION (${graphCoreConstVer}) != Cargo.toml (${graphCoreCargoVer})`);
}

if (errors.length > 0) {
  for (const e of errors) console.error(`check-versions FAIL: ${e}`);
  process.exit(1);
}

console.log(
  `check-versions OK: app=${tauriConfVer} (tauri.conf.json + 4 app crates), date-core=${dateCargoVer} (Cargo.toml + ENGINE_VERSION + golden.json), percent-core=${pctCargoVer} (Cargo.toml + ENGINE_VERSION), calc-num=${calcNumCargoVer} (Cargo.toml + ENGINE_VERSION), calc-core=${calcCoreCargoVer} (Cargo.toml + ENGINE_VERSION), units-core=${unitsCoreCargoVer} (Cargo.toml + ENGINE_VERSION), graph-core=${graphCoreCargoVer} (Cargo.toml + ENGINE_VERSION).`
);
