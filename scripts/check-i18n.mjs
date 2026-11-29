#!/usr/bin/env node
// Validates web/i18n/en.json schema, placeholder syntax, and every key referenced
// by web/index.html and web/src/**/*.js.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, extname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const CATALOG_PATH = join(ROOT, "web", "i18n", "en.json");
const HTML_PATH = join(ROOT, "web", "index.html");
const SRC_DIR = join(ROOT, "web", "src");

const errors = [];

let catalog;
try {
  catalog = JSON.parse(readFileSync(CATALOG_PATH, "utf8"));
} catch (err) {
  console.error(`check-i18n FAIL: invalid JSON in web/i18n/en.json: ${err.message}`);
  process.exit(1);
}

if (!catalog || typeof catalog !== "object" || Array.isArray(catalog)) {
  console.error("check-i18n FAIL: web/i18n/en.json root must be a JSON object");
  process.exit(1);
}

const keyPlaceholders = new Map();
for (const [key, val] of Object.entries(catalog)) {
  if (!/^[a-z0-9]+(?:\.[a-zA-Z0-9]+)+$/.test(key)) {
    errors.push(`en.json: invalid key format "${key}"`);
  }
  if (typeof val !== "string" || val.trim().length === 0) {
    errors.push(`en.json: key "${key}" must have a non-empty string value`);
    continue;
  }
  // Check balanced {{placeholder}} tokens
  const stripped = val.replace(/\{\{[a-zA-Z0-9_]+\}\}/g, "");
  if (stripped.includes("{{") || stripped.includes("}}")) {
    errors.push(`en.json: malformed placeholder syntax in "${key}": ${val}`);
  }
  const names = [...val.matchAll(/\{\{([a-zA-Z0-9_]+)\}\}/g)].map((m) => m[1]);
  keyPlaceholders.set(key, new Set(names));
}

// Collect all referenced keys in HTML
const referenced = new Set();
const html = readFileSync(HTML_PATH, "utf8");
for (const m of html.matchAll(/data-i18n(?:-placeholder)?="([^"]+)"/g)) {
  const key = m[1];
  referenced.add(key);
  if (!Object.prototype.hasOwnProperty.call(catalog, key)) {
    errors.push(`web/index.html: missing i18n key "${key}"`);
  }
}

// Collect all t("...") calls and nav key literals in web/src/**/*.js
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
  const text = readFileSync(file, "utf8");
  for (const m of text.matchAll(/\bt\(\s*["']([^"']+)["'](?:\s*,\s*\{([^}]*)\})?\s*\)/g)) {
    const key = m[1];
    referenced.add(key);
    if (!Object.prototype.hasOwnProperty.call(catalog, key)) {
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
  for (const m of text.matchAll(/\bkey:\s*["'](nav\.[a-zA-Z0-9]+)["']/g)) {
    const key = m[1];
    referenced.add(key);
    if (!Object.prototype.hasOwnProperty.call(catalog, key)) {
      errors.push(`${rel}: missing nav i18n key "${key}"`);
    }
  }
}

if (errors.length > 0) {
  for (const e of errors) console.error(`check-i18n FAIL: ${e}`);
  process.exit(1);
}

console.log(
  `check-i18n OK: ${Object.keys(catalog).length} keys in web/i18n/en.json, ${referenced.size} referenced keys and placeholders verified.`
);
