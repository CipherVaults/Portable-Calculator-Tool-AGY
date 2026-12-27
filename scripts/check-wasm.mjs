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
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { MAX_WASM_BYTES } from "./wasm-limits.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const ENGINE_WASM = join(ROOT, "target", "engine", "engine.wasm");
let bridgeBinary;

const TIME_ZONES = ["UTC", "America/New_York", "Africa/Cairo"];
const RANDOM_COUNT = 200_000;
const RANDOM_SEED = 20261129;
const CALC_RANDOM_COUNT = 50_000;
const CALC_RANDOM_SEED = 20261204;
const M5_RANDOM_COUNT = 20_000;
const M5_RANDOM_SEED = 20261205;
const M6_RANDOM_COUNT = 5_000;
const M6_RANDOM_SEED = 20261206;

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

export class WasmEngine {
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

export class NativeBridge {
  constructor(tz) {
    this.proc = spawn(bridgeBinary ?? buildBridge(), [], {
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

  async callOne(op, req) {
    const [response] = await this.callBatch([{ op, req }]);
    return response;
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

// Ask Cargo which executable this build actually produced. A default path
// can point at a previous revision when a shared target directory is in use.
export function buildBridge() {
  const r = spawnSync(
    "cargo",
    ["build", "-p", "pcalc-api", "--release", "--example", "api_bridge", "--locked",
      "--message-format=json-render-diagnostics"],
    { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], maxBuffer: 8 * 1024 * 1024 }
  );
  if (r.error) throw r.error;
  if (r.status !== 0) process.exit(r.status ?? 1);
  const artifacts = r.stdout.trim().split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line))
    .filter(m => m.reason === "compiler-artifact" && m.target?.name === "api_bridge"
      && m.target.kind.includes("example") && m.executable);
  if (artifacts.length !== 1 || !existsSync(artifacts[0].executable))
    throw new Error("Cargo did not produce one native calculation bridge");
  bridgeBinary = artifacts[0].executable;
  return bridgeBinary;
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

function constantCases() {
  const tsv = readFileSync(join(ROOT, "crates/pcalc-api/data/constants-2022.tsv"), "utf8");
  const cases = [{ op: "database.lookup", req: '{"library":"constants"}', expectOk: true }];
  for (const line of tsv.trimEnd().split(/\r?\n/)) {
    const [name, value, , uncertainty, symbol, , reference] = line.split("\t");
    const definitionExact = uncertainty === "(exact)";
    const expectFields = {
      name, value, reference, definitionExact,
      standardUncertainty: definitionExact ? "0" : uncertainty,
      constantsEdition: "NIST-CODATA-2022", errorEstimate: null, rigorousBound: null,
    };
    for (const key of symbol === "-" ? [name] : [name, symbol]) {
      cases.push(
        { op: "database.lookup", req: JSON.stringify({ library: "constants", key }), expectOk: true, expectFields },
        { op: "calc.worksheet", req: JSON.stringify({ action: "constant", key }), expectOk: true, expectFields },
      );
    }
  }
  for (const key of ["g", "H", "C", "f", "-"]) {
    cases.push(
      { op: "database.lookup", req: JSON.stringify({ library: "constants", key }), expectOk: false, expectCode: "not_found" },
      { op: "calc.worksheet", req: JSON.stringify({ action: "constant", key }), expectOk: false, expectCode: "domain_error" },
    );
  }
  return cases;
}

function getCalcGoldenCases() {
  const window = {xMin:-4,xMax:4,yMin:-3,yMax:3};
  const functions = [{id:"u",expression:"x^3-x"},{id:"v",expression:"x/5-0.5"}];
  const solve = {functions,window,selectedId:"u"};
  const graphCases = [
    ...["root","maximum","minimum","yIntercept","intersection","xCal","yCal","integral","absoluteIntegral","areaBetween"].map(action=>{
      const req = {...solve,action};
      if (["xCal","yCal"].includes(action)) req.input=0.37;
      if (["areaBetween","intersection"].includes(action)) req.otherId="v";
      if (["areaBetween","integral","absoluteIntegral"].includes(action)) req.bounds=[-1,1];
      return ["graph.solve",req];
    }),
    ...[[4,0,9,0,0,-36],[6.5,-5,6.5,0,0,-36],[1,0,1,0,0,-4],[1,0,-1,0,0,-1],[0,0,1,-4,0,0],[1,0,-1,0,0,0]].map(coefficients=>
      ["graph.conic.analyze",{model:"general",coefficients,window,pixelWidth:64}]),
    ...[0,1,2].map(frameIndex=>["graph.dynamic.frame",{functions:[{id:"f",expression:"A*x^2"}],parameter:{id:"A",start:-1,end:1,step:1},window,pixelWidth:64,frameIndex}]),
    ...["union", "intersection"].map(region=>["graph.dynamic.frame", {
      functions:[{id:"f1",expression:"y>Ax,[−1,1]"}, {id:"f2",expression:"x≤2"}],
      parameter:{id:"A",start:1,end:-1,step:-1},region,window,pixelWidth:64,frameIndex:2,
    }]),
    ["graph.dynamic.frame", {functions:[{id:"f1",expression:"A*x+B,[B=1,2]"}],
      parameter:{id:"A",start:0,end:1,step:0.2},window,pixelWidth:64,frameIndex:3}],
    ...["polar","parametric"].map(plotType=>["graph.projectedTable",{plotType,functions:[{id:"p",expression:"sin(t)",xExpression:"cos(t)"}],
      parameterStart:0,parameterStep:15,count:13,angleUnit:"deg"}]),
  ];
  return [
    ...graphCases.map(([op,req])=>({op,req:JSON.stringify(req),expectOk:true})),
    {
      op: "calc.recurrence.table",
      req: JSON.stringify({
        rules: [{ id: "a", order: 0, rhs: "n", seeds: [] }],
        initialIndex: 0, start: 0, step: 1, count: 999,
      }),
      expectOk: true,
      expectFields: { completed: 999, work: 999 },
    },
    ...constantCases(),
    ...[
      ["molar gas constant", "8.31446261815324", true, "0", "exact"],
      ["reduced Planck constant", "1.054571817646156391262428003302281e-34", true, "0", "approximate"],
      ["speed of light in vacuum", "299792458", true, "0", "exact"],
      ["Newtonian constant of gravitation", "6.67430e-11", false, "0.00015e-11", "approximate"],
    ].map(([key, value, definitionExact, standardUncertainty, exactness]) => ({
      op: "database.lookup",
      req: JSON.stringify({ library: "constants", key }),
      expectOk: true,
      expectFields: {
        value, definitionExact, standardUncertainty, exactness,
        constantsEdition: "NIST-CODATA-2022", errorEstimate: null, rigorousBound: null,
      },
    })),
    // Exact 34-digit decimal arithmetic & half-even rounding
    { op: "calc.scientific.eval", req: '{"expression":"0.1 + 0.2","angleUnit":"deg"}', expectOk: true, expectValue: "0.3" },
    { op: "calc.scientific.eval", req: '{"expression":"1 / 3","angleUnit":"deg"}', expectOk: true, expectValue: "0.3333333333333333333333333333333333" },
    { op: "calc.scientific.eval", req: '{"expression":"2 / 3","angleUnit":"deg"}', expectOk: true, expectValue: "0.6666666666666666666666666666666667" },
    { op: "calc.scientific.eval", req: '{"expression":"sqrt(2)","angleUnit":"deg"}', expectOk: true, expectValue: "1.414213562373095048801688724209698" },
    { op: "calc.scientific.eval", req: '{"expression":"cbrt(-8)","angleUnit":"deg"}', expectOk: true, expectValue: "-2" },
    { op: "calc.scientific.eval", req: '{"expression":"2^3^2","angleUnit":"deg"}', expectOk: true, expectValue: "512" },
    { op: "calc.scientific.eval", req: '{"expression":"-2^2","angleUnit":"deg"}', expectOk: true, expectValue: "-4" },
    { op: "calc.scientific.eval", req: '{"expression":"3(4+5)","angleUnit":"deg"}', expectOk: true, expectValue: "27" },
    // Editing uses the UTF-8 source range reported by the document endpoint.
    ...[["1+*2", [2, 3]], ["  π+*2 ", [5, 6]], ["π+🎲", [3, 7]]].map(([source, expectSpan]) => ({
      op: "calc.scientific.document",
      req: JSON.stringify({ version: 1, root: { kind: "expression", source } }),
      expectOk: false, expectCode: "domain_error", expectSpan,
    })),
    // Named Distribution results include normalized bounds and must not alias uppercase memories.
    { op: "calc.scientific.document", req: JSON.stringify({ version: 1, root: {kind: "expression",
      source:"P+p+(x2InvN-x1InvN)+xInv+zLow+zUp+tLow+tUp"}, bindings: {
        P:"9",p:"0.25",xInv:"1",x1InvN:"3",x2InvN:"7",zLow:"-1",zUp:"2",tLow:"-3",tUp:"4"
      }}), expectOk: true, expectValue: "16.25" },
    ...[{kind:"normal",mean:4,sigma:2}, {kind:"studentT",df:10}].map(family => ({
      op:"calc.stats", req:JSON.stringify({action:"distributionBatch",family,queries:[
        {kind:"interval",lo:-2,hi:8},{kind:"cdf",x:4},{kind:"survival",x:6},{kind:"inverse",p:0.5}
      ]}), expectOk:true,
    })),
    // Preserve tiny positive discrete events and strict bounds alongside
    // impossible outcomes on both sides of the raw ABI.
    ...[
      [{kind:"geometric",p:0.5},2001],
      [{kind:"poisson",lambda:1},200],
      [{kind:"hypergeometric",population:100000,successes:200,draws:200},200],
    ].map(([family,k]) => ({
      op:"calc.stats", req:JSON.stringify({action:"distributionBatch",family,queries:[
        {kind:"rightInclusive",x:k},{kind:"survival",x:k-1},{kind:"density",x:k},
        {kind:"interval",lo:k,hi:k+1},{kind:"cdf",x:-1},{kind:"rightInclusive",x:1e9}
      ]}), expectOk:true,
    })),
    { op:"calc.stats", req:JSON.stringify({action:"distribution",family:{kind:"normal",mean:-1e308,sigma:1e308},
      query:{kind:"cdf",x:1e308}}), expectOk:true },
    // Reject ambiguous literals before implicit multiplication, including raw document fallback.
    ...["1.2.3", ".2.8", "1..3", "1e2.5", "12 345", "2 1/3", "1\u202f000"].flatMap(expression => [
      { op: "calc.scientific.eval", req: JSON.stringify({ expression, angleUnit: "deg" }), expectOk: false, expectCode: "syntax_error" },
      { op: "calc.scientific.document", req: JSON.stringify({ version: 1, root: { kind: "expression", source: expression } }), expectOk: false, expectCode: "domain_error" },
    ]),
    { op: "calc.scientific.eval", req: '{"expression":"1.2 * .3","angleUnit":"deg"}', expectOk: true, expectValue: "0.36" },
    { op: "calc.scientific.eval", req: '{"expression":"2sin(30)","angleUnit":"deg"}', expectOk: true, expectValue: "1" },
    // Exact trig reduction (Deg & Grad) + poles
    { op: "calc.scientific.eval", req: '{"expression":"sin(30)","angleUnit":"deg"}', expectOk: true, expectValue: "0.5" },
    { op: "calc.scientific.eval", req: '{"expression":"cos(90)","angleUnit":"deg"}', expectOk: true, expectValue: "0" },
    { op: "calc.scientific.eval", req: '{"expression":"sin(180)","angleUnit":"deg"}', expectOk: true, expectValue: "0" },
    { op: "calc.scientific.eval", req: '{"expression":"tan(45)","angleUnit":"deg"}', expectOk: true, expectValue: "1" },
    { op: "calc.scientific.eval", req: '{"expression":"cos(100)","angleUnit":"grad"}', expectOk: true, expectValue: "0" },
    { op: "calc.scientific.eval", req: '{"expression":"tan(50)","angleUnit":"grad"}', expectOk: true, expectValue: "1" },
    { op: "calc.scientific.eval", req: '{"expression":"asin(0.5)","angleUnit":"deg"}', expectOk: true, expectValue: "30" },
    { op: "calc.scientific.eval", req: '{"expression":"atan(1)","angleUnit":"deg"}', expectOk: true, expectValue: "45" },
    { op: "calc.scientific.eval", req: '{"expression":"tan(90)","angleUnit":"deg"}', expectOk: false, expectCode: "domain_error" },
    { op: "calc.scientific.eval", req: '{"expression":"tan(100)","angleUnit":"grad"}', expectOk: false, expectCode: "domain_error" },
    // Known rational multiples of pi. Exact turns reduce to sin(pi/8)
    // and a pole. The two adjacent tangent values use 170-digit mpmath.
    { op: "calc.scientific.eval", req: '{"expression":"sin((1e35+1/8)*pi)","angleUnit":"rad"}', expectOk: true, expectValue: "0.3826834323650897717284599840303989" },
    { op: "calc.scientific.eval", req: '{"expression":"tan((1e37+1/2)*pi)","angleUnit":"rad"}', expectOk: false, expectCode: "domain_error" },
    { op: "calc.scientific.eval", req: '{"expression":"tan(0.5000000000000000000000000000000001*pi)","angleUnit":"rad"}', expectOk: true, expectValue: "-3183098861837906715377675267450287" },
    { op: "calc.scientific.eval", req: '{"expression":"tan(0.4999999999999999999999999999999999*pi)","angleUnit":"rad"}', expectOk: true, expectValue: "3183098861837906715377675267450287" },
    // tan(pi/2 + r) = -cot(r). At r = ±1e-34 the first term suffices to 34 digits.
    { op: "calc.scientific.eval", req: '{"expression":"tan(pi/2+1e-34)","angleUnit":"rad"}', expectOk: true, expectValue: "-1e+34" },
    { op: "calc.scientific.eval", req: '{"expression":"tan(-pi/2-1e-34)","angleUnit":"rad"}', expectOk: true, expectValue: "1e+34" },
    { op: "calc.scientific.eval", req: '{"expression":"sin(acos(-1)-1e-34)","angleUnit":"rad"}', expectOk: true, expectValue: "1e-34" },
    // Below the i128 fraction limit the offset's sign still controls the pole.
    { op: "calc.scientific.eval", req: '{"expression":"tan(pi/2+1e-39)","angleUnit":"rad"}', expectOk: true, expectValue: "-1e+39" },
    { op: "calc.scientific.eval", req: '{"expression":"tan(-pi/2-1e-9999)","angleUnit":"rad"}', expectOk: true, expectValue: "1e+9999" },
    { op: "calc.scientific.eval", req: '{"expression":"cos(acos(0)-1e-9999)","angleUnit":"rad"}', expectOk: true, expectValue: "1e-9999" },
    { op: "calc.scientific.eval", req: '{"expression":"tan(pi/2+1e-39-1e-39)","angleUnit":"rad"}', expectOk: false, expectCode: "domain_error" },
    // tan((1/2+r)*pi) = -cot(r*pi). These use 232-digit references.
    { op: "calc.scientific.eval", req: '{"expression":"tan((1/2+1e-39)*pi)","angleUnit":"rad"}', expectOk: true, expectValue: "-3.183098861837906715377675267450287e+38" },
    { op: "calc.scientific.eval", req: '{"expression":"tan(pi*(1/2-1e-39))","angleUnit":"rad"}', expectOk: true, expectValue: "3.183098861837906715377675267450287e+38" },
    { op: "calc.scientific.eval", req: '{"expression":"tan(-7*pi/2+1e-38*pi)","angleUnit":"rad"}', expectOk: true, expectValue: "-3.183098861837906715377675267450287e+37" },
    // Transcendentals, combinatorics & Ans
    { op: "calc.scientific.eval", req: '{"expression":"exp(1)","angleUnit":"rad"}', expectOk: true, expectValue: "2.718281828459045235360287471352662" },
    { op: "calc.scientific.eval", req: '{"expression":"log10(1000)","angleUnit":"rad"}', expectOk: true, expectValue: "3" },
    { op: "calc.scientific.eval", req: '{"expression":"log2(1024)","angleUnit":"rad"}', expectOk: true, expectValue: "10" },
    { op: "calc.scientific.eval", req: '{"expression":"20!","angleUnit":"rad"}', expectOk: true, expectValue: "2432902008176640000" },
    { op: "calc.scientific.eval", req: '{"expression":"0.5!","angleUnit":"rad"}', expectOk: true, expectValue: "0.8862269254527580136490837416705726" },
    // mpmath 1.4.1 factorial on decimal strings at 140 digits, rounded once to 34.
    // At -3258 one step fits, two steps underflow and the integer itself is a pole.
    { op: "calc.scientific.eval", req: '{"expression":"fact(-1.000000000000000000000000000000001)","angleUnit":"rad"}', expectOk: true, expectValue: "-1000000000000000000000000000000001" },
    { op: "calc.scientific.eval", req: '{"expression":"factorial(9.000000000000000000000000000000001)","angleUnit":"deg"}', expectOk: true, expectValue: "362880.0000000000000000000000000008" },
    { op: "calc.scientific.eval", req: '{"expression":"(-3258.000000000000000000000000000001)!","angleUnit":"grad"}', expectOk: true, expectValue: "1.242161280842377413805576468514717e-9999" },
    { op: "calc.scientific.eval", req: '{"expression":"(-3258.000000000000000000000000000002)!","angleUnit":"deg"}', expectOk: false, expectCode: "underflow" },
    { op: "calc.scientific.eval", req: '{"expression":"(-3258)!","angleUnit":"rad"}', expectOk: false, expectCode: "domain_error" },
    { op: "calc.scientific.eval", req: '{"expression":"nPr(10, 3)","angleUnit":"rad"}', expectOk: true, expectValue: "720" },
    { op: "calc.scientific.eval", req: '{"expression":"nCr(52, 5)","angleUnit":"rad"}', expectOk: true, expectValue: "2598960" },
    { op: "calc.scientific.eval", req: '{"expression":"Ans + 8","angleUnit":"deg","ans":"34"}', expectOk: true, expectValue: "42" },
    // Overflow, underflow, divide-by-zero, depth cap
    { op: "calc.scientific.eval", req: '{"expression":"1e9999 * 10","angleUnit":"deg"}', expectOk: false, expectCode: "overflow" },
    { op: "calc.scientific.eval", req: '{"expression":"1e-9999 / 10","angleUnit":"deg"}', expectOk: false, expectCode: "underflow" },
    { op: "calc.scientific.eval", req: '{"expression":"1 / 0","angleUnit":"deg"}', expectOk: false, expectCode: "divide_by_zero" },
    { op: "calc.scientific.eval", req: '{"expression":"sqrt(-9)","angleUnit":"deg"}', expectOk: false, expectCode: "domain_error" },
    { op: "calc.scientific.eval", req: JSON.stringify({ expression: "(".repeat(70) + "1" + ")".repeat(70), angleUnit: "deg" }), expectOk: false, expectCode: "expression_too_deep" },
    // Standard calculator Windows %, immediate execution, repeat =, unary & memory
    { op: "calc.standard.eval", req: '{"keys":["2","0","0","add","1","0","percent","equals"]}', expectOk: true, expectDisplay: "220" },
    { op: "calc.standard.eval", req: '{"keys":["2","0","0","mul","1","0","percent","equals"]}', expectOk: true, expectDisplay: "20" },
    { op: "calc.standard.eval", req: '{"keys":["5","0","percent"]}', expectOk: true, expectDisplay: "0.5" },
    { op: "calc.standard.eval", req: '{"keys":["2","add","3","mul","4","equals"]}', expectOk: true, expectDisplay: "20" },
    { op: "calc.standard.eval", req: '{"keys":["5","add","3","equals","equals","equals"]}', expectOk: true, expectDisplay: "14" },
    { op: "calc.standard.eval", req: '{"keys":["4","reciprocal"]}', expectOk: true, expectDisplay: "0.25" },
    { op: "calc.standard.eval", req: '{"keys":["4","2","ms","clear","mr"]}', expectOk: true, expectDisplay: "42" },
    { op: "calc.standard.press", req: '{"key":"9"}', expectOk: true, expectDisplay: "9" },
    { op: "calc.scientific.press", req: '{"key":{"type":"set_expression","expression":"sin(30)"}}', expectOk: true },
    { op: "calc.memory", req: '{"action":"ms","value":"3.14159","label":"approx"}', expectOk: true },
    // M5 Programmer mode goldens
    { op: "prog.eval", req: '{"checkedSigned":true,"keys":[{"set_width":{"width":"dword"}},{"set_value":{"radix":"dec","value":"2147483647"}},"add",{"set_value":{"radix":"dec","value":"1"}},"equals"]}', expectOk: false, expectCode: "overflow" },
    { op: "prog.eval", req: '{"checkedSigned":true,"keys":[{"set_width":{"width":"dword"}},{"set_value":{"radix":"dec","value":"-2147483648"}},"div",{"set_value":{"radix":"dec","value":"-1"}},"equals"]}', expectOk: false, expectCode: "overflow" },
    { op: "prog.eval", req: '{"checkedSigned":true,"keys":[{"set_width":{"width":"dword"}},{"set_value":{"radix":"dec","value":"-2147483648"}},"div",{"set_value":{"radix":"dec","value":"3"}},"equals"]}', expectOk: true },
    { op: "prog.eval", req: '{"checkedSigned":true,"keys":[{"set_width":{"width":"dword"}},{"set_value":{"radix":"dec","value":"2147483648"}}]}', expectOk: false, expectCode: "overflow" },
    { op: "prog.eval", req: '{"checkedSigned":true,"keys":[{"set_width":{"width":"qword"}},{"set_value":{"radix":"hex","value":"FFFFFFFFFFFFFFFF"}},"add",{"set_value":{"radix":"dec","value":"1"}},"equals"]}', expectOk: true },
    { op: "prog.eval", req: '{"checkedSigned":true,"keys":[{"set_width":{"width":"qword"}},{"set_value":{"radix":"dec","value":"9223372036854775807"}},"mul",{"set_value":{"radix":"dec","value":"9223372036854775807"}},"equals"]}', expectOk: false, expectCode: "overflow" },
    { op: "prog.eval", req: '{"checkedSigned":true,"keys":[{"set_width":{"width":"byte"}},{"set_value":{"radix":"dec","value":"127"}},"add",{"set_value":{"radix":"dec","value":"1"}},"sub",{"set_value":{"radix":"dec","value":"1"}},"equals"]}', expectOk: false, expectCode: "overflow" },
    { op: "prog.eval", req: '{"keys":[{"set_width":{"width":"byte"}},{"set_radix":{"radix":"hex"}},"f","f"]}', expectOk: true },
    { op: "prog.eval", req: '{"keys":[{"set_width":{"width":"byte"}},"1","lsh","8","equals"]}', expectOk: true },
    { op: "prog.eval", req: '{"keys":[{"set_width":{"width":"byte"}},{"set_value":{"value":"80","radix":"hex"}},"div","1","negate","equals"]}', expectOk: true },
    { op: "prog.eval", req: '{"keys":[{"set_width":{"width":"byte"}},{"set_value":{"value":"81","radix":"hex"}},"rol_c"]}', expectOk: true },
    { op: "prog.toggle_bit", req: '{"index":63}', expectOk: true },
    { op: "prog.toggle_bit", req: '{"state":{"width":"byte"},"index":8}', expectOk: false, expectCode: "domain_error" },
    // M5 NIST SP 811 Unit Converter goldens
    { op: "units.catalog", req: '{}', expectOk: true },
    { op: "units.convert", req: '{"category":"length","from":"mi","to":"m","value":"1"}', expectOk: true, expectValue: "1609.344" },
    { op: "units.convert", req: '{"category":"mass","from":"lb","to":"kg","value":"1"}', expectOk: true, expectValue: "0.45359237" },
    { op: "units.convert", req: '{"category":"temperature","from":"C","to":"F","value":"100"}', expectOk: true, expectValue: "212" },
    { op: "units.convert", req: '{"category":"temperature","from":"C","to":"K","value":"-273.15"}', expectOk: true, expectValue: "0" },
    { op: "units.convert", req: '{"category":"data","from":"KiB","to":"B","value":"1"}', expectOk: true, expectValue: "1024" },
    { op: "units.convert", req: '{"category":"data","from":"KB","to":"B","value":"1"}', expectOk: true, expectValue: "1000" },
    { op: "units.convert", req: '{"category":"pressure","from":"atm","to":"Torr","value":"1"}', expectOk: true, expectValue: "760" },
    { op: "units.convert", req: '{"category":"angle","from":"deg","to":"grad","value":"90"}', expectOk: true, expectValue: "100" },
    { op: "units.convert", req: '{"category":"unknown","from":"m","to":"km","value":"1"}', expectOk: false, expectCode: "unknown_category" },
    // M6 Interactive Graphing goldens (bit-identical libm transcendentals, poles, roots, intersections, trace, table)
    { op: "graph.sample", req: '{"functions":[{"id":"f1","expression":"sin(x)","enabled":true},{"id":"f2","expression":"x^2 - 4","enabled":true}],"xMin":-10,"xMax":10,"yMin":-10,"yMax":10,"pixelWidth":400,"angleUnit":"rad"}', expectOk: true },
    { op: "graph.sample", req: '{"functions":[{"id":"f1","expression":"tan(x)","enabled":true},{"id":"f2","expression":"1/x","enabled":true}],"xMin":-6,"xMax":6,"yMin":-10,"yMax":10,"pixelWidth":400,"angleUnit":"rad"}', expectOk: true },
    { op: "graph.sample", req: '{"functions":[{"id":"f1","expression":"exp(-x^2/4)*cos(4x)","enabled":true},{"id":"f2","expression":"ln(x)","enabled":true},{"id":"f3","expression":"sqrt(x)","enabled":true}],"xMin":-5,"xMax":10,"yMin":-5,"yMax":5,"pixelWidth":300,"angleUnit":"rad"}', expectOk: true },
    { op: "graph.sample", req: '{"functions":[{"id":"f1","expression":"floor(x)","enabled":true}],"xMin":-3,"xMax":3,"yMin":-5,"yMax":5,"pixelWidth":300,"angleUnit":"rad"}', expectOk: true },
    { op: "graph.trace", req: '{"functions":[{"id":"f1","expression":"x^2 - 4","enabled":true},{"id":"f2","expression":"sin(x)","enabled":true}],"x":2,"angleUnit":"rad","snapXRange":[-10,10]}', expectOk: true },
    { op: "graph.table", req: '{"functions":[{"id":"f1","expression":"2x + 1","enabled":true},{"id":"f2","expression":"1/x","enabled":true}],"xStart":-2,"xStep":1,"count":5,"angleUnit":"rad"}', expectOk: true },
    {
      op: "graph.table",
      req: JSON.stringify({
        functions: ["1.2.3x", "2 1/3", "1\u202f000", "2x"].map((expression, i) => ({ id: "f" + i, expression, enabled: true })),
        xStart: 3, xStep: 1, count: 1, angleUnit: "rad",
      }),
      expectOk: true, expectValues: [null, null, null, 6], expectErrors: ["syntax_error", "syntax_error", "syntax_error", null],
    },
    // Validate frame counts, actual values and refusals on both engines.
    ...[
      [0, 0.3, 0.1, 3, 4, 0.3], [100, 100.3, 0.1, 3, 4, 100.3],
      [6.4, 6.6, 0.2, 1, 2, 6.6], [0.3, 0, -0.1, 3, 4, 0], [-0.3, 0.3, 0.1, 3, 7, 0],
      [-1e308, 1e308, 1e308, 2, 3, 1e308],
      [Number.MIN_VALUE, 4*Number.MIN_VALUE, Number.MIN_VALUE, 3, 4, 4*Number.MIN_VALUE],
      [1, 0, -0.375, 2, 3, 0.25], [0, 199, 1, 199, 200, 199],
      [0, Number.MIN_VALUE, -1e308, 0], [2**53, 2**53+2, 1, 0], [0, 200, 1, 0],
    ].map(([start,end,step,frameIndex,frameCount,parameterValue]) => ({
      op: "graph.dynamic.frame",
      req: JSON.stringify({
        functions: [{id: "f1", expression: "A*0+x"}],
        parameter: {id: "A", start, end, step}, window, pixelWidth: 24, frameIndex,
      }),
      ...(frameCount
        ? { expectOk: true, expectFields: { frameIndex, frameCount, parameterValue } }
        : { expectOk: false, expectCode: "domain_error", expectField: "parameter.step", expectSpan: null }),
    })),
    ...[0, 1, 2, 3].map(selectedMember => ({
      op: "graph.explore",
      req: JSON.stringify({
        functions: [{ id: "f1", expression: "{1,2}x" }, { id: "f2", expression: "Ax^2-1,[A=1,2,3]" }],
        window: { xMin: -2, xMax: 2, yMin: -4, yMax: 4 },
        selected: 1, selectedMember, trace: 1, xs: [1],
      }),
      expectOk: selectedMember < 3,
      ...(selectedMember === 3 ? { expectCode: "domain_error" } : {}),
    })),
    // A failing expanded relation keeps its row, never a span in generated source.
    ...[
      [{ expression: "y=3..2" }, "syntax_error", "functions[1].expression", null],
      [{ plotType: "parametric", expression: "sin(t)", xExpression: "π+foo(t)" }, "unknown_identifier", "functions[1].xExpression", [3, 6]],
    ].map(([bad, expectCode, expectField, expectSpan]) => ({
      op: "graph.explore",
      req: JSON.stringify({
        functions: [{ id: "f1", expression: "2x" }, { id: "f2", ...bad }],
        window: { xMin: -3, xMax: 3, yMin: -3, yMax: 3 },
      }),
      expectOk: false, expectCode, expectField, expectSpan,
    })),
    { op: "graph.sample", req: '{"functions":[],"xMin":5,"xMax":5,"yMin":-1,"yMax":1}', expectOk: false, expectCode: "invalid_bounds" },
  ];
}

function generateRandomM6Requests(count, seed) {
  const rng = makeRng(seed);
  const pick = (arr) => arr[Math.floor(rng() * arr.length)];
  const randInt = (lo, hi) => lo + Math.floor(rng() * (hi - lo + 1));
  const units = ["rad", "deg", "grad"];
  const exprs = [
    "sin(x)",
    "cos(2x)",
    "tan(x)",
    "1/x",
    "1/(x - 2)",
    "x^2 - 4",
    "2x + 3",
    "sqrt(x)",
    "ln(x)",
    "log10(x + 5)",
    "log2(abs(x) + 1)",
    "exp(-x^2/4)*cos(4x)",
    "sinh(x/3)",
    "cosh(x/4)",
    "tanh(x)",
    "asin(x/5)",
    "acos(x/5)",
    "atan(x)",
    "cbrt(x)",
    "floor(x)",
    "ceil(x)",
    "sign(x)",
    "abs(x - 1) - 2",
    "3sin(x) + 2cos(x/2)",
    "x^3 - 3x",
  ];
  const out = new Array(count);
  for (let i = 0; i < count; i++) {
    const kind = i % 3;
    const fnCount = randInt(1, 3);
    const functions = [];
    for (let f = 0; f < fnCount; f++) {
      functions.push({ id: "f" + (f + 1), expression: pick(exprs), enabled: true });
    }
    const angleUnit = pick(units);
    if (kind === 0) {
      const xMin = randInt(-15, -1);
      const xMax = xMin + randInt(2, 30);
      const yMin = randInt(-15, -1);
      const yMax = yMin + randInt(2, 30);
      out[i] = {
        op: "graph.sample",
        req: JSON.stringify({
          functions,
          xMin,
          xMax,
          yMin,
          yMax,
          pixelWidth: pick([32, 64, 96, 128]),
          angleUnit,
        }),
      };
    } else if (kind === 1) {
      out[i] = {
        op: "graph.trace",
        req: JSON.stringify({
          functions,
          x: Number(((rng() - 0.5) * 20).toFixed(4)),
          angleUnit,
          snapXRange: [-10, 10],
        }),
      };
    } else {
      out[i] = {
        op: "graph.table",
        req: JSON.stringify({
          functions,
          xStart: randInt(-10, 5),
          xStep: pick([0.25, 0.5, 1, 2]),
          count: randInt(2, 16),
          angleUnit,
        }),
      };
    }
  }
  return out;
}

function generateRandomM5Requests(count, seed) {
  const rng = makeRng(seed);
  const pick = (arr) => arr[Math.floor(rng() * arr.length)];
  const randInt = (lo, hi) => lo + Math.floor(rng() * (hi - lo + 1));
  const widths = ["qword", "dword", "word", "byte"];
  const radices = ["hex", "dec", "oct", "bin"];
  const progOps = ["add", "sub", "mul", "div", "mod", "and", "or", "xor", "nand", "nor", "lsh", "rsh", "rol_by", "ror_by", "rol_c_by", "ror_c_by"];
  const unitPairs = [
    ["length", ["m", "km", "cm", "mm", "um", "nm", "in", "ft", "yd", "mi", "nmi"]],
    ["mass", ["kg", "g", "mg", "ug", "t", "lb", "oz", "st", "short_ton"]],
    ["temperature", ["C", "F", "K", "R"]],
    ["area", ["m2", "km2", "cm2", "mm2", "ha", "a", "in2", "ft2", "yd2", "acre", "mi2"]],
    ["volume", ["L", "mL", "m3", "cm3", "us_gal", "us_qt", "us_pt", "us_cup", "us_fl_oz", "us_tbsp", "us_tsp", "imp_gal"]],
    ["speed", ["m_s", "km_h", "mph", "kn", "ft_s", "mach_isa"]],
    ["time", ["s", "ms", "us", "ns", "min", "h", "d", "wk", "yr_365"]],
    ["data", ["B", "KB", "MB", "GB", "TB", "PB", "KiB", "MiB", "GiB", "TiB", "PiB", "bit", "kbit", "Mbit", "Gbit"]],
    ["energy", ["J", "kJ", "MJ", "Wh", "kWh", "cal_th", "kcal_th", "BTU_IT", "eV", "ft_lbf"]],
    ["power", ["W", "kW", "MW", "hp_mech", "hp_metric", "BTU_h"]],
    ["pressure", ["Pa", "kPa", "MPa", "bar", "mbar", "atm", "psi", "mmHg", "Torr"]],
    ["angle", ["deg", "rad", "grad", "arcmin", "arcsec", "turn"]],
  ];

  const out = new Array(count);
  for (let i = 0; i < count; i++) {
    const kind = i % 4;
    if (kind === 0) {
      const width = pick(widths);
      const a = randInt(0, 0x7fffffff).toString(16);
      const b = randInt(0, 128).toString(16);
      out[i] = {
        op: "prog.eval",
        req: JSON.stringify({
          keys: [
            { set_width: { width } },
            { set_radix: { radix: pick(radices) } },
            { set_value: { value: a, radix: "hex" } },
            pick(progOps),
            { set_value: { value: b, radix: "hex" } },
            "equals",
          ],
        }),
      };
    } else if (kind === 1) {
      out[i] = {
        op: "prog.toggle_bit",
        req: JSON.stringify({
          state: { width: pick(widths) },
          index: randInt(0, 66),
        }),
      };
    } else if (kind === 2) {
      const [category, units] = pick(unitPairs);
      out[i] = {
        op: "units.convert",
        req: JSON.stringify({
          category,
          from: pick(units),
          to: pick(units),
          value: String(((rng() - 0.5) * 10000).toFixed(4)),
          includeAll: rng() < 0.25,
        }),
      };
    } else {
      out[i] = {
        op: "prog.press",
        req: JSON.stringify({
          key: pick(["0", "1", "a", "f", "not", "negate", "rol", "ror", "rol_c", "ror_c", "toggle_carry"]),
        }),
      };
    }
  }
  return out;
}

function generateRandomCalcRequests(count, seed) {
  const rng = makeRng(seed);
  const pick = (arr) => arr[Math.floor(rng() * arr.length)];
  const randInt = (lo, hi) => lo + Math.floor(rng() * (hi - lo + 1));
  const randNum = () => {
    const mode = Math.floor(rng() * 5);
    if (mode === 0) return String(randInt(-500, 500));
    if (mode === 1) return `${randInt(-99, 99)}.${String(randInt(0, 9999)).padStart(4, "0")}`;
    if (mode === 2) return pick(["0", "1", "-1", "0.5", "-0.5", "30", "45", "60", "90", "100", "180", "pi", "e", "1e9999", "1e-9999"]);
    if (mode === 3) return `${randInt(1, 9)}.${randInt(1, 999)}e${randInt(-20, 20)}`;
    return String(randInt(0, 35));
  };
  const units = ["deg", "rad", "grad"];
  const unaryFns = [
    "sin", "cos", "tan", "asin", "acos", "atan",
    "sinh", "cosh", "tanh", "asinh", "acosh", "atanh",
    "ln", "log", "log2", "exp", "sqrt", "cbrt", "abs", "floor", "ceil", "round"
  ];
  const binOps = ["+", "-", "*", "/", "^", " mod "];
  const stdKeys = [
    "0", "1", "2", "3", "4", "5", "6", "7", "8", "9",
    "decimal", "add", "sub", "mul", "div", "percent",
    "equals", "negate", "reciprocal", "square", "sqrt",
    "clear_entry", "backspace", "ms", "mr", "m_plus", "m_minus"
  ];

  const out = new Array(count);
  for (let i = 0; i < count; i++) {
    const kind = i % 10;
    if (kind < 6) {
      // Scientific expressions: binary, nested, implicit mul, functions, combinatorics, edge syntax
      let expr;
      if (kind === 0) {
        expr = `${randNum()} ${pick(binOps)} ${randNum()} ${pick(binOps)} ${randNum()}`;
      } else if (kind === 1) {
        expr = `${pick(unaryFns)}(${randNum()})`;
      } else if (kind === 2) {
        expr = `${randInt(1, 9)}(${randNum()} + ${randNum()}) - ${pick(unaryFns)}(${randNum()})`;
      } else if (kind === 3) {
        expr = `${randInt(0, 25)}! + nCr(${randInt(0, 20)}, ${randInt(0, 10)})`;
      } else if (kind === 4) {
        expr = `(${randNum()})^(${randInt(-4, 5)}) + √(${randInt(-5, 100)})`;
      } else {
        expr = pick([
          `2pi * ${randNum()}`,
          `Ans * ${randNum()} + ${randNum()}`,
          `nPr(${randInt(0, 15)}, ${randInt(0, 10)})`,
          `pow(${randNum()}, ${randInt(-3, 4)})`,
          `(${randNum()} + )`,
          `tan(${pick(["90", "100", "45", "180", "270"])})`,
        ]);
      }
      out[i] = {
        op: "calc.scientific.eval",
        req: JSON.stringify({
          expression: expr,
          angleUnit: pick(units),
          ans: String(randInt(-50, 50)),
        }),
      };
    } else if (kind < 8) {
      // Standard calculator key sequences
      const len = randInt(4, 14);
      const keys = [];
      for (let k = 0; k < len; k++) {
        keys.push(pick(stdKeys));
      }
      keys.push("equals");
      out[i] = {
        op: "calc.standard.eval",
        req: JSON.stringify({ keys }),
      };
    } else if (kind === 8) {
      out[i] = {
        op: "calc.scientific.press",
        req: JSON.stringify({
          key: pick([
            { type: "insert", text: randNum() },
            { type: "func", name: pick(["sin", "cos", "ln", "sqrt", "ten_pow"]) },
            { type: "constant", name: pick(["pi", "e", "ans"]) },
            { type: "set_angle_unit", angleUnit: pick(units) },
            { type: "equals" },
          ]),
        }),
      };
    } else {
      out[i] = {
        op: "calc.memory",
        req: JSON.stringify({
          action: pick(["ms", "mr", "mc", "m_plus", "m_minus", "list"]),
          value: String(randInt(-999, 999)),
        }),
      };
    }
  }
  return out;
}

// Every fourth trial for each operation violates a semantic or shape constraint.
// The other three assert a property derived from the generated input in addition
// to checking the complete native and WASM wire responses.
async function checkGeneratedInstrumentRequests(wasm, bridge) {
  const seed = 0x53544742;
  const rng = makeRng(seed);
  const integer = (lo, hi) => lo + Math.floor(rng() * (hi - lo + 1));
  const cases = [];
  for (let round = 0; round < 256; round++) {
    const accept = round % 4 !== 0;
    const a = integer(1, 12);
    const b = integer(-12, 12);
    const c = integer(1, 8);
    const window = { xMin: -16, xMax: 16, yMin: -16, yMax: 16 };
    const add = (op, valid, invalidFields, path, expected) => {
      const req = JSON.stringify(accept ? valid : { ...valid, ...invalidFields });
      cases.push({ op, req, accept, path, expected });
    };

    const cells = [
      { address: "A1", source: String(b) }, { address: "A2", source: String(c) },
      { address: "B2", source: "=SUM(A1:A2)*A1" },
    ];
    add("calc.sheet.recalculate", {
      version: 1, revision: round, cells, edits: [{ address: "A1", sourceOrNull: String(a) }],
    }, { edits: [{ address: "Z1000", sourceOrNull: String(c) }] }, "cells.2.value", (a + c) * a);

    const last = integer(3, 10);
    add("calc.recurrence.table", {
      rules: [{ id: "a", order: 1, seeds: [String(b)], rhs: `a(n)+${a}` }],
      initialIndex: 0, start: 0, step: 1, count: last + 1, withCumulative: true,
    }, { count: 1000 }, `rows.${last}.sums.a`, (last + 1) * b + a * last * (last + 1) / 2);

    const hi = b + c;
    add("calc.inequality.solve", {
      coefficients: ["1", String(-(b + hi)), String(b * hi)], relation: "le",
    }, { coefficients: ["x", "0", String(b)] }, "intervals.0.hi", hi);
    const fraction = {
      kind: "fraction", numerator: { kind: "symbol", id: "A" }, denominator: { kind: "number", value: "2" },
    };
    add("calc.scientific.document", {
      version: 1, root: { kind: "power", base: fraction, exponent: { kind: "number", value: "2" } },
      bindings: { A: String(b) },
    }, { bindings: {} }, "value", b * b / 4);
    add("calc.scientific.format", {
      value: { expression: `${2 * a + 1}/2` }, representation: "mixed", digits: c,
    }, { digits: 13 }, "linearText", a + " 1/2");

    const functions = [{ id: "u", expression: `${a}*x+(${b})` }];
    const shell = {kind:"sphere", center:[a,b,0], radius:c};
    const surface = {kind:"explicit", z:"x^2+y"};
    const line = {kind:"line", point:[0,0,b], direction:[1,0,0]};
    add("graph3d.scene", {objects:[shell,surface,line], resolution:4},
      {objects:[shell,surface,line,shell]}, "meshes.2.rows", 1);
    add("graph3d.slice", {objects:[shell], axis:"z", value:0, resolution:4},
      {resolution:0}, "sections.0.radius", c);
    add("graph3d.trace", {object:surface, s:a, t:b},
      {object:{kind:"explicit", z:"x+"}}, "point.2", a*a+b);
    add("graph3d.relate", {first:line, second:{kind:"plane", normal:[0,0,1], offset:b+c}},
      {second:shell}, "distance", c);
    const points = [{id:"O",kind:"point",x:a,y:b},{id:"P",kind:"point",x:a+c,y:b}];
    const segment = {id:"S",kind:"segment",refs:["O","P"]};
    const lock = {kind:"length",refs:["O","P"],value:c};
    add("geometry.scene", {
      objects:points, constraints:[lock], drag:{id:"P",x:a+c/2,y:b+c/3}, measures:[{kind:"x",refs:["P"]}],
    }, {constraints:[{...lock,value:-c}]}, "values.0", a+c/2);
    add("geometry.scene", {
      objects:[...points,segment,{id:"R",kind:"rotate",refs:["S","O"],value:17*a+b}],
      measures:[{kind:"length",refs:["R"]}],
    }, {measures:[{kind:"length",refs:["absent"]}]}, "values.0", c);
    const motion = {driver:"D",trace:"D",steps:5};
    add("geometry.animate", {
      objects:[...points,{id:"C",kind:"circle",refs:["O","P"]},{id:"D",kind:"attached",refs:["C"],value:0}],
      measures:[{kind:"y",refs:["D"]}], animation:motion,
    }, {animation:{...motion,steps:1}}, "rows.1.1", b+c);
    add("graph.solve", {
      functions, window, selectedId: "u", action: "integral", bounds: [-c, c],
    }, { selectedId: "absent" }, "integral", 2 * b * c);
    const frameIndex = integer(0, 8);
    add("graph.dynamic.frame", {
      functions: [{ id: "u", expression: `A*x^2+(${b})` }], window, pixelWidth: 32, frameIndex,
      parameter: { id: "A", start: b, end: b + 8 * c, step: c },
    }, { frameIndex: 9 }, "parameterValue", b + frameIndex * c);
    add("graph.projectedTable", {
      functions: [{ id: "u", xExpression: "t", expression: `${a}*t^2` }], plotType: "parametric",
      parameterStart: b, parameterStep: c, count: 3,
    }, { count: 0 }, "rows.2.values.0.y", a * (b + 2 * c) ** 2);
    add("graph.conic.analyze", {
      model: "general", coefficients: [1, 0, 1, -2 * b, -2 * c, b * b + c * c - a * a],
      window, pixelWidth: 32,
    }, { coefficients: [1, b, 1] }, "features.center.0", b);

    const samples = [-c, 0, c, c + a];
    add("calc.stats", {
      action: "regression", model: "linear", x: samples, y: samples.map(x => a * x + b),
    }, { x: [a, a, a, a] }, "coefficients.1", a);
    add("calc.stats", {
      action: "distribution", family: { kind: "chiSquare", df: 2 }, query: { kind: "survival", x: a * c },
    }, { family: { kind: "chiSquare", df: -c } }, "value", Math.exp(-a * c / 2));
    add("calc.matrix", {
      action: "inverse", a: [["1", String(b)], ["0", "1"]],
    }, { a: [["1", String(b)], ["2", String(2 * b)]] }, "value.0.1", -b);
    // The roots of (x²-a²)(x²+c²) are ±a and ±ic. Degree 7 (8 coefficients) exceeds the degree-6 cap.
    add("calc.equation", {
      action: "polynomial", coefficients: ["1", "0", String(c * c - a * a), "0", String(-a * a * c * c)],
    }, { coefficients: ["1", "0", "0", "0", "0", "0", "0", "1"] }, "roots.0.re", -a);
  }

  let accepted = 0;
  for (let offset = 0; offset < cases.length; offset += 64) {
    const batch = cases.slice(offset, offset + 64);
    const native = await bridge.callBatch(batch);
    for (const [index, test] of batch.entries()) {
      const output = wasm.call(test.op, test.req);
      const label = `generated instrument #${offset + index} (${test.op} ${test.req})`;
      if (output !== native[index]) throw new Error(label + " diverged between native and WASM");
      const { ok, result } = JSON.parse(output);
      if (ok !== String(test.accept)) throw new Error(label + " unexpected status: " + output.slice(0, 300));
      if (!test.accept) continue;
      accepted++;
      const actual = test.path.split(".").reduce((v, k) => v?.[k], result);
      const tolerance = 1e-11 * (Math.abs(test.expected) || 1);
      const matches = typeof test.expected === "string" ? actual === test.expected
        : actual != null && Math.abs(Number(actual) - test.expected) <= tolerance;
      if (!matches) throw new Error(`${label} expected ${test.path}=${test.expected}, got ${actual}`);
    }
  }
  console.log(`check-wasm: ${cases.length} seeded instrument requests (seed=${seed}, ${accepted} accepted, ${cases.length-accepted} rejected), all mathematical predicates and native/WASM comparisons passed.`);
}

async function main() {
  if (!existsSync(ENGINE_WASM)) {
    throw new Error(`Missing ${ENGINE_WASM}; run node scripts/build-wasm.mjs first`);
  }
  buildBridge();

  const wasmBytes = readFileSync(ENGINE_WASM);
  if (wasmBytes.length > MAX_WASM_BYTES) throw new Error(`WASM exceeds the ${MAX_WASM_BYTES} byte budget.`);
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
  const instrumentCases = JSON.parse(
    readFileSync(join(ROOT, "crates/pcalc-api/tests/fixtures/instrument.json"), "utf8")
  );
  // Keep these additive probes separate from the inherited instrument fixture.
  // Both selected-row orders must use the same interval before sampling.
  const domainWindow = {xMin:-3, xMax:3, yMin:-4, yMax:4};
  for (const [selectedId, otherId] of [["f1", "f2"], ["f2", "f1"]]) {
    const narrow = {
      window:domainWindow, action:"intersection", selectedId, otherId,
      functions:[{id:"f1", expression:"x-1.000002"}, {id:"f2", expression:"0 [1.000001,1.000003]"}],
    };
    const crossing = {
      ...narrow,
      functions:[{id:"f1", expression:"x", xMax:1.75}, {id:"f2", expression:"0, [1,2]", xMin:0.5}],
    };
    const checkPair = (left, right, path, expected) => ({
      op:"graph.solve",
      req:{...narrow,functions:[{id:"f1",expression:left},{id:"f2",expression:right}]},
      path, expected,
    });
    instrumentCases.push(
      checkPair("x [0,1]", "1 [1,2]", "/result/points", [[1,1]]),
      checkPair("x", "x+1e-12", "/result/intervals", []),
      checkPair("x-2e-12", "0 [1e-12,4e-12]", "/result/points", [[2e-12,0]]),
      checkPair("(x-1.000000001)*(x-1.000000003)", "0 [1.0000000005,1.0000000035]",
        "/result/points", [[1.000000001,0],[1.000000003,0]]),
      checkPair("1e-200*(x-1.00001)", "0 [1,2]", "/result/points", [[1.00001,0]]),
      checkPair("1e-200*(floor(x)-0.5)", "0 [0,2]", "/result/points", []),
      {op:"graph.solve", req:narrow, path:"/result/points/0/0", expected:1.000002, tol:1e-10},
      {op:"graph.solve", req:crossing, path:"/result/coverage", expected:[1, 1.75]},
      {op:"graph.solve", req:{...crossing, action:"areaBetween", bounds:[1.75,1]},
        path:"/result/integral", expected:1.03125, tol:1e-10},
      {op:"graph.solve", req:{...crossing, action:"areaBetween", bounds:[0.999999,1]},
        path:"/error/code", expected:"domain_error"},
    );
  }
  const calcGoldens = getCalcGoldenCases();

  const tzDigests = [];

  // 1. Replay 100% of date-core (13,965) + percent-core (10,661) + calc-num/calc-core golden cases in 3 TZs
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

    const requests = instrumentCases.map(({op, req}) => ({op, req: JSON.stringify(req)}));
    const instrumentNative = await bridge.callBatch(requests);
    for (const [index, item] of requests.entries()) {
      const output = wasm.call(item.op, item.req);
      if (output !== instrumentNative[index]) {
        throw new Error(`Instrument case ${index} (${item.op}) differs across native/WASM: ${instrumentNative[index]} vs ${output}`);
      }
      const {path, expected, tol} = instrumentCases[index];
      const actual = path.slice(1).split("/").reduce((value, key) => value?.[key], JSON.parse(output));
      const equal = tol === undefined ? JSON.stringify(actual) === JSON.stringify(expected)
        : Number.isFinite(Number(actual)) && Math.abs(Number(actual) - expected) <= tol;
      if (!equal) throw new Error(`Instrument case ${index} (${item.op}) ${path}: expected ${JSON.stringify(expected)}, got ${output}`);
      hash.update(output);
      hash.update("\n");
    }

    const calcNativeOuts = await bridge.callBatch(calcGoldens);
    for (let j = 0; j < calcGoldens.length; j++) {
      const item = calcGoldens[j];
      const wasmOut = wasm.call(item.op, item.req);
      const natOut = calcNativeOuts[j];
      if (wasmOut !== natOut) {
        throw new Error(
          `calc golden #${j} (${item.op}, TZ=${tz}) native != WASM:\n native: ${natOut}\n wasm:   ${wasmOut}`
        );
      }
      const parsed = JSON.parse(wasmOut);
      if (item.expectOk) {
        if (parsed.ok !== "true") {
          throw new Error(`calc golden #${j} expected ok:true, got ${wasmOut}`);
        }
        if (item.expectValues) {
          const codes = parsed.result.columns.map(c => c.error?.code ?? null);
          if (JSON.stringify(codes) !== JSON.stringify(item.expectErrors) ||
              JSON.stringify(parsed.result.rows[0]?.values) !== JSON.stringify(item.expectValues)) {
            throw new Error("Graph table column results or syntax diagnostics changed: " + wasmOut);
          }
        }
        const expectedFields = { value: item.expectValue, display: item.expectDisplay, ...item.expectFields };
        for (const [field, expected] of Object.entries(expectedFields)) {
          if (expected !== undefined && parsed.result[field] !== expected) {
            throw new Error(`calc golden #${j} (${item.op}) ${field}: want ${expected}, got ${parsed.result[field]}`);
          }
        }
      } else {
        if (item.expectField || Object.hasOwn(item, "expectSpan")) {
          const { field, span } = parsed.error || {};
          const range = span ? [span.start, span.end] : null;
          if ((item.expectField && field !== item.expectField) || JSON.stringify(range) !== JSON.stringify(item.expectSpan))
            throw new Error(item.op + " input location changed: " + wasmOut);
        }
        if (parsed.ok !== "false" || parsed.error.code !== item.expectCode) {
          throw new Error(
            `calc golden #${j} error mismatch: want ${item.expectCode}, got ${wasmOut}`
          );
        }
      }
      hash.update(wasmOut);
      hash.update("\n");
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
    `check-wasm: golden parity OK (${dateItems.length} date + ${pctItems.length} percent + ${calcGoldens.length} calc + ${instrumentCases.length} instrument = ${dateItems.length + pctItems.length + calcGoldens.length + instrumentCases.length} cases x ${TIME_ZONES.length} TZs, digest=${tzDigests[0].digest.slice(0, 16)}...).`
  );

  // 2. 200,000 seeded random date/percent requests + 50,000 seeded random calc.* requests
  const wasm = new WasmEngine(await WebAssembly.instantiate(wasmMod, {}));
  const bridge = new NativeBridge("UTC");
  await checkGeneratedInstrumentRequests(wasm, bridge);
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
    `check-wasm: ${RANDOM_COUNT} seeded random date/percent requests (seed=${RANDOM_SEED}) 100% byte-identical native vs WASM.`
  );

  const calcRandomItems = generateRandomCalcRequests(CALC_RANDOM_COUNT, CALC_RANDOM_SEED);
  for (let i = 0; i < calcRandomItems.length; i += RAND_BATCH) {
    const slice = calcRandomItems.slice(i, i + RAND_BATCH);
    const nativeOuts = await bridge.callBatch(slice);
    for (let j = 0; j < slice.length; j++) {
      const wasmOut = wasm.call(slice[j].op, slice[j].req);
      if (wasmOut !== nativeOuts[j]) {
        throw new Error(
          `calc random #${i + j} (${slice[j].op} ${slice[j].req}) mismatch:\n native: ${nativeOuts[j]}\n wasm:   ${wasmOut}`
        );
      }
    }
  }
  console.log(
    `check-wasm: ${CALC_RANDOM_COUNT} seeded random calc.* requests (seed=${CALC_RANDOM_SEED}) 100% byte-identical native vs WASM.`
  );

  const m5RandomItems = generateRandomM5Requests(M5_RANDOM_COUNT, M5_RANDOM_SEED);
  for (let i = 0; i < m5RandomItems.length; i += RAND_BATCH) {
    const slice = m5RandomItems.slice(i, i + RAND_BATCH);
    const nativeOuts = await bridge.callBatch(slice);
    for (let j = 0; j < slice.length; j++) {
      const wasmOut = wasm.call(slice[j].op, slice[j].req);
      if (wasmOut !== nativeOuts[j]) {
        throw new Error(
          `m5 random #${i + j} (${slice[j].op} ${slice[j].req}) mismatch:\n native: ${nativeOuts[j]}\n wasm:   ${wasmOut}`
        );
      }
    }
  }
  console.log(
    `check-wasm: ${M5_RANDOM_COUNT} seeded random prog.*/units.* requests (seed=${M5_RANDOM_SEED}) 100% byte-identical native vs WASM.`
  );

  const m6RandomItems = generateRandomM6Requests(M6_RANDOM_COUNT, M6_RANDOM_SEED);
  const M6_BATCH = 500;
  for (let i = 0; i < m6RandomItems.length; i += M6_BATCH) {
    const slice = m6RandomItems.slice(i, i + M6_BATCH);
    const nativeOuts = await bridge.callBatch(slice);
    for (let j = 0; j < slice.length; j++) {
      const wasmOut = wasm.call(slice[j].op, slice[j].req);
      if (wasmOut !== nativeOuts[j]) {
        throw new Error(
          `m6 random #${i + j} (${slice[j].op} ${slice[j].req}) mismatch:\n native: ${nativeOuts[j].slice(0, 300)}\n wasm:   ${wasmOut.slice(0, 300)}`
        );
      }
    }
  }
  console.log(
    `check-wasm: ${M6_RANDOM_COUNT} seeded random graph.* requests (seed=${M6_RANDOM_SEED}) 100% byte-identical native vs WASM.`
  );

  // 3. Cap and cap+1 edges for every op class
  const capCases = [
    ["stats.lists", 8 * 1024 * 1024],
    ["stats.chart", 256 * 1024],
    ["stats.regression", 256 * 1024],
    ["stats.inference", 256 * 1024],
    ["date.days_between", 64 * 1024],
    ["percent.change", 64 * 1024],
    ["calc.standard.press", 64 * 1024],
    ["calc.standard.eval", 64 * 1024],
    ["calc.scientific.eval", 64 * 1024],
    ["calc.scientific.press", 64 * 1024],
    ["calc.memory", 64 * 1024],
    ["prog.press", 64 * 1024],
    ["prog.eval", 64 * 1024],
    ["prog.toggle_bit", 64 * 1024],
    ["units.catalog", 64 * 1024],
    ["units.convert", 64 * 1024],
    ["graph.sample", 64 * 1024],
    ["graph.trace", 64 * 1024],
    ["graph.table", 64 * 1024],
    ["graph3d.scene", 64 * 1024],
    ["graph3d.trace", 64 * 1024],
    ["graph3d.slice", 64 * 1024],
    ["graph3d.relate", 64 * 1024],
    ["geometry.scene", 64 * 1024],
    ["geometry.animate", 64 * 1024],
    ["graph.solve", 64 * 1024],
    ["graph.dynamic.frame", 64 * 1024],
    ["graph.projectedTable", 64 * 1024],
    ["graph.conic.analyze", 64 * 1024],
    ["calc.calculus", 64 * 1024],
    ["calc.complex", 64 * 1024],
    ["calc.complex.eval", 64 * 1024],
    ["calc.equation", 64 * 1024],
    ["calc.matrix", 64 * 1024],
    ["calc.vector", 64 * 1024],
    ["calc.stats", 64 * 1024],
    ["calc.sheet.recalculate", 256 * 1024],
    ["calc.worksheet", 64 * 1024],
    ["financial.calculate", 64 * 1024],
    ["graph.explore", 64 * 1024],
    ["calc.probSim", 64 * 1024],
    ["database.lookup", 64 * 1024],
    ["calc.recurrence.table", 64 * 1024],
    ["calc.inequality.solve", 64 * 1024],
    ["calc.scientific.document", 64 * 1024],
    ["calc.scientific.format", 64 * 1024],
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

if (process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))) main().catch((err) => {
  console.error(`check-wasm FAIL: ${err.message}`);
  process.exit(1);
});
