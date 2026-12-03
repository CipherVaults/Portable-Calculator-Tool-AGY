/* Portable Calculator Tool — Zero-Fetch Static Table-Driven i18n, CLDR Plurals & Numeral Engine
 * - All 12 built-in locales statically bundled in ./i18n-catalogs.js (ZERO runtime fetch() -> Desktop connect-src 'none' proof!)
 * - Table-driven CLDR pluralizer (zero Intl dependency):
 *     en/es/de/pt-BR/it/tr (one/other), fr (0..1=one/other), ru (one/few/many/other),
 *     ar (zero/one/two/few/many/other), zh-Hans/ja/ko (other)
 * - Table-driven locale number separators + Western (0-9) vs Arabic-Indic (٠-٩) display numeral mapping
 * - Deterministic QA pseudo-locales: en-XA (accented + ~35% expanded LTR) & ar-XB (mirrored RTL pseudo-locale)
 */

import { I18N_CATALOGS } from "./i18n-catalogs.js";

const LS_LANG_KEY = "pcalc:v1:lang";
const LS_DIGITS_KEY = "pcalc:v1:digits";

export const LOCALE_META = Object.freeze([
  { code: "en", nativeName: "English", dir: "ltr", decimal: ".", group: "," },
  { code: "ar", nativeName: "العربية", dir: "rtl", decimal: ".", group: "," },
  { code: "es", nativeName: "Español", dir: "ltr", decimal: ",", group: "." },
  { code: "fr", nativeName: "Français", dir: "ltr", decimal: ",", group: "\u00A0" },
  { code: "de", nativeName: "Deutsch", dir: "ltr", decimal: ",", group: "." },
  { code: "pt-BR", nativeName: "Português (Brasil)", dir: "ltr", decimal: ",", group: "." },
  { code: "it", nativeName: "Italiano", dir: "ltr", decimal: ",", group: "." },
  { code: "ru", nativeName: "Русский", dir: "ltr", decimal: ",", group: "\u00A0" },
  { code: "tr", nativeName: "Türkçe", dir: "ltr", decimal: ",", group: "." },
  { code: "zh-Hans", nativeName: "简体中文", dir: "ltr", decimal: ".", group: "," },
  { code: "ja", nativeName: "日本語", dir: "ltr", decimal: ".", group: "," },
  { code: "ko", nativeName: "한국어", dir: "ltr", decimal: ".", group: "," },
]);

export const PSEUDO_LOCALES = Object.freeze([
  { code: "en-XA", nativeName: "[Pseudo LTR · en-XA]", dir: "ltr", decimal: ".", group: "," },
  { code: "ar-XB", nativeName: "[Pseudo RTL · ar-XB]", dir: "rtl", decimal: ".", group: "," },
]);

const LOCALE_BY_LOWER = new Map(
  [...LOCALE_META, ...PSEUDO_LOCALES].map((m) => [m.code.toLowerCase(), m])
);

const ARABIC_INDIC_DIGITS = ["٠", "١", "٢", "٣", "٤", "٥", "٦", "٧", "٨", "٩"];

const XA_CHAR_MAP = Object.freeze({
  a: "å", b: "ƀ", c: "ç", d: "ð", e: "é", f: "ƒ", g: "ĝ", h: "ĥ", i: "î", j: "ĵ",
  k: "ķ", l: "ļ", m: "ɱ", n: "ñ", o: "ö", p: "þ", q: "ʠ", r: "ř", s: "š", t: "ŧ",
  u: "û", v: "ṽ", w: "ŵ", x: "ẋ", y: "ý", z: "ž",
  A: "Å", B: "Ɓ", C: "Ç", D: "Ð", E: "É", F: "Ƒ", G: "Ĝ", H: "Ĥ", I: "Î", J: "Ĵ",
  K: "Ķ", L: "Ļ", M: "Ɱ", N: "Ñ", O: "Ö", P: "Þ", Q: "Ɋ", R: "Ř", S: "Š", T: "Ŧ",
  U: "Û", V: "Ṽ", W: "Ŵ", X: "Ẋ", Y: "Ý", Z: "Ž",
});

