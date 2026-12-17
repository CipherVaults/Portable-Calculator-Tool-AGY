// Run after build-wasm.mjs. Compare individual and batch calls with
// an independent integer implementation on both sides of the raw ABI.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// SplitMix64 at the specified zero-based index, evaluated with integers.
// Keep the comparison at the full 34 significant digits of the calculator.
export function reference(id, index) {
  const mod = 1n << 64n;
  let x = (BigInt(id) + (BigInt(index) + 1n) * 11400714819323198485n) % mod;
  x = ((x ^ x >> 30n) * 13787848793156543929n) % mod;
  x = ((x ^ x >> 27n) * 10723151780598845931n) % mod;
  x ^= x >> 31n;
  if (x === 0n) return "0";
  let scale = 34n;
  while (x * 10n ** scale < mod * 10n ** 33n) scale++;
  const numerator = x * 10n ** scale;
  const digits = numerator / mod;
  const rest = numerator % mod;
  const round = rest * 2n > mod || (rest * 2n === mod && digits % 2n === 1n);
  return "0." + String(digits + BigInt(round)).padStart(Number(scale), "0").replace(/0+$/, "");
}

assert.equal(reference(1, 0), "0.5665615751722809616806354748863583");
const max = 2n ** 64n - 1n;
const safe = BigInt(Number.MAX_SAFE_INTEGER);
const wire = n => n > safe ? String(n) : Number(n);
function scenarios() {
  const cases = [];
  for (let id = 1; id <= 9; id++) {
    for (const start of [0n, 5n, 999n, safe - 1n, safe, safe + 2n, max - 999n]) {
      const req = { action: "ranStreamList", streamId: id, step: wire(start) };
      for (const count of [1, 2, 3, 999]) cases.push({ ...req, count });
      for (const i of [0n, 1n, 2n, 998n]) cases.push({ ...req, action: "ranStream", step: wire(start + i) });
    }
  }
  const boundary = { action: "ranStreamList", streamId: 1, step: "0", count: 1 };
  const invalid = [{ seed: 1 }, { step: String(max) }, { step: String(max + 1n) },
    { step: String(max - 1n), count: 2 }, { step: "01" }, { step: "-1" }, { step: 0.01 },
    { streamId: 0 }, { streamId: 10 }, { streamId: 2.5 }, { count: 0 }, { count: 1000 }, { count: 1.1 }];
  return [...cases.map(req => ({ req, valid: true })),
    ...invalid.map(fields => ({ req: { ...boundary, ...fields }, valid: false }))];
}

async function run() {
  const { ENGINE_WASM, WasmEngine, buildBridge, NativeBridge } = await import("./check-wasm.mjs");
  const wasm = new WasmEngine((await WebAssembly.instantiate(readFileSync(ENGINE_WASM))).instance);
  const file = buildBridge(), host = new NativeBridge("UTC");
  const rows = scenarios();
  const digest = createHash("sha256");
  let verified = 0;
  try {
    for (let i = 0; i < rows.length; i += 8) {
      const batch = rows.slice(i, i + 8);
      const calls = batch.map(({ req }) => ({ op: "calc.worksheet", req: JSON.stringify(req) }));
      const replies = await host.callBatch(calls);
      assert.equal(replies.length, calls.length);
      for (const [j, call] of calls.entries()) {
        const body = wasm.call(call.op, call.req);
        assert.equal(body, replies[j], call.req);
        digest.update(call.req + "\n" + body + "\n");
        const { ok, result } = JSON.parse(body);
        const { valid, req } = batch[j];
        assert.equal(ok, String(valid), call.req);
        if (!valid) continue;
        const start = BigInt(req.step);
        assert.equal(result.streamId, req.streamId);
        assert.equal(result.nextStep, wire(start + BigInt(req.count ?? 1)));
        assert.equal(result.rngAlgorithm, "splitmix64-v1");
        assert.equal(result.nextSeed, undefined);
        const values = req.count ? result.values : [result.value];
        assert.equal(values.length, req.count ?? 1);
        for (const [k, value] of values.entries()) {
          assert.equal(value, reference(req.streamId, start + BigInt(k)), call.req + " at offset " + k);
          verified++;
        }
      }
    }
  } finally { await host.close(); }
  const hash = path => createHash("sha256").update(readFileSync(path)).digest("hex");
  const report = { native: hash(file), wasm: hash(ENGINE_WASM), requests: rows.length,
    rejected: rows.filter(x => !x.valid).length, verified, transcript: digest.digest("hex") };
  const out = resolve(process.env.PCT_MATH_QA_DIR || join(dirname(fileURLToPath(import.meta.url)), "..", "target", "math-stress"));
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, "numbered-draw.json"), JSON.stringify(report, null, 2) + "\n");
  console.log(report);
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await run();
