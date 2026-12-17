// Offline comparison against SciPy and independent least-squares fits.
// Run after build-wasm.mjs. Only the QA reference process needs Python.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ENGINE_WASM, WasmEngine, buildBridge, NativeBridge } from "./check-wasm.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const out = resolve(process.env.PCT_MATH_QA_DIR || join(root, "target", "math-stress"), "anova-labels");
const oracle = "anova-label-reference.py";
const sha = data => createHash("sha256").update(data).digest("hex");
const fileHash = path => sha(readFileSync(path));
const write = (name, data) => writeFileSync(join(out, name), JSON.stringify(data) + "\n");
const python = process.env.PYTHON || (process.platform === "win32" ? "python" : "python3");
const result = spawnSync(python, [join(here, oracle)], {
  encoding: "utf8", maxBuffer: 16 * 1024 * 1024, cwd: root, windowsHide: true,
  env: { ...process.env, PYTHONUTF8: "1", PYTHONDONTWRITEBYTECODE: "1" },
});
if (result.error) throw result.error;
if (result.status !== 0) throw new Error("ANOVA reference failed. " + result.stderr.slice(-1200));
const plan = JSON.parse(result.stdout);
const { rows, ...metadata } = plan;
const pairs = rows.map(({ id, req }) => [id, req]);
assert.equal(metadata.inputsSha256, "8cd55fb8bebc2704aace93c20a4bd298cc7e290e693e7a2e179d231aa0f6c697");
assert.equal(sha(JSON.stringify(pairs)), metadata.inputsSha256);
assert.equal(rows.length, 1020);
assert.equal(new Set(rows.map(r => r.id)).size, rows.length);
mkdirSync(out, { recursive: true });
writeFileSync(join(out, "plan.json"), result.stdout.trim() + "\n");

// Only the independent decimal references can have redundant trailing
// zeroes. Never use a JS Number to compare decimal group identifiers.
function canonicalLabel(value) {
  if (typeof value !== "string" || !value.includes(".")) return value;
  assert(/^-?\d+\.\d+$/.test(value));
  return value.replace(/0+$/, "").replace(/\.$/, "");
}

function judge(observations) {
  const checks = {}, largest = {}, misses = [];
  function compare(id, key, actual, expected) {
    if (expected && typeof expected === "object") {
      const array = Array.isArray(expected);
      if (array && (!Array.isArray(actual) || actual.length !== expected.length)) {
        misses.push({ id, key, length: actual?.length, expected: expected.length });
      }
      for (const [k, ref] of Object.entries(expected)) compare(id, array ? key : k, actual?.[k], ref);
      return;
    }
    checks[key] = (checks[key] || 0) + 1;
    const label = key === "levelsA" || key === "levelsB";
    if (label || typeof expected !== "number") {
      if ((label ? canonicalLabel(expected) : expected) !== actual) misses.push({ id, key, expected, actual });
      return;
    }
    const tolerance = key === "df" ? 0 :
      key === "p" ? 1e-12 + 1e-9 * Math.abs(expected) : 3e-10 + 1e-10 * Math.abs(expected);
    const delta = Math.abs(actual - expected);
    if (!Number.isFinite(actual) || delta > tolerance) misses.push({ id, key, actual, expected, tolerance });
    if (!largest[key] || delta > largest[key].delta) largest[key] = { id, delta, actual, expected };
  }
  assert.equal(observations.length, rows.length);
  for (const [i, { id, r }] of observations.entries()) {
    assert.equal(id, rows[i].id);
    const { levelsA, levelsB, means } = r.interaction ?? {};
    compare(id, "result", { ...r, levelsA, levelsB, means }, rows[i].ref);
  }
  return { checks, total: Object.values(checks).reduce((a, b) => a + b, 0), largest, misses };
}

const wasm = new WasmEngine((await WebAssembly.instantiate(readFileSync(ENGINE_WASM))).instance);
const bridge = buildBridge(), host = new NativeBridge("UTC");
const controls = new Map(), observations = [];
try {
  for (let i = 0; i < rows.length; i += 10) {
    const batch = rows.slice(i, i + 10);
    const calls = batch.map(({ req }) => ({ op: "stats.inference", req: JSON.stringify(req) }));
    const native = await host.callBatch(calls);
    assert.equal(native.length, calls.length);
    for (const [j, { op, req }] of calls.entries()) {
      const id = batch[j].id;
      const wire = wasm.call(op, req);
      assert.equal(native[j], wire, "Native and WASM differ at " + id);
      const response = JSON.parse(wire);
      assert.equal(response.ok, "true", id);
      const r = response.result;
      // Compare all fields, including the curve. Check the interaction
      // labels and matrix of means separately against the Python plan.
      const plain = { ...r };
      delete plain.interaction;
      const key = id.slice(0, -2);
      if (id.endsWith("-0")) controls.set(key, sha(JSON.stringify(plain)));
      else assert.equal(sha(JSON.stringify(plain)), controls.get(key), "Renaming changed " + id);
      delete r.plot;
      observations.push({ id, r });
    }
  }
} finally {
  await host.close();
}
write("observations.json", observations);
const report = {
  ...metadata, planHash: fileHash(join(out, "plan.json")), native: fileHash(bridge), wasm: fileHash(ENGINE_WASM),
  cases: observations.length, designs: controls.size, ...judge(observations),
};
write("summary.json", report);
console.log("ANOVA", report.designs, "designs,", report.cases, "requests,", report.total, "checks,", report.misses.length, "misses.");
assert.equal(report.designs, 204);
assert.deepEqual(report.misses.slice(0, 10), []);
assert.equal(report.total, 19170);

// Prove the scorer sees a one-digit change, a transposed pair of cell
// means and a wrong probability. Keep the original observations intact.
const changed = structuredClone(observations);
const grid = changed.find(o => o.id === "one-per-cell-0-4").r.interaction;
grid.levelsA[1] = grid.levelsA[0];
assert.notEqual(grid.means[0][1], grid.means[1][0]);
[grid.means[0][1], grid.means[1][0]] = [grid.means[1][0], grid.means[0][1]];
changed[0].r.p = 0.5;
const altered = judge(changed);
assert.deepEqual(altered.misses.map(m => m.key).sort(), ["levelsA", "means", "means", "p"]);
console.log("Negative controls detected a merged label, a swapped pair of means and an incorrect p-value.");
