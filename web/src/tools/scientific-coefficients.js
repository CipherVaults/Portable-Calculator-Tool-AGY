/* A numeric cell accepts one real coefficient. Keep the original input
 * for History. Only send validated numeric nodes and constants to Rust. */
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
    // A grouped multiple of π, for example 1,234,567π, occupies one cell.
    try {
      parseCoefficient(clean, locale);
      return [clean];
    } catch { /* Try the comma-separated row below. */ }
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

// Preserve the key's wrapper when changing locale. The only localized
// operand here is the radicand, multiplier or mantissa, never the exponent.
function scalarParts(raw) {
  const text = raw.trim();
  const root = /^([+−-]?(?:sqrt|√)\()([^()]+)(\))$/i.exec(text) ??
    /^([+−-]?√)([^()]+)$/.exec(text);
  if (root) return { kind: "root", before: root[1], raw: root[2], after: root[3] ?? "" };
  const pi = /^([^()*×π÷/]*)([*×]?(?:π|pi))$/i.exec(text);
  if (pi && (!/^[*×]/.test(pi[2]) || !/^[+−-]?$/.test(pi[1].trim())))
    return { kind: "pi", before: "", raw: pi[1], after: pi[2] };
  const power = /^([^()*×ᴇ]+)((?:ᴇ|[*×]10\^)\(([^()]+)\)|[*×]10\^([^()]+))$/.exec(text);
  if (power) return { kind: "ten", before: "", raw: power[1], after: power[2], exponent: power[3] ?? power[4] };
  return null;
}

export function translateCoefficient(raw, from, to, max) {
  const part = scalarParts(raw);
  if (part) {
    if (part.kind === "pi" && /^[+−-]?$/.test(part.raw.trim())) return { raw, locale: to };
    const next = translateNumberDraft(part.raw, from, to);
    const value = part.before + next.raw + part.after;
    return next.locale === to && value.length <= max ? { raw: value, locale: to } : { raw, locale: from };
  }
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
  const literal = value => ({ kind: "number", value });
  const part = scalarParts(raw);
  if (part?.kind === "ten") return literal(number(part.raw.trim() + "e" + part.exponent.trim()));
  if (part?.kind === "pi") {
    const factor = part.raw.trim();
    const left = literal(number(/^[+−-]?$/.test(factor) ? factor + "1" : factor));
    return { kind: "binary", op: "*", left, right: { kind: "symbol", id: "π" } };
  }
  if (part?.kind === "root") {
    const value = number(part.raw);
    if (/^-/.test(value) && /[1-9]/.test(value.split("e")[0])) throw Error(t("sci.goalDomain"));
    const root = { kind: "root", radicand: literal(value) };
    return /^[-−]/.test(part.before) ? { kind: "unary", op: "-", operand: root } : root;
  }
  const pair = fractionParts(raw);
  if (!pair) return literal(number(raw));
  let top = number(pair.top);
  if (/^[-−]$/.test(pair.sign)) top = top.startsWith("-") ? top.slice(1) : "-" + top.replace(/^\+/, "");
  const bottom = number(pair.bottom);
  if (/^[+-]?(?:0+\.?0*|\.0+)(?:e[+-]?\d+)?$/i.test(bottom)) throw Error(t("calc.divide"));
  return { kind: "fraction", numerator: literal(top), denominator: literal(bottom) };
}

export async function resolveCoefficient(root) {
  if (root.kind === "number") return root.value;
  const reply = await engineCall("calc.scientific.document", {
    version: 1, requestedRepresentation: "decimal", root,
  });
  if (reply.ok !== "true") throw Error(reply.error?.message || t("error.invalidNumber"));
  return String(reply.result.value);
}
