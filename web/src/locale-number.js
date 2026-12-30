/* Portable Calculator Tool — Zero-Intl Table-Driven Locale Number Parser
 * Pure ES module (zero DOM, zero Intl, zero fetch) for browser & Node verification.
 * Handles dot-decimal and comma-decimal locales, Arabic-Indic digits + U+066B/U+066C,
 * Unicode minus (−), thin/NBSP grouping, scientific notation, and strict grouping checks.
 */

import { getCurrentLocale, getDigitsMode, getLocaleMeta, localizeDigits, normalizeLocale } from "./i18n.js";

const LOCALE_NUM_COMMA_DECIMAL = new Set(["de", "fr", "es", "it", "pt-BR", "ru", "tr"]);
const LOCALE_NUM_SPACE_GROUP_RE = /[\u00A0\u202F\u2009 ]/;
const LOCALE_NUM_VALID_GROUP_COMMA_RE = /^[1-9]\d{0,2}(?:,\d{3})+$/;
const LOCALE_NUM_VALID_GROUP_DOT_RE = /^[1-9]\d{0,2}(?:\.\d{3})+$/;
const LOCALE_NUM_VALID_GROUP_SPACE_RE = /^[1-9]\d{0,2}(?: \d{3})+$/;
const LOCALE_NUM_VALID_GROUP_ARABIC_RE = /^[1-9]\d{0,2}(?:\u066C\d{3})+$/;

