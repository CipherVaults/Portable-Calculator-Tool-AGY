// Offline reference check of decimal one- and two-sample inference.
// Generate expected answers before loading either calculator engine.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ENGINE_WASM, WasmEngine, buildBridge, NativeBridge } from "./check-wasm.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const out = resolve(process.env.PCT_MATH_QA_DIR || join(root, "target", "math-stress"), "decimal-inference");
const oracle = "decimal-inference-reference.py";
const sha = data => createHash("sha256").update(data).digest("hex");
const fileHash = path => sha(readFileSync(path));
const write = (name, data) => writeFileSync(join(out, name), JSON.stringify(data) + "\n");
function run(script, args, input, raw = false) {
  const python = process.env.PYTHON || (process.platform === "win32" ? "python" : "python3");
  const proc = spawnSync(python, [join(here, script), ...args], {
    input: typeof input === "string" ? input : JSON.stringify(input), encoding: "utf8", maxBuffer: 48 * 1024 * 1024, cwd: root, windowsHide: true,
    env: { ...process.env, PYTHONUTF8: "1", PYTHONDONTWRITEBYTECODE: "1" },
  });
  if (proc.error) throw proc.error;
  if (proc.status !== 0) throw new Error("Reference process failed. " + proc.stderr.slice(-1200));
  return raw ? proc.stdout.trim() : JSON.parse(proc.stdout);
}

const catalog = run("statistical-reference.py", ["plan", "--decimal"]);
assert.equal(catalog.catalogSha256, "1527cd491f9e310ef6c62f525aa420dab15da9989f87288c4fe3b7d3e98b75c8");
// Keep Python's original JSON bytes for the fingerprint and judge. A JS
// parse and stringify changes integer-valued floats such as 70.0 into 70.
const planText = run(oracle, ["plan"], catalog, true);
const plan = JSON.parse(planText);
function judge(observations) {
  const payload = '{"plan":' + planText + ',"observations":' + JSON.stringify(observations) + "}";
  return run(oracle, ["judge"], payload);
}
// Pin the request bodies and order independently of SciPy version metadata.
// The original statistical reference keeps its own source and pass criteria.
assert.equal(plan.inputsSha256, "2988177d8cc7abde7e4fce2c7e0208250b9f40b9c254de9a6f12ff38f3293fc2");
assert.equal(plan.rows.length, 1422);
assert.equal(new Set(plan.rows.map(test => test.id)).size, plan.rows.length);
assert.equal(plan.rows.filter(test => test.target.error === "refuse").length, 11);
mkdirSync(out, { recursive: true });
writeFileSync(join(out, "plan.json"), planText + "\n");
const planHash = fileHash(join(out, "plan.json"));
const wasm = new WasmEngine((await WebAssembly.instantiate(readFileSync(ENGINE_WASM))).instance);
const bridge = buildBridge();
const host = new NativeBridge("UTC");
const observations = [];
try {
  // Each response contains a density curve. Bound memory and consume one
  // batch at a time. Compare the entire wire response, including that curve.
  for (let i = 0; i < plan.rows.length; i += 8) {
    const batch = plan.rows.slice(i, i + 8);
    const calls = batch.map(({ req }) => ({ op: "stats.inference", req: JSON.stringify(req) }));
    const native = await host.callBatch(calls);
    assert.equal(native.length, calls.length);
    for (const [j, { op, req }] of calls.entries()) {
      const id = batch[j].id;
      const wire = wasm.call(op, req);
      assert.equal(native[j], wire, "Native and WASM differ at " + id);
      const response = JSON.parse(wire);
      delete response.result?.plot;
      observations.push({ id, response });
    }
  }
} finally {
  await host.close();
}
write("observations.json", observations);
const result = judge(observations);
const report = {
  planHash, inputsSha256: plan.inputsSha256, native: fileHash(bridge), wasm: fileHash(ENGINE_WASM),
  cases: observations.length, seed: plan.seed, python: plan.python, scipy: plan.scipy, ...result,
};
write("summary.json", report);
console.log("Decimal inference", report.cases, "cases,", report.total, "checks,", report.miss.length, "misses.");
assert.deepEqual(result.miss.slice(0, 10), []);
assert.equal(result.checks.refused, 11);
assert.equal(result.checks.success, 1411);
assert.equal(result.total, 17660);

// Prove the scorer would detect a wrong probability, collapsed endpoints
// or an accepted invalid sample. Never edit the observed record on disk.
const controls = structuredClone(observations);
const row = key => controls.find(item => item.id === key).response;
row("translate/0/1").result.p = 0.5;
row("reject/0").ok = "true";
const interval = controls.find(item => item.response.result?.location?.lower != null).response.result.location;
interval.upper = interval.lower;
const altered = judge(controls);
for (const name of ["p", "order", "hi", "refused"]) assert(altered.miss.some(([, check]) => check === name), name);
console.log("Negative controls detected the changed probability, collapsed interval and missing refusal.");
