// Offline reference check. Keep the registered plan, both responses, and
// every miss. A close estimate can still be inconclusive.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ENGINE_WASM, WasmEngine, buildBridge } from "./check-wasm.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const oracle = join(here, "professional-reference.py");
const dir = resolve(process.env.PCT_MATH_QA_DIR || join(root, "target", "math-stress"), "professional");
const python = process.env.PYTHON || (process.platform === "win32" ? "python" : "python3");
const hash = data => createHash("sha256").update(data).digest("hex");
const write = (name, data) => writeFileSync(join(dir, name), JSON.stringify(data, null, 2) + "\n");

function run(file, args, input) {
  const r = spawnSync(file, args, {
    input, cwd: root, encoding: "utf8", windowsHide: true, maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1", PYTHONIOENCODING: "utf-8" },
  });
  if (r.error) throw r.error;
  assert.equal(r.status, 0, r.stderr.slice(-1200));
  return r.stdout.trim();
}

const plan = JSON.parse(run(python, [oracle, "plan"]));
assert.equal(plan.sha256, "c5ab93992901bb96606b2a6aba87756f3372cd5b6ea0cd747daf779d7871da56");
assert.equal(plan.cases.length, 126);
mkdirSync(dir, { recursive: true });
write("plan.json", plan);

const bridge = buildBridge();
const bytes = readFileSync(ENGINE_WASM);
const wasm = new WasmEngine((await WebAssembly.instantiate(bytes)).instance);
const messages = plan.cases.map(c => ({ op: c.op, req: JSON.stringify(c.req) }));
const input = messages.map(msg => JSON.stringify(msg)).join("\n") + "\n";
const raw = run(bridge, [], input).split(/\r?\n/);
assert.equal(raw.length, plan.cases.length);
const pairs = messages.map(({ op, req }, i) => ({
  id: plan.cases[i].id, native: raw[i], wasm: wasm.call(op, req), request: hash(req),
}));
const evidence = {
  plan: plan.sha256, pairs, inputs: hash(input),
  hashes: {
    native: hash(readFileSync(bridge)), wasm: hash(bytes), reference: hash(readFileSync(oracle)),
    runner: hash(readFileSync(fileURLToPath(import.meta.url))),
  },
};
write("evidence.json", evidence);
const result = JSON.parse(run(python, [oracle, "judge"], JSON.stringify(evidence)));
write("report.json", result);
const { results, ...summary } = result;
console.log("Professional references", summary);
assert.equal(results.length, 126);
assert.deepEqual(result.failures, []);
assert.equal(result.parity, result.total);

// Keep the two binary64 spacing limits visible on regression runs.
// A strict audit requires all raw targets as well.
for (const id of result.rawMisses)
  assert(["science-gaussian-38", "science-test-38"].includes(id), "New binary64 miss in " + id);
assert.deepEqual(result.inconclusive, []);

// These cases include probabilities below the binary64 subnormal range.
// Compare coefficients at a common power rather than coercing to zero.
function checkTailPlan(plan, name) {
  const student = name.startsWith("student");
  const requests = plan.rows.map(({ op, req }) => ({ op, req: JSON.stringify(req) }));
  const input = requests.map(msg => JSON.stringify(msg)).join("\n") + "\n";
  const native = run(bridge, [], input).split(/\r?\n/);
  assert.equal(native.length, requests.length);
  const observations = requests.map(({ op, req }, i) => {
    const answer = wasm.call(op, req);
    const { ok, result } = JSON.parse(answer);
    const { goal } = plan.rows[i];
    let actual = student ? result?.studentTail : result?.normalTail;
    const number = op === "stats.inference" ? result?.p : result?.value;
    // Ordinary narrow intervals use the regular binary64 field.
    if (!actual && (student || name === "narrow") && number > 0)
      actual = { decimal: number.toExponential() };
    const parity = native[i] === answer;
    let relative = null;
    let accepted = false;
    if (goal.decimal && actual?.decimal) {
      const [x, p] = goal.decimal.split("e").map(Number);
      const [y, q] = actual.decimal.split("e").map(Number);
      relative = Math.abs((y / x) * 10 ** (q - p) - 1);
      accepted = Number.isFinite(relative) && relative <= Number(plan.rtol);
    } else if (goal.upperBound) {
      accepted = goal.upperBound === actual?.upperBound && !actual.decimal;
    }
    const wrongFamily = student ? result?.normalTail : result?.studentTail;
    const pass = ok === "true" && parity && !wrongFamily && accepted;
    return { index: i, pass, parity, actual, relative, ...(!pass && { answer, native: native[i] }) };
  });
  const numbers = observations.filter(row => row.relative !== null);
  const summary = {
    sha256: plan.sha256, total: observations.length, passed: observations.filter(row => row.pass).length,
    parity: observations.filter(row => row.parity).length,
    bounds: observations.filter(row => row.actual?.upperBound).length,
    maxRelative: Math.max(...numbers.map(row => row.relative)),
  };
  console.log((student ? "Student t " : "Normal ") + name, summary);
  write(name + "-results.json", { summary, observations, hashes: evidence.hashes, inputs: hash(input) });
  assert.equal(summary.passed, summary.total);
}

