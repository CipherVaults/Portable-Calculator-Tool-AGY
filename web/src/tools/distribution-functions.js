/* The catalog's distribution functions in a line of Calculate, such as
 * 1-NormCD(-1,1) or BinomialPD({0,1,2},5,0.5). Names, argument order, tails
 * and defaults follow pages 285 to 288 of the printed guide, version 2.20.
 * Rust computes every probability. This module only reads the arguments,
 * asks the question that each name stands for and refuses what has no
 * settled answer. Nothing here estimates or rounds a result. */
import { boundedDecimalInteger } from "../locale-number.js";
import {
  DISTRIBUTION_NAMES, distributionCount, distributionProbability, distributionResults,
  extendedProbability, probabilityText, referencedResults,
} from "./distribution-data.js";
import { scaledResultNote, scientificErrorMessage } from "./scientific-errors.js";
import { localizeDigits, t } from "../i18n.js";

// What each name asks. The inverse functions do not share one direction:
// t, χ² and F take the probability above the answer, the discrete ones the
// probability up to and including it. InvNormCD names its tail.
const DENSITY = "density", BETWEEN = "interval", FROM_BELOW = "inverse", FROM_ABOVE = "inverseSurvival";

// Every accepted order of arguments, told apart by their number alone.
// An omitted Lower is 0, an omitted μ is 0, σ is 1 and the tail is left.
const bounds = (...parameters) => [["Upper", ...parameters], ["Lower", "Upper", ...parameters]];
export const DISTRIBUTION_FUNCTIONS = {
  NormPD: { family: "normal", asks: DENSITY, forms: [["x"], ["x", "μ", "σ"]], use: "NormPD(x[,μ,σ])" },
  NormCD: { family: "normal", asks: BETWEEN, forms: [["Lower", "Upper"], ["Lower", "Upper", "μ", "σ"]], use: "NormCD(Lower,Upper[,μ,σ])" },
  InvNormCD: { family: "normal", asks: "tail", forms: [["p"], ["tail", "p"], ["p", "μ", "σ"], ["tail", "p", "μ", "σ"]], use: "InvNormCD([tail,]p[,μ,σ])" },
  tPD: { family: "studentT", asks: DENSITY, forms: [["x", "df"]], use: "tPD(x,df)" },
  tCD: { family: "studentT", asks: BETWEEN, forms: [["Lower", "Upper", "df"]], use: "tCD(Lower,Upper,df)" },
  InvTCD: { family: "studentT", asks: FROM_ABOVE, forms: [["p", "df"]], use: "InvTCD(p,df)" },
  ChiPD: { family: "chiSquare", asks: DENSITY, forms: [["x", "df"]], use: "ChiPD(x,df)" },
  ChiCD: { family: "chiSquare", asks: BETWEEN, forms: [["Lower", "Upper", "df"]], use: "ChiCD(Lower,Upper,df)" },
  InvChiCD: { family: "chiSquare", asks: FROM_ABOVE, forms: [["p", "df"]], use: "InvChiCD(p,df)" },
  FPD: { family: "f", asks: DENSITY, forms: [["x", "n:df", "d:df"]], use: "FPD(x,n:df,d:df)" },
  FCD: { family: "f", asks: BETWEEN, forms: [["Lower", "Upper", "n:df", "d:df"]], use: "FCD(Lower,Upper,n:df,d:df)" },
  InvFCD: { family: "f", asks: FROM_ABOVE, forms: [["p", "n:df", "d:df"]], use: "InvFCD(p,n:df,d:df)" },
  BinomialPD: { family: "binomial", asks: DENSITY, forms: [["x", "n", "P"]], use: "BinomialPD(x,n,P)" },
  BinomialCD: { family: "binomial", asks: BETWEEN, forms: bounds("n", "P"), use: "BinomialCD([Lower,]Upper,n,P)" },
  InvBinomialCD: { family: "binomial", asks: FROM_BELOW, forms: [["p", "n", "P"]], use: "InvBinomialCD(p,n,P)" },
  PoissonPD: { family: "poisson", asks: DENSITY, forms: [["x", "λ"]], use: "PoissonPD(x,λ)" },
  PoissonCD: { family: "poisson", asks: BETWEEN, forms: bounds("λ"), use: "PoissonCD([Lower,]Upper,λ)" },
  InvPoissonCD: { family: "poisson", asks: FROM_BELOW, forms: [["p", "λ"]], use: "InvPoissonCD(p,λ)" },
  GeoPD: { family: "geometric", asks: DENSITY, forms: [["x", "P"]], use: "GeoPD(x,P)" },
  GeoCD: { family: "geometric", asks: BETWEEN, forms: bounds("P"), use: "GeoCD([Lower,]Upper,P)" },
  InvGeoCD: { family: "geometric", asks: FROM_BELOW, forms: [["p", "P"]], use: "InvGeoCD(p,P)" },
  HypergeoPD: { family: "hypergeometric", asks: DENSITY, forms: [["x", "n", "M", "N"]], use: "HypergeoPD(x,n,M,N)" },
  HypergeoCD: { family: "hypergeometric", asks: BETWEEN, forms: bounds("n", "M", "N"), use: "HypergeoCD([Lower,]Upper,n,M,N)" },
  InvHypergeoCD: { family: "hypergeometric", asks: FROM_BELOW, forms: [["p", "n", "M", "N"]], use: "InvHypergeoCD(p,n,M,N)" },
};
const discreteFamilies = new Set(["binomial", "poisson", "geometric", "hypergeometric"]);
const spelling = new Map(Object.keys(DISTRIBUTION_FUNCTIONS).map(name => [name.toLowerCase(), name]));