function localeNumNormalizeDigits(text) {
  // Fold only full-width numeric characters. Broad compatibility folding
  // would also turn superscripts and circled numerals into ordinary digits.
  return String(text ?? "")
    .replace(/[０-９＋－．，Ｅｅ]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/[\u0660-\u0669]/g, (ch) => String(ch.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (ch) => String(ch.charCodeAt(0) - 0x06f0));
}

function localeNumError(code) {
  return {
    ok: false,
    empty: false,
    canonical: "",
    number: NaN,
    code,
    messageKey: code === "malformed_grouping" ? "error.malformedGrouping" : "error.invalidNumber",
  };
}

function localeNumOk(canonical) {
  return {
    ok: true,
    empty: false,
    canonical,
    number: Number(canonical),
    code: null,
    messageKey: null,
  };
}

function localeNumNormalizeSpaces(str) {
  return str.replace(/[\u00A0\u202F\u2009]/g, " ");
}

function localeNumFinalize(sign, intPart, fracPart, expPart) {
  if (!/^\d*$/.test(intPart) || (fracPart !== null && !/^\d*$/.test(fracPart))) {
    return localeNumError("invalid_number");
  }
  const hasDigits = intPart.length > 0 || (fracPart !== null && fracPart.length > 0);
  if (!hasDigits) return localeNumError("invalid_number");
  const normalizedInt = intPart.length > 0 ? intPart : "0";
  const outSign = sign === "-" ? "-" : "";
  const outFrac = fracPart !== null && fracPart.length > 0 ? "." + fracPart : "";
  return localeNumOk(outSign + normalizedInt + outFrac + expPart);
}

/**
 * Parses a single localized scalar number into strict canonical ASCII decimal text.
 * Rejects malformed grouping (e.g. "1,2,3", "1,5" in en, "1.2.3", "1 23") instead of
 * silently stripping separators.
 */
export function parseLocalizedNumber(raw, locale = getCurrentLocale()) {
  const trimmed = String(raw ?? "").trim();
  if (!trimmed) {
    return { ok: true, empty: true, canonical: "", number: null, code: null, messageKey: null };
  }

  let s = localeNumNormalizeDigits(trimmed).replace(/\u2212/g, "-");
  // Normalize space-like grouping characters inside the token to ASCII space
  s = localeNumNormalizeSpaces(s);

  // Extract optional leading sign
  let sign = "";
  if (s[0] === "+" || s[0] === "-") {
    sign = s[0];
    s = s.slice(1);
  }
  if (!s) return localeNumError("invalid_number");

  // Extract optional scientific exponent (must be ASCII/normalized digits without separators)
  let expPart = "";
  const expIdx = s.search(/[eE\u1D07]/);
  if (expIdx >= 0) {
    const rawExp = s.slice(expIdx + 1);
    if (!/^[+-]?\d+$/.test(rawExp)) {
      return localeNumError("invalid_number");
    }
    expPart = "e" + rawExp;
    s = s.slice(0, expIdx);
    if (!s) return localeNumError("invalid_number");
  }

  // Reject any unexpected characters early (digits, '.', ',', U+066B, U+066C, space only)
  if (/[^0-9.,\u066B\u066C ]/.test(s)) {
    return localeNumError("invalid_number");
  }

  // Explicit Arabic decimal (U+066B) or thousands separator (U+066C)
  const hasArDec = s.includes("\u066B");
  const hasArGrp = s.includes("\u066C");
  if (hasArDec || hasArGrp) {
    if (s.includes(".") || s.includes(",")) {
      return localeNumError("malformed_grouping");
    }
    const parts = s.split("\u066B");
    if (parts.length > 2) return localeNumError("malformed_grouping");
    let intPart = parts[0];
    const fracPart = parts.length === 2 ? parts[1] : null;
    if (fracPart !== null && (/[\u066C ]/.test(fracPart) || !/^\d*$/.test(fracPart))) {
      return localeNumError("malformed_grouping");
    }
    if (intPart.includes("\u066C") && intPart.includes(" ")) {
      return localeNumError("malformed_grouping");
    }
    if (intPart.includes("\u066C")) {
      if (!LOCALE_NUM_VALID_GROUP_ARABIC_RE.test(intPart)) {
        return localeNumError("malformed_grouping");
      }
      intPart = intPart.replaceAll("\u066C", "");
    } else if (intPart.includes(" ")) {
      if (!LOCALE_NUM_VALID_GROUP_SPACE_RE.test(intPart)) {
        return localeNumError("malformed_grouping");
      }
      intPart = intPart.replaceAll(" ", "");
    }
    return localeNumFinalize(sign, intPart, fracPart, expPart);
  }

  const normLocale = normalizeLocale(locale) || "en";
  const meta = getLocaleMeta(normLocale);
  const isCommaDecimal = LOCALE_NUM_COMMA_DECIMAL.has(normLocale);
  const dots = (s.match(/\./g) || []).length;
  const commas = (s.match(/,/g) || []).length;
  const hasSpace = LOCALE_NUM_SPACE_GROUP_RE.test(s);

  if (!isCommaDecimal) {
    // Dot-decimal locales: en, ar, zh-Hans, ja, ko, en-XA, ar-XB
    if (dots > 1) return localeNumError("malformed_grouping");
    const parts = s.split(".");
    let intPart = parts[0];
    const fracPart = parts.length === 2 ? parts[1] : null;

    if (fracPart !== null && /[, ]/.test(fracPart)) {
      return localeNumError("malformed_grouping");
    }
    if (intPart.includes(",") && intPart.includes(" ")) {
      return localeNumError("malformed_grouping");
    }
    if (intPart.includes(",")) {
      if (!LOCALE_NUM_VALID_GROUP_COMMA_RE.test(intPart)) {
        return localeNumError("malformed_grouping");
      }
      intPart = intPart.replaceAll(",", "");
    } else if (intPart.includes(" ")) {
      if (!LOCALE_NUM_VALID_GROUP_SPACE_RE.test(intPart)) {
        return localeNumError("malformed_grouping");
      }
      intPart = intPart.replaceAll(" ", "");
    }
    return localeNumFinalize(sign, intPart, fracPart, expPart);
  }

  // Comma-decimal locales: de, fr, es, it, pt-BR, ru, tr
  if (commas > 1) {
    // Multiple commas (e.g. "1,2,3" or "1,234,567") are invalid in comma-decimal locales
    return localeNumError("malformed_grouping");
  }

  if (commas === 1) {
    const [rawInt, fracPart] = s.split(",");
    if (/[. ]/.test(fracPart)) {
      return localeNumError("malformed_grouping");
    }
    let intPart = rawInt;
    if (intPart.includes(".") && intPart.includes(" ")) {
      return localeNumError("malformed_grouping");
    }
    if (intPart.includes(".")) {
      if (!LOCALE_NUM_VALID_GROUP_DOT_RE.test(intPart)) {
        return localeNumError("malformed_grouping");
      }
      intPart = intPart.replaceAll(".", "");
    } else if (intPart.includes(" ")) {
      if (!LOCALE_NUM_VALID_GROUP_SPACE_RE.test(intPart)) {
        return localeNumError("malformed_grouping");
      }
      intPart = intPart.replaceAll(" ", "");
    }
    return localeNumFinalize(sign, intPart, fracPart, expPart);
  }

  // Comma-decimal locale with NO commas present
  if (dots > 1) {
    if (meta.group === "." && !hasSpace && !expPart && LOCALE_NUM_VALID_GROUP_DOT_RE.test(s)) {
      return localeNumFinalize(sign, s.replaceAll(".", ""), null, expPart);
    }
    return localeNumError("malformed_grouping");
  }

  if (dots === 1) {
    // Round-trip locale grouped integer like "1.234" in de/es/it/pt-BR/tr when unambiguous
    if (meta.group === "." && !hasSpace && !expPart && LOCALE_NUM_VALID_GROUP_DOT_RE.test(s)) {
      return localeNumFinalize(sign, s.replaceAll(".", ""), null, expPart);
    }
    // Otherwise accept unambiguous canonical ASCII decimal (e.g. "0.5", "1.5", "1.234e-5", or fr/ru "1.234")
    const [rawInt, fracPart] = s.split(".");
    if (fracPart.includes(" ")) {
      return localeNumError("malformed_grouping");
    }
    let intPart = rawInt;
    if (intPart.includes(" ")) {
      if (!LOCALE_NUM_VALID_GROUP_SPACE_RE.test(intPart)) {
        return localeNumError("malformed_grouping");
      }
      intPart = intPart.replaceAll(" ", "");
    }
    return localeNumFinalize(sign, intPart, fracPart, expPart);
  }

  // No dots and no commas
  let intPart = s;
  if (intPart.includes(" ")) {
    if (!LOCALE_NUM_VALID_GROUP_SPACE_RE.test(intPart)) {
      return localeNumError("malformed_grouping");
    }
    intPart = intPart.replaceAll(" ", "");
  }
  return localeNumFinalize(sign, intPart, null, expPart);
}

// Check the written decimal before Number can round a fractional count
// to a neighboring integer. Accept 2.0 and 20e-1 as well as 2.
export function boundedDecimalInteger(input, min, max) {
  const text = String(input ?? "").trim().replace("−", "-");
  if (/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(text)) {
    const [mantissa, exponent = "0"] = text.split(/[eE]/);
    const fraction = mantissa.split(".")[1] ?? "";
    const digits = mantissa.replace(/^[+-]/, "").replace(".", "");
    const significant = digits.replace(/0+$/, "");
    if (!significant || digits.length - significant.length + Number(exponent) >= fraction.length) {
      const value = Number(text);
      if (Number.isSafeInteger(value) && min <= value && value <= max) return value;
    }
  }
  return null;
}

/**
 * Convenience wrapper for JS binary64 scalar fields: validates locale syntax AND finite IEEE-754 range.
 */
export function parseLocalizedFiniteNumber(raw, locale = getCurrentLocale()) {
  const parsed = parseLocalizedNumber(raw, locale);
  if (!parsed.ok || parsed.empty) return parsed;
  if (!Number.isFinite(parsed.number)) {
    return localeNumError("invalid_number");
  }
  return parsed;
}

/**
 * Fold only the full-width forms of formula characters, one UTF-16 unit at a time.
 * Keep selection offsets, superscripts, fractions, circled numbers and prose intact.
 * Converts Arabic-Indic & Extended Arabic-Indic digits to ASCII and Arabic decimal U+066B to '.',
 * while preserving commas strictly as function argument separators (e.g. log(10, 2), Seq(k,k,1,5,1)).
 */
export function normalizeExpressionNumbers(raw) {
  return localeNumNormalizeDigits(raw)
    .replace(/[Ａ-Ｚａ-ｚ＿（）［］｛｝＊／＾！％＜＝＞]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    // Use the same minus in pasted numbers, editor tokens and list inputs.
    // U+2212 occupies one UTF-16 position, as does the keyboard hyphen.
    .replaceAll("−", "-")
    .replaceAll("\u066B", ".");
}

/**
 * Splits a delimited list of localized numbers cleanly without confusing decimal commas
 * for list delimiters in comma-decimal locales (de, fr, es, it, pt-BR, ru, tr).
 */
export function splitLocalizedList(raw, locale = getCurrentLocale()) {
  return readLocalizedList(raw, locale);
}

function readLocalizedList(raw, locale, observe) {
  const rawList = String(raw ?? "")
    .replace(/^\s*[{｛]|[}｝]\s*$/g, "")
    .trim();
  // Preserve a valid grouped number from an IME. Otherwise treat the
  // full-width comma like the ASCII comma in the chosen locale. Explicit
  // list separators still allow grouping and decimal punctuation per item.
  if (rawList.includes("，") && !rawList.includes(",")) {
    const single = parseLocalizedNumber(rawList, locale);
    if (single.ok && !single.empty)
      return { ok: true, values: [single.canonical], code: null, messageKey: null };
  }
  const cleaned = rawList.replaceAll("，", ",").replace(/[、；؛]/g, ";");
  if (!cleaned) return { ok: true, values: [], code: null, messageKey: null };

  const normLocale = normalizeLocale(locale) || "en";
  const isCommaDecimal = LOCALE_NUM_COMMA_DECIMAL.has(normLocale);
  let tokens;
  if (/[;\n\r\t\u060C]/.test(cleaned)) {
    tokens = cleaned.split(/[;\n\r\t\u060C]+/);
  } else if (isCommaDecimal) {
    // In comma-decimal locales, split on whitespace (preserving decimal commas like "1,5 2,5").
    // If there is no whitespace and multiple comma-separated ASCII integers/dot-decimals exist (e.g. "1,2,3"),
    // split on ',' ONLY when every token looks like a dot-decimal or integer and there are >= 2 commas
    // or whitespace follows commas (", ").
    if (/\s/.test(cleaned)) {
      tokens = cleaned.split(/,\s+|\s+/);
    } else if (/,\s*/.test(cleaned)) {
      const candidate = parseLocalizedNumber(cleaned, normLocale);
      if (candidate.ok && !candidate.empty) {
        return { ok: true, values: [candidate.canonical], code: null, messageKey: null };
      }
      tokens = cleaned.split(",");
    } else {
      tokens = [cleaned];
    }
  } else {
    tokens = cleaned.split(/[\s,]+/);
  }

  const values = [];
  for (const rawToken of tokens) {
    const token = rawToken.trim();
    if (!token) continue;
    const parsed = parseLocalizedNumber(token, normLocale);
    if (!parsed.ok || parsed.empty) {
      return { ok: false, values: [], code: parsed.code || "invalid_number", messageKey: parsed.messageKey || "error.invalidNumber" };
    }
    values.push(parsed.canonical);
    observe?.(token, parsed.canonical, values.length);
  }
  return { ok: true, values, code: null, messageKey: null };
}

// Explain a single dot that the existing parser treats as a thousands
// separator. A comma, exponent or second group removes the ambiguity.
// Reuse the list grammar so item numbers agree with the engine request.
export function ambiguousGrouping(raw, locale = getCurrentLocale(), list = false) {
  if (getLocaleMeta(locale).group !== "." || !/[.．]/.test(raw)) return [];
  const examples = [];
  const observe = (token, integer, index) => {
    const source = localeNumNormalizeDigits(token).replace("−", "-");
    if (!/^[+-]?[1-9]\d{0,2}\.\d{3}$/.test(source) || integer !== source.replace(".", "").replace("+", "")) return;
    examples.push({ source, integer, decimal: source.replace(".", ","), index });
  };
  if (list) {
    if (!readLocalizedList(raw, locale, observe).ok) return [];
  } else {
    const parsed = parseLocalizedNumber(raw, locale);
    if (parsed.ok) observe(String(raw).trim(), parsed.canonical, 1);
  }
  return examples;
}

/**
 * Formats a canonical ASCII scalar value for restoration into a localized text input (no grouping).
 */
export function formatLocaleScalarInput(canonical, locale = getCurrentLocale()) {
  const raw = String(canonical ?? "").trim();
  if (!raw) return "";
  const normLocale = normalizeLocale(locale) || "en";
  const meta = getLocaleMeta(normLocale);
  const decSep = normLocale === "ar" && getDigitsMode() === "arabic-indic" ? "\u066B" : meta.decimal;
  const localized = decSep === "." ? raw : raw.replace(".", decSep);
  return localizeDigits(localized);
}

// A dot between one to three integer digits and three decimal digits can
// group thousands in another locale. For ordinary clipboard text a trailing
// zero removes that ambiguity without rounding the engine's decimal.
export function unambiguousDecimalText(text) {
  return /^[+-]?[1-9]\d{0,2}\.\d{3}$/.test(text) ? text + "0" : text;
}

// Preserve the meaning of an unfinished form across language changes. In
// German "1,5" is one value. In an English or Japanese list it is two.
// Keep the original grammar for invalid drafts until the user edits them.
export function translateNumberDraft(raw, from, to, list = false, maxLength = 4096, separator = "; ") {
  if (!raw.trim() || !from || from === to) return { raw, locale: to };
  const read = (text, locale) => {
    if (list) {
      const split = splitLocalizedList(text, locale);
      return split.ok && split.values.length ? split.values : null;
    }
    const value = parseLocalizedNumber(text, locale);
    return value.ok && !value.empty ? [value.canonical] : null;
  };
  // Complete only the exponent for validation. Remove the test digit
  // before displaying the input, so a pending sign stays editable.
  if (/[eEＥｅᴇ][+＋\-－−]?$/.test(raw)) {
    const next = translateNumberDraft(raw + "0", from, to, list, maxLength + 1, separator);
    if (next.locale === to && next.raw.endsWith("0"))
      return { raw: next.raw.slice(0, -1), locale: to };
  }
  const values = read(raw, from);
  const matches = text => {
    const check = read(text, to);
    return check && check.length === values.length && check.every((v, i) => v === values[i]);
  };
  const decimal = getLocaleMeta(from).decimal;
  const destination = getLocaleMeta(to).decimal;
  if (decimal !== destination) {
    // The next keystroke matters. "1." must keep its decimal point, and
    // "1.2" must not turn into a grouped integer when the user types 34.
    const normal = localeNumNormalizeDigits(raw).replaceAll("−", "-");
    if (normal.includes(decimal)) {
      const next = normal.replaceAll(decimal, destination);
      const marker = !list && /^[+-]?[.,]$/.test(normal.trim());
      if (next.length <= maxLength && (marker || (values && matches(next))))
        return { raw: next, locale: to };
    }
  }
  if (values) {
    if (matches(raw)) return { raw, locale: to };
    const translated = values.map(value => formatLocaleScalarInput(value, to)).join(separator);
    if (translated.length <= maxLength && matches(translated)) return { raw: translated, locale: to };
  }
  return { raw, locale: from };
}
