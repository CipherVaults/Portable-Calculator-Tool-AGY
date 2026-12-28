// Run after the qualified WASM build. Keep the application ABI as the
// oracle for parity, then check both outputs against the reference answers.
import assert from "node:assert/strict";
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { ENGINE_WASM, NativeBridge, WasmEngine } from "./check-wasm.mjs";

export async function verifyCalculusVectors(native, wasm) {
  const cases = JSON.parse(readFileSync(new URL("../crates/pcalc-api/tests/fixtures/calculus_search.json", import.meta.url), "utf8"));
  const entries = cases.map(c => ({op:"calc.calculus", req:JSON.stringify(c.request)}));
  const expected = await native.callBatch(entries);
  assert.equal(expected.length, cases.length);
  const near = (a, b) => Number.isFinite(a) && Math.abs(a-b) <= 2e-11 * (1+Math.abs(b));
  let refused = 0;
  for (const [i, {op, req}] of entries.entries()) {
    const text = wasm.call(op,req);
    assert.equal(text,expected[i],req);
    const output = JSON.parse(text), target = cases[i].expected;
    if (target === null) {
      assert.equal(output.ok,"false",req);
      assert(!output.result,req);
      refused++;
      continue;
    }
    assert.equal(output.ok,"true",req);
    const row = output.result;
    assert.equal(row.exactness,"approximate",req);
    if (Array.isArray(target)) {
      assert(near(row.x,target[0]) && near(row.value,target[1]),req);
      assert.equal(row.convergence,"sampled",req);
    } else {
      assert(near(row.value,target),req);
      assert.equal(row.convergence,"converged",req);
      assert(Number.isFinite(row.residual),req);
    }
  }
  console.log("Calculate search parity OK", cases.length, "requests,", refused, "refusals");
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const { instance } = await WebAssembly.instantiate(readFileSync(ENGINE_WASM), {});
  const bridge = new NativeBridge("UTC");
  try { await verifyCalculusVectors(bridge,new WasmEngine(instance)); }
  finally { await bridge.close(); }
}
