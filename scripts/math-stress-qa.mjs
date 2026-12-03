#!/usr/bin/env node
// Build the application first. Python needs mpmath, NumPy and SciPy for the independent oracles.
// PCT_MATH_QA_DIR selects the local evidence directory; --engine-only is diagnostic.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ENGINE_WASM, WasmEngine, buildBridge } from "./check-wasm.mjs";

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

async function main() {
  mkdirSync(output, { recursive: true });
  const cases = oracle("cases").filter(c => (!spatialOnly || c.op.startsWith("graph3d.")) &&
    (!statsOnly || c.op.startsWith("stats.")) && (!geometryOnly || c.op.startsWith("geometry.")));
  if (!cases.length || new Set(cases.map((c) => c.id)).size !== cases.length) {
    throw new Error("Empty manifest or duplicate case IDs");
  }
  buildBridge();
  const binary = join(
    root,
    "target",
    "release",
    "examples",
    process.platform === "win32" ? "api_bridge.exe" : "api_bridge",
  );
  const bytes = readFileSync(ENGINE_WASM);
  const wasm = new WasmEngine((await WebAssembly.instantiate(bytes)).instance);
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
    engineCases: engine.length,
    enginePass,
    uiObservations: ui.length,
    uiPass,
    matchedUiCases: cases.length - missing.length,
    requiredCases: cases.length,
    matchedParity: engine.filter((r) => r.parity).length,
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
      enginePass === cases.length &&
      (diagnostic || (!uiFailure && ui.length > 0 && uiPass === ui.length && missing.length === 0)),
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
