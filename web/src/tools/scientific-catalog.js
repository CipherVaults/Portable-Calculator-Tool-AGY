/* Catalog insertions use the same Rust operations as the corresponding workbench.
 * Separate structured functions are reduced to decimal operands before Run-Mat evaluation. */
import { engineCall } from "../engine.js";
import { scaledResultNote, scientificErrorMessage } from "./scientific-errors.js";
import { distributionCount, distributionProbability, extendedProbability, probabilityText } from "./distribution-data.js";
import { localizeDigits, t } from "../i18n.js";
import { roundingFor } from "./display-rounding.js";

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

async function catalogValue(op, args, details) {
  const response = await engineCall(op, args);
  if (response.error?.code === "precision_loss") throw Error(t("sci.spreadLimit"));
  if (response.ok !== "true") throw new Error(scientificErrorMessage(response.error));
  if (details) {
    details.method = details.method && details.method !== response.result.method
      ? "distributionExpression" : response.result.method;
    const tail = extendedProbability(response.result);
    if (tail?.upperBound) throw Error(t("sci.distBound") + " (" + localizeDigits(probabilityText(tail)) + ")");
    if (tail?.decimal) {
      details.note = scaledResultNote;
      return tail.decimal;
    }
    if (!Number.isFinite(response.result.value)) throw Error(t("sci.spreadLimit"));
  }
  return String(response.result.value ?? response.result.re);
}

export function substituteScientificBindings(source, bindings) {
  // Treat a whole decimal literal as one token so a variable E cannot change
  // its exponent. An immediately preceding digit still permits 2A.
  return source.replace(/(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?|[A-Za-z_][A-Za-z_0-9]*|θ/gu,
    token => typeof bindings[token] === "string" ? "(" + bindings[token] + ")" : token);
}

export async function reduceCatalogExpression(expression, angleUnit, ans, bindings = {}, details = {}, exact = {}, rounding = null) {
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
        bindings:{...bindings,Ans:ans},exact,angleUnit,requestedRepresentation:"decimal",...roundingFor(expr, rounding)}));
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
      if (name.startsWith("normal")) {
        if (nums[2] === 0 && /[1-9]/.test(values[2].split(/[Ee]/)[0])) throw Error(t("sci.spreadLimit"));
        if (!(nums[2] > 0)) throw Error(t("sci.positiveSigma"));
        value = await catalogValue("calc.stats", {
          action: "distribution",
          family: { kind: "normal", mean: values[1], sigma: values[2] },
          query: { kind: name === "normalCdf" ? "cdf" : "density", x: values[0] },
        }, details);
      } else {
        value = await catalogValue("calc.stats", {
          action: name,
          n: distributionCount(values[0], 0, 10000, t),
          k: distributionCount(values[1], -2147483648, 2147483647, t),
          p: distributionProbability(values[2], t),
        }, details);
      }
    }
    reduced = reduced.slice(0, call.index) + "(" + value + ")" + reduced.slice(end + 1);
  }
}
