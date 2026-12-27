// Compare the engine with Python's exact fractions for every size from 1 × 1 to 16 × 16.
// Run after build-wasm.mjs, or give another engine: node scripts/matrix-shape-reference.mjs [engine.wasm]
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ENGINE_WASM, WasmEngine } from "./check-wasm.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const python = process.env.PYTHON || (process.platform === "win32" ? "python" : "python3");
const result = spawnSync(python, [join(here, "matrix-shape-reference.py")], {
  encoding: "utf8", maxBuffer: 256 * 1024 * 1024, windowsHide: true, env: { ...process.env, PYTHONUTF8: "1", PYTHONDONTWRITEBYTECODE: "1" },
});
assert.equal(result.status, 0, result.stderr?.slice(-800) || String(result.error));
const { seed, cases } = JSON.parse(result.stdout);
const engine = new WasmEngine((await WebAssembly.instantiate(readFileSync(process.argv[2] || ENGINE_WASM), {})).instance);

// Compare digits as text, so that no rounding in JavaScript can hide a difference.
function digits(value) {
  const [, sign, whole, part = "", exponent = "0"] = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(value);
  const all = (whole + part).replace(/^0+(?=\d)/, ""), trimmed = all.replace(/0+$/, "");
  return trimmed ? sign + trimmed + "e" + (Number(exponent) - part.length + all.length - trimmed.length) : "0";
}
const same = value => Array.isArray(value) ? value.map(same) : digits(value);
const counts = {}, misses = [];
for (const { req, expected } of cases) {
  const reply = JSON.parse(engine.call("calc.matrix", JSON.stringify(req)));
  const kind = req.action + (expected ? "" : " refused");
  counts[kind] = (counts[kind] || 0) + 1;
  const right = expected ? reply.ok === "true" && JSON.stringify(same(reply.result.value)) === JSON.stringify(same(expected)) : reply.ok === "false";
  if (!right) misses.push({ req: JSON.stringify(req).slice(0, 300), expected: JSON.stringify(expected)?.slice(0, 200), reply: JSON.stringify(reply).slice(0, 200) });
}
console.log(JSON.stringify(counts));
console.log("Seed " + seed + ": " + cases.length + " requests, " + misses.length + " differences");
for (const miss of misses.slice(0, 5)) console.log(miss);
process.exitCode = misses.length ? 1 : 0;
