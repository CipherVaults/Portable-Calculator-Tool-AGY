// Compare probabilities against exact counts of equally likely outcomes.
// This only needs Node, the native bridge and the built WebAssembly module.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { buildBridge, ENGINE_WASM, NativeBridge, WasmEngine } from "./check-wasm.mjs";

const calls = [];
const lowerLimit = 10n ** 9999n;
function checkRatio(row, numerator, denominator) {
  assert(!row.normalTail && !row.studentTail);
  if (numerator === 0n) {
    assert.equal(row.value, 0);
    assert(!row.binomialTail);
    return;
  }
  if (numerator * lowerLimit < denominator) {
    assert.deepEqual(row.binomialTail, { upperBound: "1e-9999" });
    return;
  }
  const text = row.binomialTail?.decimal ?? String(row.value);
  const [, digits, fraction = "", power = "0"] = /^(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/.exec(text);
  const exponent = Number(power) - fraction.length;
  const lhs = BigInt(digits + fraction) * denominator * 10n ** BigInt(Math.max(0, exponent));
  const rhs = numerator * 10n ** BigInt(Math.max(0, -exponent));
  const diff = lhs > rhs ? lhs - rhs : rhs - lhs;
  // Compare as integers. Two underflowing values cannot pass as matching zeros.
  assert(diff * 100000000000n <= rhs, text + " exceeds relative tolerance 1e-11");
}

function cases(n, a, b, targets) {
  const p = Number(a) / Number(b);
  const denominator = b ** BigInt(n);
  let weight = (b - a) ** BigInt(n), sum = 0n;
  for (let k = 0; k <= targets.at(-1); k++) {
    if (k) weight = weight * BigInt(n + 1 - k) * a / (BigInt(k) * (b - a));
    sum += weight;
    if (!targets.includes(k)) continue;
    const add = (req, value) => calls.push({ req, compare: row => checkRatio(row, value, denominator) });
    const measure = (prob, query, value) =>
      add({ action: "distribution", family: { kind: "binomial", n, p: prob }, query }, value);
    measure(p, { kind: "density", x: k }, weight);
    measure(p, { kind: "cdf", x: k }, sum);
    measure(1 - p, { kind: "survival", x: n - k - 1 }, sum);
    measure(1 - p, { kind: "interval", lo: n - k, hi: n }, sum);
    if (n <= 10000) {
      add({ action: "binomialPmf", n, k, p }, weight);
      add({ action: "binomialCdf", n, k, p }, sum);
    }
  }
}
for (const n of [1024, 1075, 2000, 10000])
  for (const a of [1n, 2n, 3n, 4n, 7n]) cases(n, a, 8n, [0, 1, 2, 5, 9, 10, 11, 20, 40, 61]);
cases(100000, 1n, 2n, [0, 1, 39800, 40000, 43000, 44000]);
cases(100000, 3n, 4n, [0, 1, 19, 20]);

const normal = (mean, sigma, x) => ({
  action: "distributionBatch", family: { kind: "normal", mean, sigma },
  queries: ["density", "cdf", "survival"].map(kind => ({ kind, x })),
});
for (let exponent = 16; exponent <= 33; exponent++) {
  const req = normal("1", "1e-" + exponent, "1." + "0".repeat(exponent - 1) + "1");
  calls.push({ req, compare: row => {
    const [density, cdf, survival] = row.probabilities;
    assert.equal(cdf.bounds.zUp, 1);
    assert.equal(survival.bounds.zLow, 1);
    assert(Math.abs(cdf.value - 0.8413447460685429) < 1e-15);
    assert(Math.abs(survival.value - 0.15865525393145705) < 1e-15);
    assert(Math.abs(density.value / 10 ** exponent - 0.24197072451914337) < 1e-14);
  } });
}

const wasm = new WasmEngine((await WebAssembly.instantiate(readFileSync(ENGINE_WASM))).instance);
buildBridge();
const host = new NativeBridge("UTC");
const digest = createHash("sha256");
const misses = [];
try {
  for (let i = 0; i < calls.length; i += 16) {
    const batch = calls.slice(i, i + 16);
    const requests = batch.map(({ req }) => ({ op: "calc.stats", req: JSON.stringify(req) }));
    const native = await host.callBatch(requests);
    assert.equal(requests.length, native.length);
    for (const [j, { op, req }] of requests.entries()) {
      const body = wasm.call(op, req);
      digest.update(req + "\n" + body + "\n");
      try {
        assert.equal(body, native[j]);
        const reply = JSON.parse(body);
        assert.equal(reply.ok, "true", body);
        batch[j].compare(reply.result);
      } catch (e) { misses.push({ req, detail: e.message }); }
    }
  }
} finally { await host.close(); }
console.log({ requests: calls.length, transcript: digest.digest("hex"), misses: misses.length });
assert.deepEqual(misses, []);
