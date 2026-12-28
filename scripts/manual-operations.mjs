import assert from "node:assert/strict";
import { SCI_OPERATIONS, FINANCE_MODES, financeFieldLabel } from "../web/src/tools/instrument-directory.js";

// The first array gives the inputs in control order. Results are mathematical
// values, independent of a particular decimal separator or display policy.
// Keep these cases directly replayable in the calculator panels.
const z = ["3", "4", "1", "-2"];
const A = ["1","2","3","4"];
const I = ["1","0","0","1"];
export const operationCases = {
  equation: {
    quadratic: [["1","0","-4"], "1, 0, −4", "−2, 2"],
    cubic: [["1","-6","11","-6"], "1, −6, 11, −6", "1, 2, 3"],
    quartic: [["1","0","-5","0","4"], "1, 0, −5, 0, 4", "−2, −1, 1, 2"],
    quintic: [["1","-15","85","-225","274","-120"], "1, −15, 85, −225, 274, −120", "≈ 1, 2, 3, 4, 5"],
    sextic: [["1","-21","175","-735","1624","-1764","720"], "1, −21, 175, −735, 1624, −1764, 720", "≈ 1, 2, 3, 4, 5, 6"],
    // Each row ends with its right-hand side: x + y = 5, x - y = 1.
    linear: [["1","1","5","1","-1","1"], "A = [1,1; 1,−1] · b = (5,1)", "x = 3 · y = 2"],
    root: [["x^2-2","1"], "x² − 2 · x₀ = 1", "≈ 1.4142135624"],
    solveN: [["x^2-4","-3","3"], "x² − 4 · [−3, 3]", "−2, 2"],
    solver: [["2*X+6=18","X","","","","1"], "2*X+6=18 · X · x₀ = 1", "X = 6"],
  },
  calculus: {
    derivative: [["x^2","3"], "f(x) = x² · x₀ = 3", "≈ 6"],
    secondDerivative: [["x^3","2"], "f(x) = x³ · x₀ = 2", "≈ 12"],
    integral: [["x^2","0","1"], "x² · a = 0 · b = 1", "≈ 0.3333333333"],
    improperIntegral: [["1/sqrt(x)","0","1","1e-10"], "1/sqrt(x) · [0,1] · ε = 10⁻¹⁰", "≈ 2"],
    sum: [["k^2","1","3"], "k² · 1 … 3", "14"],
    product: [["k","1","4"], "k · 1 … 4", "24"],
  },
  complex: {
    add: [z, "(3 + 4i) + (1 − 2i)", "4 + 2i"],
    sub: [z, "(3 + 4i) − (1 − 2i)", "2 + 6i"],
    mul: [z, "(3 + 4i) × (1 − 2i)", "11 − 2i"],
    div: [z, "(3 + 4i) ÷ (1 − 2i)", "−1 + 2i"],
    abs: [["3","4"], "3 + 4i", "5"],
    arg: [["1","1"], "1 + i · DEG", "45°"],
    conj: [["3","4"], "3 + 4i", "3 − 4i"],
    pow: [["0","1","2","0"], "A = i · B = 2", "−1"],
    polar: [["2","90"], "r = 2 · θ = 90°", "2i"],
    toPolar: [["1","1"], "1 + i · DEG", "r ≈ 1.4142 · θ = 45°"],
  },
  matrix: {
    add: [[...A,...I], "[1,2; 3,4] + I₂", "[2,2; 3,5]"],
    sub: [[...A,...I], "[1,2; 3,4] − I₂", "[0,2; 3,3]"],
    mul: [[...A,...A], "A = B = [1,2; 3,4]", "[7,10; 15,22]"],
    rref: [["1","2","5","2","5","12"], "[1,2,5; 2,5,12]", "[1,0,1; 0,1,2]"],
    det: [A, "[1,2; 3,4]", "−2"],
    inverse: [A, "[1,2; 3,4]", "[−2,1; 1.5,−0.5]"],
    transpose: [A, "[1,2; 3,4]", "[1,3; 2,4]"],
    scale: [[...A,"2"], "[1,2; 3,4] · s = 2", "[2,4; 6,8]"],
    pow: [[...A,"2"], "[1,2; 3,4] · n = 2", "[7,10; 15,22]"],
    abs: [["-1","2","3","-4"], "[−1,2; 3,−4]", "[1,2; 3,4]"],
    identity: [I, "n = 2", "[1,0; 0,1]"],
    rowSwap: [[...A,"1","2"], "[1,2; 3,4] · i = 1 · j = 2", "[3,4; 1,2]"],
    rowScale: [[...A,"2","1"], "[1,2; 3,4] · i = 1 · s = 2", "[2,4; 3,4]"],
    rowAdd: [[...A,"-3","2","1"], "[1,2; 3,4] · i = 2 · j = 1 · s = −3", "[1,2; 0,−2]"],
    augment: [[...A,...I], "A = [1,2; 3,4] · B = I₂", "[1,2,1,0; 3,4,0,1]"],
    eigen: [["2","0","0","3"], "[2,0; 0,3]", "λ = 2, 3"],
    dot: [["1","2","3","3","2","1"], "(1,2,3) · (3,2,1)", "10"],
    cross: [["1","0","0","0","1","0"], "(1,0,0) × (0,1,0)", "(0,0,1)"],
    norm: [["3","4"], "(3,4)", "5"],
    unit: [["3","4"], "(3,4)", "(0.6,0.8)"],
    angle: [["1","0","0","1"], "(1,0) · (0,1) · DEG", "90°"],
    vAdd: [["3","4","1","1"], "(3,4) + (1,1)", "(4,5)"],
    vSub: [["3","4","1","1"], "(3,4) − (1,1)", "(2,3)"],
    vScale: [["3","4","2"], "u = (3,4) · s = 2", "(6,8)"],
  },
  distribution: {
    normal: [["0","1","0"], "μ = 0 · σ = 1 · x = 0", "0.5"],
    binomial: [["4","0.5","2"], "n = 4 · p = 0.5 · x = 2", "0.6875"],
    poisson: [["2","0"], "λ = 2 · x = 0", "≈ 0.1353352832"],
    geometric: [["0.25","2"], "p = 0.25 · x = 2", "0.4375"],
    hypergeometric: [["10","4","3","2"], "N = 10 · M = 4 · n = 3 · x = 2", "≈ 0.9666666667"],
    studentT: [["5","0"], "ν = 5 · x = 0", "0.5"],
    chiSquare: [["2","2"], "ν = 2 · x = 2", "≈ 0.6321205588"],
    f: [["2","2","1"], "d₁ = 2 · d₂ = 2 · x = 1", "0.5"],
  },
};
for (const [name, rows] of Object.entries(operationCases)) {
  assert.deepEqual(Object.keys(rows), SCI_OPERATIONS[name].map(([id]) => id), name + " menu coverage");
}

