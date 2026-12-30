/* Calculate recalls a graph at a point. Only the functions actually used
   by this row and their dependencies travel with it during worksheet replay. */
import { t } from "../i18n.js";
import { engineCall } from "../engine.js";
import { worksheetStore } from "./worksheet.js";
import { coefficientBindings } from "./graph-coefficients.js";
import { scientificErrorMessage } from "./scientific-errors.js";
import { roundingFor } from "./display-rounding.js";

const storedY = /(?<![A-Za-z_])[yY](\d+)\b/g;
const validSlot = /^(?:[1-9]|1\d|20)$/;
const recallLimit = 16;

export function hasFunctionVariable(source) {
  return /(?<![A-Za-z_])[yY]\d+\b/.test(source);
}

function recalledExpression(f) {
  if (!f || (f.plotType && f.plotType !== "rect")) return "";
  const expr = f.expression.trim().replace(/^y\s*=\s*/i, "");
  if (!expr || /[{}<>≤≥]/.test(expr) || /^x\s*=/i.test(expr) ||
      /\[[^\]]*=[^\]]*,/.test(expr)) return "";
  return expr;
}

export function functionOptions(bank, insert) {
  const items = bank.functions.flatMap((f, i) => {
    const formula = recalledExpression(f);
    if (!formula) return [];
    const id = "Y" + (i + 1);
    return [{ label:id + " = " + formula, run:() => insert(id + "(□)") }];
  });
  return items.length ? [{ label:t("lcd.functions") + " · Y1–Y20", items }] : [];
}

function captureFunctions(source, bank) {
  const slots = new Map();
  function include(text) {
    for (const [, n] of text.matchAll(storedY)) {
      if (!validSlot.test(n)) throw Error(t("graph.recallSlot"));
      const index = Number(n) - 1;
      if (slots.has(index)) continue;
      const f = bank.functions[index];
      const expression = recalledExpression(f);
      if (!expression) throw Error(t("graph.recallSlot"));
      const slot = { id:"f" + n, expression, enabled:true };
      for (const k of ["xMin", "xMax"]) if (Number.isFinite(f[k])) slot[k] = f[k];
      slots.set(index, slot);
      include(expression);
    }
  }
  include(source);
  const functions = Array.from(slots.values());
  const coefficients = coefficientBindings({ ...bank, functions });
  if (Object.keys(coefficients).length > 5) throw Error(t("graph.modifyGuide"));
  if (!Object.values(coefficients).every(Number.isFinite)) throw Error(t("graph.modifyRange"));
  return { functions, coefficients, angleUnit:bank.angleUnit };
}

export function validFunctionRecall(snapshot) {
  const object = v => v && typeof v === "object" && !Array.isArray(v);
  if (!object(snapshot) || !["deg","rad","grad"].includes(snapshot.angleUnit)) return false;
  if (!Object.keys(snapshot).every(k => ["functions","coefficients","angleUnit"].includes(k))) return false;
  const { functions, coefficients } = snapshot;
  return Array.isArray(functions) && functions.length > 0 && functions.length <= 20 &&
    new Set(functions.map(f => f?.id)).size === functions.length &&
    functions.every(f => object(f) && f.enabled === true && typeof f.id === "string" &&
      /^f(?:[1-9]|1\d|20)$/.test(f.id) &&
      Object.keys(f).every(k => ["id","expression","enabled","xMin","xMax"].includes(k)) &&
      typeof f.expression === "string" && f.expression.length <= 2048 && !!recalledExpression(f) &&
      (f.xMin === undefined || Number.isFinite(f.xMin)) && (f.xMax === undefined || Number.isFinite(f.xMax)) &&
      (f.xMin === undefined || f.xMax === undefined || f.xMin < f.xMax)) &&
    object(coefficients) && Object.keys(coefficients).length <= 5 &&
    Object.entries(coefficients).every(([id, value]) => /^[A-DF-WZ]$/.test(id) && Number.isFinite(value));
}

export function graphSourceLabel(graph) {
  return "≈ " + t("lcd.graphTable") + " · " + graph.angleUnit.toUpperCase() + " · binary64";
}

// Display and copy the saved definition, even after the bank has changed.
// The raw lines stay suitable for copying. Each view localizes its own digits.
export function graphDefinitionLines(graph) {
  const lines = graph.functions.map(f => {
    const range = [f.xMin != null && f.xMin + " ≤ x", f.xMax != null && "x ≤ " + f.xMax].filter(Boolean);
    return ["Y" + f.id.slice(1) + " = " + f.expression, ...range].join(" · ");
  });
  const coefficients = Object.entries(graph.coefficients).map(([k, v]) => k + " = " + v);
  if (coefficients.length) lines.push(coefficients.join(" · "));
  return lines;
}

export function savedFunctionGraph(input) {
  if (typeof input?.expression !== "string" || !hasFunctionVariable(input.expression)) return null;
  return validFunctionRecall(input.functionGraph) ? input.functionGraph : null;
}

