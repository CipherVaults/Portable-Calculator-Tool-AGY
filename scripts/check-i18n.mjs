#!/usr/bin/env node
// Validates all 12 built-in locale catalogs in web/i18n/*.json:
// 1. 100% non-plural key parity across all 12 locales
// 2. 100% {{placeholder}} parity across all 12 locales
// 3. Complete CLDR cardinal plural forms per locale (ar=6 forms, ru=4 forms, fr/en/de/es/it/pt-BR/tr=2 forms, zh-Hans/ja/ko=1 form)
// 4. Non-empty native translations and zero English leftovers in key UI labels across all 11 non-English locales
// 5. All referenced keys in web/index.html and web/src/**/*.js verified against en.json
// 6. Static zero-fetch web/src/i18n-catalogs.js synced with all 12 JSON catalogs, 0 fetch(), 0 Intl dependency
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, extname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const I18N_DIR = join(ROOT, "web", "i18n");
const HTML_PATH = join(ROOT, "web", "index.html");
const SRC_DIR = join(ROOT, "web", "src");

const BUILTIN_LOCALES = [
  "en",
  "ar",
  "es",
  "fr",
  "de",
  "pt-BR",
  "it",
  "ru",
  "tr",
  "zh-Hans",
  "ja",
  "ko",
];

const REQUIRED_CLDR_FORMS = {
  en: ["one", "other"],
  ar: ["zero", "one", "two", "few", "many", "other"],
  es: ["one", "other"],
  fr: ["one", "other"],
  de: ["one", "other"],
  "pt-BR": ["one", "other"],
  it: ["one", "other"],
  ru: ["one", "few", "many", "other"],
  tr: ["one", "other"],
  "zh-Hans": ["other"],
  ja: ["other"],
  ko: ["other"],
};

const PLURAL_GROUPS = ["plural.workingDays", "plural.entries", "plural.days", "plural.slots"];

// Core UI labels that MUST be translated into native language (never left verbatim English)
const MUST_TRANSLATE_KEYS = [
  "app.title",
  "action.settings",
  "action.calculate",
  "action.clear",
  "action.copy",
  "label.history",
  "date.countdown.title",
  "modal.settings.appearance",
  "modal.settings.language",
  "specimen.title",
  "sci.tableRange",
  "date.countdown.showDetails",
  "graph.plotType",
  "a11y.skipToMain",
  "palette.title",
  "palette.placeholder",
  "modal.settings.textSize",
  "modal.settings.contrast",
  "units.cat.length",
];

const errors = [];
const catalogs = {};

for (const loc of BUILTIN_LOCALES) {
  const path = join(I18N_DIR, `${loc}.json`);
  if (!existsSync(path)) {
    errors.push(`Missing locale catalog: web/i18n/${loc}.json`);
    continue;
  }
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      errors.push(`${loc}.json: root must be a JSON object`);
      continue;
    }
    catalogs[loc] = parsed;
  } catch (err) {
    errors.push(`${loc}.json: invalid JSON (${err.message})`);
  }
}

if (!catalogs.en) {
  for (const e of errors) console.error(`check-i18n FAIL: ${e}`);
  process.exit(1);
}

function getPlaceholders(val) {
  return new Set([...val.matchAll(/\{\{([a-zA-Z0-9_]+)\}\}/g)].map((m) => m[1]));
}

function isPluralKey(key) {
  return key.startsWith("plural.");
}

// Validate en.json baseline schema
const enNonPluralKeys = [];
const keyPlaceholders = new Map();
for (const [key, val] of Object.entries(catalogs.en)) {
  if (!/^[a-z0-9]+(?:\.[a-zA-Z0-9]+)+$/.test(key)) {
    errors.push(`en.json: invalid key format "${key}"`);
  }
  if (typeof val !== "string" || val.trim().length === 0) {
    errors.push(`en.json: key "${key}" must have a non-empty string value`);
    continue;
  }
  const stripped = val.replace(/\{\{[a-zA-Z0-9_]+\}\}/g, "");
  if (stripped.includes("{{") || stripped.includes("}}")) {
    errors.push(`en.json: malformed placeholder syntax in "${key}": ${val}`);
  }
  keyPlaceholders.set(key, getPlaceholders(val));
  if (!isPluralKey(key)) {
    enNonPluralKeys.push(key);
  }
}

