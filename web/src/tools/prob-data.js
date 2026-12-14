import { normalizeExpressionNumbers, splitLocalizedList, translateNumberDraft, formatLocaleScalarInput } from "../locale-number.js";

// The engine accepts integer weights or probabilities in units of 1/10000.
// Check the typed decimal before converting to binary64. Tiny extra digits
// and underflow must not make a malformed experiment look valid.
function mass(canonical) {
  const [mantissa, exponent] = canonical.split("e");
  const [whole, fraction = ""] = mantissa.split(".");
  const digits = (whole + fraction).replace(/^-?0*/, "");
  if (!digits) return 0;
  const significant = digits.replace(/0+$/, "");
  const zeros = digits.length - significant.length + 4 - fraction.length + Number(exponent || 0);
  if (mantissa.startsWith("-") || zeros < 0 || significant.length + zeros > 5) return -1;
  const units = Number(significant) * 10 ** zeros;
  return units <= 10000 ? units : -1;
}

export function trialInteger(text) {
  const value = normalizeExpressionNumbers(text).trim().replace("−", "-");
  const n = Number(value);
  return /^[+-]?\d+$/.test(value) && Number.isSafeInteger(n) ? n : null;
}

// A pair like "0,1" meant two integer outcomes in older saved experiments.
// Keep that narrow case. A semicolon always separates complete probabilities.
function binaryPair(text, count) {
  const match = count === 2 && /^([01])\s*,\s*([01])$/.exec(normalizeExpressionNumbers(text).trim());
  return match ? [match[1], match[2]] : null;
}
export function trialDraft(text, count, from, to) {
  if (from !== to) {
    const pair = binaryPair(text, count);
    if (pair) return { raw: pair.join("; "), locale: to };
    if (/[，、；؛،]/.test(text)) {
      const source = splitLocalizedList(text, from);
      if (source.ok && source.values.length === count) {
        const raw = source.values.map(n => formatLocaleScalarInput(n, to)).join("; ");
        const check = splitLocalizedList(raw, to);
        if (raw.length <= 4096 && check.ok && check.values.length === count &&
            check.values.every((n, i) => n === source.values[i])) return { raw, locale: to };
      }
    }
  }
  return translateNumberDraft(text, from, to, true);
}

export function trialSeries(raw, locale, count, probabilities) {
  if (!raw.trim()) return {};
  if (raw.length > 4096) return { error: "invalidSeries" };
  if (!probabilities) {
    const values = raw.trim().split(/[\s,，;；؛،、]+/).map(trialInteger);
    if (values.length !== count || values.some(n => n === null || n < 0 || n > 999) || !values.some(n => n))
      return { error: "invalidWeights" };
    return { values };
  }
  const pair = binaryPair(raw, count);
  const split = splitLocalizedList(raw, locale);
  const entries = pair || split.values;
  if ((!split.ok && !pair) || entries.length !== count) return { error: "invalidSeries" };
  const parts = entries.map(mass);
  if (parts.includes(-1)) return { error: "invalidSeries" };
  if (parts.reduce((sum, value) => sum + value, 0) !== 10000) return { error: "sum" };
  return { values: parts.map(n => n / 10000) };
}

const reasons = new Map([
  ["Select a range of 1 to 1000 integers.", "range"],
  ["Invalid experiment dimensions or trial count.", "dimensions"],
  ["Provide one probability for each outcome.", "invalidSeries"],
  ["Use probabilities with up to four decimal places.", "invalidSeries"],
  ["Outcome probabilities must sum to one.", "sum"],
  ["Probability bias requires replacement and a single weighting scheme.", "replace"],
  ["Provide a weight from 0 to 999 for each outcome.", "invalidWeights"],
  ["There are too few available outcomes for these draws.", "inventory"],
]);

export function trialIssue(error) {
  return reasons.get(error?.message) || "dimensions";
}
