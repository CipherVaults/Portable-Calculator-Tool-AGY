import { hasDistributionCall, reduceDistributionCalls } from "./distribution-functions.js";
import { reduceCatalogExpression } from "./scientific-catalog.js";
import { roundingFor } from "./display-rounding.js";
import { engineCall } from "../engine.js";
import { boundedDecimalInteger } from "../locale-number.js";
import { scientificErrorMessage } from "./scientific-errors.js";
import { decimalNames, exactClaims } from "./exact-answers.js";
import { localizeDigits, t } from "../i18n.js";
import { hasWorksheetArray, worksheetArrays, worksheetArrayTarget } from "./worksheet-arrays.js";

// The repeated ° key delimits degrees, minutes and seconds (guide p. 289).
// Keep the user's source for editing and replay. Only the engine evaluates
// the parenthesized arithmetic, including any exponent and leading sign.
export function sexagesimalInput(source, ans) {
  if (!source.includes("°")) return source;
  const tokens = Array.from(source.matchAll(
    /\[[^\[\]]*\]|(?:\d+\.?\d*|\.\d+)(?:[Ee][+-]?\d+|ᴇ(?:[+-]?\d+|\([+-]?\d+\)))?|[A-Za-z_]\w*|[^\s]/gu,
  ));
  const numeric = token => /^[.\d]/.test(token);
  const invalid = () => { throw Error(t("sci.invalid")); };
  let output = "", previous = 0;
  for (let i = 0; i < tokens.length; i++) {
    const first = tokens[i], degrees = first[0];
    if (/^[°′″]$/.test(degrees)) invalid();
    if (tokens[i + 1]?.[0] !== "°") continue;
    if (!numeric(degrees) && (degrees !== "Ans" || ans.endsWith("i"))) invalid();
    if (numeric(tokens[i - 1]?.[0])) invalid();
    i++;
    const parts = [degrees];
    while (numeric(tokens[i + 1]?.[0])) {
      const mark = tokens[i + 2]?.[0];
      const suffix = parts.length === 1 ? "′" : "″";
      if (parts.length >= 3 || (mark !== "°" && mark !== suffix)) invalid();
      parts.push(tokens[i + 1][0]);
      i += 2;
    }
    // A pasted temperature such as 20°C must never become 20 × variable C.
    // Bracketed unit conversions stay intact as single tokens.
    if (/^[CF]$/i.test(tokens[i + 1]?.[0])) invalid();
    const [d, m, s] = parts;
    // In -1°30° the unary sign applies to the whole literal. A negative
    // previous answer already carries its sign inside the Ans binding.
    const sign = d === "Ans" && ans.startsWith("-") ? "-" : "+";
    const rest = s ? "(" + m + "*60+" + s + ")/3600" : m ? m + "/60" : "";
    const component = rest ? d + sign + rest : d;
    output += source.slice(previous, first.index) + "(" + component + ")";
    previous = tokens[i].index + 1;
  }
  return output + source.slice(previous);
}

// Registers are single characters in menu order. This is also the order
// used for inclusive ranges, independent of the UI language and collation.
export const ALPHA_REGISTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZrθ";

// A list, a matrix and a bracketed unit conversion have their own evaluators.
// Return the complete set of destinations before changing any register.
export function worksheetStore(source) {
  const match = /(?:→|->)\s*([A-Zrθx])(?:\s*~\s*([A-Zrθx]))?\s*$/u.exec(source);
  if (!match) return null;
  const index = name => ALPHA_REGISTERS.indexOf(name === "x" ? "X" : name);
  const first = index(match[1]), last = index(match[2] ?? match[1]);
  if (last < first) return null;
  return { expression: source.slice(0, match.index).trim(), names: ALPHA_REGISTERS.slice(first, last + 1), end: match.index };
}

