#!/usr/bin/env node
// Native-vs-WASM parity suite:
// 1. 100% of date-core golden cases (13,965) + 100% of percent-core golden cases (10,661)
//    across TZ=UTC, TZ=America/New_York, TZ=Africa/Cairo — native api_bridge vs engine.wasm.
// 2. 200,000 seeded random requests (seed=20261129) across date.* and percent.* — native vs WASM.
// 3. Cap and cap+1 edge checks for every op class (64 KiB, 256 KiB, 4.5 MiB, 6.5 MiB).
// 4. Invalid UTF-8, malformed JSON, unknown op, unknown fields, trailing bytes checks.
// 5. float_roundtrip last-bit IEEE-754 parity checks.
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ENGINE_WASM = join(ROOT, "target", "engine", "engine.wasm");
const BRIDGE_BIN = join(
  ROOT,
  "target",
  "release",
  "examples",
  process.platform === "win32" ? "api_bridge.exe" : "api_bridge"
);

const TIME_ZONES = ["UTC", "America/New_York", "Africa/Cairo"];
const RANDOM_COUNT = 200_000;
const RANDOM_SEED = 20261129;

const DATE_OP_MAP = {
  calc_days_between: "date.days_between",
  calc_add_subtract: "date.add_subtract",
  calc_business_days: "date.business_days",
  calc_age: "date.age",
  calc_date_info: "date.date_info",
  calc_countdown: "date.countdown",
  holidays_in_range: "date.holidays_in_range",
  month_grid: "date.month_grid",
  validate_calendar: "date.validate_calendar",
};

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8");

class WasmEngine {
  constructor(instance) {
    this.exports = instance.exports;
    if (this.exports.pc_abi() !== 1) {
      throw new Error(`Unexpected WASM ABI version: ${this.exports.pc_abi()}`);
    }
  }

  callBytes(opBytes, reqBytes) {
    const total = opBytes.length + reqBytes.length;
    const ptr = this.exports.pc_in(total);
    if (ptr === 0) {
      // Oversize input (> MAX_INPUT_BYTES): probe op alone to preserve unknown_op vs request_too_large order.
      const probePtr = this.exports.pc_in(opBytes.length);
      if (probePtr === 0) {
        return '{"ok":"false","error":{"code":"unknown_op","field":null,"message":"Unknown operation."}}';
      }
      new Uint8Array(this.exports.memory.buffer, probePtr, opBytes.length).set(opBytes);
      const probeLen = this.exports.pc_call(opBytes.length, 0);
      const probeOutPtr = this.exports.pc_out();
      const probeResp = decoder.decode(
        new Uint8Array(this.exports.memory.buffer, probeOutPtr, probeLen)
      );
      if (probeResp.includes('"unknown_op"')) return probeResp;
      return '{"ok":"false","error":{"code":"request_too_large","field":null,"message":"Request exceeds the maximum allowed byte size for this operation."}}';
    }
    const mem = new Uint8Array(this.exports.memory.buffer, ptr, total);
    mem.set(opBytes, 0);
    mem.set(reqBytes, opBytes.length);
    const outLen = this.exports.pc_call(opBytes.length, reqBytes.length);
    const outPtr = this.exports.pc_out();
    return decoder.decode(new Uint8Array(this.exports.memory.buffer, outPtr, outLen));
  }

  call(op, req) {
    return this.callBytes(encoder.encode(op), encoder.encode(req));
  }
}

class NativeBridge {
  constructor(tz) {
    this.proc = spawn(BRIDGE_BIN, [], {
      cwd: ROOT,
      env: { ...process.env, TZ: tz },
      stdio: ["pipe", "pipe", "inherit"],
    });
    this.buffer = "";
    this.pending = [];
    this.proc.stdout.setEncoding("utf8");
    this.proc.stdout.on("data", (chunk) => {
      this.buffer += chunk;
      let idx;
      while ((idx = this.buffer.indexOf("\n")) !== -1) {
        const line = this.buffer.slice(0, idx);
        this.buffer = this.buffer.slice(idx + 1);
        const resolveNext = this.pending.shift();
        if (resolveNext) resolveNext(line);
      }
    });
  }

