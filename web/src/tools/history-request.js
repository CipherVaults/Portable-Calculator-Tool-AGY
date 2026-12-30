// The same heading and answer can describe different questions. Compare the
// saved choices and operands before deciding whether to skip a repeated save.
import { normalizeLocale } from "../i18n.js";
import { parseLocalizedNumber, splitLocalizedList } from "../locale-number.js";

const viewOnlyInputs = new Map([
  ["distribution", ["size"]],
  ["recursion", ["nSequence", "plotX", "plotY", "exportColumn", "list"]],
  ["sheet", ["range", "csvMode", "chartRange", "stale"]],
]);

// Saved JSON can come back with its object keys in a different order. Keep the
// order of array elements and exact decimal strings, including very long lists.
function orderedRequestJson(value) {
  return JSON.stringify(value, (key, item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return item;
    return Object.fromEntries(Object.keys(item).sort().map(name => [name, item[name]]));
  });
}

function savedRequest(entry) {
  const { capsule, fields, numberLocales, ...choices } = entry.inputs ?? {};
  const app = choices.workbench;
  const viewOnly = viewOnlyInputs.get(app) || [];
  const used = ([name]) => !viewOnly.includes(name) &&
    !(app === "distribution" && name === "lo" && fields?.query !== "interval");
  const number = ([name, raw]) => {
    const locale = normalizeLocale(numberLocales?.[name]);
    if (!locale || typeof raw !== "string") return [name, raw];
    // Use the parser that read this field. The same comma can separate list
    // members or group digits in a single number.
    const list = (app === "distribution" && name === "x") ||
      (app === "stat" && ["values", "x", "y"].includes(name)) ||
      ["breakpoints", "coefficients", "seeds", "seedsB", "seedsC"].includes(name);
    const value = list ? splitLocalizedList(raw, locale) : parseLocalizedNumber(raw, locale);
    return [name, value.ok ? (list ? value.values : value.canonical) : raw];
  };
  return orderedRequestJson([
    Object.fromEntries(Object.entries(choices).filter(used)),
    Object.fromEntries(Object.entries(fields ?? {}).filter(used).map(number)),
    // Solver bindings can be different even when the visible equation is identical.
    capsule?.bindingsSnapshot,
    // Business days depend on weekends and holidays. A moving countdown
    // can have a different clock reading on every press.
    entry.tool === "date" && entry.calculator !== "countdown"
      ? [entry.ref?.calendarSummary, entry.ref?.traceLines] : null,
  ]);
}

export function sameSavedRequest(first, second) {
  return first.tool === second.tool && first.calculator === second.calculator &&
    savedRequest(first) === savedRequest(second);
}