export function operationTable(name, { app, u, table, esc, math }) {
  const output = name === "distribution" ? "P(X ≤ x)" : u.output;
  return table(u.example, [app("sci.operation"), u.input, output], SCI_OPERATIONS[name].map(([id, label]) => {
    const [, input, result] = operationCases[name][id];
    return [/^(lcd|sci)\./.test(label) ? esc(app(label)) : math(label), math(input), math(result)];
  }));
}

export function errorRows(app, esc, math) {
  const rows = [
    ["2 +", "sci.needNumber", "2 + 3 = 5"],
    ["sqrt(9", "sci.closeGroup", "sqrt(9) = 3"],
    ["1 ÷ 0", "calc.divide", "1 ÷ 4 = 0.25"],
    ["3.1.4", "sci.extraPoint", "3.14"],
    ["log(8,1)", "sci.logBase", "log(8,2) = 3"],
    ["(−2)!", "sci.negativeFact", "2! = 2"],
    ["asin(2)", "sci.inUnit", "asin(1) = 90° · DEG", { fn: "asin" }],
    ["tan(90)", "sci.tanOdd", "tan(45) = 1 · DEG", { angle: "90°" }],
    ["atanh(1)", "sci.insideUnit", "atanh(0) = 0", { fn: "atanh" }],
    ["acosh(0)", "sci.atLeastOne", "acosh(1) = 0", { fn: "acosh" }],
    ["ncr(2,3)", "sci.rLimit", "ncr(3,2) = 3", { fn: "ncr" }],
  ];
  return rows.map(([input, key, output, params]) => {
    const message = app(key).replace(/\{\{(\w+)\}\}/g, (_, field) => {
      assert(params && Object.hasOwn(params,field), key);
      return params[field];
    });
    return [math(input), esc(message), math(output)];
  });
}