// A decimal measurement stays decimal when read through Ans or a variable.
// Inspect only actual operands. In 2D, D is a variable. In 2E3, E is not.
// A new assignment such as 1/3→A does not read the old A.
export function worksheetDecimalInput(row) {
  const names = decimalNames(row.decimalInputs);
  if (row.special) return names.includes("Ans");
  if (!row.exact) return false;
  const source = worksheetStore(row.source)?.expression ?? row.source;
  const tokens = source.matchAll(/(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?|[A-Za-z_][A-Za-z_0-9]*|θ/gu);
  for (const [token] of tokens) {
    if (token.includes(".") || names.includes(token === "x" ? "X" : token)) return true;
  }
  return false;
}

// A user can store the same value twice. Comparing numbers alone would let
// correcting a prior row overwrite that later choice. Record only the names
// changed between each pair of rows, including after the final row. An old
// document cannot establish ownership, even for two identical snapshots.
// Unknown boundaries permit normal replay, but never propagate a new store.
export function worksheetOverrides(rows, saved) {
  if (!Array.isArray(saved) || saved.length !== rows.length) return rows.map(() => null);
  return saved.map(names => typeof names === "string" && /^[A-Zrθ]{0,28}$/u.test(names) ? names : null);
}

export function worksheetReplay() {
  const changes = new Map(), proven = new Map(), decimal = new Set();
  function record(name, value, exact, prefersDecimal) {
    changes.set(name, value);
    proven.set(name, exact ?? null);
    if (exact && prefersDecimal) decimal.add(name);
    else decimal.delete(name);
  }
  // Calculate privately until every dependent row succeeds. An absent prior
  // value is a deletion when an assignment is removed or retargeted.
  function advance(row, original, writes, following) {
    const now = worksheetStore(row.source)?.names ?? "";
    const old = original ? worksheetStore(original.source)?.names ?? "" : "";
    if (old && old !== now) {
      const prior = exactClaims(row.exacts), decimals = decimalNames(row.decimalInputs);
      for (const name of old) if (!now.includes(name))
        record(name, row.bindings[name], prior[name], decimals.includes(name));
    }
    if (now) {
      const decimal = worksheetDecimalInput(row);
      for (const name of now) record(name, row.value, row.exact, decimal);
    }
    if (!original || !changes.size) return;
    if (writes === null) throw Error(t("sci.replayConflict"));
    for (const name of changes.keys()) {
      const previous = old.includes(name) ? original.value : original.bindings[name];
      if (writes.includes(name) || following[name] !== previous) changes.delete(name);
    }
  }
  function bindingsAt(snapshot) {
    const next = { ...snapshot };
    for (const [name, value] of changes) {
      if (value === undefined) delete next[name];
      else next[name] = value;
    }
    return next;
  }
  // The exact values that belong to bindingsAt of the same snapshot.
  function exactsAt(snapshot) {
    const next = exactClaims(snapshot);
    for (const name of changes.keys()) next[name] = proven.get(name);
    return exactClaims(next);
  }
  function decimalsAt(snapshot, previous) {
    const names = new Set(decimalNames(snapshot));
    for (const name of changes.keys()) {
      if (decimal.has(name)) names.add(name);
      else names.delete(name);
    }
    if (worksheetDecimalInput(previous)) names.add("Ans");
    else names.delete("Ans");
    return [...names];
  }
  function commit(symbols, proofs) {
    for (const [name, value] of changes) {
      if (value === undefined) symbols.delete(name);
      else symbols.set(name, value);
      proofs?.set(name, value, proven.get(name), decimal.has(name));
    }
  }
  return { advance, bindingsAt, exactsAt, decimalsAt, commit };
}

// Keep list operands and random state explicit. Every arithmetic operation uses
// the same closed Rust API on desktop and in the offline worker.
const worksheetDecimal = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i;
// Only canonical numeric list results use this representation. Do not
// reinterpret complex pairs, other worksheet output or untrusted history.
export function worksheetListItems(text) {
  if (typeof text !== "string" || !text.startsWith("{") || !text.endsWith("}")) return null;
  const items = text.slice(1, -1).split(", ");
  return items.length <= 999 && items.every(item => worksheetDecimal.test(item)) ? items : null;
}

// The LCD, companion and saved History must describe the same answer.
// A result may have many displayed digits and still be an approximation.
export function worksheetApproximate(capsule, graph) {
  // Solver entries already carry the relation beside the target variable.
  return Boolean(graph) || (capsule?.solverConverged == null && capsule?.exactness === "approximate");
}

export function worksheetRelation(capsule, graph) {
  if (!graph && capsule?.solverConverged != null) return " · ";
  return worksheetApproximate(capsule, graph) ? " ≈ " : " = ";
}

export function worksheetPreview(text) {
  const items = text?.length > 60 && worksheetListItems(text);
  return items?.length > 3 ? "{" + items[0] + ", …, " + items.at(-1) + "} · " + items.length : text;
}

// Each completed list used to occupy four places in every worksheet row.
// Keep one full-precision answer for recall and its original input snapshots
// for correction. The write buffers are consumed before the row is retained.
export function worksheetHistoryRow(row) {
  // Distribution variables such as xInv have their own typed values and no
  // destination buffer. Retain that data, including on older saved rows.
  if (!row.destinationValues) return row;
  const { values, destinationValues, ...saved } = row;
  if (row.special) saved.display = worksheetPreview(row.special);
  return saved;
}

// A value just above 2 can round to 2 in binary64 and select the wrong
// destination. Check the written decimal scale before converting a bounded
// index, count, endpoint or seed. Keep 2.0 and 20e-1 valid.
function worksheetInteger(input, min, max, errorKey = "sci.integerRange") {
  const value = boundedDecimalInteger(input, min, max);
  if (value !== null) return value;
  throw Error(t(errorKey, { min: localizeDigits(String(min)), max: localizeDigits(String(max)) }));
}

// Earlier previews used RanNorm#(mean, deviation). Mark the order only
// on new expressions that need it. Give unmarked saved calls an explicit
// name of the same length so offsets, incomplete drafts and the order of
// nested random draws survive recall. Never guess from signs or magnitudes.
export function normalOrderTag(text) {
  return /\bRanNorm#/i.test(text) ? { normalOrder: "sigmaFirst" } : {};
}

export function savedWorksheetSource(text, owner) {
  if (typeof text !== "string" || owner?.normalOrder === "sigmaFirst") return text;
  return text.replace(/\bRanNorm#/gi, "NormAvg#");
}

export function normalSignature(text) {
  const calls = [];
  if (/\bRanNorm#/i.test(text)) calls.push("RanNorm#(σ, μ[, n])");
  if (/\bNormAvg#/i.test(text)) calls.push("NormAvg#(μ, σ[, n])");
  return calls.length ? calls.join(" · ") + " · σ > 0" : "";
}

export function drawSignature(text) {
  const calls = [normalSignature(text)];
  if (/\bRanList#/i.test(text)) calls.push("RanList#(n[, a]) · 1 ≤ a ≤ 9");
  if (/\bRan#\s*\(/i.test(text)) calls.push("Ran#(s) · 0 ≤ s ≤ 4294967295");
  if (/\bRan#(?!\s*\()/i.test(text)) calls.push("Ran# a · 1 ≤ a ≤ 9 · Ran#0 ↺");
  return calls.filter(Boolean).join(" · ");
}

export function drawGuide(text, position, fill = false) {
  const lines = [];
  if (normalSignature(text)) {
    if (/\bNormAvg#/i.test(text)) lines.push(t("sci.earlierMean"));
    lines.push(t("sci.normalArgs"));
  }
  if (/\bRan#\s*\(/i.test(text)) lines.push(t("sci.seedArgs"));
  const list = /\bRanList#/i.test(text);
  if (list || /\bRan#(?!\s*\()/i.test(text)) {
    if (list) lines.push(t("sci.seriesCount"));
    if (position) lines.push(t("sci.seriesAt", { id: String(position.id), n: String(position.step) }) + " ·");
    lines.push(t("sci.seriesArgs"));
    if (fill) lines.push(t("sci.seriesFill"));
  }
  // A native tooltip cannot contain direction markup. Keep literal
  // command digits Latin there. Formatted guides localize them in isolation.
  return lines.join(" ").split(/(Ran#\d)/g).map((part, i) => i % 2 ? part : localizeDigits(part)).join("");
}

function worksheetArguments(text) {
  const result = [];
  let start = 0,
    depth = 0;
  for (let i = 0; i < text.length; i++) {
    if ("({[".includes(text[i])) depth++;
    if (")}]".includes(text[i])) depth--;
    if (depth < 0) throw Error(t("sci.invalid"));
    if (!depth && ",،、".includes(text[i])) {
      result.push(text.slice(start, i).trim());
      start = i + 1;
    }
  }
  if (depth) throw Error(t("sci.invalid"));
  result.push(text.slice(start).trim());
  return result;
}
const worksheetOperations = {
  "+": "add",
  "-": "subtract",
  "−": "subtract",
  "*": "multiply",
  "×": "multiply",
  "/": "divide",
  "÷": "divide",
  "^": "power",
};
// Match unary calls only after identifying a real list expression.
// Scalar input, complex functions and aggregations keep their own grammar.
const worksheetUnary = new Set([
  "sin", "cos", "tan", "asin", "acos", "atan", "sinh", "cosh", "tanh",
  "asinh", "acosh", "atanh", "abs", "sqrt", "cbrt", "ln", "log", "log2",
  "exp", "exp2", "exp10", "floor", "ceil", "round", "trunc", "frac",
]);
const worksheetAliases = new Map([
  ["√", "sqrt"], ["∛", "cbrt"], ["log10", "log"], ["pow10", "exp10"], ["pow2", "exp2"],
  ["intg", "floor"], ["int", "trunc"], ["arcsin", "asin"], ["arccos", "acos"], ["arctan", "atan"],
  ["arcsinh", "asinh"], ["arccosh", "acosh"], ["arctanh", "atanh"],
]);
const worksheetListExpression =
  /\{|\bRan#|\bList\s*(?:\d+|Ans)\b|(?:\b(?:Seq|Cuml|Percent|DeltaList|Ran(?:Int|Norm|Bin|List|Samp)#|NormAvg#|Pol|Rec|SolveN)|ΔList)\s*\(/i;

// Split at the weakest outer operator. Choosing the last at each precedence
// gives subtraction and division their ordinary left associativity.
function worksheetSplit(input) {
  let depth = 0,
    sum = -1,
    product = -1,
    power = -1,
    previous = "";
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (/\s/.test(ch)) continue;
    if ("({[".includes(ch)) depth++;
    if (")}]".includes(ch)) depth--;
    if (depth < 0) throw Error(t("sci.invalid"));
    if (!depth && Object.hasOwn(worksheetOperations, ch)) {
      const signed = "+-−".includes(ch);
      const inExponent = signed && /[eEᴇ]/.test(input.charAt(i - 1)) && /[\d.]/.test(input.charAt(i - 2));
      const unary = signed && (!previous || "+-−*/×÷^(,{".includes(previous));
      if (!unary && !inExponent) {
        if (signed) sum = i;
        else if (ch === "^") {
          if (power === -1) power = i;
        } else product = i;
      }
    }
    previous = ch;
  }
  if (depth) throw Error(t("sci.invalid"));
  return sum !== -1 ? sum : product !== -1 ? product : power;
}

// Parse a single literal fraction. The fraction key writes ((n)/(d)).
// Only peel balanced wrappers that own the whole value. In particular,
// never repair unmatched input or discard an operator on either side.
export function fractionTerms(source) {
  if (typeof source !== "string" || source.length > 4096) return null;
  const integer = term => {
    const s = term.trim();
    const digits = /^([+−-]?\d+)$/.exec(s) ?? /^\(\s*([+−-]?\d+)\s*\)$/.exec(s);
    return digits ? digits[1].replace("−", "-") : null;
  };
  let text = source.trim();
  for (let depth = 0; depth <= 48; depth++) {
    const parts = text.split(/[/÷]/);
    if (parts.length !== 2) return null;
    const terms = parts.map(integer);
    if (terms.every(v => v !== null)) return terms;
    if (!text.startsWith("(") || !text.endsWith(")")) return null;
    let level = 0;
    for (let i = 0; i < text.length - 1; i++) {
      if (text[i] === "(") level++;
      if (text[i] === ")" && --level <= 0) return null;
    }
    if (level !== 1) return null;
    text = text.slice(1, -1).trim();
  }
  return null;
}

export async function worksheetCommand(source, { lists, seed, series = null, angleUnit, bindings = {}, registers, exact, rounding = null, complexAns = false }) {
  const text = source.trim();
  const listNumber = (s) => {
    const id = /^List\s*(2[0-6]|1\d|[1-9]|Ans)$/i.exec(s)?.[1];
    return id?.toLowerCase() === "ans" ? "Ans" : id;
  };
  let destination,
    nextSeed = seed,
    nextSeries = series,
    sampled = false;
  const provenance = {};
  const warnings = new Set(), limitations = new Set();
  const assignment = /^(.*?)\s*(?:→|->)\s*(List\s*(?:\d+|Ans))\s*(?:\[(.+)\])?$/i.exec(text);
  const arrayTarget = worksheetArrayTarget(text);
  const input = assignment ? assignment[1].trim() : arrayTarget?.expression ?? text;
  const arrays = arrayTarget || hasWorksheetArray(input) ?
    worksheetArrays(registers, calculate, worksheetArguments, worksheetInteger, angleUnit) : null;
  if (assignment) {
    destination = listNumber(assignment[2]);
    if (!destination || destination === "Ans") throw Error(t("sci.invalid"));
  }
  async function calculate(endpoint, request, listOffset = null) {
    if (endpoint === "calc.worksheet" && ["sample", "random"].includes(request.action) && request.seed === nextSeed)
      request.seed = Number(BigInt.asUintN(32, BigInt(nextSeed)));
    const response = await engineCall(endpoint, request);
    if (response.ok !== "true") {
      // The typed API rejects out-of-range Decimal34 inputs before an
      // operation runs. Show the user a number error, not a wire diagnostic.
      if (endpoint === "calc.worksheet" && ["list", "map", "reduce", "matrixBank"].includes(request.action) &&
          response.error?.code === "invalid_request" &&
          response.error.message === "Request must be valid JSON matching the operation schema.")
        throw Error(t("error.invalidNumber") + " · Decimal34");
      const reason = scientificErrorMessage(response.error);
      const item = /^values\[(\d+)\]$/.exec(response.error.field ?? "");
      if (listOffset !== null && item) {
        const n = localizeDigits(String(listOffset + Number(item[1]) + 1));
        throw Error(t("sci.listEntryError", { n, reason }));
      }
      throw Error(reason);
    }
    const result = response.result;
    for (const key of ["method","exactness","arithmeticTier"]) {
      // An exact final reduction cannot restore digits lost by an operand.
      if (key === "exactness" && provenance.exactness === "approximate") continue;
      if (result[key] !== undefined) provenance[key] = result[key];
    }
    for (const [key, collected] of [["warnings",warnings],["limitations",limitations]]) {
      for (const item of [result[key] ?? []].flat()) collected.add(typeof item === "string" ? item : JSON.stringify(item));
    }
    if (result.values) result.values = result.values.map(String);
    // Indexed draws have a separate position. The engine also reports
    // their initial seed, which must never replace the ordinary generator.
    if (request.action === "ranStream" || request.action === "ranStreamList")
      nextSeries = { id: result.streamId, step: result.nextStep };
    else {
      if (request.action === "random" || request.action === "ranList") nextSeries = null;
      nextSeed = result.nextSeed ?? result.seed ?? nextSeed;
    }
    if (result.coverage === "sampledWindow") sampled = true;
    return result;
  }
  function numbered(id, count) {
    const streamId = worksheetInteger(id, 1, 9);
    const step = nextSeries?.id === streamId ? nextSeries.step : 0;
    return calculate("calc.worksheet", count === undefined
      ? { action: "ranStream", streamId, step }
      : { action: "ranStreamList", streamId, step, count });
  }
  async function combine(left, right, operation) {
    if (left?.kind || right?.kind) return arrays.binary(left, right, operation);
    if (!left || !right || [left, right].some((v) => v.value === undefined && !v.values))
      throw Error(t("sci.invalid"));
    const values = left.values ?? Array(right.values?.length ?? 1).fill(left.value);
    // A decimal approximation to 1/3 has an even denominator. Use only
    // the exact fraction from the scalar engine, never a guessed ratio.
    const ratio = operation === "power" && !right.values &&
      /^(-?\d+)\/(\d+)$/.exec(right.exact ?? "");
    const operand = ratio ? { numerator: ratio[1], denominator: ratio[2] } : right.values ?? right.value;
    if (!values.length || right.values?.length === 0) throw Error(t("sci.listEmpty"));
    if (right.values && values.length !== right.values.length) throw Error(t("sci.listMatch"));
    const result = [];
    // Two 999-element lists of full-precision decimals can exceed the wire
    // request budget. Element-wise operations are independent across chunks.
    for (let i = 0; i < values.length; i += 400) {
      const part = await calculate("calc.worksheet", {
        action: "list",
        operation,
        values: values.slice(i, i + 400),
        operand: right.values ? operand.slice(i, i + 400) : operand,
      }, left.values || right.values ? i : null);
      result.push(...part.values);
    }
    return left.values || right.values ? { values: result } : { value: result[0] };
  }
  async function applyFunction(name, operand) {
    const entries = operand?.values ?? (operand?.value !== undefined ? [operand.value] : []);
    if (!entries.length || entries.length > 999) throw Error(t("sci.invalid"));
    const values = [];
    for (let i = 0; i < entries.length; i += 400) {
      const part = await calculate("calc.worksheet", {
        action: "map", function: name, values: entries.slice(i, i + 400), angleUnit,
      }, operand.values ? i : null);
      values.push(...part.values);
    }
    return operand.values ? { values } : { value: values[0] };
  }
  async function resolve(input, depth) {
    if (depth > 48 || !input) throw Error(t("sci.invalid"));
    const child = (s) => resolve(s.trim(), depth + 1);
    async function readList(s) {
      const result = await child(s);
      if (!result?.values) throw Error(t("sci.invalid"));
      return result.values;
    }
    // A keypad can append a digit directly after #. Parentheses remain
    // the explicit seed syntax used by earlier PCT builds.
    // A plus or minus after a bare draw is an operator regardless of
    // spacing. Only an unsigned number can name a series here.
    const indexed = /^Ran#\s*([\d.].*)$/i.exec(input);
    if (indexed && worksheetDecimal.test(indexed[1])) return numbered(indexed[1]);
    const arrayExpression = arrays && hasWorksheetArray(input);
    const listExpression = arrayExpression || worksheetListExpression.test(input);
    if (listExpression) {
      const at = worksheetSplit(input);
      if (at >= 0 && !(input[at] === "^" && /^[+−-]/.test(input))) {
        const left = await child(input.slice(0, at));
        const right = await child(input.slice(at + 1));
        return combine(left, right, worksheetOperations[input[at]]);
      }
      if (input.startsWith("(") && input.endsWith(")")) return child(input.slice(1, -1));
      if (/^[+−-]/.test(input)) {
        const operand = await child(input.slice(1));
        if (operand?.kind && input[0] !== "+") return combine({ value: "-1" }, operand, "multiply");
        return input[0] === "+" ? operand : combine({ value: "0" }, operand, "subtract");
      }
      if (arrayExpression) {
        const term = await arrays.terminal(input);
        if (term) return term;
      }
      const unary = /^([a-z][a-z0-9]*|√|∛)\s*\((.+)\)$/i.exec(input);
      if (unary) {
        const raw = unary[1].toLowerCase();
        const name = worksheetAliases.get(raw) ?? raw;
        if (arrayExpression) {
          const operation = await arrays.call(raw, unary[2], child);
          if (operation) return operation;
        }
        if (["sum", "mean", "min", "max", "median", "stddev", "dim", "prod"].includes(raw)) {
          const args = worksheetArguments(unary[2]);
          if (args.length > 2 || (args.length === 2 && !["min", "max", "median", "stddev"].includes(raw)))
            throw Error(t("sci.invalid"));
          const values = await readList(args[0]);
          const other = args.length === 2 ? await readList(args[1]) : null;
          if (other && other.length !== values.length) throw Error(t("sci.listMatch"));
          if (other && (raw === "min" || raw === "max")) return combine({ values }, { values: other }, raw);
          return calculate("calc.worksheet", {
            action: "reduce", operation: raw === "stddev" ? "stdDev" : raw, values,
            ...(other ? { frequency: other.map(n => worksheetInteger(n, 0, 4294967295)) } : {}),
          });
        }
        if (worksheetUnary.has(name)) return applyFunction(name, await child(unary[2]));
      }
      if (/[²³]$/.test(input)) {
        return combine(await child(input.slice(0, -1)), { value: input.endsWith("²") ? "2" : "3" }, "power");
      }
      const element = /^(List\s*(?:\d+|Ans))\s*\[(.+)\]$/i.exec(input);
      if (element) {
        const data = lists[listNumber(element[1])];
        const position = await elementIndex(element[2], data, depth + 1);
        return { value: String(data[position]) };
      }
      const index = listNumber(input);
      if (index || (input.startsWith("{") && input.endsWith("}"))) {
        const values = index ? lists[index] : worksheetArguments(input.slice(1, -1))
          .map(v => v.replace(/ᴇ\(([+-]?\d+)\)$/, "e$1").replace("ᴇ", "e"));
        if (index && !values?.length) throw Error(t("sci.listEmpty"));
        if (!Array.isArray(values) || values.length > 999 || !values.every((v) => worksheetDecimal.test(v)))
          throw Error(t("sci.invalid"));
        return combine({ values: values.map(String) }, { value: "0" }, "add");
      }
    }
    let request,
      endpoint = "calc.worksheet";
    const call = /^(Seq|Cuml|Percent|ΔList|DeltaList|RanSamp#|RanInt#|RanNorm#|NormAvg#|RanBin#|RanList#|Ran#|Pol|Rec|SolveN|Factor)\s*\((.*)\)$/i.exec(input);
    const simplify = /(?:▶Simp|Simp)\s*(\d+)?$/i.exec(input);
    if (call) {
      const args = worksheetArguments(call[2]);
      const name = call[1].toLowerCase();
      const arity = {
        seq: [4, 5],
        cuml: [1],
        percent: [1],
        δlist: [1],
        deltalist: [1],
        "ransamp#": [2, 3, 4],
        "ran#": [1],
        "ranint#": [2, 3],
        "rannorm#": [2, 3],
        "normavg#": [2, 3],
        "ranbin#": [2, 3],
        "ranlist#": [1, 2],
        pol: [2],
        rec: [2],
        solven: [1, 2, 3, 4],
        factor: [1],
      };
      if (!arity[name].includes(args.length)) throw Error(t("sci.invalid"));
      if (name === "seq")
        request = {
          action: "seq",
          expression: args[0].replaceAll("²", "^2").replaceAll("³", "^3")
            .replaceAll("×", "*").replaceAll("÷", "/").replaceAll("−", "-"),
          variable: args[1],
          start: args[2],
          end: args[3],
          step: args[4] ?? "1",
          angleUnit,
        };
      else if (["ranint#", "rannorm#", "normavg#", "ranbin#", "ranlist#", "pol", "rec"].includes(name)) {
        const operands = [];
        for (const arg of args) {
          const item = await child(arg);
          if (!worksheetDecimal.test(item?.value)) throw Error(t("sci.invalid"));
          operands.push(String(item.value));
        }
        const [a, b, count] = operands;
        if (name === "pol" || name === "rec") {
          const polar = name === "pol";
          const pair = await calculate(endpoint, polar
            ? { action: "pol", x: a, y: b, angleUnit }
            : { action: "rec", r: a, theta: b, angleUnit });
          return { values: polar ? [pair.r, pair.theta] : [pair.x, pair.y] };
        }
        if (name === "ranlist#" && b !== undefined) return numbered(b, worksheetInteger(a, 1, 999));
        let params;
        if (name === "ranint#") {
          const endpointInt = value => worksheetInteger(value, -9999999999, 9999999999);
          params = { action: "ranInt", min: endpointInt(a), max: endpointInt(b) };
        } else if (name === "ranbin#") {
          params = { action: "ranBin", n: worksheetInteger(a, 1, 100000), p: b };
        } else if (name === "rannorm#") params = { action: "ranNorm", sigma: a, mean: b };
        else if (name === "normavg#") params = { action: "ranNorm", mean: a, sigma: b };
        else params = { action: "ranList" };
        const batch = await calculate(endpoint, {
          ...params, seed: nextSeed, count: worksheetInteger(name === "ranlist#" ? a : count ?? 1, 1, 999),
        });
        return name !== "ranlist#" && count === undefined ? {value: batch.values[0]} : batch;
      } else if (name === "ran#") request = { action: "random", seed: args[0] ? worksheetInteger(args[0], 0, 4294967295) : nextSeed };
      else if (name === "ransamp#") {
        const values = await readList(args[0]);
        const replacement = worksheetInteger(args[2] ?? "0", 0, 1, "sci.sampleMode") === 0;
        if (!values.length) throw Error(t("sci.listEmpty"));
        request = {
          action: "sample",
          seed: args[3] === undefined ? nextSeed : worksheetInteger(args[3], 0, 4294967295),
          values,
          count: worksheetInteger(args[1], 1, replacement ? 999 : values.length),
          replacement,
        };
      } else if (name === "factor") request = { action: "factor", value: worksheetInteger(args[0], 2, 999999999999) };
      else if (name === "solven") {
        endpoint = "calc.equation";
        let expression = args[0];
        if (args.length === 2 || args.length === 4) {
          if (!/^[a-z]$/i.test(args[1])) throw Error(t("sci.invalid"));
          expression = expression.replace(/[a-zA-Z_][a-zA-Z_0-9]*/g, (id) =>
            id.toLowerCase() === args[1].toLowerCase() ? "x" : id,
          );
        }
        const sides = expression.split("=");
        if (sides.length === 2) expression = "(" + sides[0] + ")-(" + sides[1] + ")";
        request = {
          action: "solveN",
          expression,
          angleUnit,
          ...(args.length >= 3 ? { a: Number(args.at(-2)), b: Number(args.at(-1)) } : {}),
        };
      } else
        request = {
          action: "list",
          operation: name.endsWith("list") ? "delta" : name,
          values: await readList(args[0]),
        };
    } else if (simplify) {
      const terms = fractionTerms(input.slice(0, simplify.index));
      if (!terms) throw Error(t("sci.simplifyFraction"));
      const [numerator, denominator] = terms.map(Number);
      const divisor = simplify[1] ? Number(simplify[1]) : null;
      if (!Number.isSafeInteger(numerator) || !Number.isSafeInteger(denominator) || !denominator)
        throw Error(t("sci.simplifyFraction"));
      if (divisor !== null && (!Number.isSafeInteger(divisor) || divisor < 2 ||
          numerator % divisor || denominator % divisor))
        throw Error(t("sci.simplifyDivisor"));
      request = { action: "simplify", numerator, denominator, divisor };
    } else if (/^Ran#$/i.test(input)) request = { action: "random", seed: nextSeed };
    else if (depth && !listExpression) {
      if (worksheetDecimal.test(input)) return { value: input };
      return calculate("calc.scientific.document", {
        version: 1,
        root: { kind: "expression", source: input },
        angleUnit,
        bindings,
        exact,
        ...roundingFor(input, rounding),
      });
    } else if (listExpression) throw Error(t("sci.invalid"));
    else return null;
    return calculate(endpoint, request);
  }
  async function elementIndex(source, data, depth) {
    if (!Array.isArray(data) || !data.length) throw Error(t("sci.listEmpty"));
    return worksheetInteger((await resolve(source, depth))?.value, 1, data.length) - 1;
  }
  // Reset is a standalone action, never a numeric operand. Keep Ans and
  // the ordinary seed intact. The caller commits only completed rows.
  if (!assignment && /^Ran#\s*0$/i.test(input))
    return { display: t("sci.seriesReset"), seed, series: null, method: "series_reset" };
  // Each argument and the reduced line use this row's own display rounding.
  // For example, Rnd(NormCD(-1,1))×3 in Fix 3 must yield 2.049.
  const evaluate = async line => await resolve(line, 0) ?? calculate("calc.scientific.document", {
    version: 1, angleUnit, bindings, exact, requestedRepresentation: "decimal",
    root: { kind: "expression", source: await reduceCatalogExpression(line, angleUnit, bindings.Ans, bindings, {}, exact, rounding) },
    ...roundingFor(line, rounding),
  });
  const distribution = hasDistributionCall(input)
    ? await reduceDistributionCalls(input, { evaluate, ask: engineCall, complexAns }) : null;
  const evaluated = distribution ? await evaluate(distribution.expression)
    : await resolve(input, assignment?.[3] || arrayTarget ? 1 : 0);
  if (distribution) {
    for (const key of ["method", "exactness", "arithmeticTier"]) provenance[key] = distribution[key];
    for (const note of distribution.notes) warnings.add(note);
  }
  const r = arrays && evaluated ? await arrays.complete(evaluated, arrayTarget) : evaluated;
  if (!r) return null;
  let destinationValues = r.values;
  if (assignment?.[3]) {
    if (r.value === undefined || r.values) throw Error(t("sci.invalid"));
    const data = lists[destination];
    const index = await elementIndex(assignment[3], data, 1);
    destinationValues = data.slice();
    destinationValues[index] = String(r.value);
  }
  let display;
  if (r.arrayDisplay) display = r.arrayDisplay;
  else if (r.values) display = "{" + r.values.join(", ") + "}";
  else if (r.factors) display = r.factors.map(([p, n]) => p + (n > 1 ? "^" + n : "")).join(" × ");
  else if (r.divisor !== undefined) display = r.numerator + "/" + r.denominator;
  else display = r.value;
  if (destination && !destinationValues) throw Error(t("sci.invalid"));
  return {
    display,
    value: r.value,
    seed: nextSeed,
    series: nextSeries,
    destination,
    destinationValues,
    values: r.values,
    sampled,
    outputs: distribution?.outputs,
    ...provenance, warnings:[...warnings], limitations:[...limitations],
  };
}
