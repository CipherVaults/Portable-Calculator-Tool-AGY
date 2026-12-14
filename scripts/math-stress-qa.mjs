#!/usr/bin/env node
// Build the application first. Python needs mpmath, NumPy and SciPy for the independent oracles.
// PCT_MATH_QA_DIR selects the local evidence directory; --engine-only is diagnostic.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ENGINE_WASM, WasmEngine, buildBridge } from "./check-wasm.mjs";
import { startStaticServer } from "./serve-web.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const output = resolve(process.env.PCT_MATH_QA_DIR || join(root, "target", "math-stress"));
const diagnostic = process.argv.includes("--engine-only");
const spatialOnly = process.argv.includes("--graph3d-only");
const statsOnly = process.argv.includes("--stats-only");
const geometryOnly = process.argv.includes("--geometry-only");
const python = process.env.PYTHON || (process.platform === "win32" ? "python" : "python3");
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const asText = (x) => (typeof x === "string" ? x : JSON.stringify(x));
const cell = (x) =>
  String(asText(x) ?? "—")
    .replaceAll("|", "\\|")
    .replaceAll("\n", " ");

function run(program, args, input) {
  const res = spawnSync(program, args, {
    cwd: root,
    env: { ...process.env, PYTHONIOENCODING: "utf-8", PYTHONDONTWRITEBYTECODE:"1" },
    encoding: "utf8",
    input,
    maxBuffer: 64 * 1024 * 1024,
    timeout: 180_000,
  });
  if (res.error) throw res.error;
  if (res.status !== 0) throw new Error(res.stderr || `${program} exited ${res.status}`);
  return res.stdout;
}

function oracle(command, data) {
  return JSON.parse(
    run(
      python,
      [join(root, "scripts", "math-stress-oracle.py"), command],
      data === undefined ? undefined : JSON.stringify(data),
    ),
  );
}

function approx(actual, expected, tol = 1e-11, rel = 0) {
  const a = Number(actual), b = Number(expected);
  return Number.isFinite(a) && Math.abs(a - b) <= tol + rel * Math.abs(b);
}

