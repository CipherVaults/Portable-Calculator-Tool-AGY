// Offline requalification. Write the plan before running any engine code.
// Reference values are computed independently from source decimal strings.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ENGINE_WASM, WasmEngine, buildBridge } from "./check-wasm.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const oracle = join(here, "statistical-reference.py");
const decimal = process.argv.includes("--decimal");
const mode = decimal ? ["--decimal"] : [];
const output = resolve(process.env.PCT_MATH_QA_DIR || join(root, "target", "math-stress"),
  decimal ? "decimal-statistical-reference" : "statistical-reference");
const python = process.env.PYTHON || (process.platform === "win32" ? "python" : "python3");
const sha = data => createHash("sha256").update(data).digest("hex");
const fileHash = path => sha(readFileSync(path));
const write = (name, data) => writeFileSync(join(output, name), JSON.stringify(data, null, 2) + "\n");

function run(command, args, input) {
  const result = spawnSync(command, args, {
    cwd: root, input, encoding: "utf8", maxBuffer: 48 * 1024 * 1024, windowsHide: true,
    env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1", PYTHONUTF8: "1" },
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error("Verification subprocess failed. " + result.stderr.slice(-1000));
  return result.stdout.trim();
}

mkdirSync(output, { recursive: true });
const plan = JSON.parse(run(python, [oracle, "plan", ...mode]));
// These hashes were fixed before the first engine comparison. Changing a
// tolerance, expected refusal, order, or observation requires a new plan.
assert.equal(plan.catalogSha256, "1527cd491f9e310ef6c62f525aa420dab15da9989f87288c4fe3b7d3e98b75c8");
assert.equal(plan.sha256, decimal
  ? "bb79fce98e85f12f1054f97cd66742962d7223afb265218940c130035aeda9d5"
  : "1c47121a441f9a77c16badd343ab222cc3bf2dd3b2a79879046575e70c89ccc6");
assert.equal(plan.cases.length, decimal ? 47 : 51);
assert.equal(new Set(plan.cases.map(c => c.id)).size, plan.cases.length);
write("plan.json", plan);
const inputs = plan.cases.map(({ op, req }) => ({ op, req: JSON.stringify(req) }));
const lines = inputs.map(c => JSON.stringify(c)).join("\n") + "\n";
buildBridge();
const bridge = join(process.env.CARGO_TARGET_DIR || join(root, "target"), "release", "examples",
  process.platform === "win32" ? "api_bridge.exe" : "api_bridge");
const wasm = new WasmEngine((await WebAssembly.instantiate(readFileSync(ENGINE_WASM))).instance);
const native = run(bridge, [], lines).split(/\r?\n/);
assert.equal(native.length, plan.cases.length);
const records = inputs.map(({ op, req }, i) => {
  const result = wasm.call(op, req);
  const parity = native[i] === result;
  return {
    id: plan.cases[i].id, parity, requestBytes: Buffer.byteLength(req),
    requestSha256: sha(req), native: JSON.parse(native[i]), nativeSha256: sha(native[i]),
    wasmSha256: sha(result), ...(!parity && { wasm: JSON.parse(result) }),
  };
});
write("observations.json", records);
const result = JSON.parse(run(python, [oracle, "judge", ...mode], JSON.stringify({ sha256: plan.sha256, records })));
assert.deepEqual(result.cases.map(row => row.id), plan.cases.map(c => c.id));
const metadata = {
  input: decimal ? "decimalValues" : "values",
  plan: plan.sha256, data: plan.catalogSha256, bridge: fileHash(bridge), wasm: fileHash(ENGINE_WASM),
  runner: fileHash(fileURLToPath(import.meta.url)), reference: fileHash(oracle), nativeRequests: sha(lines),
  python: run(python, ["--version"]), node: process.version, rust: run("rustc", ["--version"]),
  platform: process.platform, architecture: process.arch,
};
write("review.json", { metadata, ...result });
console.log("Statistical references", plan.cases.length, "cases", result.counts);
for (const row of result.cases) {
  if (["meets_target", "refused_as_expected"].includes(row.status)) continue;
  const fields = Object.entries(row.results || {}).filter(([, x]) => !x.arithmeticPass || !x.sourcePass);
  console.log(row.id, row.status, row.error || fields.map(([k]) => k).join(", "));
}
assert(result.arithmeticPass, "An arithmetic, transport or limit check failed");
// Stop if any previously accurate field becomes inaccurate. Keep existing
// source misses visible, even when the binary64 arithmetic is correct.
const meanSquares = ["rows.0.ss", "rows.0.ms"];
const bothGroups = [...meanSquares, "rows.1.ss", "rows.1.ms", "statistic"];
const baseline = {
  NumAcc3: ["sampleStd", "populationStd"],
  SmLs05: meanSquares, SmLs06: meanSquares, SmLs07: bothGroups, SmLs08: bothGroups,
};
for (const row of result.cases) {
  const fields = baseline[row.id.split("/")[0]] || [];
  for (const [field, value] of Object.entries(row.results || {})) {
    if (!value.sourcePass) assert(fields.includes(field), "New source error in " + row.id + " " + field);
  }
}
if (decimal || process.argv.includes("--require-source")) assert(result.allTargets, "Some results miss the source decimal target");