  async callBatch(items) {
    const promises = items.map(
      () => new Promise((res) => this.pending.push(res))
    );
    const payload =
      items
        .map((it) =>
          it.hex
            ? JSON.stringify({ opHex: it.opHex, reqHex: it.reqHex })
            : JSON.stringify({ op: it.op, req: it.req })
        )
        .join("\n") + "\n";
    if (!this.proc.stdin.write(payload)) {
      await new Promise((res) => this.proc.stdin.once("drain", res));
    }
    return Promise.all(promises);
  }

  async close() {
    this.proc.stdin.end();
    await new Promise((res) => this.proc.once("close", res));
  }
}

function buildBridge() {
  const r = spawnSync(
    "cargo",
    ["build", "-p", "pcalc-api", "--release", "--example", "api_bridge", "--locked"],
    { cwd: ROOT, stdio: "inherit" }
  );
  if (r.error) throw r.error;
  if (r.status !== 0) process.exit(r.status ?? 1);
}

// Deterministic xorshift32 PRNG
function makeRng(seed) {
  let state = seed >>> 0;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 0x100000000;
  };
}

function mapPercentGoldenToApi(c) {
  const numLit = (s) => {
    if (s === "NaN" || s === "Infinity" || s === "-Infinity") {
      return JSON.stringify(s); // non-finite string rejected consistently by native & WASM
    }
    return s;
  };
  switch (c.f) {
    case "formatDecimal":
      return {
        op: "percent.what",
        req: `{"percent":100,"number":${numLit(c.a[0])}}`,
        finite: !["NaN", "Infinity", "-Infinity"].includes(c.a[0]),
        kind: "formatDecimal",
      };
    case "percentageChange":
      return {
        op: "percent.change",
        req: `{"originalValue":${numLit(c.a[0])},"newValue":${numLit(c.a[1])}}`,
        finite: c.a.every((x) => !["NaN", "Infinity", "-Infinity"].includes(x)),
        kind: c.f,
      };
    case "percentageOfTotal":
      return {
        op: "percent.percent",
        req: `{"part":${numLit(c.a[0])},"total":${numLit(c.a[1])}}`,
        finite: c.a.every((x) => !["NaN", "Infinity", "-Infinity"].includes(x)),
        kind: c.f,
      };
    case "percentagePortion":
      return {
        op: "percent.what",
        req: `{"percent":${numLit(c.a[0])},"number":${numLit(c.a[1])}}`,
        finite: c.a.every((x) => !["NaN", "Infinity", "-Infinity"].includes(x)),
        kind: c.f,
      };
    case "discount":
      return {
        op: "percent.discount",
        req: `{"price":${numLit(c.a[0])},"discountPercent":${numLit(c.a[1])}}`,
        finite: c.a.every((x) => !["NaN", "Infinity", "-Infinity"].includes(x)),
        kind: c.f,
      };
    case "originalValue":
      return {
        op: "percent.base",
        req: `{"value":${numLit(c.a[0])},"percent":${numLit(c.a[1])}}`,
        finite: c.a.every((x) => !["NaN", "Infinity", "-Infinity"].includes(x)),
        kind: c.f,
      };
    default:
      throw new Error(`Unknown percent golden op: ${c.f}`);
  }
}

