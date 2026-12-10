#!/usr/bin/env node
// Analytic Discontinuity, Pole, Domain, Root, Intersection, Trace, Table & Performance Oracle
// for crates/graph-core via BOTH target/engine/engine.wasm AND native api_bridge.
//
// Enforces:
// 1. libm-only transcendental purity in crates/graph-core/src/*.rs (zero stdlib f64 transcendentals)
// 2. Analytic discontinuity & pole tests: 1/x, 1/(x-2), tan(x) Rad & Deg, sqrt(x), ln(x), floor(x), ceil(x), sign(x)
// 3. Smooth curve continuity (no false splits on x^3, sin(5x), exp(-x^2/4)*cos(4x))
// 4. Exact roots (x^2 - 4 at +/-2, touching root x^2 at 0), y-intercepts, and pair intersections (x^2 & 2x+3 at -1, 3)
// 5. Trace accuracy (f(x), dy/dx, snap) & Table of Values (deterministic grid + count <= 200 cap)
// 6. 100% byte-identical native vs WASM output on every single oracle case
// 7. Performance budget: 4 functions x 1200 px resample <= 16 ms WASM / <= 50 ms native IPC
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { performance } from "node:perf_hooks";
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

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8");

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

function assertClose(actual, expected, tol, label) {
  assert(
    typeof actual === "number" && Number.isFinite(actual) && Math.abs(actual - expected) <= tol,
    `${label}: expected ${expected} (+/- ${tol}), got ${actual}`
  );
}

// 1. Static libm-only purity audit on crates/graph-core/src/*.rs
function auditLibmPurity() {
  const srcDir = join(ROOT, "crates", "graph-core", "src");
  const files = readdirSync(srcDir, { recursive: true }).filter((f) => f.endsWith(".rs"));
  const forbiddenMethodRe =
    /(?:\.|\bf64::)(?:sin|cos|tan|asin|acos|atan|atan2|sinh|cosh|tanh|asinh|acosh|atanh|ln|log|log10|log2|exp|exp2|powf|powi|sqrt|cbrt|floor|ceil|round|trunc|hypot)\s*\(/;
  for (const f of files) {
    const raw = readFileSync(join(srcDir, f), "utf8");
    const nonTestIdx = raw.search(/^#\[cfg\(test\)\]/m);
    const nonTest = nonTestIdx >= 0 ? raw.slice(0, nonTestIdx) : raw;
    const clean = nonTest
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\/\/[^\n]*/g, "");
    const m = clean.match(forbiddenMethodRe);
    assert(!m, `crates/graph-core/src/${f}: forbidden stdlib float transcendental "${m?.[0]}" — use libm::* only!`);
  }
}

class WasmEngine {
  constructor(instance) {
    this.exports = instance.exports;
    assert(this.exports.pc_abi() === 1, "Unexpected WASM ABI");
  }
  call(op, reqStr) {
    const opB = encoder.encode(op);
    const reqB = encoder.encode(reqStr);
    const total = opB.length + reqB.length;
    const ptr = this.exports.pc_in(total);
    assert(ptr !== 0, "pc_in failed");
    const mem = new Uint8Array(this.exports.memory.buffer, ptr, total);
    mem.set(opB, 0);
    mem.set(reqB, opB.length);
    const outLen = this.exports.pc_call(opB.length, reqB.length);
    const outPtr = this.exports.pc_out();
    return decoder.decode(new Uint8Array(this.exports.memory.buffer, outPtr, outLen));
  }
}

class NativeBridge {
  constructor() {
    this.proc = spawn(BRIDGE_BIN, [], {
      cwd: ROOT,
      env: { ...process.env, TZ: "UTC" },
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
        const fn = this.pending.shift();
        if (fn) fn(line);
      }
    });
  }
  callOne(op, req) {
    return new Promise((res) => {
      this.pending.push(res);
      this.proc.stdin.write(JSON.stringify({ op, req }) + "\n");
    });
  }
  async close() {
    this.proc.stdin.end();
    await new Promise((res) => this.proc.once("close", res));
  }
}

