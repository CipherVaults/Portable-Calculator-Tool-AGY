/* Exact values that belong to Ans and to scalar registers A to Z, r and θ.
 *
 * The engine alone decides whether an answer is exact. Its reply holds a rounded
 * `value` and, only when proven, an `exact` text such as 1/3, sqrt(2) or pi/6.
 * Keep the two together and send the text back unread, as `exact` beside
 * `bindings`. The engine checks it again and ignores a text that is damaged or
 * disagrees with the decimal. Nothing here derives a fraction from digits. */
const EXACT_NAME = /^(?:Ans|[A-Zrθ])$/u;
const EXACT_TEXT = /^[\x21-\x7e]{1,256}$/;

// The usable entries of a request, a worksheet row or a saved document.
export function exactClaims(saved) {
  if (saved === null || typeof saved !== "object" || Array.isArray(saved)) return {};
  return Object.fromEntries(Object.entries(saved).filter(([name, text]) =>
    EXACT_NAME.test(name) && typeof text === "string" && EXACT_TEXT.test(text)));
}

// These names carry a display preference only. A saved preference cannot
// add a proof or enter the engine request. Older documents omit it.
export function decimalNames(saved) {
  if (!Array.isArray(saved) || saved.length > 29) return [];
  return [...new Set(saved.filter(name => typeof name === "string" && EXACT_NAME.test(name)))];
}

// What a completed row leaves in Ans. A list, a matrix or another special
// result keeps the previous scalar answer, and so its exact value.
export function answerExact(row) {
  return (row.special ? exactClaims(row.exacts).Ans : row.exact) ?? null;
}

// The live values. Each text is tied to the decimal it came with, so a new
// decimal from anywhere else makes the old text unusable.
export function exactAnswers() {
  const known = new Map();
  const set = (name, value, text, decimal = false) => {
    known.delete(name);
    if (typeof value === "string" && exactClaims({ [name]: text })[name]) known.set(name, { value, text, decimal });
  };
  const current = (ans, symbols) => [...known]
    .filter(([name, { value }]) => value === (name === "Ans" ? ans : symbols.get(name)));
  return {
    set,
    drop(names) { for (const name of names) known.delete(name); },
    clear() { known.clear(); },
    load(saved, values, decimals) {
      const names = decimalNames(decimals);
      for (const [name, text] of Object.entries(exactClaims(saved))) set(name, values[name], text, names.includes(name));
    },
    claims(ans, symbols) {
      return Object.fromEntries(current(ans, symbols).map(([name, { text }]) => [name, text]));
    },
    decimals(ans, symbols) {
      return current(ans, symbols).filter(([, entry]) => entry.decimal).map(([name]) => name);
    },
  };
}