function generateRandomRequests(count, seed) {
  const rng = makeRng(seed);
  const pick = (arr) => arr[Math.floor(rng() * arr.length)];
  const randInt = (lo, hi) => lo + Math.floor(rng() * (hi - lo + 1));
  const randDate = () => {
    const y = String(randInt(1900, 2100)).padStart(4, "0");
    const m = String(randInt(1, 12)).padStart(2, "0");
    const d = String(randInt(1, 31)).padStart(2, "0"); // intentionally includes invalid days like Feb 30
    return `${y}-${m}-${d}`;
  };
  const randFloat = () => {
    const mode = Math.floor(rng() * 6);
    if (mode === 0) return pick([0, -0, 1, -1, 0.005, -0.005, 1.005, 0.49999999999999994, 1e21, 1e308, -1e308]);
    if (mode === 1) return Number(((rng() - 0.5) * 1000).toFixed(4));
    if (mode === 2) return (rng() - 0.5) * 1e6;
    if (mode === 3) return randInt(-500, 500);
    if (mode === 4) return rng() * 100;
    return Math.pow(10, randInt(-10, 10)) * (rng() - 0.5);
  };

  const out = new Array(count);
  for (let i = 0; i < count; i++) {
    const which = i % 16;
    switch (which) {
      case 0:
        out[i] = {
          op: "date.days_between",
          req: JSON.stringify({
            startDate: randDate(),
            endDate: randDate(),
            includeEndDay: rng() < 0.5,
          }),
        };
        break;
      case 1:
        out[i] = {
          op: "date.add_subtract",
          req: JSON.stringify({
            date: randDate(),
            operation: pick(["add", "subtract"]),
            days: String(randInt(0, 5000)),
            months: String(randInt(0, 60)),
            years: String(randInt(0, 20)),
          }),
        };
        break;
      case 2:
        out[i] = {
          op: "date.business_days",
          req: JSON.stringify({
            startDate: randDate(),
            endDate: randDate(),
            includeEndDay: rng() < 0.5,
            calendar: { preset: pick(["none", "us", "uk", "eg"]) },
          }),
        };
        break;
      case 3:
        out[i] = {
          op: "date.age",
          req: JSON.stringify({ birthDate: randDate(), asOfDate: randDate() }),
        };
        break;
      case 4:
        out[i] = {
          op: "date.date_info",
          req: JSON.stringify({ date: randDate() }),
        };
        break;
      case 5:
        out[i] = {
          op: "date.countdown",
          req: JSON.stringify({
            targetDate: randDate(),
            targetTime: `${String(randInt(0, 23)).padStart(2, "0")}:${String(randInt(0, 59)).padStart(2, "0")}`,
            nowEpochMs: randInt(1_500_000_000, 1_900_000_000) * 1000,
            utcOffsetMinutes: pick([-300, 0, 120, 330]),
          }),
        };
        break;
      case 6:
        out[i] = {
          op: "date.month_grid",
          req: JSON.stringify({
            year: randInt(1970, 2050),
            month: randInt(1, 12),
            firstDayOfWeek: pick(["sunday", "monday", "saturday"]),
            calendar: { preset: pick(["none", "us", "uk", "eg"]) },
          }),
        };
        break;
      case 7:
        out[i] = {
          op: "percent.change",
          req: JSON.stringify({ originalValue: randFloat(), newValue: randFloat() }),
        };
        break;
      case 8:
        out[i] = {
          op: "percent.percent",
          req: JSON.stringify({ part: randFloat(), total: randFloat() }),
        };
        break;
      case 9:
        out[i] = {
          op: "percent.what",
          req: JSON.stringify({ percent: randFloat(), number: randFloat() }),
        };
        break;
      case 10:
        out[i] = {
          op: "percent.discount",
          req: JSON.stringify({ price: randFloat(), discountPercent: randFloat() }),
        };
        break;
      case 11:
        out[i] = {
          op: "percent.base",
          req: JSON.stringify({ value: randFloat(), percent: randFloat() }),
        };
        break;
      case 12:
        out[i] = {
          op: "percent.markup",
          req: JSON.stringify({ cost: randFloat(), sellingPrice: randFloat() }),
        };
        break;
      case 13:
        out[i] = {
          op: "percent.tax",
          req: JSON.stringify({
            amount: randFloat(),
            ratePercent: randFloat(),
            mode: pick(["add", "extract"]),
          }),
        };
        break;
      case 14:
        out[i] = {
          op: "percent.tip",
          req: JSON.stringify({
            bill: randFloat(),
            tipPercent: randFloat(),
            people: pick([-1, 0, 0.5, 1, 2, 3, 4, 7, 12]),
          }),
        };
        break;
      default:
        out[i] = {
          op: pick(["meta.versions", "unknown.op", "date.validate_calendar"]),
          req: pick(["{}", '{"preset":"us"}', '{"bad":1}', "not-json"]),
        };
        break;
    }
  }
  return out;
}

