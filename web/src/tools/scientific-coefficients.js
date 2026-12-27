/* A coefficient is a localized decimal or one ratio of localized decimals.
 * Keep the user's text for History and editing. Divide only in Decimal34. */
import { engineCall } from "../engine.js";
import { t } from "../i18n.js";
import { parseLocalizedNumber, translateNumberDraft } from "../locale-number.js";


// Keep the same semicolon / decimal-comma convention as the list editor.
// Reject holes rather than silently changing the powers of the polynomial.
export function coefficientListParts(text, locale) {
  const clean = text.trim().replace(/^\s*[{｛]|[}｝]\s*$/g, "").trim()
    .replace(/[、；؛]/g, ";").replaceAll("，", ",");
  if (!clean || /(?:^|;)\s*(?:;|$)/.test(clean)) return null;
  let terms;
  if (clean.includes(";")) terms = clean.split(";");
  else if (clean.includes(",") && !parseLocalizedNumber(clean, locale).ok) {
    if (/,\s*,|^,|,$/.test(clean)) return null;
    terms = clean.split(",");
  } else terms = clean.split(/\s+/);
  return terms.length <= 5 ? terms.map(term => term.trim()) : null;
}

function fractionParts(raw) {
  const text = raw.trim();
  const box = /^([+−-]?)\(\(([^()÷/]+)\)\/\(([^()÷/]+)\)\)$/.exec(text);
  if (box) return { sign: box[1], top: box[2], bottom: box[3], template: true };
  const flat = /^([^()÷/]+)[÷/]([^()÷/]+)$/.exec(text);
  return flat ? { sign: "", top: flat[1], bottom: flat[2], template: false } : null;
}

export function translateCoefficient(raw, from, to, max) {
  const pair = fractionParts(raw);
  if (!pair) return null;
  const a = translateNumberDraft(pair.top, from, to);
  const b = translateNumberDraft(pair.bottom, from, to);
  const value = pair.template ? pair.sign + "((" + a.raw + ")/(" + b.raw + "))" : a.raw + "/" + b.raw;
  if (a.locale !== to || b.locale !== to || value.length > max) return { raw, locale: from };
  return { raw: value, locale: to };
}

export function parseCoefficient(raw, locale) {
  const number = text => {
    const value = parseLocalizedNumber(text.trim(), locale);
    if (!value.ok || value.empty) throw Error(t(value.messageKey || "error.invalidNumber"));
    return value.canonical;
  };
  const pair = fractionParts(raw);
  if (!pair) return { value: number(raw) };
  let top = number(pair.top);
  if (/^[-−]$/.test(pair.sign)) top = top.startsWith("-") ? top.slice(1) : "-" + top.replace(/^\+/, "");
  const bottom = number(pair.bottom);
  if (/^[+-]?(?:0+\.?0*|\.0+)(?:e[+-]?\d+)?$/i.test(bottom)) throw Error(t("calc.divide"));
  return { top, bottom };
}

export async function evaluateGridRatio(parsed) {
  if (parsed.value !== undefined) return parsed.value;
  const reply = await engineCall("calc.scientific.document", {
    version: 1, requestedRepresentation: "decimal",
    root: { kind: "fraction", numerator: { kind: "number", value: parsed.top },
      denominator: { kind: "number", value: parsed.bottom } },
  });
  if (reply.ok !== "true") throw Error(reply.error?.message || t("error.invalidNumber"));
  return String(reply.result.value);
}