export const sheetExamples = [
  ["=SUM(A1:A3)", "12"], ["=COUNT(A1:A3)", "3"], ["=MEAN(A1:A3)", "4"],
  ["=MEDIAN(A1:A3)", "4"], ["=MIN(A1:A3)", "2"], ["=MAX(A1:A3)", "6"],
  ["=STDEV(A1:A3)", "2"], ["=STDEVP(A1:A3)", "≈ 1.6329931619"],
  ["=A1+$A$1", "4"], ["=IF(A1>0,A1,0)", "2"],
  ["=2A1", "4"], ["=2E2", "200"], ["=IF(1,7,1/0)", "7"],
  ["=6/2(1+2)", "1"], ["=6/2*(1+2)", "9"],
];

// Each feature is shown as a labelled line on the instrument. Use unequal
// axes and a displaced center so an axis swap cannot give the expected result.
export const conicExamples = {
  general: [[1, 0, 1, 0, 0, -9], ["R 3"]],
  parabolaY: [[2, 0, 1], ["V1 (0, 1)", "F1 (0, 1.125)"]],
  parabolaX: [[2, 0, 1], ["V1 (1, 0)", "F1 (1.125, 0)"]],
  circleCenter: [[1, -2, 3], ["C (1, -2)", "R 3"]],
  ellipse: [[0, 0, 5, 3], ["e 0.8", "LR 3.6"]],
  hyperbolaX: [[2, -1, 4, 3], ["V1 (-2, -1)", "V2 (6, -1)"]],
  hyperbolaY: [[2, -1, 4, 3], ["V1 (2, -5)", "V2 (2, 3)"]],
  polarConic: [[4, 0], ["R 4"]],
  parametricConic: [[0, 0, 5, 3], ["e 0.8", "LR 3.6"]],
};

// Each example supplies every active field, including annual frequencies
// and the timing of payments. The reader and the offline UI test share it.
export const financialExamples = {
  simple: [
    { days: "730", pv: "-3000", rate: "5", basis: "365" },
    { si: "300", sfv: "3300" },
  ],
  tvm: [
    { solve: "pmt", pv: "1200", rate: "0", fv: "0", n: "24", payments: "12", compounds: "12", begin: "false" },
    { pmt: "-50" },
  ],
  cash: [
    { solve: "npv", flows: "-100; 55; 60.5", rate: "10" },
    { npv: "0" },
  ],
  amortization: [
    { pm1: "1", pm2: "2", rate: "0", pv: "100", pmt: "-25", payments: "12", compounds: "12", begin: "false" },
    { int: "0", prn: "-25", bal: "50", sumPrn: "-50" },
  ],
  conversion: [
    { solve: "eff", rate: "10", compounds: "2" },
    { eff: "10.25" },
  ],
  margin: [
    { solve: "margin", cost: "80", sell: "100" },
    { margin: "20" },
  ],
  days: [
    { solve: "between", start: "2024-02-28", end: "2024-03-01", basis: "365" },
    { days: "2" },
  ],
  depreciation: [
    { solve: "sl", life: "4", cost: "1000", salvage: "200", months: "12" },
    { first: "200" },
  ],
  bond: [
    { solve: "price", start: "2024-06-01", end: "2026-06-01", redemption: "100", coupon: "4", frequency: "2", rate: "4", basis: "365" },
    { price: "-100", int: "0", coupons: "4" },
  ],
};
assert.deepEqual(Object.keys(financialExamples), Object.keys(FINANCE_MODES));

export function financeRows(app, esc, math) {
  const label = name => financeFieldLabel(name, app);
  function fields(values) {
    const field = ([name, value]) => {
      if (name === "begin") return esc(app(value === "false" ? "finance.end" : "finance.begin"));
      if (name === "solve") return esc(app("finance.solve")) + " " + math(label(value));
      if (name === "first") return math("DEP₁ = " + value);
      if (name === "cost" || name === "sell") return esc(label(name)) + " " + math(value);
      return math((name === "flows" ? "CF" : label(name)) + " = " + value);
    };
    const items = Object.entries(values).map(item => "<span>" + field(item) + "</span>");
    return '<div class="reader-field-list">' + items.join(" ") + "</div>";
  }
  return Object.entries(financialExamples).map(([mode, [inputs, results]]) => [
    esc(app("finance." + mode)), fields(inputs), fields(results),
  ]);
}
