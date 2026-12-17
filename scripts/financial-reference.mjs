// Reproducible cash-flow checks. Save the pinned plan before invoking the engine.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ENGINE_WASM, WasmEngine, buildBridge } from "./check-wasm.mjs";

const args = process.argv.slice(2);
const symbolic = args.includes("--symbolic");
assert.deepEqual(args, symbolic ? ["--symbolic"] : []);
const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const oracle = join(here, "financial-reference.py");
const dir = join(process.env.PCT_MATH_QA_DIR || join(root, "target", "math-stress"),
  "financial", symbolic ? "symbolic" : "registered");
const python = process.env.PYTHON || (process.platform === "win32" ? "python" : "python3");
const hash = data => createHash("sha256").update(data).digest("hex");
const write = (name, data) => writeFileSync(join(dir, name + ".json"), JSON.stringify(data, null, 2) + "\n");

function run(file, argv, input) {
  const r = spawnSync(file, argv, {
    input, cwd: root, encoding: "utf8", windowsHide: true, maxBuffer: 32 * 1024 * 1024,
    timeout: 180000, env: { ...process.env, PYTHONUTF8: "1" },
  });
  if (r.error) throw r.error;
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trimEnd();
}

const plan = JSON.parse(run(python, [oracle, ...args]));
const { cases } = plan;
assert.equal(cases.length, symbolic ? 800 : 75);
assert.equal(new Set(cases.map(c => c.id)).size, cases.length);
mkdirSync(dir, { recursive: true });
write("plan", plan);
const bridge = buildBridge();
const bytes = readFileSync(ENGINE_WASM);
const wasm = new WasmEngine((await WebAssembly.instantiate(bytes)).instance);
const requests = cases.map(c => ({ op: c.op, req: JSON.stringify(c.req) }));
const input = requests.map(item => JSON.stringify(item)).join("\n") + "\n";
const host = run(bridge, [], input).split(/\r?\n/);
assert.equal(host.length, cases.length);
const rows = requests.map(({ op, req }, i) => ({
  id: cases[i].id, native: host[i], wasm: wasm.call(op, req),
}));
const hashes = { plan: plan.digest, wasm: hash(bytes), bridge: hash(readFileSync(bridge)), oracle: hash(readFileSync(oracle)) };
write("responses", { hashes, rows });
const score = JSON.parse(run(python, [oracle, ...args, "--score"], JSON.stringify({ cases, rows })));
const parity = rows.filter(row => row.native === row.wasm).length;
const report = { hashes, parity, ...score };
write("report", report);
console.log("Financial returns", report);
assert.equal(score.total, cases.length);
assert.equal(parity, cases.length);
assert.deepEqual(score.failures, []);