let currentLocale = "en";
let currentDigitsMode = "latin";
let activeCatalog = { ...I18N_CATALOGS.en };
const localeListeners = new Set();

export function normalizeLocale(raw) {
  if (!raw || typeof raw !== "string") return null;
  const hit = LOCALE_BY_LOWER.get(raw.trim().toLowerCase());
  return hit ? hit.code : null;
}

export function getLocaleMeta(code = currentLocale) {
  const norm = normalizeLocale(code) || "en";
  return LOCALE_BY_LOWER.get(norm.toLowerCase()) || LOCALE_META[0];
}

export function getCurrentLocale() {
  return currentLocale;
}

// Preserve the engine's original detail for diagnostics without a translated presentation.
export function calcErrorMessage(error) {
  const message = error?.message || "";
  if (currentLocale === "en" && message) return message;
  if (message === "Cannot compute remainder modulo zero.") return t("calc.modZero");
  if (error?.code === "divide_by_zero") return t("calc.divide");
  if (message === "Square root is undefined for negative numbers.") return t("calc.sqrt");
  if (message === "Result overflows the supported range (1e9999).") return t("calc.over");
  if (message === "Result underflows the supported range (1e-9999).") return t("calc.under");
  const width = /^Value exceeds (.+) range\.$/.exec(message);
  if (width) return t("prog.outsideWidth", { width: localizeWordWidth(width[1]) });
  if (message === "Signed integer division overflow.") return t("prog.intOverflow");
  const overflow = /^Signed (.+) division overflow \(INT_MIN ÷ −1\)\.$/.exec(message);
  if (overflow) return t("prog.intOverflow") + " · " + localizeWordWidth(overflow[1]) + " · INT_MIN ÷ −1";
  return message || error?.code || t("calc.error");
}

export function localizeWordWidth(text) {
  return text.replace(/\((\d+)-bit\)/g, (_, n) => "(" + t("prog.bitCount", { n }) + ")");
}

export function getDigitsMode() {
  return currentDigitsMode;
}

export function isRtlLocale(code = currentLocale) {
  return getLocaleMeta(code).dir === "rtl";
}

export function onLocaleChange(fn) {
  if (typeof fn !== "function") return () => {};
  localeListeners.add(fn);
  return () => localeListeners.delete(fn);
}

/**
 * Deterministic pseudo-localization preserving {{placeholder}} tokens intact.
 * - en-XA: accented Latin + ~35% width expansion padding
 * - ar-XB: RTL pseudo-locale with mirrored bracket markers (zero raw bidi control chars)
 */
export function pseudoLocalizeString(str, mode) {
  const parts = String(str).split(/(\{\{[a-zA-Z0-9_]+\}\})/g);
  let transformed = "";
  let letterCount = 0;
  for (const part of parts) {
    if (part.startsWith("{{") && part.endsWith("}}")) {
      transformed += part;
      continue;
    }
    let seg = "";
    for (const ch of part) {
      if (XA_CHAR_MAP[ch]) {
        seg += XA_CHAR_MAP[ch];
        letterCount += 1;
      } else {
        seg += ch;
      }
    }
    transformed += seg;
  }
  if (mode === "ar-XB") {
    return "«" + transformed + "»";
  }
  const padLen = Math.min(10, Math.max(1, Math.round(letterCount * 0.25)));
  return "[" + transformed + " " + "~".repeat(padLen) + "]";
}

function buildCatalogForLocale(locale) {
  const en = I18N_CATALOGS.en;
  if (locale === "en-XA" || locale === "ar-XB") {
    const out = {};
    for (const [k, v] of Object.entries(en)) {
      out[k] = pseudoLocalizeString(v, locale);
    }
    return out;
  }
  const base = I18N_CATALOGS[locale];
  if (!base) return { ...en };
  return { ...en, ...base };
}