function buildAuditEngineSpecs() {
  const win = { xMin: -5, xMax: 5, yMin: -5, yMax: 5 };
  const win1 = { xMin: -1, xMax: 1, yMin: -5, yMax: 5 };
  const sheet472 = [];
  for (let row = 1; row <= 118; row++) {
    sheet472.push({ address: `A${row}`, source: String(row) });
    sheet472.push({ address: `B${row}`, source: `'El${row}` });
    sheet472.push({ address: `C${row}`, source: `${row * 2}.01` });
    sheet472.push({ address: `D${row}`, source: `=A${row}+C${row}` });
  }
  const mat6 = Array.from({ length: 6 }, (_, i) => Array.from({ length: 6 }, (_, j) => (i === j ? "2" : "0")));
  const rhs6 = Array.from({ length: 6 }, (_, i) => String((i + 1) * 2));
  return [
    // MG-01: 6/2(1+2) == 1 across Calculate, Graph, Table, Explore, Solve, 3D
    { id: "audit-mg01-calc", op: "calc.scientific.eval", req: { expression: "6/2(1+2)", angleUnit: "rad" }, check: (o) => o.ok === "true" && o.result.value === "1" },
    { id: "audit-mg01-trace", op: "graph.trace", req: { functions: [{ id: "f1", expression: "6/2(1+2)", enabled: true }], x: 2, angleUnit: "rad" }, check: (o) => o.ok === "true" && o.result.values[0].y === 1 },
    { id: "audit-mg01-table", op: "graph.table", req: { functions: [{ id: "f1", expression: "6/2(1+2)", enabled: true }], xStart: 0, xStep: 1, count: 2 }, check: (o) => o.ok === "true" && o.result.rows[0].values[0] === 1 },
    { id: "audit-mg01-explore", op: "graph.explore", req: { functions: [{ id: "f1", expression: "6/2(1+2)", enabled: true }], window: win, coefficient: 2, xs: [3], trace: 3, selected: 0 }, check: (o) => o.ok === "true" && o.result.table.rows[0].values[0] === 1 },
    { id: "audit-mg01-solve", op: "graph.solve", req: { functions: [{ id: "f1", expression: "6/2(1+2)", enabled: true }], window: win, selectedId: "f1", action: "yCal", input: 0 }, check: (o) => o.ok === "true" && o.result.points[0][1] === 1 },
    { id: "audit-mg01-3d", op: "graph3d.trace", req: { object: { kind: "explicit", z: "6/2(1+2)" }, s: 0, t: 0 }, check: (o) => o.ok === "true" && o.result.point[2] === 1 },
    // UX-01 / #146: Real rejects sqrt(-1) & (-1)^(1/2); Complex returns exact i
    { id: "audit-ux01-real-sqrt", op: "calc.scientific.eval", req: { expression: "sqrt(-1)" }, check: (o) => o.ok === "false" && o.error.code === "domain_error" },
    { id: "audit-ux01-real-pow", op: "calc.scientific.eval", req: { expression: "(-1)^(1/2)" }, check: (o) => o.ok === "false" && o.error.code === "domain_error" },
    { id: "audit-ux01-complex-sqrt", op: "calc.complex.eval", req: { expression: "sqrt(-1)" }, check: (o) => o.ok === "true" && o.result.re === "0" && o.result.im === "1" },
    { id: "audit-ux01-complex-pow", op: "calc.complex.eval", req: { expression: "(-1)^(1/2)" }, check: (o) => o.ok === "true" && o.result.re === "0" && o.result.im === "1" },
    { id: "audit-ux01-complex-1pi", op: "calc.complex.eval", req: { expression: "1+i" }, check: (o) => o.ok === "true" && o.result.re === "1" && o.result.im === "1" },
    // NUM-26 / ROOT-01..04
    { id: "audit-root01-comma", op: "units.convert", req: { category: "length", from: "km", to: "m", value: "1,5" }, check: (o) => o.ok === "false" && o.error.code === "invalid_number" },
    { id: "audit-root01-malformed", op: "units.convert", req: { category: "length", from: "km", to: "m", value: "1,2,3" }, check: (o) => o.ok === "false" && o.error.code === "invalid_number" },
    { id: "audit-root02-1e9999", op: "units.convert", req: { category: "length", from: "km", to: "km", value: "1e9999" }, check: (o) => o.ok === "true" && o.result.value === "1e+9999" },
    { id: "audit-root03-km-mi", op: "units.convert", req: { category: "length", from: "km", to: "mi", value: "1" }, check: (o) => o.ok === "true" && o.result.factorExact === false && o.result.inverseFactorExact === true && o.result.exactRatio === "15625/25146" },
    { id: "audit-root04-percent", op: "percent.change", req: { originalValue: "9007199254740992", newValue: "9007199254740993" }, check: (o) => o.ok === "true" && o.result.arithmeticTier === "decimal34" && o.result.value > 0 && o.result.valueExact === "1.11022302462515654042363166809082e-14" },
    // MG-02 & MG-03
    { id: "audit-mg02-abs", op: "graph.explore", req: { functions: [{ id: "f1", expression: "abs(x)", enabled: true }], window: win, coefficient: 0, trace: 0, selected: 0 }, check: (o) => o.ok === "true" && o.result.slope === null && o.result.derivativeStatus === "cusp" },
    { id: "audit-mg02-absA", op: "graph.explore", req: { functions: [{ id: "f1", expression: "abs(x)+A", enabled: true }], window: win, coefficient: 0, trace: 0, selected: 0 }, check: (o) => o.ok === "true" && o.result.slope === null && o.result.derivativeStatus === "cusp" },
    { id: "audit-mg03-empty", op: "graph.solve", req: { functions: [{ id: "f1", expression: "sqrt(-1)", enabled: true }, { id: "f2", expression: "sqrt(-1)", enabled: true }], window: win1, selectedId: "f1", otherId: "f2", action: "intersection" }, check: (o) => o.ok === "true" && o.result.intervals.length === 0 && o.result.points.length === 0 },
    { id: "audit-mg03-sqrt", op: "graph.solve", req: { functions: [{ id: "f1", expression: "sqrt(x)", enabled: true }, { id: "f2", expression: "sqrt(x)", enabled: true }], window: win1, selectedId: "f1", otherId: "f2", action: "intersection" }, check: (o) => o.ok === "true" && JSON.stringify(o.result.intervals) === "[[0,1]]" },
    { id: "audit-mg03-invx", op: "graph.solve", req: { functions: [{ id: "f1", expression: "1/x", enabled: true }, { id: "f2", expression: "1/x", enabled: true }], window: win1, selectedId: "f1", otherId: "f2", action: "intersection" }, check: (o) => o.ok === "true" && o.result.domainIntervals.length === 2 && o.result.domainIntervals[0].end === 0 && o.result.domainIntervals[0].endInclusive === false && o.result.domainIntervals[1].start === 0 && o.result.domainIntervals[1].startInclusive === false },
    // MG-04 / MG-05 / MG-06 / NUM-25
    { id: "audit-mg04-cumsum", op: "calc.recurrence.table", req: { rules: [{ id: "a", order: 0, rhs: "n", seeds: [] }], initialIndex: 0, start: 3, count: 2, step: 1, withCumulative: true }, check: (o) => o.ok === "true" && o.result.rows[0].sums.a === "3" && o.result.rows[1].sums.a === "7" },
    { id: "audit-mg06-acyclic", op: "calc.recurrence.table", req: { rules: [{ id: "b", order: 0, rhs: "2*a(n)", seeds: [] }, { id: "a", order: 0, rhs: "n", seeds: [] }], initialIndex: 0, start: 1, count: 3, step: 1 }, check: (o) => o.ok === "true" && o.result.rows[2].values.b === "6" },
    { id: "audit-num25-seq-deg", op: "calc.worksheet", req: { action: "seq", expression: "sin(k)", variable: "k", start: "30", end: "30", step: "1", angleUnit: "deg" }, check: (o) => o.ok === "true" && JSON.stringify(o.result.values) === '["0.5"]' },
    { id: "audit-mg05-rec-deg", op: "calc.recurrence.table", req: { rules: [{ id: "a", order: 0, rhs: "sin(30)", seeds: [] }], initialIndex: 0, start: 0, count: 1, step: 1, angleUnit: "deg" }, check: (o) => o.ok === "true" && o.result.rows[0].values.a === "0.5" },
    { id: "audit-mg05-3d-deg", op: "graph3d.trace", req: { object: { kind: "explicit", z: "sin(x)" }, s: 30, t: 0, extent: 50, angleUnit: "deg" }, check: (o) => o.ok === "true" && approx(o.result.point[2], 0.5, 1e-12) },
    // NUM-02 / NUM-03 / NUM-04 / NUM-05 / NUM-06 / NUM-07 / NUM-09 / NUM-29
    { id: "audit-num04-stats", op: "calc.stats", req: { action: "summary", values: [1e16, 1e16 + 2] }, check: (o) => o.ok === "true" && approx(o.result.populationStd, 1, 1e-12) && approx(o.result.sampleStd, Math.SQRT2, 1e-12) },
    { id: "audit-num04-t1", op: "stats.inference", req: { kind: "t1", null: 1e16, alternative: "twoSided", sample: { values: [1e16, 1e16 + 2] } }, check: (o) => o.ok === "true" && approx(o.result.statistic, 1, 1e-12) && approx(o.result.p, 0.5, 1e-12) },
    { id: "audit-num02-negpow", op: "calc.scientific.eval", req: { expression: "(-1)^9223372036854775809" }, check: (o) => o.ok === "true" && o.result.value === "-1" },
    { id: "audit-num29-asinh", op: "calc.scientific.eval", req: { expression: "asinh(1e-80)" }, check: (o) => o.ok === "true" && approx(o.result.value, 1e-80, 0, 1e-12) },
    { id: "audit-num03-cos", op: "calc.scientific.eval", req: { expression: "cos(pi/3)", angleUnit: "rad" }, check: (o) => o.ok === "true" && o.result.value === "0.5" && o.result.exact === "1/2" },
    { id: "audit-num03-asin", op: "calc.scientific.eval", req: { expression: "asin(0.5)", angleUnit: "rad" }, check: (o) => o.ok === "true" && o.result.exact === "pi/6" },
    { id: "audit-num03-oddroot", op: "calc.scientific.eval", req: { expression: "(-8)^(1/3)" }, check: (o) => o.ok === "true" && o.result.value === "-2" },
    { id: "audit-num05-angle", op: "calc.vector", req: { action: "angle", a: ["1", "0"], b: ["1", "1e-20"], angleUnit: "rad" }, check: (o) => o.ok === "true" && approx(o.result.value, 1e-20, 0, 1e-12) },
    { id: "audit-num06-cross2d", op: "calc.vector", req: { action: "cross", a: ["1", "2"], b: ["3", "4"] }, check: (o) => o.ok === "true" && JSON.stringify(o.result.value) === '["0","0","-2"]' },
    { id: "audit-num07-det1", op: "calc.matrix", req: { action: "det", a: [["7"]] }, check: (o) => o.ok === "true" && o.result.value === "7" },
    { id: "audit-num07-inv1", op: "calc.matrix", req: { action: "inverse", a: [["4"]] }, check: (o) => o.ok === "true" && JSON.stringify(o.result.value) === '[["0.25"]]' },
    { id: "audit-num09-lin6", op: "calc.equation", req: { action: "linear", matrix: mat6, rhs: rhs6 }, check: (o) => o.ok === "true" && JSON.stringify(o.result.values) === '["1","2","3","4","5","6"]' },
    { id: "audit-num09-poly5", op: "calc.equation", req: { action: "polynomial", coefficients: ["1", "-15", "85", "-225", "274", "-120"] }, check: (o) => o.ok === "true" && o.result.roots.length === 5 },
    { id: "audit-num09-poly6", op: "calc.equation", req: { action: "polynomial", coefficients: ["1", "0", "0", "0", "0", "0", "-1"] }, check: (o) => o.ok === "true" && o.result.roots.length === 6 },
    // NUM-11 / NUM-12 / NUM-13 / NUM-14 / NUM-19 / NUM-21 / NUM-22 / MG-08 / MG-10 / C04-05
    { id: "audit-num19-deriv", op: "calc.calculus", req: { action: "derivative", expression: "1e20+x", x0: 0 }, check: (o) => o.ok === "true" && o.result.value === 1 },
    { id: "audit-num21-irr", op: "financial.calculate", req: { mode: "cash", solve: "irr", flows: ["-100", "220", "-121", "0"] }, check: (o) => o.ok === "true" && o.result.values.irr === "10" },
    { id: "audit-num22-deprate", op: "financial.calculate", req: { mode: "depreciation", solve: "rate", life: 4, cost: "1600", salvage: "100", months: 12 }, check: (o) => o.ok === "true" && o.result.values.rate === "50" },
    { id: "audit-num14-invtcd", op: "calc.stats", req: { action: "distribution", family: { kind: "studentT", df: 1 }, query: { kind: "invTCD", p: 0.25 } }, check: (o) => o.ok === "true" && approx(o.result.value, 1, 1e-12) },
    { id: "audit-num11-fsurv", op: "calc.stats", req: { action: "distribution", family: { kind: "f", df1: 2e-20, df2: 4 }, query: { kind: "survival", x: 1 } }, check: (o) => o.ok === "true" && o.result.value > 0 && approx(o.result.value, 4.574484904044086e-19, 0, 1e-11) },
    { id: "audit-num13-poisson", op: "calc.stats", req: { action: "distribution", family: { kind: "poisson", lambda: 100000 }, query: { kind: "cdf", x: 100000 } }, check: (o) => o.ok === "true" && approx(o.result.value, 0.5008410430993402, 1e-11) },
    { id: "audit-mg08-sheet472", op: "calc.sheet.recalculate", req: { version: 1, revision: 1, cells: sheet472, edits: [] }, check: (o) => o.ok === "true" && o.result.cells.length === 472 },
    { id: "audit-mg10-3dpole", op: "graph3d.scene", req: { objects: [{ kind: "explicit", z: "1/(x-0.1)" }], extent: 5, resolution: 24 }, check: (o) => o.ok === "true" && o.result.meshes[0].discontinuityCount >= 24 && o.result.meshes[0].validCells[12] === false },
    { id: "audit-c04-conic", op: "graph.conic.analyze", req: { model: "general", coefficients: [1, 0, 1, -2, -4, 1], window: win, pixelWidth: 128 }, check: (o) => o.ok === "true" && approx(o.result.features.radius, 2, 1e-12) && approx(o.result.features.latusRectum, 4, 1e-12) && o.result.features.symmetryAxes.length === 2 },
  ];
}

