#!/usr/bin/env node
// Enforces unsafe-code containment, non-panicking pure engines, least-privilege
// Tauri capabilities (permissions: []), and strict desktop CSP.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const PURE_CRATES = [
  "crates/calc-num",
  "crates/calc-core",
  "crates/units-core",
  "crates/graph-core",
  "crates/date-core",
  "crates/percent-core",
  "crates/pcalc-api",
];

const NO_UNSAFE_CRATES = [
  ...PURE_CRATES,
  "crates/pcalc-store",
  "src-tauri",
];

const errors = [];

function walkRs(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      walkRs(full, out);
    } else if (entry.endsWith(".rs")) {
      out.push(full);
    }
  }
  return out;
}

// Strip #[cfg(test)] mod tests { ... } tail from a Rust source file.
function nonTestSlice(src) {
  const idx = src.search(/^#\[cfg\(test\)\]/m);
  return idx >= 0 ? src.slice(0, idx) : src;
}

// Strip line and block comments (best-effort) only for panicking-call checks.
function stripComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/[^\n]*/g, "");
}

// 1. Every pure crate (and src-tauri) must declare #![forbid(unsafe_code)] at crate root.
for (const crateRel of NO_UNSAFE_CRATES) {
  const rootFile =
    crateRel === "src-tauri"
      ? join(ROOT, crateRel, "src", "main.rs")
      : join(ROOT, crateRel, "src", "lib.rs");
  const rootSrc = readFileSync(rootFile, "utf8");
  if (!/^#!\[forbid\(unsafe_code\)\]/m.test(rootSrc)) {
    errors.push(`${relative(ROOT, rootFile)}: missing #![forbid(unsafe_code)]`);
  }
  const srcFiles = walkRs(join(ROOT, crateRel, "src"));
  for (const file of srcFiles) {
    const raw = readFileSync(file, "utf8");
    const nonTest = nonTestSlice(raw);
    const code = stripComments(nonTest);
    if (crateRel === "crates/graph-core") {
      const transcendental = /(?:\.|\bf64::)(?:sin|cos|sin_cos|tan|asin|acos|atan2?|sinh|cosh|tanh|asinh|acosh|atanh|pow[fi]|exp2?|exp_m1|ln|ln_1p|log(?:2|10)?|sqrt|cbrt|hypot)\s*\(/;
      if (transcendental.test(code)) {
        errors.push(`${relative(ROOT, file)}: graph transcendental functions must use libm for native/WASM parity`);
      }
    }
    // Allow pcalc-store to use unsafe only if needed in future; for PURE_CRATES and src-tauri ban any unsafe keyword in code.
    if (crateRel !== "crates/pcalc-store") {
      if (/\bunsafe\b/.test(code.replace(/#!\[forbid\(unsafe_code\)\]/g, ""))) {
        errors.push(`${relative(ROOT, file)}: forbidden unsafe keyword in non-test code`);
      }
    }
  }
}

// 2. Pure engine crates and pcalc-wasm must have zero panicking calls in non-test src/.
const PANIC_PATTERN = /\.(?:unwrap|expect)\s*\(|\b(?:panic|unreachable|todo|unimplemented)!\s*\(/;
for (const crateRel of [...PURE_CRATES, "crates/pcalc-wasm"]) {
  const srcFiles = walkRs(join(ROOT, crateRel, "src"));
  for (const file of srcFiles) {
    const raw = readFileSync(file, "utf8");
    const code = stripComments(nonTestSlice(raw));
    const m = code.match(PANIC_PATTERN);
    if (m) {
      errors.push(`${relative(ROOT, file)}: forbidden panicking call in non-test code: ${m[0]}`);
    }
  }
}

// 3. pcalc-wasm must have #![deny(unsafe_code)] and allow unsafe_code ONLY on the 4 #[unsafe(no_mangle)] exports.
{
  const wasmLib = join(ROOT, "crates/pcalc-wasm/src/lib.rs");
  const raw = readFileSync(wasmLib, "utf8");
  const nonTest = nonTestSlice(raw);
  if (!/^#!\[deny\(unsafe_code\)\]/m.test(nonTest)) {
    errors.push("crates/pcalc-wasm/src/lib.rs: missing #![deny(unsafe_code)]");
  }
  const allowMatches = [...nonTest.matchAll(/#\[allow\(unsafe_code\)\]\s*#\[unsafe\(no_mangle\)\]\s*pub\s+extern\s+"C"\s+fn\s+(\w+)/g)];
  const allowedExports = allowMatches.map((m) => m[1]).sort();
  const expectedExports = ["pc_abi", "pc_call", "pc_in", "pc_out"];
  if (JSON.stringify(allowedExports) !== JSON.stringify(expectedExports)) {
    errors.push(
      `crates/pcalc-wasm/src/lib.rs: expected #[allow(unsafe_code)] only on ${expectedExports.join(", ")}, found ${allowedExports.join(", ")}`
    );
  }
  const totalAllows = (nonTest.match(/allow\(unsafe_code\)/g) || []).length;
  if (totalAllows !== 4) {
    errors.push(`crates/pcalc-wasm/src/lib.rs: expected exactly 4 allow(unsafe_code) attributes, found ${totalAllows}`);
  }
  const cleaned = stripComments(nonTest)
    .replace(/#!\[deny\(unsafe_code\)\]/g, "")
    .replace(/#\[allow\(unsafe_code\)\]/g, "")
    .replace(/#\[unsafe\(no_mangle\)\]/g, "");
  if (/\bunsafe\b/.test(cleaned)) {
    errors.push("crates/pcalc-wasm/src/lib.rs: unexpected unsafe token outside the 4 no_mangle exports");
  }
}

// 4. Only Main and the Mini family, all with zero plugin permissions.
{
  const capPath = join(ROOT, "src-tauri/capabilities/default.json");
  let cap;
  try {
    cap = JSON.parse(readFileSync(capPath, "utf8"));
  } catch (err) {
    errors.push(`src-tauri/capabilities/default.json: invalid JSON (${err.message})`);
  }
  if (cap) {
    const windows = ["main", "mini", "mini-*"];
    if (!Array.isArray(cap.windows) || cap.windows.length !== windows.length ||
        !windows.every(label => cap.windows.includes(label))) {
      errors.push("src-tauri/capabilities/default.json: windows must contain exactly main, mini, and mini-*");
    }
    if (!Array.isArray(cap.permissions) || cap.permissions.length !== 0) {
      errors.push(
        `src-tauri/capabilities/default.json: permissions must be [] (found ${JSON.stringify(cap.permissions)})`
      );
    }
  }
}

// 5. Verify desktop CSP in src-tauri/tauri.conf.json enforces connect-src 'none' and zero unsafe-*.
{
  const confPath = join(ROOT, "src-tauri/tauri.conf.json");
  const conf = JSON.parse(readFileSync(confPath, "utf8"));
  const csp = conf?.app?.security?.csp || "";
  if (!csp.includes("connect-src 'none'")) {
    errors.push("src-tauri/tauri.conf.json: CSP must include connect-src 'none'");
  }
  if (/unsafe-/i.test(csp)) {
    errors.push("src-tauri/tauri.conf.json: CSP must not allow any unsafe-* directive");
  }
}

if (errors.length > 0) {
  for (const e of errors) console.error(`check-unsafe FAIL: ${e}`);
  process.exit(1);
}

console.log(
  "check-unsafe OK: #![forbid(unsafe_code)] on pure crates + store + src-tauri, 0 panicking calls in engine src/, graph transcendentals use libm, pcalc-wasm unsafe strictly on 4 C ABI exports, main + mini permissions === [], CSP connect-src 'none'."
);