// Validate parity, placeholders, CLDR plurals, and native translations across all 12 locales
for (const loc of BUILTIN_LOCALES) {
  const cat = catalogs[loc];
  if (!cat) continue;

  // Check every non-empty string & balanced placeholders
  for (const [key, val] of Object.entries(cat)) {
    if (typeof val !== "string" || val.trim().length === 0) {
      errors.push(`${loc}.json: key "${key}" must be a non-empty string`);
      continue;
    }
    const stripped = val.replace(/\{\{[a-zA-Z0-9_]+\}\}/g, "");
    if (stripped.includes("{{") || stripped.includes("}}")) {
      errors.push(`${loc}.json: malformed placeholder syntax in "${key}": ${val}`);
    }
  }

  // 100% non-plural key parity + placeholder parity
  const locNonPluralSet = new Set(Object.keys(cat).filter((k) => !isPluralKey(k)));
  for (const key of enNonPluralKeys) {
    if (!locNonPluralSet.has(key)) {
      errors.push(`${loc}.json: missing key "${key}"`);
      continue;
    }
    const expected = keyPlaceholders.get(key) || new Set();
    const actual = getPlaceholders(cat[key]);
    for (const v of expected) {
      if (!actual.has(v)) {
        errors.push(`${loc}.json: key "${key}" missing placeholder "{{${v}}}"`);
      }
    }
    for (const v of actual) {
      if (!expected.has(v)) {
        errors.push(`${loc}.json: key "${key}" has unexpected placeholder "{{${v}}}"`);
      }
    }
  }
  for (const key of locNonPluralSet) {
    if (!Object.prototype.hasOwnProperty.call(catalogs.en, key)) {
      errors.push(`${loc}.json: extra key "${key}" not present in en.json`);
    }
  }

  // CLDR plural completeness per locale
  const requiredForms = REQUIRED_CLDR_FORMS[loc];
  for (const group of PLURAL_GROUPS) {
    for (const form of requiredForms) {
      const k = `${group}.${form}`;
      if (!Object.prototype.hasOwnProperty.call(cat, k)) {
        errors.push(`${loc}.json: missing required CLDR plural key "${k}"`);
      } else if (form !== "zero" && !cat[k].includes("{{count}}")) {
        errors.push(`${loc}.json: CLDR plural key "${k}" must contain "{{count}}"`);
      }
    }
  }

  // Zero raw English leftovers in core UI labels for non-English locales
  if (loc !== "en") {
    for (const key of MUST_TRANSLATE_KEYS) {
      if (cat[key] && cat[key].trim().toLowerCase() === catalogs.en[key].trim().toLowerCase()) {
        errors.push(`${loc}.json: untranslated English leftover in "${key}" ("${cat[key]}")`);
      }
    }
  }
}

// Collect all referenced keys in HTML
const referenced = new Set();
const html = readFileSync(HTML_PATH, "utf8");
for (const m of html.matchAll(/data-i18n(?:-placeholder|-aria-label|-title)?="([^"]+)"/g)) {
  const key = m[1];
  referenced.add(key);
  if (!Object.prototype.hasOwnProperty.call(catalogs.en, key)) {
    errors.push(`web/index.html: missing i18n key "${key}"`);
  }
}

// Collect all t("...") and tp("...") calls and nav key literals in web/src/**/*.js
function walkJs(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) walkJs(full, out);
    else if (extname(full) === ".js") out.push(full);
  }
  return out;
}

