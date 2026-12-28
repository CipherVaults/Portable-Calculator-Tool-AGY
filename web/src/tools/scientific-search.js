// Calculate-only single-root and closed-interval searches. The engine
// performs the numerical work. Preserve the typed source for replay and
// pass each provisional result through the usual scalar/list pipeline.
import { engineCall } from "../engine.js";
import { scientificErrorMessage } from "./scientific-errors.js";
import { localizeDigits, t } from "../i18n.js";
import { boundedDecimalInteger } from "../locale-number.js";

const searchNames = new Map([["solve","solve"], ["fmin","fMin"], ["fmax","fMax"]]);
const restrictedSearchParents = new Set([
  "derivative", "secondderivative", "integral", "sum", "solven", "rndfix",
]);

function invalidSearch() {
  throw Error(t("sci.invalid"));
}

// Parse balanced arguments once, before evaluating anything. In particular,
// never reduce an inner search to a constant inside a prohibited function.
export function worksheetSearchCalls(source) {
  if (!/(?:solve|fmin|fmax)\s*\(/i.test(source)) return [];
  const stack = [], calls = [];
  let previous;
  for (const match of source.matchAll(/[A-Za-z_][A-Za-z_0-9]*|\S/g)) {
    const token = match[0], before = previous;
    previous = match;
    if (token === "(") {
      const name = before?.[0].toLowerCase() ?? "";
      const action = searchNames.get(name);
      if (stack.length >= 48 || (restrictedSearchParents.has(name) && stack.some(f => f.action)))
        invalidSearch();
      if (action) {
        for (const parent of stack) {
          // Sum(list) is a reduction. The three-argument sum is a series.
          if (parent.name === "sum") parent.hasSearch = true;
          else if (parent.action || restrictedSearchParents.has(parent.name)) invalidSearch();
        }
      }
      stack.push({ name, action, start: before?.index ?? match.index, from: match.index + 1, args: [], commas: 0 });
      continue;
    }
    if (token !== "," && token !== ")") continue;
    const frame = stack.at(-1);
    if (!frame) {
      if (token === ")") invalidSearch();
      continue;
    }
    if (token === ",") frame.commas++;
    if (frame.hasSearch && frame.commas) invalidSearch();
    if (frame.action) {
      const arg = source.slice(frame.from, match.index).trim();
      if (!arg || frame.args.length >= 4) invalidSearch();
      frame.args.push(arg);
      frame.from = match.index + 1;
    }
    if (token === ")") {
      stack.pop();
      if (!frame.action) continue;
      if (calls.length >= 8 || !(frame.action === "solve" ? [2,4] : [3,4]).includes(frame.args.length))
        invalidSearch();
      calls.push({ action:frame.action, args:frame.args, start:frame.start, end:match.index + 1 });
    }
  }
  if (stack.length) invalidSearch();
  return calls;
}

function searchNumber(text) {
  if (typeof text !== "string" || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[Ee][+-]?\d+)?$/.test(text))
    invalidSearch();
  const value = Number(text);
  if (!Number.isFinite(value) || (value === 0 && /[1-9]/.test(text.split(/[Ee]/)[0])))
    throw Error(t("pct.outOfRange"));
  return value;
}