/**
 * Table-driven CLDR cardinal plural category selector (zero Intl dependency).
 */
export function selectPluralCategory(count, locale = currentLocale) {
  const n = Math.abs(Number(count));
  const isInt = Number.isInteger(n);
  const loc = normalizeLocale(locale) || "en";

  if (loc === "zh-Hans" || loc === "ja" || loc === "ko") {
    return "other";
  }
  if (loc === "ar") {
    if (n === 0) return "zero";
    if (n === 1) return "one";
    if (n === 2) return "two";
    if (isInt) {
      const mod100 = n % 100;
      if (mod100 >= 3 && mod100 <= 10) return "few";
      if (mod100 >= 11 && mod100 <= 99) return "many";
    }
    return "other";
  }
  if (loc === "ru") {
    if (!isInt) return "other";
    const mod10 = n % 10;
    const mod100 = n % 100;
    if (mod10 === 1 && mod100 !== 11) return "one";
    if (mod10 >= 2 && mod10 <= 4 && !(mod100 >= 12 && mod100 <= 14)) return "few";
    if (mod10 === 0 || (mod10 >= 5 && mod10 <= 9) || (mod100 >= 11 && mod100 <= 14)) return "many";
    return "other";
  }
  if (loc === "fr") {
    const i = Math.floor(n);
    return i === 0 || i === 1 ? "one" : "other";
  }
  // en, es, de, pt-BR, it, tr, en-XA, ar-XB
  return n === 1 ? "one" : "other";
}

export function toArabicIndicDigits(text) {
  return String(text).replace(/[0-9]/g, (d) => ARABIC_INDIC_DIGITS[d.charCodeAt(0) - 48]);
}

export function normalizeAsciiDigits(text) {
  return String(text).replace(/[٠-٩]/g, (ch) => String(ch.charCodeAt(0) - 0x0660));
}

/**
 * Display-layer numeral localization: converts ASCII 0-9 to Arabic-Indic ٠-٩ ONLY when
 * Arabic locale is active and digits mode is "arabic-indic". Engine inputs/JSON stay ASCII.
 */
export function localizeDigits(text) {
  const s = String(text ?? "");
  if (currentLocale === "ar" && currentDigitsMode === "arabic-indic") {
    return toArabicIndicDigits(s);
  }
  return s;
}

/**
 * Table-driven locale number formatter (zero Intl dependency).
 */
export function formatLocaleNumber(value, { grouping = true } = {}) {
  const raw = String(value ?? "");
  const m = raw.match(/^([+-]?)(\d+)(?:\.(\d+))?(?:([eE][+-]?\d+))?$/);
  if (!m) return localizeDigits(raw);
  const meta = getLocaleMeta(currentLocale);
  const sign = m[1] || "";
  let intPart = m[2];
  const fracPart = m[3];
  const expPart = m[4] || "";
  if (grouping && intPart.length > 3) {
    const sep = currentLocale === "ar" && currentDigitsMode === "arabic-indic" ? "٬" : meta.group;
    intPart = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, sep);
  }
  const decSep = currentLocale === "ar" && currentDigitsMode === "arabic-indic" ? "٫" : meta.decimal;
  const out = sign + intPart + (fracPart !== undefined ? decSep + fracPart : "") + expPart;
  return localizeDigits(out);
}

export function setDigitsMode(mode, { persistLocal = true } = {}) {
  const next = mode === "arabic-indic" || mode === "arabic" ? "arabic-indic" : "latin";
  const changed = next !== currentDigitsMode;
  currentDigitsMode = next;
  if (typeof document !== "undefined") {
    document.documentElement.dataset.digits = currentDigitsMode;
  }
  if (persistLocal) {
    try {
      window.localStorage.setItem(LS_DIGITS_KEY, currentDigitsMode);
    } catch {
      // ignore storage errors
    }
  }
  if (changed) {
    for (const fn of localeListeners) {
      try {
        fn({ locale: currentLocale, dir: getLocaleMeta(currentLocale).dir, digits: currentDigitsMode });
      } catch {
        // isolate subscriber errors
      }
    }
  }
  return currentDigitsMode;
}

