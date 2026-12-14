/* Catalog insertions use the same Rust operations as the corresponding workbench.
 * Separate structured functions are reduced to decimal operands before Run-Mat evaluation. */
import { engineCall } from "../engine.js";
import { scientificErrorMessage } from "./scientific-errors.js";
import { t } from "../i18n.js";

export const SCIENTIFIC_CATALOG = [
  ["sci.calculus", ["derivative(□,□)", "secondDerivative(□,□)", "integral(□,□,□)", "sum(□,□,□)", "product(□,□,□)"]],
  ["sci.complex", ["cabs(3,4)", "carg(1,1)", "Arg(", "ReP(", "ImP(", "Conjg(", "Pol(□,□)", "Rec(□,□)"]],
  ["sci.decimalMode", ["Int(", "Intg(", "Frac(", "Rnd(", "RndFix(□,□)", "MOD(□,□)", "MOD_Exp(□,□,□)"]],
  ["sci.trigHyp", ["sin(", "cos(", "tan(", "asin(", "acos(", "atan(", "sinh(", "cosh(", "tanh("]],
  ["sci.logExp", ["ln(", "log(", "log2(", "exp(", "sqrt(", "cbrt("]],
  ["sci.probComb", ["npr(", "ncr(", "gcd(", "lcm(", "!", "RanInt#(□,□)", "RanNorm#(□,□)", "RanBin#(□,□)", "RanList#(□)"]],
  ["sci.matrix", ["det(1,0,0,1)", "dot(1,0,0,0,1,0)", "norm(1,2,3)"]],
  ["sci.constants", ["π", "e", "Ans"]],
  ["lcd.variableData", ["25.4[cm]→[in]", "List 1", "{1,2,3}→List 1", "Seq(x^2,x,1,5,1)", "Cuml(List 1)", "Percent(List 1)", "ΔList(List 1)", "Ran#", "Ran#(1)", "RanSamp#(List 1,2,1)", "SolveN(x^2-1,-2,2)", "15/60▶Simp"]],
  [
    "sci.distribution",
    ["normalPdf(0,0,1)", "normalCdf(0,0,1)", "binomialPmf(10,5,0.5)", "binomialCdf(10,5,0.5)"],
  ],
];

const SCIENTIFIC_ARGUMENTS = {
  derivative: 2,
  secondDerivative: 2,
  integral: 3,
  sum: 3,
  product: 3,
  cabs: 2,
  carg: 2,
  det: 4,
  dot: 6,
  norm: 3,
  normalPdf: 3,
  normalCdf: 3,
  binomialPmf: 3,
  binomialCdf: 3,
};
const SCIENTIFIC_CALL = new RegExp("\\b(" + Object.keys(SCIENTIFIC_ARGUMENTS).join("|") + ")\\s*\\(", "g");

async function catalogValue(op, args) {
  const response = await engineCall(op, args);
  if (response.ok !== "true") throw new Error(scientificErrorMessage(response.error));
  return String(response.result.value ?? response.result.re);
}

export function substituteScientificBindings(source, bindings) {
  // Treat a whole decimal literal as one token so a variable E cannot change
  // its exponent. An immediately preceding digit still permits 2A.
  return source.replace(/(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?|[A-Za-z_][A-Za-z_0-9]*/g,
    token => typeof bindings[token] === "string" ? "(" + bindings[token] + ")" : token);
}

export async function reduceCatalogExpression(expression, angleUnit, ans, bindings = {}) {
  let reduced = expression;
  // Bound IPC fan-out independently from the engine's ordinary expression cap.
  for (let count = 0; ; count++) {
    const matches = Array.from(reduced.matchAll(SCIENTIFIC_CALL));
    if (!matches.length) return reduced;
    if (count >= 16 || matches.length > 16) throw new Error(t("sci.invalid"));
    const call = matches.at(-1),
      name = call[1];
    let start = call.index + call[0].length,
      depth = 0,
      end = start;
    const parts = [];
    for (; end < reduced.length; end++) {
      const c = reduced[end];
      if (depth === 0 && (c === "," || c === ")")) {
        parts.push(reduced.slice(start, end).trim());
        if (c === ")") break;
        start = end + 1;
      } else if (c === "(") depth++;
      else if (c === ")") depth--;
    }
    if (end === reduced.length || parts.length !== SCIENTIFIC_ARGUMENTS[name] || parts.some((part) => !part))
      throw new Error(t("sci.invalid"));
    const calculus = ["derivative", "secondDerivative", "integral", "sum", "product"].includes(name);
    const values = [];
    for (const expr of parts.slice(calculus ? 1 : 0)) {
      values.push(await catalogValue("calc.scientific.document", {version:1,root:{kind:"expression",source:expr},
        bindings:{...bindings,Ans:ans},angleUnit,requestedRepresentation:"decimal"}));
    }
    const nums = values.map(Number);
    let value;
    if (calculus) {
      const bounds =
        ["derivative","secondDerivative"].includes(name)
          ? { x0: nums[0] }
          : name === "integral"
            ? { a: nums[0], b: nums[1] }
            : { start: nums[0], end: nums[1] };
      value = await catalogValue("calc.calculus", {
        action: name,
        expression: substituteScientificBindings(parts[0],bindings),
        angleUnit,
        ...bounds,
      });
    } else if (name === "cabs" || name === "carg") {
      value = await catalogValue("calc.complex", {
        action: name === "cabs" ? "abs" : "arg",
        a: values,
        angleUnit,
      });
    } else if (name === "det") {
      value = await catalogValue("calc.matrix", { action: name, a: [values.slice(0, 2), values.slice(2)] });
    } else if (name === "dot" || name === "norm") {
      value = await catalogValue("calc.vector", {
        action: name,
        a: values.slice(0, 3),
        ...(name === "dot" ? { b: values.slice(3) } : {}),
      });
    } else {
      const args = name.startsWith("normal")
        ? { x: nums[0], mean: nums[1], sigma: nums[2] }
        : { n: nums[0], k: nums[1], p: nums[2] };
      value = await catalogValue("calc.stats", { action: name, ...args });
    }
    reduced = reduced.slice(0, call.index) + "(" + value + ")" + reduced.slice(end + 1);
  }
}
