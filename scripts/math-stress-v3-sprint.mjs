// Pre-merge contract adapters. All reference values, including the numerical
// recipes beginning with @, are independent of the native and WASM outputs.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export function sprintManifest() {
  const cases = [];
  function add(id, op, req, checks, options = {}) {
    cases.push({ id, op, req, checks, atol: "0", rtol: "0", ...options });
  }
  const decimal = { rtol: "5e-32", atol: "5e-32" };
  const binary = { rtol: "2e-11", atol: "2e-12" };
  const worksheet = (id, req, checks, options) => add(id, "calc.worksheet", req, checks, options);
  const units = (category, from, to, value) => ({ category, from, to, value });
  add("SA-EX-01", "units.convert", units("length", "km", "m", "1"),
    { value: "1000", to: "m", exactConversion: true, catalogEdition: "BIPM-SI-9th-v4.01-2026" });
  add("SA-EX-02", "units.convert", units("temperature", "C", "K", "0"),
    { value: "273.15", to: "K", exactConversion: true, affineKind: "absolute_temperature" });
  add("SA-EX-03", "units.convert", units("temperature_difference", "degC_difference", "K_difference", "1"),
    { value: "@temperatureDifference", exactConversion: true, affineKind: "temperature_difference" });
  worksheet("SA-EX-04", { action: "constant", key: "speed_of_light_vacuum" },
    { value: "299792458", unit: "m/s", definitionExact: true,
      standardUncertainty: "0", constantsEdition: "NIST-CODATA-2022",
      residual: null, conditionEstimate: null, errorEstimate: null, rigorousBound: null, "$lookupStatus": true });
  add("SA-EX-05", "calc.stats", { action: "summary", values: [1e16, 1e16 + 2] },
    { populationStd: 1, sampleStd: "@sqrt2" }, binary);
  const sphere = { kind: "sphere", center: [0, 0, 0], radius: 5 };
  add("SA-EX-10", "graph3d.slice", { objects: [sphere], axis: "z", value: 3 },
    { "sections.0.method": "analytic", "sections.0.radius": 4, "sections.0.areaExact": "16*pi",
      "sections.0.area": "@sectionArea" }, binary);
  add("SA-EX-11", "percent.change", { originalValue: "150", newValue: "180" },
    { valueExact: "20", arithmeticTier: "decimal34" });
  add("SA-EX-12", "calc.stats", { action: "distributionBatch", family: { kind: "binomial", n: 2, p: 0.5 },
    queries: [{ kind: "inverse", p: 0.25 }, { kind: "cdf", x: 0 }, { kind: "cdf", x: -1 }] },
    { probabilities: [{ value: 0 }, { value: 0.25 }, { value: 0 }] });

  // Embedded observations and certified values, in publication order. Pin the
  // normalized fixture separately in Python. The suite never needs the network.
  const nist = "https://www.itl.nist.gov/div898/strd/";
  const strd = (id, op, req, checks, path, convention, minLre) => add("StRD-" + id, op, req, checks,
    { source: nist + path, convention, minLre, rtol: String(10 ** -minLre) });
  strd("NumAcc1", "calc.stats", { action: "summary", values: [10000001, 10000003, 10000002] },
    { mean: 10000002, sampleStd: 1 }, "univ/data/NumAcc1.dat", "Sample SD uses n−1.", 13);
  strd("NumAcc4", "calc.stats", { action: "summary", values: [10000000.2, 10000000.1, 10000000.3], frequency: [1, 500, 500] },
    { mean: "10000000.2", sampleStd: "0.1" }, "univ/data/NumAcc4.dat",
    "Frequency-compressed 1001 observations preserve mean and n−1 SD. Lag-one correlation depends on order and is excluded.", 8);
  const yPontius = [
    .11019,.21956,.32949,.43899,.54803,.65694,.76562,.87487,.98292,1.09146,
    1.20001,1.30822,1.41599,1.52399,1.63194,1.73947,1.84646,1.95392,2.06128,2.16844,
    .11052,.22018,.32939,.43886,.54798,.65739,.76596,.87474,.98300,1.09150,
    1.20004,1.30818,1.41613,1.52408,1.63159,1.73965,1.84696,1.95445,2.06177,2.16829,
  ];
  strd("Pontius", "stats.regression", { model: "quadratic", x: yPontius.map((_, i) => (1 + i % 20) * 150000), y: yPontius },
    { coefficients: ["-0.316081871345029e-14","0.732059160401003e-6","0.673565789473684e-3"],
      mse: "0.420977753505385e-7", rSquared: "0.999999900178537" },
    "lls/data/LINKS/DATA/Pontius.dat", "Fit intercept and both powers of raw x. API order is B2,B1,B0. Residual MS uses 37 df.", 9);
  const resistance = [
    196.3052,196.1240,196.1890,196.2569,196.3403,196.3042,196.3825,196.1669,196.3257,196.0422,
    196.1303,196.2005,196.2889,196.0343,196.1811,196.2795,196.1748,196.1494,196.1485,195.9885,
    196.2119,196.1051,196.1850,196.0052,196.2090,
  ];
  strd("SiRstv", "stats.inference", { kind: "anova1", values: resistance, factorA: resistance.map((_, i) => 1 + Math.floor(i / 5)) },
    { statistic: "1.18046237440255", "rows.0.ss": ".0511462616", "rows.1.ss": ".21663656",
      "rows.0.df": 4, "rows.1.df": 20, "rows.0.ms": ".0127865654", "rows.1.ms": ".010831828" },
    "anova/SiRstv.dat", "One factor, five instruments, five replicates. Sequential SS for A after intercept; residual MS uses 20 df.", 10);

  const solve = (name, equation, target, extra, checks, options) =>
    worksheet("v3-solver-" + name, { action: "solver", equation, target, bindings: {}, ...extra }, checks, options);
  solve("trajectory", "H = V*T - 0.5*G*T^2", "V", { bindings: { H: "14", T: "2", G: "9.8" }, x0: "1", angleUnit: "deg" },
    { value: "16.8", lft: "14", rgt: "14", residual: "0", target: "V", converged: true, status: "converged",
      method: "secant_brent_dec34", arithmeticTier: "decimal34", rigorousBound: null });
  for (const [unit, upper] of [["deg", "60"], ["rad", "1"]]) {
    solve(unit, "sin(T) = 0.5", "T", { angleUnit: unit, lower: "0", upper },
      { value: unit === "deg" ? 30 : "@sixthTurn", converged: true, residual: 0 }, { atol: "1e-25", rtol: "1e-25" });
  }
  solve("unbound", "X+Q=3", "X", {}, { "$semanticError": true });
  solve("no-sign", "X^2+1=0", "X", { lower: "-1", upper: "1" }, { converged: false, status: "no_sign_change" });

  const a = [["1", "2"], ["3", "4"]];
  const eye = [[1, 0], [0, 1]];
  const matrix = (id, action, fields, checks, options) => add("v3-matrix-" + id, "calc.matrix", { action, ...fields }, checks, options);
  matrix("scale", "scale", { a, scalar: "-2" }, { value: [[-2,-4],[-6,-8]] });
  matrix("pow", "pow", { a, exponent: 3 }, { value: [[37,54],[81,118]] });
  matrix("abs", "abs", { a: [["-3","2"]] }, { value: [[3,2]] });
  matrix("identity", "identity", { size: 2 }, { value: eye });
  worksheet("v3-matrix-bank", { action: "matrixBank", kind: "mat", op: "store", name: "Z",
    bank: { vct: { Z: ["5","6"] } }, value: a }, { "bank.mat.Z": a, "bank.vct.Z": [5,6] });
  matrix("row-swap", "rowSwap", { a, rowA: 0, rowB: 1 }, { value: [[3,4],[1,2]] });
  matrix("row-scale", "rowScale", { a, rowA: 1, scalar: "-2" }, { value: [[1,2],[-6,-8]] });
  matrix("row-add", "rowAdd", { a, rowA: 0, rowB: 1, scalar: "3" }, { value: [[10,14],[3,4]] });
  matrix("augment", "augment", { a, b: [["5"],["6"]] }, { value: [[1,2,5],[3,4,6]] });
  matrix("eigen", "eigen", { a: [["0","-1"],["1","0"]] }, { "$eigenPairs": [[0,-1],[0,1]] });
  matrix("complex-mul", "mul", { aComplex: [[["1","2"],["3","-1"]]], bComplex: [[["2","1"]],[["-1","2"]]] },
    { "$complexMatrix": [[[-1,12]]] });
  matrix("decimal-rref", "rref", { a: [["1e-40","0"],["0","1e-40"]] },
    { value: eye, method: "decimal34_pivoted", arithmeticTier: "decimal34" });
  matrix("scaled-inverse", "inverse", { a: [["1e5000","0"],["0","1e5000"]] }, { value: [["1e-5000",0],[0,"1e-5000"]] });
  const cancellation = ["1e34", "1", "-1e34"];
  matrix("wide-product", "mul", { a: [cancellation], b: [["1"],["1"],["1"]] }, { value: [[1]] });
  add("v3-vector-wide-dot", "calc.vector", { action: "dot", a: cancellation, b: ["1","1","1"] }, { value: 1 });
  for (const [name, expression, value] of [
    ["int","Int(-3.5)",-3], ["intg","Intg(-3.5)",-4], ["frac","Frac(-3.5)","-0.5"],
    ["round","RndFix(1.246,2)","1.25"], ["mod","MOD(-17,5)",3], ["mod-exp","MOD_Exp(2,100,97)","@modPower"],
  ]) add("v3-catalog-" + name, "calc.scientific.eval", { expression }, { value });
  worksheet("v3-catalog-pol", { action: "pol", x: "3", y: "4", angleUnit: "deg" }, { r: 5, theta: "@polarAngle" }, decimal);
  worksheet("v3-catalog-rec", { action: "rec", r: "2", theta: "60", angleUnit: "deg" }, { x: 1, y: "@sqrt3" }, decimal);
  for (const unit of ["rad","deg"]) add("v3-catalog-arg-" + unit, "calc.complex.eval",
    { expression: "Arg(-1+i)", angleUnit: unit }, { re: unit === "rad" ? "@threeQuarterPi" : 135, im: 0 }, decimal);
  for (const [action, params] of [
    ["ranInt",{ min: -2, max: 5 }], ["ranBin",{ n: 10, p: "1" }],
    ["ranNorm",{ mean: "2", sigma: "1" }], ["ranList",{}],
  ]) worksheet("v3-random-" + action, { action, seed: 127, count: 37, ...params },
    { values: "@randomValues", seed: 127, rngAlgorithm: "splitmix64-v1" },
    { ...decimal, repeat: true, convention: "Integer SplitMix64 words, exact uniform grid and 100-digit Box–Muller reference. No distributional quality claim." });
  worksheet("v3-random-stream", { action: "ranStream", streamId: 2, step: 4 },
    { streamId: 2, nextStep: 5, value: "@randomStream" }, { ...decimal, repeat: true });

  const sheet = (name, entries, fields, values) => add("v3-sheet-" + name, "calc.sheet.recalculate",
    { version: 1, revision: 0, cells: Object.entries(entries).map(([address, source]) => ({ address, source })), ...fields },
    { "$sheetValues": values });
  sheet("bindings", { A1: "3", B1: "=2*A+A1" }, { bindings: { A: "5" } }, { A1: 3, B1: 13 });
  sheet("sort", { A1: "8", B1: "11", A2: "2", B2: "19" },
    { sort: { range: "A1:B2", column: "A", ascending: true } }, { A1: 2, B1: 19, A2: 8, B2: 11 });
  add("v3-recurrence-999", "calc.recurrence.table", { rules: [{ id: "a", order: 0, rhs: "n^2", seeds: [] }],
    initialIndex: 0, start: 11, count: 999, step: 1 }, { "$recurrenceValues": "@squares" });
  add("v3-prog-xnor", "prog.eval", { keys: [{ set_width: { width: "byte" } },"3","xnor","5","equals"] },
    { "readouts.decUnsigned": 249 });
  for (const normMode of ["norm1","norm2"]) add("v3-format-" + normMode, "calc.scientific.format",
    { value: { expression: "0.001" }, representation: "decimal", digits: 6, displayMode: "norm", normMode },
    { "$numericDisplay": [normMode === "norm1", "0.001"] });

  const window = { xMin: -4, xMax: 4, yMin: -6, yMax: 6 };
  const fn = (expression, fields = {}) => ({ id: "f1", expression, ...fields });
  const period = Math.PI * 2;
  add("v3-graph-mixed", "graph.sample", { ...window, pixelWidth: 128, functions: [fn("x", { plotType: "rect" }),
    fn("1", { id: "f2", plotType: "polar", parameterMin: 0, parameterMax: period }),
    fn("sin(t)", { id: "f3", xExpression: "2*cos(t)", plotType: "parametric", parameterMin: 0, parameterMax: period })] },
    { "$mixedResiduals": [0,0,0] }, binary);
  add("v3-graph-xs", "graph.table", { functions: [fn("x^2")], xStart: 0, xStep: 1, count: 3, xs: [3,-1,2.5] },
    { rows: [{ x: 3, values: [9] },{ x: -1, values: [1] },{ x: 2.5, values: [6.25] }] });
  for (const [name, expression, checks] of [
    ["suffix","A*x (A=1)",{ "table.rows.0.values": [2] }],
    ["inline","{1,2,3}*x^2",{ "table.rows.0.values": [4,8,12] }],
    ["mismatch","{1,2}*x+{1,2,3}",{ "$error": "domain_error" }],
  ]) add("v3-graph-" + name, "graph.explore", { window, functions: [fn(expression)], xs: [2] }, checks);
  add("v3-graph-bound", "graph.solve", { window, functions: [fn("B*x-3")], selectedId: "f1", action: "root", coefficients: { B: 2 } },
    { points: [[1.5,0]], arithmeticTier: "binary64", rigorousBound: null, "$searchDiagnostics": true }, binary);
  add("v3-graph-composite", "graph.solve", { window, functions: [fn("x+2"),fn("x^2", { id: "f2" }),
    fn("y1(y2(x))", { id: "f3" })], selectedId: "f3", action: "yCal", input: 2 }, { points: [[2,6]] });
  add("v3-graph-absolute", "graph.solve", { window: { ...window, xMin: 0, xMax: 7 }, functions: [fn("sin(x)")],
    selectedId: "f1", action: "absoluteIntegral", angleUnit: "rad", bounds: [0,period] }, { integral: 4 }, { atol: "2e-9" });
  const dynamic = { parameter: { id: "B", start: 1, end: 3, step: 1 }, frameIndex: 1,
    fixedCoefficients: { A: 3, C: 1 }, window, pixelWidth: 128 };
  add("v3-dyna-b", "graph.dynamic.frame", { ...dynamic, functions: [fn("A*B*x+C")] },
    { parameterValue: 2, frameCount: 3, "$dynaResidual": 0 }, binary);
  add("v3-dyna-polar", "graph.dynamic.frame", { ...dynamic, functions: [fn("B+C")], plotType: "polar", parameterMin: 0, parameterMax: period },
    { parameterValue: 2, "$dynaResidual": 0 }, binary);
  for (const [name, params, checks] of [
    ["parabolaX",[2,0,1],{ "features.vertices": [[1,0]], "features.foci": [[1.125,0]] }],
    ["parabolaY",[2,0,1],{ "features.vertices": [[0,1]], "features.foci": [[0,1.125]] }],
    ["circleCenter",[1,-2,3],{ "features.center": [1,-2], "features.radius": 3 }],
    ["ellipse",[0,0,5,3],{ "features.eccentricity": "@ellipseEccentricity", "features.latusRectum": 3.6 }],
    ["hyperbolaX",[0,0,4,3],{ "features.eccentricity": 1.25, "$verticesOrdered": [[-4,0],[4,0]] }],
    ["hyperbolaY",[0,0,4,3],{ "features.eccentricity": 1.25, "$verticesOrdered": [[0,-4],[0,4]] }],
    ["polarConic",[4,0],{ "features.radius": 4 }],
    ["parametricConic",[0,0,5,3],{ "features.center": [0,0], "features.eccentricity": "@ellipseEccentricity" }],
  ]) add("v3-conic-" + name, "graph.conic.analyze", { window, model: name, params, pixelWidth: 128 }, checks, binary);
  add("v3-conic-general-reject", "graph.conic.analyze", { window, model: "general", coefficients: [1,0], pixelWidth: 128 },
    { "$error": "domain_error" });
  const explicit = { kind: "explicit", z: "x+y" };
  for (const resolution of [2,50,1]) add("v3-3d-grid-" + resolution, "graph3d.scene",
    { objects: [explicit], resolution, extent: 10, xRange: [-2,1], yRange: [1,3], zRange: [-1,4] },
    resolution === 1 ? { "$error": "domain_error" } : { "$meshGrid": true });
  add("v3-3d-z-clip", "graph3d.scene", { objects: [explicit], resolution: 6, uResolution: 4, vResolution: 3,
    extent: 10, xRange: [-2,2], yRange: [0,3], zRange: [1,3] }, { "$meshGrid": true });
  add("v3-3d-revolve-y", "graph3d.trace", { object: { kind: "revolveY", expression: "x^2", profileAxis: "yOfX", range: [0,4] },
    s: 2, t: Math.PI/2 }, { point: [0,4,2] }, binary);
  const line = { kind: "lineSymmetric", point: [1,2,3], direction: [1,0,0] };
  const plane = { kind: "planeVectors", point: [4,0,0], u: [0,1,0], v: [0,0,1] };
  add("v3-3d-line-plane", "graph3d.relate", { first: line, second: plane },
    { point: [4,2,3], angleDegrees: 90, distance: 0 }, binary);
  add("v3-3d-expanded-sphere", "graph3d.slice", { objects: [{ kind: "sphereExpanded", coefficients: [0,0,0,-25] }],
    axis: "z", value: 3 }, { "sections.0.radius": 4, "sections.0.center": [0,0] }, binary);

  add("v3-dist-center", "calc.stats", { action: "distribution", family: { kind: "normal", mean: 4, sigma: 3 },
    query: { kind: "invNormCenter", area: 0.9 } }, { low: "@normalLow", high: "@normalHigh", value: "@normalHigh",
    zLow: "@zLow", zUp: "@zHigh", tail: "center", arithmeticTier: "binary64" }, binary);
  add("v3-dist-batch-999", "calc.stats", { action: "distributionBatch", family: { kind: "normal", mean: 0, sigma: 1 },
    queries: Array.from({ length: 999 }, (_, i) => ({ kind: "cdf", x: (i-499)/100 })) },
    { "$batchValues": "@normalCdfs" }, { rtol: "3e-12" });
  add("v3-stats-zero-weight", "stats.regression", { model: "power", x: [0,1,2,3], y: [0,3,12,27], freq: [0,1,1,1] },
    { coefficients: [3,2], predictions: [null,3,12,27], excludedRows: [0] }, binary);
  add("v3-stats-high-weight", "stats.regression", { model: "linearABx", x: [0,1,2,3], y: [2,4,5,9], freq: [1000,3000,999,400] },
    { coefficients: "@weightedFit" }, binary);
  add("v3-stats-weighted-chart", "stats.chart", { kind: "histogram", start: 0, width: 2,
    values: [-1,0,1,3], frequency: [0,6700,1,31] }, { excludedRows: [0], bins: [[0,2,6701],[2,4,31]] });
  for (const intervalMethod of ["wilson","clopperPearson"]) add("v3-stats-" + intervalMethod, "stats.inference",
    { kind: "propZ1", interval: true, intervalMethod, sample: { n: 23, successes: 3 }, level: .95 },
    { lower: "@ciLower", upper: "@ciUpper", "$inferenceMetadata": true }, binary);
  add("v3-stats-welch", "stats.inference", { kind: "anova1", welch: true,
    factorA: [1,1,1,1,2,2,2,3,3,3,3,3], values: [1,2,3,5,8,9,16,2,4,9,12,18] },
    { statistic: "@welchF", p: "@welchP", "$inferenceMetadata": true }, binary);
  add("v3-calc-endpoint", "calc.calculus", { action: "improperIntegral", expression: "1/sqrt(x)", a: 0, b: 1, tolerance: 1e-10 },
    { value: 2, rigorousBound: null, status: "converged" }, { atol: "1e-10" });
  add("v3-calc-divergent", "calc.calculus", { action: "improperIntegral", expression: "1/x", a: 0, b: 1, tolerance: 1e-10 },
    { "$error": "domain_error" });
  add("v3-calc-gaussian", "calc.calculus", { action: "integral", expression: "exp(-1000000*(x-0.137)^2)", a: 0, b: 1,
    breakpoints: [.13,.137,.144], tolerance: 1e-11 }, { value: "@gaussianArea", status: "converged",
    rigorousBound: null, "$quadDiagnostics": true }, { atol: "1e-11" });
  const experiment = (id, req, checks, fields) => add("v3-sim-" + id, "calc.probSim", req, checks, fields);
  experiment("continue", { kind: "marble", trials: 3, sides: 3, seed: 27, weights: [1,2,3], replacement: false },
    { "$poolChain": true }, { continueTrials: 3 });
  experiment("dice", { kind: "dice", trials: 17, seed: 62, draws: 3 }, { "$trialColumns": true });
  experiment("cards", { kind: "card", trials: 52, seed: 62, replacement: false }, { "$trialColumns": true });
  experiment("coin", { kind: "coin", trials: 21, seed: 62, probabilities: [.3217,.6783] },
    { "$trialColumns": true, "columns.outcome": "@biasedCoin" });
  add("v3-geometry-style", "geometry.scene", { objects: [{ id: "P", kind: "point", x: 2, y: 3, hidden: true, label: "Q", color: "blue" }] },
    { "objects.0.id": "P", "objects.0.hidden": true, "objects.0.label": "Q", "objects.0.color": "blue", "objects.0.points": [[2,3]] });
  add("v3-platform-profiles", "meta.versions", {}, { "$platformProfiles": true });
  return cases;
}