for (const file of walkJs(SRC_DIR)) {
  const rel = relative(ROOT, file).replace(/\\/g, "/");
  if (rel.endsWith("web/src/i18n-catalogs.js")) continue;
  const text = readFileSync(file, "utf8");
  // Include text bound to live LCD controls as well as direct translations.
  for (const m of text.matchAll(/\b(?:t|translated)\(\s*["']([^"']+)["'](?:\s*,\s*\{([^}]*)\})?\s*\)/g)) {
    const key = m[1];
    referenced.add(key);
    if (!Object.prototype.hasOwnProperty.call(catalogs.en, key)) {
      errors.push(`${rel}: missing i18n key "${key}"`);
      continue;
    }
    const expectedVars = keyPlaceholders.get(key) || new Set();
    const passedVars = new Set(
      (m[2] || "")
        .split(",")
        .map((part) => part.trim().split(":")[0].trim())
        .filter(Boolean)
    );
    for (const reqVar of expectedVars) {
      if (!passedVars.has(reqVar)) {
        errors.push(`${rel}: t("${key}") missing required placeholder "{{${reqVar}}}"`);
      }
    }
  }
  for (const m of text.matchAll(/\btp\(\s*["']([^"']+)["']/g)) {
    const group = m[1];
    if (!PLURAL_GROUPS.includes(group)) {
      errors.push(`${rel}: tp("${group}") references unknown plural group`);
    }
  }
  for (const m of text.matchAll(/\bkey:\s*["'](nav\.[a-zA-Z0-9]+)["']/g)) {
    const key = m[1];
    referenced.add(key);
    if (!Object.prototype.hasOwnProperty.call(catalogs.en, key)) {
      errors.push(`${rel}: missing nav i18n key "${key}"`);
    }
  }
}

// Verify static zero-fetch ES module web/src/i18n-catalogs.js is in sync with all 12 web/i18n/*.json
const staticModPath = join(SRC_DIR, "i18n-catalogs.js");
if (!existsSync(staticModPath)) {
  errors.push("web/src/i18n-catalogs.js missing — run `node scripts/build-web.mjs` to generate it");
} else {
  const { I18N_CATALOGS } = await import(pathToFileURL(staticModPath).href);
  for (const loc of BUILTIN_LOCALES) {
    if (JSON.stringify(I18N_CATALOGS[loc]) !== JSON.stringify(catalogs[loc])) {
      errors.push(`web/src/i18n-catalogs.js [${loc}] is out of sync with web/i18n/${loc}.json — run \`node scripts/build-web.mjs\``);
    }
  }
}

const i18nLoaderSrc = readFileSync(join(SRC_DIR, "i18n.js"), "utf8")
  .replace(/\/\*[\s\S]*?\*\//g, "")
  .replace(/(^|[^:\\])\/\/[^\n]*/g, "$1");
if (/\bfetch\s*\(/.test(i18nLoaderSrc)) {
  errors.push("web/src/i18n.js must NOT call fetch() — Desktop CSP enforces connect-src 'none'");
}
if (/\bIntl\./.test(i18nLoaderSrc)) {
  errors.push("web/src/i18n.js must NOT depend on Intl — use built-in table-driven CLDR rules");
}

if (errors.length > 0) {
  for (const e of errors.slice(0, 60)) console.error(`check-i18n FAIL: ${e}`);
  if (errors.length > 60) console.error(`... and ${errors.length - 60} more errors`);
  process.exit(1);
}

console.log(
  `check-i18n OK: all 12 locales verified (${enNonPluralKeys.length} shared keys + ${PLURAL_GROUPS.length} CLDR plural groups, 100% key/placeholder/CLDR parity, 0 raw English leftovers, ${referenced.size} DOM/JS keys checked, static zero-fetch web/src/i18n-catalogs.js synced, 0 fetch(), 0 Intl).`
);