// Catalog templates and their submenus, one for each distribution.
export const DISTRIBUTION_TEMPLATES = Object.entries(DISTRIBUTION_FUNCTIONS).map(([name, { forms }]) =>
  name + "(" + forms[0].map(() => "□").join(",") + ")");
export function distributionMenu(tokens, choice) {
  const named = DISTRIBUTION_TEMPLATES.filter(token => tokens.includes(token));
  const groups = [];
  for (const token of named) {
    const name = token.slice(0, token.indexOf("("));
    const { family } = DISTRIBUTION_FUNCTIONS[name];
    if (groups.at(-1)?.family !== family) groups.push({ family, label: name, items: [] });
    else groups.at(-1).label += " · " + name;
    groups.at(-1).items.push(choice(token));
  }
  return [...tokens.filter(token => !named.includes(token)).map(choice), ...groups.map(({ label, items }) => ({ label, items }))];
}

const decimalText = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i;
const lineTokens = /["“”][^"“”]*["“”]|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?|[A-Za-z_]\w*|[^\s]/gu;
const separators = ",،、";
// Their first argument is worked out many times for changing values.
const repeating = new Set(["seq", "solven", "solve", "derivative", "secondderivative", "integral", "sum", "product", "fmin", "fmax"]);
const refuse = (key, values) => { throw Error(t(key, values)); };

export function hasDistributionCall(text) {
  return nextCall(text, 0) !== null;
}

// The first distribution call at or after a position, with its arguments.
function nextCall(text, from) {
  const tokens = [...text.matchAll(lineTokens)];
  const open = [];
  for (let i = 0; i < tokens.length; i++) {
    const [token] = tokens[i], start = tokens[i].index;
    if (token === "(") open.push({ name: tokens[i - 1]?.[0] ?? "", argument: 0 });
    else if (token === "{" || token === "[") open.push({ name: "", argument: 0 });
    else if (")}]".includes(token)) open.pop();
    else if (separators.includes(token) && open.length) open.at(-1).argument++;
    const name = spelling.get(token.toLowerCase());
    if (!name || tokens[i + 1]?.[0] !== "(" || start < from) continue;
    const parts = [];
    let depth = 0, begin = tokens[i + 1].index + 1;
    for (let k = i + 1; k < tokens.length; k++) {
      const [mark] = tokens[k], at = tokens[k].index;
      if ("({[".includes(mark)) depth++;
      else if (")}]".includes(mark)) depth--;
      if ((depth === 1 && separators.includes(mark)) || depth === 0) {
        parts.push(text.slice(begin, at).trim());
        begin = at + 1;
      }
      if (depth === 0) {
        if (mark !== ")") refuse("sci.invalid");
        // Ran# takes a bare count or seed, never a worked-out one.
        if (tokens[i - 1]?.[0] === "#") refuse("sci.invalid");
        const around = open.find(frame => frame.argument === 0 && repeating.has(frame.name.toLowerCase()));
        const whole = ("(" + separators).includes(tokens[i - 1]?.[0] ?? "no") &&
          (")" + separators).includes(tokens[k + 1]?.[0] ?? "no");
        return { name, parts, start, end: at + 1, around, whole };
      }
    }
    refuse("sci.closeGroup");
  }
  return null;
}

/* Replace each call by its value, or by a list, and leave the rest of the
 * line to the ordinary evaluator. `evaluate` works out one argument and
 * `ask` calls the engine. */
export async function reduceDistributionCalls(source, { evaluate, ask, complexAns = false }) {
  // Probabilities need real numbers. A complex answer must not count as 0.
  if (complexAns && /(?:^|[^A-Za-z_0-9])Ans(?![A-Za-z_0-9])/i.test(source.replace(/List\s*Ans/gi, "")))
    refuse("sci.callReal", { name: nextCall(source, 0).name });
  const outputs = {}, notes = new Set();
  let calls = 0, method = null, exactness = "approximate", arithmeticTier = "binary64";
  async function reduce(text) {
    let expression = "", at = 0;
    for (let call; (call = nextCall(text, at));) {
      if (call.around) refuse("sci.callInside", { name: call.name, outer: call.around.name });
      if (++calls > 16) refuse("sci.shortSteps");
      const parts = [];
      for (const part of call.parts) parts.push(await reduce(part));
      const answer = await answerCall(call.name, parts, { evaluate, ask });
      ({ method, exactness, arithmeticTier } = answer);
      Object.assign(outputs, answer.outputs);
      for (const note of answer.notes) notes.add(note);
      // Seq, SolveN and RanSamp# read a plain number, not one in brackets.
      expression += text.slice(at, call.start) + (Array.isArray(answer.value) ? "{" + answer.value.join(",") + "}"
        : call.whole ? answer.value : "(" + answer.value + ")");
      at = call.end;
    }
    return expression + text.slice(at);
  }
  const expression = await reduce(source);
  const only = nextCall(source, 0);
  const alone = calls === 1 && !source.slice(0, only.start).trim() && !source.slice(only.end).trim();
  return { expression, outputs, notes: [...notes],
    ...(alone ? { method, exactness, arithmeticTier }
      : { method: "distributionExpression", exactness: "approximate", arithmeticTier: "mixed" }) };
}

async function answerCall(name, parts, { evaluate, ask }) {
  const rule = DISTRIBUTION_FUNCTIONS[name];
  const form = rule.forms.find(names => names.length === parts.length);
  if (!form || parts.some(part => !part)) refuse("sci.callUse", { syntax: rule.use });
  const read = {};
  for (const [i, key] of form.entries()) {
    const letter = key === "tail" && /^["“”]\s*([LCR])\s*["“”]$/i.exec(parts[i])?.[1].toUpperCase();
    if (letter) { read.tail = letter; continue; }
    const { value, values } = await evaluate(parts[i]) ?? {};
    const numbers = values ?? [value];
    if (!numbers.length) refuse("sci.listEmpty");
    if (numbers.some(n => !decimalText.test(n))) refuse("sci.callReal", { name });
    if (!numbers.every(n => Number.isFinite(Number(n)))) refuse("error.invalidNumber");
    read[key] = values ?? String(value);
  }
  if ("tail" in read && !/^[LCR]$/.test(read.tail)) {
    const side = Array.isArray(read.tail) ? null : boundedDecimalInteger(read.tail, -1, 1);
    if (side === null) refuse("sci.callTail");
    read.tail = "LCR"[side + 1];
  }
  // One value everywhere, or lists that belong together entry by entry.
  const varying = form.filter(key => ["x", "Lower", "Upper", "p"].includes(key));
  const lists = form.filter(key => Array.isArray(read[key]));
  if (lists.length && (lists.length !== varying.length || lists.some(key => !varying.includes(key) ||
      read[key].length !== read[lists[0]].length)))
    refuse("sci.callLists", { names: varying.join(", ") });
  const family = familyOf(rule, read);
  const count = lists.length ? read[lists[0]].length : 1;
  const rows = [], discrete = discreteFamilies.has(rule.family);
  const at = i => key => lists.length ? read[key]?.[i] : read[key];
  const inPlace = (i, work) => {
    try { return work(); } catch (error) {
      if (!lists.length) throw error;
      throw Error(t("sci.listEntryError", { n: localizeDigits(String(i + 1)), reason: error.message }));
    }
  };
  const kind = rule.asks !== "tail" ? rule.asks
    : { L: FROM_BELOW, C: "invNormCenter", R: FROM_ABOVE }[read.tail ?? "L"];
  const queries = Array.from({ length: count }, (_, i) => inPlace(i, () => queryOf(kind, at(i), rule.family)));
  // A center area of 0 is the mean itself. The engine wants more than 0.
  const asked = queries.filter(query => query.area !== 0);
  const replies = await askAll(asked, Boolean(lists.length));
  for (const query of queries)
    rows.push(query.area === 0 ? { low: family.mean, high: family.mean } : replies.rows.shift());
  const notes = new Set();
  const value = rows.map((row, i) => inPlace(i, () => {
    const tail = extendedProbability(row);
    if (tail?.upperBound) throw Error(t("sci.distBound") + " (" + localizeDigits(probabilityText(tail)) + ")");
    if (tail?.decimal) { notes.add(scaledResultNote); return tail.decimal; }
    if (row.endpoint) refuse("sci.callInfinite");
    const number = kind === "invNormCenter" ? row.low : row.value;
    // The engine's search for χ² and F stops near 1e±308, so a number out
    // there may only be the end of the search.
    const size = Math.abs(number);
    if (!Number.isFinite(number) || (kind === FROM_ABOVE && size && (size > 1e300 || size < 1e-300))) refuse("sci.spreadLimit");
    return String(number);
  }));
  if (discrete && kind === FROM_BELOW) await checkNeighbors(rows, notes);
  const request = lists.length ? { family, queries } : { family, query: queries[0] };
  const outputs = distributionResults(request, lists.length ? { probabilities: rows } : rows[0]);
  return { value: lists.length ? value : value[0], outputs, notes, method: replies.method ?? "symmetricCentralQuantile",
    exactness: replies.exactness ?? "approximate", arithmeticTier: replies.arithmeticTier ?? "binary64" };

  async function askAll(all, batch) {
    const result = { rows: [] };
    // A long list of 34-digit bounds can exceed one request, and an exact
    // search for a whole number takes a while.
    const size = discrete && kind === FROM_BELOW ? 25 : 400;
    for (let i = 0; i < all.length; i += size) {
      const response = await ask("calc.stats", batch
        ? { action: "distributionBatch", family, queries: all.slice(i, i + size) }
        : { action: "distribution", family, query: all[0] });
      if (response.ok !== "true") {
        if (response.error?.code === "precision_loss" ||
            response.error?.message === "Quantile exceeds the finite range.") refuse("sci.spreadLimit");
        if (response.error?.message === "Interval endpoints must be ordered.") refuse("sci.callOrder");
        throw Error(scientificErrorMessage(response.error));
      }
      const { probabilities, method, exactness, arithmeticTier } = response.result;
      result.rows.push(...probabilities ?? [response.result]);
      Object.assign(result, { method, exactness, arithmeticTier });
    }
    return result;
  }
  // Guide page 287: also solve with p lowered by one in its last digit. The
  // answer stays xInv. A different second value shows how close the call was.
  async function checkNeighbors(answers, found) {
    const near = queries.map((query, i) => ({ i, text: lowerNeighbor(at(i)("p")), p: query.p }))
      .filter(({ text, p }) => text !== null && Number(text) !== p);
    if (!near.length) return;
    const { rows: second } = await askAll(near.map(({ text }) => ({ kind, p: Number(text) })), Boolean(lists.length));
    const different = near.map((item, k) => ({ ...item, value: second[k].value }))
      .filter(({ i, value }) => Number.isFinite(value) && value !== answers[i].value);
    for (const { i, text, value } of different.slice(0, 3)) {
      const note = t("sci.callNear", { p: localizeDigits(text), x: localizeDigits(String(value)) });
      found.add(lists.length ? t("sci.listEntryError", { n: localizeDigits(String(i + 1)), reason: note }) : note);
    }
  }
}

function familyOf({ family: kind, asks }, read) {
  const positive = (key, max) => {
    const value = Number(read[key]);
    if (!(value > 0 && value <= max)) refuse("sci.callPositive", { name: key, max: localizeDigits(String(max)) });
    return value;
  };
  if (kind === "normal") {
    const { μ = "0", σ = "1" } = read;
    if (Number(σ) === 0 && /[1-9]/.test(σ.split(/e/i)[0])) refuse("sci.spreadLimit");
    if (!(Number(σ) > 0)) refuse("sci.positiveSigma");
    // Rust reads all 34 digits for areas and densities. Its inverse works
    // with 64-bit numbers.
    return asks === "tail" ? { kind, mean: Number(μ), sigma: Number(σ) } : { kind, mean: μ, sigma: σ };
  }
  if (kind === "studentT") return { kind, df: positive("df", 2000000) };
  // Above a million degrees of freedom the density loses its digits.
  if (kind === "chiSquare") return { kind, df: positive("df", asks === DENSITY ? 1000000 : 9999999999999998) };
  if (kind === "f") return { kind, df1: positive("n:df", 2000000), df2: positive("d:df", 2000000) };
  if (kind === "poisson") return { kind, lambda: positive("λ", 100000) };
  if (kind === "binomial")
    return { kind, n: distributionCount(read.n, 0, 100000, t), p: distributionProbability(read.P, t) };
  if (kind === "geometric") {
    positive("P", 1);
    return { kind, p: distributionProbability(read.P, t) };
  }
  const family = { kind, draws: distributionCount(read.n, 0, 200, t),
    successes: distributionCount(read.M, 0, 100000, t), population: distributionCount(read.N, 0, 100000, t) };
  if (Math.max(family.draws, family.successes) > family.population) refuse("sci.callSizes");
  return family;
}

function queryOf(kind, read, family) {
  // Rust keeps all 34 digits of a normal distribution's points and mean.
  // Fractional points of the discrete ones stay fractions: rounding one
  // could move it across a whole number and count another outcome.
  const point = text => {
    if (family === "normal") return text;
    const value = Number(text);
    return discreteFamilies.has(family) && Number.isInteger(value) && value >= 0 && value <= 1e9
      ? distributionCount(text, 0, 1e9, t) : value;
  };
  if (kind === DENSITY) return { kind, x: point(read("x")) };
  if (kind === BETWEEN) {
    const lower = read("Lower") ?? "0", upper = read("Upper");
    if (Number(lower) > Number(upper)) refuse("sci.callOrder");
    // Two different numbers must not become one point on the way.
    if (family !== "normal" && Number(lower) === Number(upper) && digitsOf(lower) !== digitsOf(upper))
      refuse("sci.spreadLimit");
    return { kind, lo: point(lower), hi: point(upper) };
  }
  const p = distributionProbability(read("p"), t);
  if (kind !== "invNormCenter") return { kind, p };
  if (p === 1) refuse("sci.callInfinite");
  return { kind, area: p };
}

// Sign, digits without outer zeros and the power of ten of the last digit.
function digitsOf(text) {
  const [, sign, whole = "", part = "", power = "0"] = /^([+-]?)(\d*)\.?(\d*)(?:e([+-]?\d+))?$/i.exec(text);
  const digits = (whole + part).replace(/^0+/, ""), short = digits.replace(/0+$/, "");
  return short ? (sign === "-" ? "-" : "") + short + "e" + (Number(power) - part.length + digits.length - short.length) : "0";
}

// 0.96 gives 0.95 and 0.5 gives 0.4. For 0, 1 and 0.1 there is no p left to
// solve with: 0 would only give the smallest possible outcome.
function lowerNeighbor(text) {
  const [, digits, power] = /^(\d+)e(-?\d+)$/.exec(digitsOf(text)) ?? [];
  if (!digits || digits === "1" || Number(power) >= 0 || Number(power) < -40) return null;
  const lower = (BigInt(digits) - 1n).toString().padStart(1 - Number(power), "0");
  return (lower.slice(0, Number(power)) + "." + lower.slice(Number(power))).replace(/\.?0+$/, "");
}

/* p, xInv, x1InvN, x2InvN, zLow, zUp, tLow and tUp hold the latest answers.
 * A row remembers what it wrote, and what the Distribution screen or a
 * History entry wrote after it, so that correcting an earlier row also
 * corrects a later row that used it. A long list is remembered by its
 * length and a checksum. The full list stays in List Ans and the row. */
function writtenMark(value) {
  if (value == null) return "";
  if (!Array.isArray(value)) return value;
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (const ch of value.join(",")) {
    a = Math.imul(a ^ ch.charCodeAt(0), 2654435761);
    b = Math.imul(b ^ ch.charCodeAt(0), 1597334677);
  }
  return "{" + value.length + ":" + (a >>> 0).toString(36) + (b >>> 0).toString(36) + "}";
}
const marksOf = (row, kind) => row?.[kind] && typeof row[kind] === "object" ? row[kind] : {};
const marked = outputs => Object.fromEntries(Object.entries(outputs)
  .filter(([name]) => DISTRIBUTION_NAMES.includes(name)).map(([name, value]) => [name, writtenMark(value)]));

// Values set outside the sheet count as set after its last row. Without a
// row they are simply older than every row to come.
export function distributionOutside(rows, outputs) {
  const row = rows.at(-1), marks = marked(outputs);
  if (row && Object.keys(marks).length) row.outside = { ...marksOf(row, "outside"), ...marks };
}

const namesIn = source => Object.keys(referencedResults(source, Object.fromEntries(DISTRIBUTION_NAMES.map(name => [name, ""]))));

export function distributionReplay(rows, corrected, live) {
  const first = corrected ?? rows.length, fresh = new Map();
  // Who set a name last before a position: in the sheet as saved, or in the
  // one being worked out, where the rows from `first` on are new.
  const writer = (name, before, replayed) => {
    for (let i = before - 1; i >= 0; i--) {
      if (Object.hasOwn(marksOf(rows[i], "outside"), name)) return { at: "after " + i, mark: rows[i].outside[name] };
      if (replayed && i >= first) {
        if (Object.hasOwn(fresh.get(i) ?? {}, name)) return { at: "new", value: fresh.get(i)[name] };
      } else if (Object.hasOwn(marksOf(rows[i], "written"), name)) return { at: "row " + i, mark: rows[i].written[name] };
    }
    return null;
  };
  // The value at a position. null means that nothing is there any more,
  // undefined that the sheet no longer knows it: a list comes back only from
  // its own row, and a value older than the sheet not at all.
  const settle = (name, before, value) => {
    const now = writer(name, before, true);
    if (now?.at === writer(name, before, false)?.at) return value ?? null;
    if (now?.at === "new") return now.value ?? null;
    if (typeof now?.mark !== "string") return undefined;
    return now.mark === "" ? null : decimalText.test(now.mark) ? now.mark : undefined;
  };
  const put = (target, name, value) => {
    if (value == null) delete target[name];
    else target[name] = value;
  };
  return {
    // Values for a corrected row must not come from the rows after it. One
    // from the Distribution screen may: it is there to be used now.
    values() {
      if (corrected === null) return live;
      const earlier = { ...live };
      for (const name of DISTRIBUTION_NAMES) {
        const before = writer(name, corrected, false), last = writer(name, rows.length, false);
        if (before?.at === last?.at || last.at.startsWith("after")) continue;
        put(earlier, name, typeof before?.mark === "string" && decimalText.test(before.mark) ? before.mark : null);
      }
      return earlier;
    },
    // A corrected row keeps the values that its line already used. One that
    // it no longer used was not kept up to date.
    kept({ source, bindings }, next) {
      const both = namesIn(next).filter(name => namesIn(source).includes(name));
      return Object.fromEntries(Object.entries(bindings).filter(([name]) => !DISTRIBUTION_NAMES.includes(name) || both.includes(name)));
    },
    // A later row with the values it reads now. Only the names in its line count.
    reading(row, position) {
      const { bindings, source } = row, next = { ...bindings };
      for (const name of namesIn(source)) {
        const value = settle(name, position, bindings[name]);
        if (value === undefined) throw Error(t("sci.replayConflict"));
        put(next, name, value);
      }
      return { ...row, bindings: next };
    },
    // Keep only the marks in the row. The values go to the variables.
    advance(row, position) {
      const { outputs } = row;
      delete row.outputs;
      const { outside } = rows[position] ?? {};
      if (outside) row.outside = outside;
      if (!outputs) return;
      row.written = marked(outputs);
      fresh.set(position, outputs);
    },
    commit(variables) {
      // Position after the last row. A new line is one more than before.
      const end = corrected === null ? rows.length + 1 : rows.length;
      for (const name of DISTRIBUTION_NAMES) put(variables, name, settle(name, end, variables[name]));
    },
  };
}