// Only named operands of the expression belong in the copied working.
// Do not include the assignment destination, all of memory, or the E in 1E3.
function graphOperandNames(expression) {
  const source = worksheetStore(expression)?.expression ?? expression;
  const names = new Set();
  for (const [part] of source.matchAll(/\[[^\]]*\]|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?|[A-Za-z_]\w*/g)) {
    if (/^[A-Z]$|^Ans$/.test(part)) names.add(part);
    if (part === "x") names.add("X");
  }
  if (/(?<![A-Za-z_])[Yy]\d+\b(?!\s*\()/.test(source)) names.add("X");
  return names;
}

const graphArgumentValue = value => typeof value === "string" && value.length <= 4096 &&
  /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(value);

export function graphInputs(expression, angleUnit, ans, bindings) {
  if (!["deg", "rad", "grad"].includes(angleUnit)) return null;
  const values = {};
  for (const name of graphOperandNames(expression)) {
    const value = name === "Ans" ? ans : bindings?.[name];
    if (graphArgumentValue(value)) values[name] = value;
  }
  return { angleUnit, values };
}

export function validGraphInputs(input, expression) {
  if (!input || typeof input !== "object" || Array.isArray(input) ||
      !Object.keys(input).every(k => k === "angleUnit" || k === "values") ||
      !["deg", "rad", "grad"].includes(input.angleUnit) ||
      !input.values || typeof input.values !== "object" || Array.isArray(input.values)) return false;
  const used = graphOperandNames(expression);
  return Object.entries(input.values).every(([name,value]) => used.has(name) && graphArgumentValue(value));
}

export function graphInputLine(input) {
  const terms = Object.entries(input.values).map(([name,value]) => name + " = " + value);
  return [t("lcd.calculate"), input.angleUnit.toUpperCase(), ...terms].join(" · ");
}

export function graphWorkingLines(graph, source, result, input) {
  const lines = [source + " ≈ " + result];
  if (input) lines.push(graphInputLine(input));
  return [...lines, graphSourceLabel(graph), ...graphDefinitionLines(graph)];
}

function pointArgument(source, after) {
  const i = after + source.slice(after).search(/\S|$/);
  if (source[i] !== "(") return { end:after, argument:null };
  let depth = 0;
  for (let j = i + 1; j < source.length; j++) {
    if (source[j] === "(") depth++;
    if (source[j] === ")" && depth-- === 0) {
      const argument = source.slice(i + 1, j).trim();
      if (!argument) throw Error(t("sci.needNumber"));
      return { end:j + 1, argument };
    }
  }
  throw Error(t("sci.closeGroup"));
}

// Resolve the innermost point first. Do not treat a calculus or sequence
// variable as a constant taken from the worksheet.
export async function recallPoints(source, bank, saved, angleUnit, bindings, rounding = null) {
  if (/\b(?:integral|derivative|secondDerivative|sum|product|seq)\s*\(/i.test(source))
    throw Error(t("graph.recallPoint"));
  const matches = Array.from(source.matchAll(storedY));
  if (matches.length > recallLimit) throw Error(t("graph.recallLimit"));
  if (saved && !validFunctionRecall(saved)) throw Error(t("sci.replayConflict"));
  const restore = saved && matches.every(([, n]) => saved.functions.some(f => f.id === "f" + n));
  if (!restore && !bank) throw Error(t("sci.replayConflict"));
  const snapshot = restore ? saved : captureFunctions(source, bank);
  if (!validFunctionRecall(snapshot)) throw Error(t("graph.recallSlot"));
  let text = source;
  for (const match of matches.reverse()) {
    const { argument, end } = pointArgument(text, match.index + match[0].length);
    let value = bindings.X;
    if (argument !== null) {
      // The physical x key types lowercase. At a point it denotes stored X.
      const scalar = argument.replace(/(?<![A-Za-z_])x\b/g, "X");
      const r = await engineCall("calc.scientific.document", {
        version:1, root:{ kind:"expression", source:scalar }, bindings, angleUnit,
        requestedRepresentation:"decimal", ...roundingFor(scalar, rounding),
      });
      if (r.ok !== "true") throw Error(scientificErrorMessage(r.error));
      value = r.result.value;
    } else if (value == null) throw Error(t("graph.recallX"));
    const input = Number(value);
    if (value == null || !Number.isFinite(input) || (!input && /[1-9]/.test(String(value).split(/[eE]/)[0])))
      throw Error(t("error.invalidNumber"));
    const r = await engineCall("graph.solve", {
      functions:snapshot.functions, coefficients:snapshot.coefficients, angleUnit:snapshot.angleUnit,
      selectedId:"f" + match[1], action:"yCal", input,
      // Direct evaluation is bounded by the function's domain, never by
      // the current screen or its zoom.
      window:{ xMin:-1, xMax:1, yMin:-1, yMax:1 },
    });
    const y = r.result?.points?.[0]?.[1];
    if (r.ok !== "true" || !Number.isFinite(y)) throw Error(t("graph.recallDomain"));
    text = text.slice(0, match.index) + "(" + y + ")" + text.slice(end);
  }
  return { expression:text, snapshot };
}
