/* How Calculate shows a complex answer.
 *
 * The answer itself is always stored as a+bi, with its exact text beside it, so Ans,
 * letters, History and older versions read one form. r∠θ is only a view of it. The
 * engine works that view out for the angle unit in use, so it can never be stale. */
import { engineCall } from "../engine.js";

const CONVERSION = /\s*▶\s*(r\s*∠\s*θ|a\s*\+\s*b\s*i)\s*(?=$|(?:→|->)\s*[A-Z]\s*$)/u;
export const COMPLEX_CONVERSIONS = ["▶r∠θ", "▶a+bi"];

export const isComplexAnswer = text => typeof text === "string" && text.endsWith("i");

// Does this formula hold a complex number, once the letters are replaced by their values?
export const hasComplexInput = source => /∠|(?:^|[^a-zA-Z_])i(?![a-zA-Z_])/u.test(source);

// z▶r∠θ and z▶a+bi choose the form of one answer, whatever the Complex Mode is.
export function takeConversion(source) {
  const match = CONVERSION.exec(source);
  if (!match) return { formula: source, form: null };
  return {
    formula: source.slice(0, match.index) + source.slice(match.index + match[0].length),
    form: match[1].startsWith("r") ? "polar" : "rect",
  };
}

// A real answer is a real number in every mode. Only ▶r∠θ gives it an angle.
export function answerForm(source, mode, canonical) {
  return takeConversion(source).form ?? (mode === "polar" && isComplexAnswer(canonical) ? "polar" : "rect");
}

// The values that a formula can refer to. The engine decides which names it holds.
export function usedBindings(source, bindings) {
  const words = source.match(/[A-Za-z_]+/g) ?? [];
  return Object.fromEntries(Object.entries(bindings).filter(([name, value]) =>
    typeof value === "string" && words.some(word => word.startsWith(name))));
}

// "1.5 × 10^6" is a product. In front of i or ∠ it has to stay one number.
const factor = text => text.includes("×") ? "(" + text + ")" : text;

// Format both parts of a+bi like any other decimal.
export function rectangularText(canonical, decimal) {
  const match = /^([+-]?[\d.]+(?:[eE][+-]?\d+)?)??([+-]?)((?:[\d.]+(?:[eE][+-]?\d+)?)?)i$/.exec(canonical);
  if (!match) return canonical;
  const [, re, sign, im] = match;
  const unit = decimal(im || "1");
  return (re ? decimal(re) + (sign || "+") : sign.replace("+", "")) + (im || unit !== "1" ? factor(unit) : "") + "i";
}
export function polarText({ r, theta }, decimal) {
  return factor(decimal(r)) + "∠" + factor(decimal(theta));
}

// Polar views by answer and angle unit. `null` means that there is none, as for zero.
export function polarViews() {
  const known = new Map(), waiting = new Map();
  const key = (value, exact, unit) => JSON.stringify([value, exact ?? null, unit]);
  async function load(value, exact, unit) {
    const id = key(value, exact, unit);
    if (known.has(id)) return known.get(id);
    if (!waiting.has(id)) waiting.set(id, engineCall("calc.complex.eval", {
      expression: "Ans", ans: value, exact: exact ? { Ans: exact } : {}, angleUnit: unit,
    }).then(reply => {
      const view = reply.ok === "true" ? reply.result.polar ?? null : null;
      known.set(id, view);
      if (known.size > 64) known.delete(known.keys().next().value);
      return view;
    }).catch(() => null).finally(() => waiting.delete(id)));
    return waiting.get(id);
  }
  return { load, peek: (value, exact, unit) => known.get(key(value, exact, unit)) };
}
