/* A saved row can show a fixed title such as "A x = b" and an answer that many
 * requests share. Decide whether two rows asked the same thing from everything
 * they saved as input. When in doubt they differ: one row too many costs little,
 * a dropped one cannot be brought back. */
import { splitLocalizedList } from "../locale-number.js";

// These choices change what is shown or exported next, never the saved answer.
const viewOnlyInputs = {
  distribution: ["size", "angleUnit"],
  recursion: ["nSequence", "plotX", "plotY", "exportColumn", "list"],
  sheet: ["range", "csvMode", "chartRange", "stale"],
};

// The store may return the same object with its keys in another order.
const orderedJson = value => JSON.stringify(value, (key, item) =>
  item && typeof item === "object" && !Array.isArray(item)
    ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : 1))) : item);

function savedRequest(entry) {
  const { capsule, fields, numberLocales, ...choices } = entry?.inputs ?? {};
  const viewOnly = viewOnlyInputs[choices.workbench] ?? [];
  const shared = ([name]) => !viewOnly.includes(name) &&
    // This limit is hidden, and unused, outside an interval.
    !(choices.workbench === "distribution" && name === "lo" && fields.query !== "interval");
  const numbers = ([name, raw]) => {
    // The same numbers may be typed with other digits or decimal marks.
    const locale = numberLocales?.[name];
    const list = locale && splitLocalizedList(raw, locale);
    return [name, list?.ok ? list.values : raw];
  };
  return orderedJson([
    Object.fromEntries(Object.entries(choices).filter(shared)),
    Object.fromEntries(Object.entries(fields ?? {}).filter(shared).map(numbers)),
    // The values that letters had in the formula.
    capsule?.bindingsSnapshot,
    // Date keeps its weekend and holidays with the working.
    entry?.tool === "date" && entry.calculator !== "countdown" ? entry.ref : null,
  ]);
}

export function sameSavedRequest(first, second) {
  return savedRequest(first) === savedRequest(second);
}
