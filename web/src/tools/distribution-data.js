/* A distribution result is a finite decimal or an ordered list. Never
 * materialize a missing bound as zero, or drop a row and shift the indices. */
import { boundedDecimalInteger } from "../locale-number.js";
import { localizeDigits } from "../i18n.js";

export function distributionCount(token, min, max, t) {
  const value = boundedDecimalInteger(token, min, max);
  if (value === null) throw Error(t("sci.integerRange", { min: localizeDigits(String(min)), max: localizeDigits(String(max)) }));
  return value;
}

export function distributionProbability(token, t) {
  const value = Number(token);
  if (value > 0 && value < 1) return value;
  // Never silently convert a nearby decimal to a certain or impossible event.
  if (boundedDecimalInteger(token, 0, 1) === null) throw Error(t("sci.probabilityRange"));
  return value;
}

export const DISTRIBUTION_NAMES = ["p", "xInv", "x1InvN", "x2InvN", "zLow", "zUp", "tLow", "tUp"];
const scalarNames = new Set(["π", "pi", "e", "Ans", "Xbar", "R2", "FResult", "RResult", "SimResult", "PlyResult",
  ...DISTRIBUTION_NAMES]);

export function isDistributionValue(value) {
  const finite = n => typeof n === "string" && n.length <= 192 &&
    /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(n) && Number.isFinite(Number(n));
  return Array.isArray(value) ? value.length > 0 && value.length <= 999 && value.every(finite) : finite(value);
}

export function worksheetSymbol(token) {
  return /^[A-Zrθ]$/u.test(token) || scalarNames.has(token);
}

// Keep the decimal string intact. Decimal34 extends well below the
// binary64 range. A strict bound must never turn into a stored zero.
export function extendedProbability(row) {
  return row.studentTail ?? row.normalTail ?? row.binomialTail ?? row.discreteTail;
}

export function probabilityText(tail) {
  const value = tail.decimal ?? tail.upperBound;
  return (tail.upperBound ? "< " : "") + value.replace("e", " × 10^");
}

export function distributionResults(args, result) {
  const query = args.query ?? args.queries[0];
  const rows = result.probabilities ?? [result];
  const family = args.family.kind;
  const column = read => {
    const values = rows.map(read);
    if (!values.every(Number.isFinite)) return null;
    return args.query ? String(values[0]) : values.map(String);
  };
  if (query.kind === "invNormCenter")
    return { x1InvN: column(row => row.low), x2InvN: column(row => row.high) };
  if (query.kind === "inverse" || query.kind === "inverseSurvival")
    return family === "normal"
      ? { x1InvN: column(row => row.value), x2InvN: null }
      : { xInv: column(row => row.value) };
  const ps = rows.map(row => {
    const tail = extendedProbability(row);
    if (tail?.upperBound) return null;
    return tail?.decimal ?? (Number.isFinite(row.value) ? String(row.value) : null);
  });
  const fields = { p: ps.every(isDistributionValue) ? (args.query ? ps[0] : ps) : null };
  if (["cdf", "survival", "interval"].includes(query.kind)) {
    const bounds = family === "normal" ? ["zLow", "zUp"] : family === "studentT" ? ["tLow", "tUp"] : [];
    for (const key of bounds) fields[key] = column(row => row.bounds?.[key]);
  }
  return fields;
}

// Bind complete identifiers only. Entering pi, exp(1) or the letter P must
// not capture a previous list of p values in the worksheet or its history.
// Consume exponents before identifiers so 2e3p and 2e-3p both reference p.
const resultToken = /(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?|([A-Za-z_][A-Za-z_0-9]*)(?:\s*\[\s*(\d+)\s*\])?/g;

export function referencedResults(source, variables) {
  const ids = new Set();
  for (const [, name] of source.matchAll(resultToken)) if (name) ids.add(name);
  return Object.fromEntries(Object.entries(variables).filter(([name]) =>
    ids.has(name) && !/^[A-Z]$/.test(name)));
}

export function distributionInput(source, bindings, t) {
  const trimmed = source.trim();
  if (DISTRIBUTION_NAMES.includes(trimmed) && Array.isArray(bindings[trimmed])) {
    const values = bindings[trimmed];
    if (!isDistributionValue(values)) throw Error(t("sci.distributionMissing", { name: trimmed }));
    return { values, display: "{" + values.join(", ") + "}" };
  }
  const expression = source.replace(resultToken, (token, name, index) => {
    if (!DISTRIBUTION_NAMES.includes(name)) return token;
    const data = bindings[name];
    if (!isDistributionValue(data)) throw Error(t("sci.distributionMissing", { name }));
    if (index === undefined && !Array.isArray(data)) return name;
    if (!Array.isArray(data) || index === undefined || !(Number(index) >= 1 && Number(index) <= data.length))
      throw Error(t("sci.distributionIndex", { name }));
    return "(" + data[Number(index) - 1] + ")";
  });
  return { expression };
}