// Keep both sides of a continuation independent. A malformed first response
// produces a failed case and leaves the other cases available for inspection.
function observe(c, call) {
  const steps = [];
  function step(req) {
    try {
      const raw = call(c.op, JSON.stringify(req));
      const record = { req, raw };
      steps.push(record);
      return JSON.parse(raw).result;
    } catch (error) {
      steps.push({ req, transportError: error.message });
      return undefined;
    }
  }
  const first = step(c.req);
  if (c.repeat) step(c.req);
  if (c.continueTrials && first && Array.isArray(first.remainingPool) && Number.isInteger(first.nextSeed)) {
    step({ ...c.req, seed: first.nextSeed, pool: first.remainingPool, trials: c.continueTrials });
    step({ ...c.req, trials: c.req.trials + c.continueTrials });
  }
  return steps;
}

export async function runSprint({ root, output, oracle, run, WasmEngine, ENGINE_WASM, buildBridge }) {
  const manifest = sprintManifest();
  const reference = oracle("v3-sprint-references", manifest);
  buildBridge();
  const target = process.env.CARGO_TARGET_DIR || join(root, "target");
  const binary = join(target, "release", "examples", process.platform === "win32" ? "api_bridge.exe" : "api_bridge");
  const bytes = readFileSync(ENGINE_WASM);
  const wasm = new WasmEngine((await WebAssembly.instantiate(bytes)).instance);
  const executeNative = (op, req) => run(binary, [], JSON.stringify({ op, req }) + "\n").trimEnd();
  const observations = manifest.filter(c => !c.deferred).map(c => {
    const native = observe(c, executeNative);
    const web = observe(c, (op, req) => wasm.call(op, req));
    return { id: c.id, native, wasm: web, parity: JSON.stringify(native) === JSON.stringify(web) };
  });
  const results = oracle("v3-sprint-judge", { manifest, observations });
  const passed = results.filter(c => c.pass).length;
  const sha = data => createHash("sha256").update(data).digest("hex");
  const report = {
    suite: "v3-sprint", command: "node scripts/math-stress-qa.mjs --v3-sprint",
    referenceSha256: reference.sha256,
    runnerSha256: sha(readFileSync(new URL("./math-stress-v3-sprint.mjs", import.meta.url))),
    comparatorSha256: sha(readFileSync(new URL("./math-stress-oracle.py", import.meta.url))),
    base: run("git", ["rev-parse","HEAD"]).trim(),
    workingTreeModified: Boolean(run("git", ["status","--porcelain"]).trim()),
    wasmSha256: sha(bytes), nativeSha256: sha(readFileSync(binary)), node: process.version,
    tools: reference.tools, cases: reference.cases, observations, results,
    scope: "Engine comparisons only. UI, real devices and human review have separate gates.",
    deferred: manifest.filter(c => c.deferred).map(c => ({ id: c.id, reason: c.deferred })),
    passed, executed: results.length, pass: passed === results.length,
  };
  mkdirSync(output, { recursive: true });
  writeFileSync(join(output, "V3_SPRINT_ORACLES.json"), JSON.stringify(report) + "\n");
  for (const row of results.filter(c => !c.pass)) {
    console.error(row.id, JSON.stringify({ native: row.native, wasm: row.wasm, parity: row.parity }));
  }
  console.log(`Wave 1 engine oracles ${passed}/${results.length}. ${join(output, "V3_SPRINT_ORACLES.json")}`);
  if (!report.pass) process.exitCode = 1;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url && process.argv.includes("--manifest")) {
  console.log(JSON.stringify(sprintManifest()));
}