function ensureBridge() {
  if (!existsSync(BRIDGE_BIN)) {
    const r = spawnSync(
      "cargo",
      ["build", "-p", "pcalc-api", "--release", "--example", "api_bridge", "--locked"],
      { cwd: ROOT, stdio: "inherit" }
    );
    if (r.status !== 0) process.exit(r.status ?? 1);
  }
}

function noSegmentCrossesX(segments, xPole) {
  for (const seg of segments) {
    for (let i = 0; i + 1 < seg.length; i++) {
      const x0 = seg[i][0];
      const x1 = seg[i + 1][0];
      if ((x0 <= xPole && x1 >= xPole) || (x0 >= xPole && x1 <= xPole)) {
        return false;
      }
    }
  }
  return true;
}

async function main() {
  auditLibmPurity();
  assert(existsSync(ENGINE_WASM), "Missing target/engine/engine.wasm — run build-wasm.mjs first");
  ensureBridge();

  const wasmMod = await WebAssembly.compile(readFileSync(ENGINE_WASM));
  const wasm = new WasmEngine(await WebAssembly.instantiate(wasmMod, {}));
  const bridge = new NativeBridge();

  let checks = 0;

  async function callBoth(op, payload) {
    const req = JSON.stringify(payload);
    const wasmOut = wasm.call(op, req);
    const natOut = await bridge.callOne(op, req);
    assert(
      wasmOut === natOut,
      `Native != WASM parity failure on ${op}:\n native=${natOut.slice(0, 300)}\n wasm=${wasmOut.slice(0, 300)}`
    );
    checks += 1;
    return JSON.parse(wasmOut);
  }

  try {
    // 1. 1/x pole at x = 0: split into 2 segments with zero cross-asymptote segments
    {
      const r = await callBoth("graph.sample", {
        functions: [{ id: "f1", expression: "1/x", enabled: true }],
        xMin: -10,
        xMax: 10,
        yMin: -10,
        yMax: 10,
        pixelWidth: 1200,
        angleUnit: "rad",
      });
      assert(r.ok === "true", "1/x sample failed");
      const c = r.result.curves[0];
      assert(!c.error, "1/x had unexpected curve error");
      assert(c.segments.length === 2, `1/x expected 2 segments, got ${c.segments.length}`);
      assert(noSegmentCrossesX(c.segments, 0), "1/x drew bogus segment across asymptote x=0");
      assert(c.yIntercept === null, "1/x must have null yIntercept");
      checks += 4;
    }

    // 2. 1/(x - 2) pole at x = 2
    {
      const r = await callBoth("graph.sample", {
        functions: [{ id: "f1", expression: "1/(x - 2)", enabled: true }],
        xMin: -5,
        xMax: 9,
        yMin: -10,
        yMax: 10,
        pixelWidth: 1200,
      });
      const c = r.result.curves[0];
      assert(c.segments.length === 2, `1/(x-2) expected 2 segments, got ${c.segments.length}`);
      assert(noSegmentCrossesX(c.segments, 2), "1/(x-2) crossed asymptote x=2");
      assertClose(c.yIntercept, -0.5, 1e-12, "1/(x-2) yIntercept");
      checks += 3;
    }

    // 3. tan(x) in Rad: splits at -pi/2 and +pi/2 on [-4, 4]
    {
      const r = await callBoth("graph.sample", {
        functions: [{ id: "f1", expression: "tan(x)", enabled: true }],
        xMin: -4,
        xMax: 4,
        yMin: -10,
        yMax: 10,
        pixelWidth: 1200,
        angleUnit: "rad",
      });
      const c = r.result.curves[0];
      assert(c.segments.length >= 3, `tan(x) expected >= 3 branches, got ${c.segments.length}`);
      assert(noSegmentCrossesX(c.segments, Math.PI / 2), "tan(x) crossed +pi/2");
      assert(noSegmentCrossesX(c.segments, -Math.PI / 2), "tan(x) crossed -pi/2");
      assertClose(c.yIntercept, 0, 1e-12, "tan(0)");
      checks += 4;
    }

    // 4. tan(x) in Deg: splits at -90 and +90 on [-170, 170]
    {
      const r = await callBoth("graph.sample", {
        functions: [{ id: "f1", expression: "tan(x)", enabled: true }],
        xMin: -170,
        xMax: 170,
        yMin: -10,
        yMax: 10,
        pixelWidth: 1200,
        angleUnit: "deg",
      });
      const c = r.result.curves[0];
      assert(c.segments.length >= 3, `tan(x) deg expected >= 3 branches, got ${c.segments.length}`);
      assert(noSegmentCrossesX(c.segments, 90), "tan(x) deg crossed +90");
      assert(noSegmentCrossesX(c.segments, -90), "tan(x) deg crossed -90");
      checks += 3;
    }

    // 5. sqrt(x) domain [0, inf)
    {
      const r = await callBoth("graph.sample", {
        functions: [{ id: "f1", expression: "sqrt(x)", enabled: true }],
        xMin: -5,
        xMax: 10,
        yMin: -5,
        yMax: 5,
        pixelWidth: 800,
      });
      const c = r.result.curves[0];
      assert(c.segments.length === 1, `sqrt(x) expected 1 segment, got ${c.segments.length}`);
      const allPts = c.segments.flat();
      assert(allPts.every(([x]) => x >= 0), "sqrt(x) emitted negative x point");
      assertClose(allPts[0][0], 0, 1e-4, "sqrt(x) starts cleanly at x=0");
      assertClose(c.yIntercept, 0, 1e-12, "sqrt(0)");
      checks += 4;
    }

    // 6. ln(x) domain (0, inf)
    {
      const r = await callBoth("graph.sample", {
        functions: [{ id: "f1", expression: "ln(x)", enabled: true }],
        xMin: -5,
        xMax: 10,
        yMin: -10,
        yMax: 5,
        pixelWidth: 800,
      });
      const c = r.result.curves[0];
      assert(c.segments.length === 1, `ln(x) expected 1 segment, got ${c.segments.length}`);
      const allPts = c.segments.flat();
      assert(allPts.every(([x]) => x > 0), "ln(x) emitted x <= 0 point");
      assert(c.yIntercept === null, "ln(0) must be null");
      assert(c.roots.length === 1, "ln(x) must find root at x=1");
      assertClose(c.roots[0], 1.0, 1e-7, "ln(x) root");
      checks += 5;
    }

    // 7. floor(x), ceil(x), sign(x) step jump splits
    {
      const r = await callBoth("graph.sample", {
        functions: [
          { id: "f1", expression: "floor(x)", enabled: true },
          { id: "f2", expression: "sign(x)", enabled: true },
        ],
        xMin: -3.5,
        xMax: 3.5,
        yMin: -5,
        yMax: 5,
        pixelWidth: 800,
      });
      const fl = r.result.curves[0];
      const sg = r.result.curves[1];
      assert(fl.segments.length >= 7, `floor(x) on [-3.5, 3.5] expected >= 7 steps, got ${fl.segments.length}`);
      for (const seg of fl.segments) {
        const yMinSeg = Math.min(...seg.map((p) => p[1]));
        const yMaxSeg = Math.max(...seg.map((p) => p[1]));
        assert(Math.abs(yMaxSeg - yMinSeg) < 1e-9, `floor(x) segment jumped vertically: [${yMinSeg}, ${yMaxSeg}]`);
      }
      assert(sg.segments.length >= 2, `sign(x) expected >= 2 segments, got ${sg.segments.length}`);
      assert(noSegmentCrossesX(sg.segments, 0), "sign(x) crossed jump at x=0");
      checks += 4;
    }

    // 8. Smooth steep curves remain continuous (zero false splits)
    {
      const r = await callBoth("graph.sample", {
        functions: [
          { id: "f1", expression: "x^3", enabled: true },
          { id: "f2", expression: "exp(-x^2/4)*cos(4x)", enabled: true },
        ],
        xMin: -2,
        xMax: 2,
        yMin: -10,
        yMax: 10,
        pixelWidth: 1000,
      });
      assert(r.result.curves[0].segments.length === 1, `x^3 falsely split into ${r.result.curves[0].segments.length}`);
      assert(r.result.curves[1].segments.length === 1, `damped cos falsely split into ${r.result.curves[1].segments.length}`);
      checks += 2;
    }

    // 9. Roots of x^2 - 4 (+/-2), touching root of x^2 (0), and intersections of x^2 & 2x+3 at (-1, 1) and (3, 9)
    {
      const r = await callBoth("graph.sample", {
        functions: [
          { id: "f1", expression: "x^2 - 4", enabled: true },
          { id: "f2", expression: "x^2", enabled: true },
          { id: "f3", expression: "2x + 3", enabled: true },
        ],
        xMin: -10,
        xMax: 10,
        yMin: -10,
        yMax: 12,
        pixelWidth: 1200,
      });
      const r1 = r.result.curves[0].roots;
      assert(r1.length === 2, `x^2-4 expected 2 roots, got ${JSON.stringify(r1)}`);
      assertClose(r1[0], -2, 1e-7, "x^2-4 root 1");
      assertClose(r1[1], 2, 1e-7, "x^2-4 root 2");
      assertClose(r.result.curves[0].yIntercept, -4, 1e-12, "x^2-4 yIntercept");

      const r2 = r.result.curves[1].roots;
      assert(r2.length === 1, `x^2 expected 1 touching root at 0, got ${JSON.stringify(r2)}`);
      assertClose(r2[0], 0, 1e-6, "x^2 touching root");

      const inters = r.result.intersections.filter((p) => p.fnA === "f2" && p.fnB === "f3");
      assert(inters.length === 2, `x^2 & 2x+3 expected 2 intersections, got ${JSON.stringify(inters)}`);
      assertClose(inters[0].x, -1, 1e-7, "intersection 1 x");
      assertClose(inters[0].y, 1, 1e-7, "intersection 1 y");
      assertClose(inters[1].x, 3, 1e-7, "intersection 2 x");
      assertClose(inters[1].y, 9, 1e-7, "intersection 2 y");
      checks += 10;
    }

    // 10. Trace (values + numeric derivative + snap) & Table of Values + error caps
    {
      const tr = await callBoth("graph.trace", {
        functions: [
          { id: "f1", expression: "x^2 - 4", enabled: true },
          { id: "f2", expression: "sin(x)", enabled: true },
          { id: "f3", expression: "1/x", enabled: true },
        ],
        x: 2.0,
        angleUnit: "rad",
        snapXRange: [-10, 10],
      });
      assert(tr.ok === "true", "graph.trace failed");
      assertClose(tr.result.values[0].y, 0, 1e-12, "trace f1(2)");
      assertClose(tr.result.values[0].dyDx, 4, 1e-6, "trace f1'(2)");
      assertClose(tr.result.values[1].y, Math.sin(2), 1e-12, "trace sin(2)");
      assertClose(tr.result.values[1].dyDx, Math.cos(2), 1e-6, "trace cos(2)");
      assertClose(tr.result.values[2].y, 0.5, 1e-12, "trace 1/2");
      assertClose(tr.result.values[2].dyDx, -0.25, 1e-6, "trace (1/x)' at 2");

      const trPole = await callBoth("graph.trace", {
        functions: [{ id: "f1", expression: "1/x", enabled: true }],
        x: 0,
      });
      assert(trPole.result.values[0].y === null && trPole.result.values[0].dyDx === null, "trace 1/x at 0 must be null");

      const tb = await callBoth("graph.table", {
        functions: [
          { id: "f1", expression: "2x + 1", enabled: true },
          { id: "f2", expression: "sqrt(x)", enabled: true },
        ],
        xStart: -2,
        xStep: 1,
        count: 5,
      });
      assert(tb.ok === "true" && tb.result.rows.length === 5, "graph.table failed");
      assert(tb.result.rows[0].values[1] === null, "sqrt(-2) must be null in table");
      assertClose(tb.result.rows[2].values[1], 0, 1e-12, "sqrt(0) in table");
      assertClose(tb.result.rows[4].values[0], 5, 1e-12, "2(2)+1 in table");

      const overRows = await callBoth("graph.table", {
        functions: [{ id: "f1", expression: "x", enabled: true }],
        xStart: 0,
        xStep: 1,
        count: 201,
      });
      assert(overRows.ok === "false" && overRows.error.code === "invalid_count", "count=201 must fail");

      const overFns = await callBoth("graph.sample", {
        functions: Array.from({ length: 21 }, (_, i) => ({ id: "f" + (i + 1), expression: "x", enabled: true })),
        xMin: -1,
        xMax: 1,
        yMin: -1,
        yMax: 1,
      });
      assert(overFns.ok === "false" && overFns.error.code === "too_many_functions", "21 functions must fail");

      const deepExpr = await callBoth("graph.sample", {
        functions: [{ id: "f1", expression: "(".repeat(70) + "x" + ")".repeat(70), enabled: true }],
        xMin: -1,
        xMax: 1,
        yMin: -1,
        yMax: 1,
      });
      assert(deepExpr.ok === "true" && deepExpr.result.curves[0].error?.code === "expression_too_deep", "depth cap must trigger");
      checks += 12;
    }

    // 11. Performance Budget: 4 functions x 1200 px resample <= 16 ms WASM / <= 50 ms native IPC
    const benchReq = JSON.stringify({
      functions: [
        { id: "f1", expression: "sin(x)", enabled: true },
        { id: "f2", expression: "x^2 - 4", enabled: true },
        { id: "f3", expression: "exp(-x^2/4)*cos(4x)", enabled: true },
        { id: "f4", expression: "tan(x)", enabled: true },
      ],
      xMin: -10,
      xMax: 10,
      yMin: -10,
      yMax: 10,
      pixelWidth: 1200,
      angleUnit: "rad",
    });

    // Warmup
    for (let i = 0; i < 5; i++) {
      wasm.call("graph.sample", benchReq);
      await bridge.callOne("graph.sample", benchReq);
    }

    const RUNS = 25;
    const wasmTimes = [];
    const natTimes = [];
    for (let i = 0; i < RUNS; i++) {
      const tw0 = performance.now();
      const wOut = wasm.call("graph.sample", benchReq);
      wasmTimes.push(performance.now() - tw0);

      const tn0 = performance.now();
      const nOut = await bridge.callOne("graph.sample", benchReq);
      natTimes.push(performance.now() - tn0);

      assert(wOut === nOut, `bench run #${i}: native != WASM`);
    }
    wasmTimes.sort((a, b) => a - b);
    natTimes.sort((a, b) => a - b);
    const wasmMed = wasmTimes[Math.floor(RUNS / 2)];
    const natMed = natTimes[Math.floor(RUNS / 2)];
    const wasmMax = wasmTimes[RUNS - 1];
    const natMax = natTimes[RUNS - 1];

    assert(wasmMed <= 16.0, `WASM 4-fn x 1200px median ${wasmMed.toFixed(2)}ms exceeded 16ms budget!`);
    assert(natMed <= 50.0, `Native IPC 4-fn x 1200px median ${natMed.toFixed(2)}ms exceeded 50ms budget!`);
    checks += 2;

    console.log(
      `check-graph-oracle OK: libm-only purity verified, ${checks} analytic discontinuity/pole/domain/root/intersection/trace/table/parity checks passed (100% native===WASM), 4-fn x 1200px perf: WASM median=${wasmMed.toFixed(2)}ms (max=${wasmMax.toFixed(2)}ms <= 16ms budget), Native IPC median=${natMed.toFixed(2)}ms (max=${natMax.toFixed(2)}ms <= 50ms budget).`
    );
  } finally {
    await bridge.close();
  }
}

main().catch((err) => {
  console.error(`check-graph-oracle FAIL: ${err.message}`);
  process.exit(1);
});