export function searchFormula(body, bindings, solve) {
  // Standalone uppercase letters are registers, lowercase e is Euler's
  // constant, and E in a decimal exponent remains part of the number.
  const parts = body.match(
    /(?:\d+(?:\.\d*)?|\.\d+)(?:[Ee][+-]?\d+|ᴇ(?:\([+−-]?\d+\)|[+−-]?\d+))?|[A-Za-z_][A-Za-z_0-9]*|\S/gu,
  ) ?? [];
  const tokens = parts.flatMap((part, index) =>
    /^(?:[A-Z]+x|x[A-Z]+|[A-Z]{2,})$/.test(part) && part !== "PI" &&
    parts[index+1] !== "(" && !Object.hasOwn(bindings, part) ? [...part] : [part]);
  const letters = [...new Set(tokens.filter(s => /^[A-Zx]$/.test(s)))];
  let target = letters.includes("x") ? "x" : letters.includes("X") ? "X" : null;
  if (solve && !target) {
    const free = letters.filter(k => !Object.hasOwn(bindings, k));
    if (free.length === 1) target = free[0];
    else if (letters.length === 1) target = letters[0];
    else invalidSearch();
  }
  return tokens.map(part => {
    if (part === target) return "x";
    const token = part.replace(/ᴇ(?:\(([+−-]?\d+)\)|([+−-]?\d+))$/, (_, grouped, plain) =>
      "e" + (grouped ?? plain).replace("−", "-"));
    if (/^[.\d]/.test(token)) searchNumber(token);
    if (Object.hasOwn(bindings, token)) {
      searchNumber(bindings[token]);
      return "(" + bindings[token] + ")";
    }
    if (/^[A-Z]$/.test(token)) invalidSearch();
    return token;
  }).join(" ");
}

export async function worksheetSearch(source, angleUnit, memory, ans, exact) {
  const calls = worksheetSearchCalls(source);
  if (!calls.length) return null;
  const bindings = Object.fromEntries(Object.entries({ ...memory, Ans:ans })
    .filter(([, value]) => typeof value === "string" && !value.endsWith("i")));
  let expression = "", previous = 0;
  const notes = new Set();
  const methods = new Set();
  for (const { action, args, start, end } of calls) {
    const solve = action === "solve";
    const body = searchFormula(args[0], bindings, solve);
    const values = [];
    for (const text of args.slice(1)) {
      const result = await engineCall("calc.scientific.document", {
        version:1, root:{kind:"expression",source:text}, angleUnit, bindings, exact,
        requestedRepresentation:"decimal",
      });
      if (result.ok !== "true") throw Error(scientificErrorMessage(result.error));
      const raw = result.result.value;
      if (!solve && values.length === 2 && boundedDecimalInteger(raw, 1, 9) === null)
        throw Error(t("sci.integerRange", { min: localizeDigits("1"), max: localizeDigits("9") }));
      values.push(searchNumber(raw));
    }
    const [a,b,c] = values;
    if (solve) {
      if (b !== undefined && !(b < c && b <= a && a <= c))
        throw Error(t("sci.solveUnconfirmed") + ". " + t("sci.solveRetry"));
    } else if (!(a < b)) invalidSearch();
    const bounds = solve
      ? {x0:a, ...(b === undefined ? {} : {lower:b, upper:c})}
      : {a, b, ...(c === undefined ? {} : {n:c})};
    const response = await engineCall("calc.calculus", {action, expression:body, angleUnit, ...bounds});
    if (response.ok !== "true") {
      if (response.error?.code === "no_convergence")
        throw Error(t("sci.solveUnconfirmed") + ". " + t("sci.solveRetry"));
      if (response.error?.code === "domain_error") throw Error(t(solve ? "sci.solveDomain" : "graph.areaRange"));
      throw Error(scientificErrorMessage(response.error));
    }
    const r = response.result;
    if (!Number.isFinite(r.value) || (solve ? r.convergence !== "converged" :
        !Number.isFinite(r.x) || r.x < a || r.x > b || r.convergence !== "sampled")) invalidSearch();
    methods.add(r.method);
    notes.add(t(solve ? "sci.solveRange" : "graph.samplingLimit"));
    expression += source.slice(previous, start) + (solve ? "(" + r.value + ")" : "{" + r.x + "," + r.value + "}");
    previous = end;
  }
  expression += source.slice(previous);
  if (expression.length > 4096) invalidSearch();
  return {
    expression, method:methods.size === 1 ? [...methods][0] : "numerical_search",
    direct: calls.length === 1 && calls[0].start === 0 && calls[0].end === source.length,
    notes:[...notes],
  };
}