async function main() {
  if (!existsSync(ENGINE_WASM)) {
    throw new Error(`Missing ${ENGINE_WASM}; run node scripts/build-wasm.mjs first`);
  }
  buildBridge();

  const wasmBytes = readFileSync(ENGINE_WASM);
  const wasmMod = await WebAssembly.compile(wasmBytes);

  const dateGolden = JSON.parse(
    readFileSync(join(ROOT, "crates/date-core/tests/fixtures/golden.json"), "utf8")
  );
  const pctGolden = JSON.parse(
    readFileSync(join(ROOT, "crates/percent-core/tests/fixtures/golden.json"), "utf8")
  );

  const dateItems = dateGolden.cases.map((c) => ({
    op: DATE_OP_MAP[c.op],
    req: JSON.stringify(c.req),
    wantRes: JSON.stringify(c.res),
  }));
  const pctItems = pctGolden.map((c) => ({
    ...mapPercentGoldenToApi(c),
    want: c.r,
  }));

  const tzDigests = [];

  // 1. Replay 100% of date-core (13,965) + percent-core (10,661) golden cases in 3 TZs
  for (const tz of TIME_ZONES) {
    process.env.TZ = tz;
    const wasm = new WasmEngine(await WebAssembly.instantiate(wasmMod, {}));
    const bridge = new NativeBridge(tz);
    const hash = createHash("sha256");

    const BATCH = 2000;
    for (let i = 0; i < dateItems.length; i += BATCH) {
      const slice = dateItems.slice(i, i + BATCH);
      const nativeOuts = await bridge.callBatch(slice);
      for (let j = 0; j < slice.length; j++) {
        const item = slice[j];
        const wasmOut = wasm.call(item.op, item.req);
        const natOut = nativeOuts[j];
        if (wasmOut !== natOut) {
          throw new Error(
            `date golden #${i + j} (${item.op}, TZ=${tz}) native != WASM:\n native: ${natOut}\n wasm:   ${wasmOut}`
          );
        }
        if (wasmOut !== item.wantRes) {
          throw new Error(
            `date golden #${i + j} (${item.op}, TZ=${tz}) != fixture:\n want: ${item.wantRes}\n got:  ${wasmOut}`
          );
        }
        hash.update(wasmOut);
        hash.update("\n");
      }
    }

    for (let i = 0; i < pctItems.length; i += BATCH) {
      const slice = pctItems.slice(i, i + BATCH);
      const nativeOuts = await bridge.callBatch(slice);
      for (let j = 0; j < slice.length; j++) {
        const item = slice[j];
        const wasmOut = wasm.call(item.op, item.req);
        const natOut = nativeOuts[j];
        if (wasmOut !== natOut) {
          throw new Error(
            `percent golden #${i + j} (${item.op}, TZ=${tz}) native != WASM:\n native: ${natOut}\n wasm:   ${wasmOut}`
          );
        }
        if (item.finite) {
          const parsed = JSON.parse(wasmOut);
          if (item.kind === "formatDecimal") {
            if (parsed.ok === "true" && parsed.result.label !== item.want) {
              throw new Error(
                `percent golden #${i + j} formatDecimal mismatch: want ${item.want}, got ${parsed.result.label}`
              );
            }
          } else if (item.want && typeof item.want === "object") {
            if (item.want.ok === false) {
              if (parsed.ok !== "false" || parsed.error.message !== item.want.error) {
                throw new Error(
                  `percent golden #${i + j} error mismatch: want ${JSON.stringify(item.want)}, got ${wasmOut}`
                );
              }
            } else if (parsed.ok === "true") {
              if (parsed.result.label !== item.want.label) {
                throw new Error(
                  `percent golden #${i + j} label mismatch: want ${item.want.label}, got ${parsed.result.label}`
                );
              }
              if (item.want.copyText && parsed.result.copyText !== item.want.copyText) {
                throw new Error(
                  `percent golden #${i + j} copyText mismatch: want ${item.want.copyText}, got ${parsed.result.copyText}`
                );
              }
            }
          }
        }
        hash.update(wasmOut);
        hash.update("\n");
      }
    }

    await bridge.close();
    const digest = hash.digest("hex");
    tzDigests.push({ tz, digest });
  }

  for (let i = 1; i < tzDigests.length; i++) {
    if (tzDigests[i].digest !== tzDigests[0].digest) {
      throw new Error(
        `Time zone digest mismatch: ${tzDigests[0].tz}=${tzDigests[0].digest} vs ${tzDigests[i].tz}=${tzDigests[i].digest}`
      );
    }
  }
  console.log(
    `check-wasm: golden parity OK (${dateItems.length} date + ${pctItems.length} percent = ${dateItems.length + pctItems.length} cases x ${TIME_ZONES.length} TZs, digest=${tzDigests[0].digest.slice(0, 16)}...).`
  );

  // 2. 200,000 seeded random requests (seed=20261129)
  const wasm = new WasmEngine(await WebAssembly.instantiate(wasmMod, {}));
  const bridge = new NativeBridge("UTC");
  const randomItems = generateRandomRequests(RANDOM_COUNT, RANDOM_SEED);
  const RAND_BATCH = 5000;
  for (let i = 0; i < randomItems.length; i += RAND_BATCH) {
    const slice = randomItems.slice(i, i + RAND_BATCH);
    const nativeOuts = await bridge.callBatch(slice);
    for (let j = 0; j < slice.length; j++) {
      const wasmOut = wasm.call(slice[j].op, slice[j].req);
      if (wasmOut !== nativeOuts[j]) {
        throw new Error(
          `random #${i + j} (${slice[j].op} ${slice[j].req}) mismatch:\n native: ${nativeOuts[j]}\n wasm:   ${wasmOut}`
        );
      }
    }
  }
  console.log(
    `check-wasm: ${RANDOM_COUNT} seeded random requests (seed=${RANDOM_SEED}) 100% byte-identical native vs WASM.`
  );

  // 3. Cap and cap+1 edges for every op class
  const capCases = [
    ["date.days_between", 64 * 1024],
    ["percent.change", 64 * 1024],
    ["meta.versions", 64 * 1024],
    ["history.validate_entry", 64 * 1024],
    ["settings.validate", 256 * 1024],
    ["state.validate", 256 * 1024],
    ["countdowns.validate", 256 * 1024],
    ["history.validate_doc", 4_718_592],
    ["notes.validate", 6_815_744],
  ];
  for (const [op, cap] of capCases) {
    const atCap = "{}" + " ".repeat(cap - 2);
    const overCap = "{}" + " ".repeat(cap - 1);
    const [natAt, natOver] = await bridge.callBatch([
      { op, req: atCap },
      { op, req: overCap },
    ]);
    const wasmAt = wasm.call(op, atCap);
    const wasmOver = wasm.call(op, overCap);
    if (wasmAt !== natAt) {
      throw new Error(`cap exact (${op}, ${cap}) native != WASM`);
    }
    if (wasmAt.includes('"request_too_large"')) {
      throw new Error(`cap exact (${op}, ${cap}) wrongly returned request_too_large`);
    }
    if (wasmOver !== natOver) {
      throw new Error(`cap+1 (${op}, ${cap + 1}) native != WASM`);
    }
    if (!wasmOver.includes('"request_too_large"')) {
      throw new Error(`cap+1 (${op}, ${cap + 1}) did not return request_too_large: ${wasmOver}`);
    }
  }
  console.log(`check-wasm: ${capCases.length} cap / cap+1 edge pairs verified byte-identical.`);

  // 4. Invalid UTF-8, malformed JSON, unknown op, unknown fields, trailing bytes
  const edgeBytes = [
    { opHex: Buffer.from("percent.change").toString("hex"), reqHex: "fffe" },
    { opHex: "ff", reqHex: Buffer.from("{}").toString("hex") },
    { opHex: Buffer.from("unknown.op").toString("hex"), reqHex: Buffer.from("{}").toString("hex") },
    { opHex: Buffer.from("percent.change").toString("hex"), reqHex: Buffer.from('{"originalValue":1,"newValue":2,"extra":3}').toString("hex") },
    { opHex: Buffer.from("percent.change").toString("hex"), reqHex: Buffer.from('{"originalValue":1,"newValue":2}{}').toString("hex") },
    { opHex: Buffer.from("date.age").toString("hex"), reqHex: Buffer.from("{bad json").toString("hex") },
  ];
  const natEdges = await bridge.callBatch(edgeBytes.map((e) => ({ hex: true, ...e })));
  for (let i = 0; i < edgeBytes.length; i++) {
    const opB = Buffer.from(edgeBytes[i].opHex, "hex");
    const reqB = Buffer.from(edgeBytes[i].reqHex, "hex");
    const wasmOut = wasm.callBytes(opB, reqB);
    if (wasmOut !== natEdges[i]) {
      throw new Error(`edge #${i} native != WASM:\n native: ${natEdges[i]}\n wasm:   ${wasmOut}`);
    }
    if (!wasmOut.includes('"ok":"false"')) {
      throw new Error(`edge #${i} expected ok:false, got ${wasmOut}`);
    }
  }
  console.log(`check-wasm: ${edgeBytes.length} invalid UTF-8 / malformed / unknown-field edge checks passed.`);

  // 5. float_roundtrip last-bit check
  const floatCases = [
    "0.49999999999999994",
    "0.30000000000000004",
    "1.005",
    "562949953421312.1",
    "2.2250738585072014e-308",
    "5e-324",
    "9007199254740991",
    "1.7976931348623157e308",
  ].map((raw) => ({
    op: "percent.what",
    req: `{"percent":100,"number":${raw}}`,
    raw,
  }));
  const natFloats = await bridge.callBatch(floatCases);
  for (let i = 0; i < floatCases.length; i++) {
    const wasmOut = wasm.call(floatCases[i].op, floatCases[i].req);
    if (wasmOut !== natFloats[i]) {
      throw new Error(
        `float_roundtrip (${floatCases[i].raw}) native != WASM:\n native: ${natFloats[i]}\n wasm:   ${wasmOut}`
      );
    }
    const parsed = JSON.parse(wasmOut);
    if (parsed.ok !== "true") {
      throw new Error(`float_roundtrip (${floatCases[i].raw}) failed: ${wasmOut}`);
    }
    if (parsed.result.value !== Number(floatCases[i].raw)) {
      throw new Error(
        `float_roundtrip (${floatCases[i].raw}) value mismatch: got ${parsed.result.value}`
      );
    }
  }
  await bridge.close();
  console.log(`check-wasm: ${floatCases.length} float_roundtrip last-bit checks passed.`);
  console.log("check-wasm OK: ALL PARITY CHECKS PASSED.");
}

main().catch((err) => {
  console.error(`check-wasm FAIL: ${err.message}`);
  process.exit(1);
});