function runAuditEngineRegression(binary, wasm) {
  const specs = buildAuditEngineSpecs();
  const wireReqs = specs.map((s) => ({ op: s.op, req: JSON.stringify(s.req) }));
  const nativeLines = run(binary, [], wireReqs.map((r) => JSON.stringify(r)).join("\n") + "\n").trimEnd().split(/\r?\n/);
  if (nativeLines.length !== specs.length) throw new Error("Audit engine native bridge count mismatch");
  return specs.map((s, i) => {
    const natRaw = nativeLines[i];
    const wasmRaw = wasm.call(s.op, wireReqs[i].req);
    const parity = natRaw === wasmRaw;
    let passed = false;
    try {
      const parsed = JSON.parse(natRaw);
      passed = parity && Boolean(s.check(parsed));
    } catch {
      passed = false;
    }
    if (!passed) console.error("AUDIT ENGINE FAIL", s.id, { parity, natRaw: natRaw.slice(0, 240) });
    return { id: s.id, op: s.op, parity, pass: passed };
  });
}

async function runAuditUiAndQolRegression() {
  const { chromium } = await import("playwright-core");
  const { findLocalBrowser } = await import("./browser-boot.mjs");
  const server = await startStaticServer();
  let browser;
  const rows = [];
  const check = async (id, description, fn) => {
    let pass = false, actual = "";
    try {
      actual = await fn();
      pass = actual === true;
    } catch (err) {
      actual = String(err?.message || err).split("\n").slice(0, 3).join(" ");
    }
    rows.push({ id, equation: description, expected: true, actual, pass });
    if (!pass) console.error("AUDIT UI FAIL", id, JSON.stringify(actual));
  };
  try {
    browser = await chromium.launch({ executablePath: process.env.PCT_CHROMIUM || findLocalBrowser() });
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, locale: "en-US" });
    const page = await ctx.newPage();
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));

    // UX-02 / NUM-26 / ROOT-01 / ROOT-03 in Units UI (German, Arabic, malformed, km->mi)
    await check("audit-ui-units-de-ar-malformed", "German 1,5 km -> 1500 m, Arabic ١٫٥ km -> 1500 m, malformed 1,2,3 rejected, km->mi approx tag", async () => {
      await page.goto(server.url + "/?view=units&lang=de");
      await page.waitForFunction(() => document.documentElement.dataset.engineReady === "true" && document.getElementById("unitsFromSelect").options.length > 0);
      await page.selectOption("#unitsFromSelect", "km");
      await page.selectOption("#unitsToSelect", "m");
      await page.fill("#unitsValueInput", "1,5");
      await page.waitForFunction(() => (document.getElementById("unitsResult")?.textContent || "").replace(/[^\d]/g, "").includes("1500"));
      const deDigits = (await page.locator("#unitsResult").innerText()).replace(/[^\d]/g, "");
      if (deDigits !== "1500") return "de expected 1500 got " + deDigits;
      await page.fill("#unitsValueInput", "1,2,3");
      await page.waitForFunction(() => document.getElementById("unitsValueInput")?.getAttribute("aria-invalid") === "true");

      await page.goto(server.url + "/?view=units&lang=ar");
      await page.waitForFunction(() => document.documentElement.dataset.engineReady === "true" && document.getElementById("unitsFromSelect").options.length > 0);
      await page.selectOption("#unitsFromSelect", "km");
      await page.selectOption("#unitsToSelect", "m");
      await page.fill("#unitsValueInput", "\u0661\u066B\u0665");
      await page.waitForFunction(() => {
        const s = (document.getElementById("unitsResult")?.textContent || "").replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660)).replace(/[^\d]/g, "");
        return s.includes("1500");
      });
      await page.goto(server.url + "/?view=units&lang=en");
      await page.waitForFunction(() => document.documentElement.dataset.engineReady === "true" && document.getElementById("unitsFromSelect").options.length > 0);
      await page.selectOption("#unitsFromSelect", "km");
      await page.selectOption("#unitsToSelect", "mi");
      await page.fill("#unitsValueInput", "1");
      await page.waitForFunction(() => /rounded|approx/i.test(document.getElementById("unitsExactTag")?.textContent || ""));
      return true;
    });

    // ROOT-04 Percent UI
    await check("audit-ui-root04-percent", "Percent change 9007199254740992 -> 9007199254740993 reports nonzero increase", async () => {
      await page.goto(server.url + "/?view=percent&lang=en");
      await page.waitForSelector('html[data-engine-ready="true"]');
      await page.fill("#changeOrig", "9007199254740992");
      await page.fill("#changeNew", "9007199254740993");
      await page.click("#calcChangeBtn");
      await page.waitForFunction(() => /increase/i.test(document.getElementById("changeResult")?.textContent || ""));
      return true;
    });

    // UX-03, UX-06, UX-16, UX-18, UX-20, QoL #2 (edge-to-edge OFF), QoL #3 (OFF to ON with the configured start screen)
    await check("audit-ui-ux-and-power-qol", "Save banner, shifted aria-label, history aria-expanded, worker restart, atomic import rollback, full-LCD OFF, Calculate on wake, HOME and Last app", async () => {
      await page.goto(server.url + "/?view=scientific&lang=en");
      await page.waitForSelector('html[data-engine-ready="true"]');
      // UX-03
      const persistOk = await page.evaluate(() => {
        const b = document.getElementById("sessionPersistBanner");
        return Boolean(b && b.getAttribute("aria-live") === "polite" && document.getElementById("sessionPersistExportBtn") && document.documentElement.dataset.sessionState);
      });
      if (!persistOk) return "missing sessionPersistBanner metadata";
      // UX-16
      const sinUnshifted = await page.locator('[data-key-id="sin"]').getAttribute("aria-label");
      await page.click('[data-key-id="shift"]');
      const sinShifted = await page.locator('[data-key-id="sin"]').getAttribute("aria-label");
      await page.click('[data-key-id="shift"]');
      await page.click('[data-key-id="alpha"]');
      const sinAlpha = await page.locator('[data-key-id="sin"]').getAttribute("aria-label");
      await page.click('[data-key-id="alpha"]');
      if (sinShifted === sinUnshifted || sinAlpha === sinUnshifted) return JSON.stringify({ sinUnshifted, sinShifted, sinAlpha });
      // UX-18: drawer aria-expanded matches actual visibility & Escape closes drawer cleanly
      const expBefore = await page.locator("#historyDockToggleBtn").getAttribute("aria-expanded");
      await page.click("#historyDockToggleBtn");
      const expOpen = await page.locator("#historyDockToggleBtn").getAttribute("aria-expanded");
      await page.click("#dockCloseBtn");
      const expClosed = await page.locator("#historyDockToggleBtn").getAttribute("aria-expanded");
      if (expBefore !== "false" || expOpen !== "true" || expClosed !== "false") {
        return "historyDockToggleBtn aria-expanded mismatch: " + JSON.stringify({ expBefore, expOpen, expClosed });
      }
      // UX-20 Worker recovery
      const workerRecovered = await page.evaluate(async () => {
        const { restartEngineWorker, engineCall } = await import("./src/engine.js");
        await restartEngineWorker();
        const r = await engineCall("calc.scientific.eval", { expression: "6/2(1+2)", angleUnit: "rad" });
        return r.ok === "true" && r.result.value === "1";
      });
      if (!workerRecovered) return "worker recovery failed";
      // UX-06 Atomic import rollback (invalid 201 countdowns + settings theme change must roll back theme)
      await page.click("#settingsBtn");
      await page.click('[data-settings-target="appearance"]');
      await page.click('[data-theme-choice="daylight"]');
      await page.waitForFunction(() => document.documentElement.dataset.theme === "daylight");
      await page.click("#closeSettingsBtn");
      const badBundle = JSON.stringify({
        bundleVersion: 2,
        settings: { schemaVersion: 2, theme: "retro" },
        countdowns: {
          schemaVersion: 1,
          items: Array.from({ length: 205 }, (_, i) => ({ id: "bad-" + i, title: "X" + i, targetDate: "2030-01-01", targetTime: "00:00" })),
        },
      });
      await page.locator("#importFileInput").setInputFiles({ name: "bad.json", mimeType: "application/json", buffer: Buffer.from(badBundle, "utf8") });
      await page.waitForTimeout(300);
      const themeAfterBadImport = await page.evaluate(() => document.documentElement.dataset.theme);
      if (themeAfterBadImport !== "daylight") return "atomic rollback failed: theme became " + themeAfterBadImport;
      await page.click("#settingsBtn");
      await page.click('[data-settings-target="appearance"]');
      await page.click('[data-theme-choice="terminal"]');
      await page.waitForFunction(() => document.documentElement.dataset.theme === "terminal");
      await page.click("#closeSettingsBtn");

      // QoL #2 & #3: Evaluate 42, SHIFT+AC full-LCD OFF, ON -> Calculate, preserve Ans, then use HOME and Last app
      await page.click('[data-key-id="home"]');
      await page.click('[data-app="calculate"]');
      await page.fill("#sciExprInput", "6*7");
      await page.click('[data-key-id="exe"]');
      await page.waitForFunction(() => (document.getElementById("sciDisplay")?.textContent || "").trim() === "42");
      await page.click('[data-key-id="shift"]');
      await page.click('[data-key-id="ac"]');
      const offOk = await page.evaluate(() => {
        const lcd = document.getElementById("sciLcd");
        const card = document.getElementById("card-scientific");
        const status = document.getElementById("sciLcdStatus");
        const soft = document.getElementById("sciLcdSoftbar");
        return (
          lcd?.dataset.power === "off" &&
          card?.dataset.lcdPower === "off" &&
          (getComputedStyle(status).visibility === "hidden" || getComputedStyle(status).opacity === "0" || getComputedStyle(status).display === "none") &&
          (getComputedStyle(soft).visibility === "hidden" || getComputedStyle(soft).opacity === "0" || getComputedStyle(soft).display === "none")
        );
      });
      if (!offOk) return "SHIFT+AC did not blank full LCD edge-to-edge";
      await page.click('[data-key-id="on"]');
      if (await page.locator("#sciHomeGrid").count()) return "default wake covered Calculate";
      if (await page.locator("#sciExprInput").inputValue() !== "6*7") return "wake lost the worksheet";
      await page.fill("#sciExprInput", "Ans+1");
      await page.click('[data-key-id="exe"]');
      await page.waitForFunction(() => (document.getElementById("sciDisplay")?.textContent || "").trim() === "43");

      async function opening(value) {
        await page.click("#settingsBtn");
        await page.click('[data-settings-target="scientific"]');
        const start = page.locator("#sciStartScreen");
        const previous = await start.inputValue();
        await start.selectOption(value);
        await page.waitForFunction(() => !document.getElementById("sciStartScreen").disabled);
        if (await start.inputValue() !== value) throw new Error("Opening screen could not be saved");
        await page.click("#closeSettingsBtn");
        return previous;
      }
      async function cycle() {
        await page.click('[data-key-id="shift"]');
        await page.click('[data-key-id="ac"]');
        await page.waitForFunction(() => document.getElementById("sciLcd").dataset.power === "off");
        await page.click('[data-key-id="on"]');
      }
      if (await opening("home") !== "calculate") return "the default opening screen should be Calculate";
      await cycle();
      await page.locator("#sciHomeGrid").waitFor({ state: "visible" });
      await page.click('[data-app="equation"]');
      if (await opening("resume") !== "home") return "HOME was not retained";
      await cycle();
      if (await page.locator("#sciHomeGrid").count()) return "Last app opened HOME";
      if (await page.locator("#card-scientific").getAttribute("data-lcd-app") !== "equation") return "Last app lost Equation";
      return true;
    });

    // QoL #1: Mobile 390x844 hasTouch:true soft-keyboard suppression on AGY-100 PRO
    await check("audit-ui-mobile-soft-keyboard", "Mobile 390x844 hasTouch suppresses OS soft keyboard on AGY-100 PRO keys/LCD while allowing intentional search input", async () => {
      const mCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, locale: "en-US" });
      const mPage = await mCtx.newPage();
      mPage.setDefaultTimeout(5000);
      try {
        await mPage.goto(server.url + "/?view=scientific&lang=en");
        await mPage.waitForSelector('html[data-engine-ready="true"]');
        // The first digit should enter the worksheet directly.
        await mPage.locator("#sciHomeGrid").waitFor({ state: "hidden" });
        await mPage.locator("#sciExprInput").waitFor({ state: "visible" });
        const mode = await mPage.locator("#sciExprInput").getAttribute("inputmode");
        if (mode !== "none") return "sciExprInput inputmode=" + mode;
        for (const k of ["2", "plus", "3", "exe"]) {
          await mPage.locator('[data-key-id="' + k + '"]').tap();
          const badFocus = await mPage.evaluate(() => {
            const el = document.activeElement;
            return Boolean(el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA") && el.inputMode !== "none");
          });
          if (badFocus) return "soft-keyboard input focused after tapping key " + k;
        }
        await mPage.waitForFunction(() => (document.getElementById("sciDisplay")?.textContent || "").trim() === "5");
        await mPage.locator("#sciLcdViewport").tap();
        const badAfterLcd = await mPage.evaluate(() => {
          const el = document.activeElement;
          return Boolean(el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA") && el.inputMode !== "none");
        });
        if (badAfterLcd) return "soft-keyboard input focused after tapping LCD";
        await mPage.goto(server.url + "/?view=units&lang=en");
        await mPage.waitForSelector('html[data-engine-ready="true"]');
        await mPage.locator("#unitsValueInput").tap();
        const inputFocused = await mPage.evaluate(() => document.activeElement?.id === "unitsValueInput" && document.activeElement.inputMode !== "none");
        if (!inputFocused) return "intentional #unitsValueInput tap did not focus normal input";
        return true;
      } finally {
        await mCtx.close();
      }
    });

    if (errors.length) {
      rows.push({ id: "audit-ui-errors", equation: "Audit UI exception log", expected: [], actual: errors, pass: false });
    }
    await ctx.close();
  } finally {
    await browser?.close();
    await server.close();
  }
  return rows;
}

