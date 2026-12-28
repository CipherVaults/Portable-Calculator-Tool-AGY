import { t } from "../i18n.js";

/* Rnd and RndFix(x) keep the digits that the Display setting shows, so a result
 * worked out from them matches the numbers on the screen. FIX keeps decimal
 * places. SCI keeps significant digits. NORM and ENG show every digit in PCT,
 * and there Rnd keeps ten significant digits. The engine does the rounding.
 * This module only says to what. */
// RND in capitals is what the letter keys R, N and D type, never this command.
const loneRnd = /(?<![A-Za-z_])[Rr]nd(?!\w|\s*\()/;
const usesDisplay = /(?<![A-Za-z_])Rnd(?:Fix)?\b/i;

export function displayRounding(numberFormat, policy) {
  if (numberFormat === "FIX") return { mode: "fix", digits: policy.fixDigits };
  if (numberFormat === "SCI") return { mode: "sci", digits: policy.sciDigits };
  return { mode: "norm" };
}

// The part of a request that names the setting. Other formulas send nothing.
export function roundingFor(source, rounding) {
  return rounding && usesDisplay.test(source) ? { rounding } : {};
}

// A later row keeps the rounding it was worked out with, like its angle unit.
// Rows from before this field had none, and keep the ten digits they used.
export function savedRounding(row) {
  const { mode, digits } = row.rounding ?? {};
  const whole = Number.isInteger(digits);
  if (mode === "fix" && whole && digits >= 0 && digits <= 9) return { mode, digits };
  if (mode === "sci" && whole && digits >= 1 && digits <= 10) return { mode, digits };
  return mode === "norm" ? { mode } : null;
}

// Rnd alone rounds the last answer. CATALOG inserts Rnd( and RndFix(□,□), so
// an empty bracket means the same, and an empty second box means no places.
export function tidyRounding(source) {
  const alone = /^\s*[Rr]nd\s*(?:\(\s*\)?\s*)?((?:→|->)\s*[A-Z]\s*)?$/.exec(source);
  if (alone) return "Rnd" + (alone[1] ?? "");
  let text = source;
  for (let at = text.lastIndexOf("□"); at > 0; at = text.lastIndexOf("□", at - 1)) {
    const comma = /,\s*$/.exec(text.slice(0, at));
    if (!comma || !/^\s*\)/.test(text.slice(at + 1))) continue;
    let depth = 0, i = comma.index - 1;
    for (; i >= 0 && !(depth === 0 && /[(,]/.test(text[i])); i--)
      depth += text[i] === ")" ? 1 : text[i] === "(" ? -1 : 0;
    if (text[i] === "(" && /(?<![A-Za-z_])RndFix\s*$/i.test(text.slice(0, i)))
      text = text.slice(0, comma.index) + text.slice(at + 1);
  }
  return text.includes("□") ? source : text;
}

// Ans holds only a number. After a list or a table it is still the number from
// before, and rounding that one would answer for a result nobody sees.
export function roundLastAnswer(source, ansIsLast) {
  const text = tidyRounding(source);
  if (!loneRnd.test(text)) return source;
  if (!ansIsLast) throw Error(t("sci.invalid"));
  return text.replace(new RegExp(loneRnd, "g"), "Rnd(Ans)");
}
