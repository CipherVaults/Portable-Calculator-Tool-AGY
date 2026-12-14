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

export function trialSupport(req) {
  if (req.kind === "integer") return [req.min, req.max];
  if (req.kind === "coin") return [0, req.draws];
  if (req.kind === "dice") return [req.draws, req.draws * req.sides];
  return [1, req.sides];
}

// Only a complete sample of up to 999 rows can be sent to a calculator list.
// Keep frequencies, next seed and inventory for longer experiments. No
// duplicate history of all individual draws is needed for the animation.
export function appendTrials(previous, batch) {
  const count = (previous?.count || 0) + batch.trials.length;
  const frequencies = { ...previous?.frequencies };
  for (const [k, n] of Object.entries(batch.frequencies)) frequencies[k] = (frequencies[k] || 0) + n;
  const columns = {};
  if (count <= 999) {
    for (const [key, values] of Object.entries(batch.columns)) {
      const earlier = previous ? previous.columns[key] : [];
      // Sum is omitted if any earlier or current draw would overflow.
      if (!earlier && key === "sum") continue;
      if (!Array.isArray(earlier)) return null;
      const offset = key === "cumulativeHeads" ? earlier.at(-1) || 0 : 0;
      columns[key] = earlier.concat(values.map(n => n + offset));
    }
  }
  return { count, frequencies, columns, nextSeed: batch.nextSeed, remainingPool: batch.remainingPool,
    rngAlgorithm: batch.rngAlgorithm };
}

// A short run needs just the original request, total length and a check
// against the last engine seed. A long run fits in at most eight small
// blocks of integer counts. Reopening never starts an unbounded replay.
export function trialRecord(signature, data, support) {
  const { count, nextSeed, rngAlgorithm } = data;
  const record = { run: JSON.stringify({ version: 1, signature, count, nextSeed, rngAlgorithm }) };
  if (count > 999) {
    const [lo, hi] = support;
    for (let i = 0; i <= hi - lo; i += 128) {
      const n = Math.min(128, hi - lo + 1 - i);
      record["runs" + (i / 128)] = JSON.stringify(
        Array.from({ length: n }, (_, j) => data.frequencies[lo + i + j] || 0));
    }
  }
  return record;
}

export async function reopenTrials(record, call) {
  let header, req;
  try {
    header = JSON.parse(record.run);
    req = JSON.parse(header.signature);
  } catch { return null; }
  const { version, signature, count, nextSeed, rngAlgorithm } = header;
  if (version !== 1 || !Number.isSafeInteger(count) || count < 1 ||
      !Number.isInteger(nextSeed) || nextSeed < 0 || nextSeed > 4294967295 ||
      !req || typeof req !== "object" || Array.isArray(req) ||
      !Number.isInteger(req.draws) || !Number.isSafeInteger(count * req.draws) ||
      typeof req.replacement !== "boolean" || Object.hasOwn(req, "trials") || Object.hasOwn(req, "pool"))
    return null;
  // Let the engine validate every request, including bounds, weights and
  // allowed draw counts. One draw also establishes the initial inventory.
  const reply = await call("calc.probSim", { ...req, trials: count <= 999 ? count : 1 });
  if (reply.ok !== "true" || rngAlgorithm !== reply.result.rngAlgorithm) return null;
  const batch = reply.result;
  if (count <= 999) {
    if (batch.nextSeed !== nextSeed) return null;
    return { req, signature, data: appendTrials(null, batch) };
  }
  const [lo, hi] = trialSupport(req);
  if (!Number.isInteger(lo) || !Number.isInteger(hi) || hi < lo || hi - lo >= 1000) return null;
  const frequencies = {};
  let total = 0;
  for (let i = 0; i <= hi - lo; i += 128) {
    let counts;
    try { counts = JSON.parse(record["runs" + (i / 128)]); }
    catch { return null; }
    if (!Array.isArray(counts) || counts.length !== Math.min(128, hi - lo + 1 - i)) return null;
    for (const [j, n] of counts.entries()) {
      if (!Number.isSafeInteger(n) || n < 0) return null;
      if (n) frequencies[lo + i + j] = n;
      total += n;
    }
  }
  if (total !== count * (req.kind === "integer" ? req.draws : 1)) return null;
  if (Object.entries(batch.frequencies).some(([k, n]) => !(frequencies[k] >= n))) return null;
  const remainingPool = batch.remainingPool.map((n, i) =>
    n + (batch.frequencies[lo + i] || 0) - (frequencies[lo + i] || 0));
  if (remainingPool.some(n => n < 0)) return null;
  return { req, signature, data: { count, nextSeed, rngAlgorithm, frequencies, remainingPool, columns: {} } };
}