if (process.argv.includes("--tails")) {
  const plans = JSON.parse(run(python, [join(here, "normal-tail-reference.py")]));
  write("normal-plans.json", plans);
  for (const name of ["tails", "narrow", "cutoff"]) checkTailPlan(plans[name], name);
  const student = JSON.parse(run(python, [join(here, "student-tail-reference.py")]));
  write("student-plans.json", student);
  for (const name of ["student", "student-cutoff"]) checkTailPlan(student[name], name);
}

// Judge the original plans in full. An inconclusive answer that happens
// to match the reference still fails this check.
function checkIntegrals(name, { sha256, payload }, expectedHash, count, script) {
  assert.equal(hash(payload), expectedHash);
  assert.equal(sha256, expectedHash);
  const plan = JSON.parse(payload);
  assert.equal(plan.rows.length, count);
  writeFileSync(join(dir, name + "-plan.json"), payload);
  const messages = plan.rows.map(({ op, req }) => ({ op, req: JSON.stringify(req) }));
  const input = messages.map(msg => JSON.stringify(msg)).join("\n") + "\n";
  const native = run(bridge, [], input).split(/\r?\n/);
  assert.equal(native.length, count);
  const observations = messages.map(({ op, req }, i) => {
    const answer = wasm.call(op, req);
    const { ok, result } = JSON.parse(answer);
    const { name, want } = plan.rows[i];
    const expected = Number(want);
    const delta = Math.abs(result?.value - expected);
    const tolerance = Number(plan.atol) + Number(plan.rtol) * Math.abs(expected);
    const parity = answer === native[i];
    const work = result?.evaluations;
    const pass = ok === "true" && parity && Number.isFinite(result?.value) && delta <= tolerance &&
      result?.status === "converged" && result.convergence === "converged" &&
      Number.isInteger(work) && work > 0 && work <= 16384;
    return { name, pass, parity, delta, tolerance, work, native: native[i], wasm: answer };
  });
  const summary = {
    sha256, total: count, passed: observations.filter(row => row.pass).length,
    parity: observations.filter(row => row.parity).length,
    maxEvaluations: Math.max(...observations.map(row => row.work ?? 0)),
  };
  write(name + "-results.json", {
    summary, observations, inputs: hash(input),
    hashes: { ...evidence.hashes, reference: hash(readFileSync(script)) },
  });
  console.log("Integration " + name, summary);
  assert.deepEqual(observations.filter(row => !row.pass).map(row => row.name), []);
}

if (process.argv.includes("--integrals")) {
  const script = join(here, "integration-reference.py");
  const plans = JSON.parse(run(python, [script]));
  checkIntegrals("translated", plans.translated,
    "e2caf5efb756288b39594b7b19e2c9a1ef2de663a744c17bda591bb567ca29d8", 458, script);
  checkIntegrals("transformed", plans.transformed,
    "456476c36224c0ee10e6647e2cff5530ab25bb8cfb793bc539edc0d81da2ec2c", 88, script);
}

if (process.argv.includes("--ui")) {
  const { runMathUi } = await import("./math-stress-ui.mjs");
  const core = JSON.parse(run(python, [join(here, "math-stress-oracle.py"), "cases"]));
  const extra = plan.cases.filter(c => c.ui);
  assert.equal(extra.length, 73);
  const required = new Set(extra.map(c => c.id));
  assert(!core.some(c => required.has(c.id)));
  const observations = await runMathUi([...core, ...extra]);
  write("ui.json", observations);
  const observed = observations.filter(row => required.has(row.id));
  assert.equal(observed.length, required.size);
  assert.deepEqual(new Set(observed.map(r => r.id)), required);
  assert.deepEqual(observations.filter(r => !r.pass).map(r => r.id), []);
  console.log("On screen", observed.length, "professional checks,", observations.length, "checks in total");
}

if (process.argv.includes("--strict")) {
  assert(result.rawMisses.length + result.inconclusive.length === 0,
    "One or more compatibility targets or convergence checks remain open. See report.json.");
}