async function main() {
  mkdirSync(output, { recursive: true });
  const cases = oracle("cases").filter(c => (!spatialOnly || c.op.startsWith("graph3d.")) &&
    (!statsOnly || c.op.startsWith("stats.")) && (!geometryOnly || c.op.startsWith("geometry.")));
  if (!cases.length || new Set(cases.map((c) => c.id)).size !== cases.length) {
    throw new Error("Empty manifest or duplicate case IDs");
  }
  buildBridge();
  const binary = join(
    process.env.CARGO_TARGET_DIR || join(root, "target"),
    "release",
    "examples",
    process.platform === "win32" ? "api_bridge.exe" : "api_bridge",
  );
  const bytes = readFileSync(ENGINE_WASM);
  const wasm = new WasmEngine((await WebAssembly.instantiate(bytes)).instance);
  let sprint;
  if (process.argv.includes("--v3-sprint")) {
    const { runSprint } = await import("./math-stress-v3-sprint.mjs");
    sprint = await runSprint({ binary, bytes, output, oracle, run, wasm });
  }
  const inputs = [];
  const requests = cases.map((c) => {
    const req = { ...c.req };
    if (c.inputFrom) {
      const source = c.inputFrom;
      const step = { op: source.op, req: JSON.stringify(source.req) };
      const native = run(binary, [], JSON.stringify(step) + "\n").trimEnd();
      const wasmValue = wasm.call(step.op, step.req);
      inputs.push({ id: c.id, step, native, wasm: wasmValue });
      if (native !== wasmValue) throw Error("Input parity failure for " + c.id);
      const out = JSON.parse(native);
      if (out.ok !== "true" || out.result[source.field] == null)
        throw Error("Missing chain input for " + c.id);
      req[source.target] = out.result[source.field];
    }
    return { op: c.op, req: JSON.stringify(req) };
  });
  const native = run(binary, [], requests.map((r) => JSON.stringify(r)).join("\n") + "\n")
    .trimEnd()
    .split(/\r?\n/);
  if (native.length !== requests.length) throw new Error("Native bridge response count mismatch");
  const wire = requests.map(({ op, req }, i) => ({
    id: cases[i].id,
    native: native[i],
    wasm: wasm.call(op, req),
  }));
  const results = oracle("judge", wire);
  const engine = results.map((r, i) => ({
    ...r,
    parity: wire[i].native === wire[i].wasm,
    pass: r.native.passed && r.wasm.passed && wire[i].native === wire[i].wasm,
  }));
  let ui = [],
    uiFailure;
  if (!diagnostic) {
    try {
      const { runMathUi } = await import("./math-stress-ui.mjs");
      ui = await runMathUi(cases);
      if (!Array.isArray(ui) || !ui.length || ui.some((r) => !r || !r.id || typeof r.pass !== "boolean")) {
        throw new Error("UI runner returned no usable observations");
      }
    } catch (error) {
      uiFailure = error.message;
      if (!Array.isArray(ui)) ui = [];
    }
  }
  const auditScoped = !spatialOnly && !statsOnly && !geometryOnly;
  const auditEngine = auditScoped ? runAuditEngineRegression(binary, wasm) : [];
  let auditUi = [];
  if (!diagnostic && auditScoped) {
    auditUi = await runAuditUiAndQolRegression();
  }
  const auditEnginePass = auditEngine.filter((r) => r.pass).length;
  const auditUiPass = auditUi.filter((r) => r.pass).length;
  const observed = new Map();
  for (const row of ui) {
    const id = row.engineId ?? row.id;
    if (!observed.has(id)) observed.set(id, []);
    observed.get(id).push(row);
  }
  const missing = cases.filter((c) => !observed.has(c.id));
  const enginePass = engine.filter((c) => c.pass).length;
  const uiPass = ui.filter((c) => c.pass).length;
  const summary = {
    ...(sprint && { sprint }),
    engineCases: engine.length,
    enginePass,
    uiObservations: ui.length,
    uiPass,
    matchedUiCases: cases.length - missing.length,
    requiredCases: cases.length,
    matchedParity: engine.filter((r) => r.parity).length,
    auditEngineCases: auditEngine.length,
    auditEnginePass,
    auditUiObservations: auditUi.length,
    auditUiPass,
    graph3dCases: cases.filter(c => c.op.startsWith("graph3d.")).length,
    graph3dEnginePass: engine.filter(r => r.id.startsWith("3d-") && r.pass).length,
    graph3dUiObservations: ui.filter(r => r.id.startsWith("3d-")).length,
    graph3dUiPass: ui.filter(r => r.id.startsWith("3d-") && r.pass).length,
    diagnostic,
    spatialOnly,
    statsCases: cases.filter(c => c.op.startsWith("stats.")).length,
    geometryCases: cases.filter(c => c.op.startsWith("geometry.")).length,
    geometryUiObservations: ui.filter(r => r.id.startsWith("geo-")).length,
    pass:
      (sprint?.pass ?? true) &&
      enginePass === cases.length &&
      auditEnginePass === auditEngine.length &&
      (diagnostic || (!uiFailure && ui.length > 0 && uiPass === ui.length && missing.length === 0 && auditUiPass === auditUi.length)),
  };
  const hash = sha256(bytes);
  const head = run("git", ["rev-parse", "HEAD"]).trim();
  const cleanSource = run("git", ["status", "--porcelain"]).trim() === "";
  const title = (geometryOnly ? "GEOMETRY_" : spatialOnly ? "GRAPH3D_" : statsOnly ? "STATS_" : "") + (diagnostic ? "ENGINE_ACCURACY_REPORT" : "MATH_ACCURACY_REPORT");
  const lines = [
    "# Mathematical accuracy verification",
    "",
    `Run at ${new Date().toISOString()} on ${cleanSource ? "clean commit" : "the working tree based on"} \`${head}\`.`,
    `Native bridge SHA-256 \`${sha256(readFileSync(binary))}\`. WASM SHA-256 \`${hash}\`.`,
    "",
    ...(sprint ? [`Wave 1 independent references ${sprint.passed}/${sprint.executed}. Full observations in [V3_SPRINT_ORACLES.json](V3_SPRINT_ORACLES.json).`] : []),
    `Engine ${enginePass}/${cases.length}. Byte-identical native/WASM envelopes ${summary.matchedParity}/${cases.length}.`,
    diagnostic
      ? "Engine-only diagnostic run."
      : `Real UI observations ${uiPass}/${ui.length}. Engine cases paired to at least one UI observation ${summary.matchedUiCases}/${cases.length}.`,
    `Run result **${summary.pass ? "PASS" : "FAIL"}**.`,
    "",
    "References include Python integer and Decimal arithmetic, 80-digit mpmath, SciPy probability laws, NumPy design matrices, NIST certified data and Python's CSV writer. A numeric check passes when |actual − expected| ≤ atol + rtol × |expected|. Arrays are checked for dimensions and multiplicities. Relative error omits zero reference components. Categorical and representation checks compare their values directly. The JSON report includes every native and WASM response.",
    "",
    "| Case | Equation | Oracle expectation | Native output | WASM output | UI output | Max absolute error (N / W) | Max relative error (N / W) | atol / rtol | Native/WASM parity | Engine | UI |",
    "|---|---|---|---|---|---|---|---|---|---|---|---|",
  ];
  if (uiFailure) lines.splice(6, 0, `UI execution failed: ${cell(uiFailure)}`);
  for (let i = 0; i < cases.length; i++) {
    const c = cases[i],
      r = engine[i],
      observations = observed.get(c.id);
    lines.push(
      "| " +
        [
          c.id,
          c.equation,
          c.checks,
          r.native.actual,
          r.wasm.actual,
          observations?.map((x) => x.actual) ?? "unmeasured",
          `${r.native.absolute ?? "—"} / ${r.wasm.absolute ?? "—"}`,
          `${r.native.relative ?? "—"} / ${r.wasm.relative ?? "—"}`,
          `${c.atol} / ${c.rtol}`,
          r.parity ? "identical" : "DIFFERENT",
          r.pass ? "PASS" : "FAIL",
          observations ? (observations.every((x) => x.pass) ? "PASS" : "FAIL") : "unmeasured",
        ]
          .map(cell)
          .join(" | ") +
        " |",
    );
    if (!r.pass) console.error(c.id, JSON.stringify(r.native), "parity", r.parity);
  }
  if (ui.length) {
    lines.push(
      "",
      "## Live UI observations",
      "",
      "| Case | Equation | Expected | Measured value | Screen text when read separately | Absolute error | Relative error | Tolerance | Result |",
      "|---|---|---|---|---|---|---|---|---|",
    );
    for (const r of ui)
      lines.push(
        "| " +
          [
            r.id,
            r.equation,
            r.expected,
            r.actual,
            r.screenText,
            r.absoluteError,
            r.relativeError,
            r.tolerance,
            r.pass ? "PASS" : "FAIL",
          ]
            .map(cell)
            .join(" | ") +
          " |",
      );
  }
  if (!diagnostic && missing.length)
    lines.push("", "## Cases without matching UI observations", "", missing.map((c) => c.id).join(", "));
  writeFileSync(join(output, title + ".md"), lines.join("\n") + "\n");
  writeFileSync(
    join(output, title + ".json"),
    JSON.stringify({
      summary,
      wasmSha256: hash,
      base: head,
      cleanSource,
      cases,
      inputs,
      requests,
      wire,
      engine,
      ui,
      auditEngine,
      auditUi,
      uiFailure,
      missingUI: missing.map((c) => c.id),
    }) + "\n",
  );
  console.log("math-stress-qa:", JSON.stringify(summary), join(output, title + ".md"));
  if (!summary.pass) process.exitCode = 1;
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