export function setLocale(locale, { persistLocal = true } = {}) {
  const norm = normalizeLocale(locale) || "en";
  const changed = norm !== currentLocale;
  currentLocale = norm;
  activeCatalog = buildCatalogForLocale(norm);
  const meta = getLocaleMeta(norm);

  if (typeof document !== "undefined") {
    document.documentElement.lang = norm;
    document.documentElement.dir = meta.dir;
    document.documentElement.dataset.digits = currentDigitsMode;
  }

  if (persistLocal) {
    try {
      window.localStorage.setItem(LS_LANG_KEY, norm);
    } catch {
      // ignore storage errors
    }
  }

  if (changed) {
    for (const fn of localeListeners) {
      try {
        fn({ locale: currentLocale, dir: meta.dir, digits: currentDigitsMode });
      } catch {
        // isolate subscriber errors
      }
    }
  }
  return activeCatalog;
}

export async function loadI18n(initialLocale = null, initialDigits = null, { persistLocal = false } = {}) {
  let lang = normalizeLocale(initialLocale);
  if (!lang && typeof document !== "undefined") {
    lang = normalizeLocale(document.documentElement.lang);
  }
  if (!lang) {
    try {
      lang = normalizeLocale(window.localStorage.getItem(LS_LANG_KEY));
    } catch {
      lang = null;
    }
  }
  let digits = initialDigits === "arabic-indic" || initialDigits === "latin" ? initialDigits : null;
  if (!digits) {
    try {
      const saved = window.localStorage.getItem(LS_DIGITS_KEY);
      if (saved === "arabic-indic" || saved === "latin") digits = saved;
    } catch {
      digits = null;
    }
  }
  currentDigitsMode = digits || "latin";
  return setLocale(lang || "en", { persistLocal });
}

export function t(key, vars = null) {
  let out = Object.prototype.hasOwnProperty.call(activeCatalog, key) ? activeCatalog[key] : key;
  if (vars) {
    for (const [name, value] of Object.entries(vars)) {
      const rendered = typeof value === "number" ? localizeDigits(String(value)) : String(value);
      out = out.split("{{" + name + "}}").join(rendered);
    }
  }
  return out;
}

/**
 * CLDR plural translation lookup: resolves `baseKey.<category>` with fallback to `baseKey.other`.
 */
export function tp(baseKey, count, extraVars = null) {
  const cat = selectPluralCategory(count, currentLocale);
  const fullKey = baseKey + "." + cat;
  const fallbackKey = baseKey + ".other";
  const key = Object.prototype.hasOwnProperty.call(activeCatalog, fullKey) ? fullKey : fallbackKey;
  return t(key, { count, ...(extraVars || {}) });
}

export function applyI18nToDom(root = document) {
  const nodes = root.querySelectorAll("[data-i18n]");
  for (const node of nodes) {
    const key = node.getAttribute("data-i18n");
    if (key && Object.prototype.hasOwnProperty.call(activeCatalog, key)) {
      node.textContent = t(key);
    }
  }
  const placeholders = root.querySelectorAll("[data-i18n-placeholder]");
  for (const node of placeholders) {
    const key = node.getAttribute("data-i18n-placeholder");
    if (key && Object.prototype.hasOwnProperty.call(activeCatalog, key)) {
      node.setAttribute("placeholder", t(key));
    }
  }
  const ariaLabels = root.querySelectorAll("[data-i18n-aria-label]");
  for (const node of ariaLabels) {
    const key = node.getAttribute("data-i18n-aria-label");
    if (key && Object.prototype.hasOwnProperty.call(activeCatalog, key)) {
      node.setAttribute("aria-label", t(key));
    }
  }
}

export function formatLocalTimeHHMM(tsMs) {
  const d = new Date(tsMs);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return localizeDigits(hh + ":" + mm);
}
