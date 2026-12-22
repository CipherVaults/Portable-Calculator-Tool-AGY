#!/usr/bin/env node
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { languageMenu, chapterOrder, keys, values } from "../Documentation/manual-source/examples.mjs";

import { renderBook } from "./manual-chapters.mjs";
import { sharedDecks } from "./manual-figures.mjs";

const root = new URL("../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8").replaceAll("\r\n", "\n");
const json = (path) => JSON.parse(read(path));
const esc = (text) => String(text).replace(/[&<>"']/g, c => (
  { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
));
const math = (text) => '<bdi dir="ltr">' + esc(text) + '</bdi>';
const key = (text) => '<kbd dir="ltr">' + esc(text) + '</kbd>';
const hash = (text) => createHash("sha256").update(text).digest("base64");
// Use the About list verbatim in each language. Model names are proper names.
const aboutPage = read("web/index.html");
const credits = aboutPage.match(/<ul id="aboutAiCredits"[^>]*>([\s\S]*?)<\/ul>/);
assert(credits, "About credits are missing");
const models = [...credits[1].matchAll(/<li [^>]*>([^<]+)<\/li>/g)].map(match => match[1].trim());
assert(models.length && new Set(models).size === models.length, "Expected distinct AI credits");
const developmentModels = models.join(" · ");
assert(read("README.md").includes(developmentModels), "README and About credits disagree");
// Proper names and role identifiers come from About. The manual translates
// the role using the same catalog, then isolates each name in RTL text.
const tools = aboutPage.match(/<details id="aboutTools">([\s\S]*?)<\/details>/);
assert(tools, "About tool credits are missing");
const toolCredits = [...tools[1].matchAll(
  /<dt data-i18n="(modal\.about\.tools\.\w+)">([^<]+)<\/dt>\s*<dd><bdi dir="ltr" lang="en">([^<]+)<\/bdi><\/dd>/g
)].map(([, key, label, name]) => ({ key, label, name }));
assert(toolCredits.length && toolCredits.length === (tools[1].match(/<dt\b/g) || []).length, "Incomplete tool credits");
assert.equal(new Set(toolCredits.map(t => t.key)).size, toolCredits.length, "Duplicate tool role");
const readme = read("README.md");
const english = json("web/i18n/en.json");
for (const { key, label, name } of toolCredits) {
  assert.equal(label, esc(english[key]), "English tool role differs from About");
  assert(readme.includes("| " + label + " | " + name + " |"), "README and About disagree on " + name);
}
const placeholders = (t) => [...t.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort();

function validateLocale(locale, source, reference) {
  assert.deepEqual(Object.keys(source), ["ui", ...chapterOrder], locale + " chapter coverage");
  for (const [id, block] of Object.entries(source)) {
    assert.deepEqual(Object.keys(block).sort(), Object.keys(reference[id]).sort(), locale + " / " + id);
    for (const [field, text] of Object.entries(block)) {
      const where = [locale, id, field].join("/");
      assert.equal(typeof text, "string", where);
      assert(text.trim() && !/[<>]/.test(text), where + ": empty text or markup");
      assert.deepEqual(placeholders(text), placeholders(reference[id][field]), where + ": placeholders");
      if (locale !== "en" && text.length > 18) assert.notEqual(text, reference[id][field], where + ": untranslated");
    }
  }
}

// A literal calculation inside a sentence needs its own direction, like a
// named example. A pair of backticks delimits plain, escaped math only.
function prose(text, labels = {}) {
  const parts = text.split("`");
  assert(parts.length % 2 === 1, "Unclosed expression " + text);
  return parts.map((part, index) => {
    if (index % 2 === 0) return prosePart(part, labels);
    assert(part.trim() && !/[{}]/.test(part), "Invalid literal expression " + part);
    return math(part);
  }).join("");
}

function prosePart(text, labels) {
  return esc(text).replace(/\{(\w+)\}/g, (_, id) => {
    if (labels[id]?.math) return math(labels[id].math);
    if (Object.hasOwn(labels, id)) return '<strong>' + esc(labels[id]) + '</strong>';
    if (Object.hasOwn(keys, id)) return key(keys[id]);
    assert(Object.hasOwn(values, id), "unknown manual token " + id);
    return math(values[id]);
  });
}

function table(caption, headings, rows, { formulaPairs = false } = {}) {
  // A narrow screen can stack each pair. Keep the native table roles
  // explicit there for readers whose layout engine drops them on reflow.
  const role = name => formulaPairs ? ' role="' + name + '"' : "";
  const attrs = formulaPairs ? ' class="reader-formula-pairs" role="table"' : "";
  assert(rows.every(row => row.length === headings.length), caption + ": invalid row width");
  return '<div class="reader-table-wrap"><table' + attrs + '><caption>' + esc(caption) +
    '</caption><thead' + role("rowgroup") + '><tr' + role("row") + '>' +
    headings.map(h => '<th scope="col"' + role("columnheader") + '>' + esc(h) + '</th>').join("") +
    '</tr></thead><tbody' + role("rowgroup") + '>' +
    rows.map(([first, ...cells]) => '<tr' + role("row") + '><th scope="row"' + role("rowheader") + '>' + first + '</th>' +
      cells.map(c => '<td' + role("cell") + '>' + c + '</td>').join("") + '</tr>').join("") + '</tbody></table></div>';
}

function parabola(ui, app) {
  // x ∈ [-3,3], y ∈ [-5,5]. The quadratic Bézier represents the parabola exactly.
  return '<div class="reader-graph"><figure><figcaption>' + esc(app("lcd.graph")) +
    '</figcaption><svg viewBox="0 0 360 170" role="img" aria-label="' + esc("y₁ = x² − 4, (−2, 0), (0, −4), (2, 0)") +
    '"><path class="grid" d="M60 0v170m60 -170v170m120 -170v170m60 -170v170M0 17h360M0 51h360M0 119h360M0 153h360"/>' +
    '<path class="axes" d="M0 85h360M180 0v170"/><path class="curve" d="M0 0 Q180 306 360 0"/>' +
    '<g class="points"><circle cx="60" cy="85" r="3"/><circle cx="180" cy="153" r="3"/><circle cx="300" cy="85" r="3"/></g></svg></figure>' +
    table(app("sci.table"), ["x", "y₁"], [-2,-1,0,1,2].map(x => [math(x), math(x*x-4)])) + '</div>';
}

function localePane(lang, source, catalog) {
  const u = source.ui;
  const app = id => {
    if (id.startsWith("=")) return id.slice(1);
    assert.equal(typeof catalog[id], "string", lang + ": missing app label " + id);
    return catalog[id];
  };
  const worked = (rows, input = math) => table(u.example, [u.action, u.input, u.output], rows.map(
    ([label, a, b]) => [esc(app(label)), input(a), math(b)]
  ));
  const options = languageMenu.map(([id, , name]) => '<option lang="' + id + '" value="' + id + '"' +
    (id === lang ? ' selected' : '') + '>' + (id === 'pt-BR' ? 'Português (BR)' : name) + '</option>').join("");
  const { nav, articles, printContents } = renderBook({
    lang, app, source, esc, prose, math, key, table, worked, parabola, developmentModels, toolCredits,
  });
  const themes = ["terminal", "daylight", "retro", "system"].map(t => '<option value="' + t + '">' +
    esc(app("modal.settings.theme" + t[0].toUpperCase() + t.slice(1))) + '</option>').join("");
  return '<template data-reader-source="' + lang + '"><div class="reader-pane" lang="' + lang +
    '" dir="' + (lang === "ar" ? "rtl" : "ltr") + '"><header class="reader-header"><div class="reader-heading">' +
    '<div class="reader-brand"><img class="reader-mark" alt="" draggable="false">' +
    '<div><p class="reader-product">PCT <span>/</span> AGY-100 PRO</p><h1>' + esc(u.title) +
    '</h1></div></div><button data-return type="button" hidden aria-label="' + esc(u.back) +
    '" title="' + esc(u.back) + '">' + (lang === "ar" ? "↪" : "↩") + '</button><div class="reader-actions"><button data-contents aria-expanded="false" type="button" ' +
    'aria-controls="reader-index-' + lang + '" aria-label="' + esc(u.contents + " · " + u.search) +
    '" title="' + esc(u.search) + '"><svg viewBox="0 0 24 24" aria-hidden="true" fill="none" ' +
    'stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
    '<path d="M3 5h2m4 0h12M3 11h2m4 0h4m-10 6h2m4 0h2"/>' +
    '<circle cx="17" cy="15" r="3.5"/><path d="m19.5 17.5 3 3"/></svg><span>' + esc(u.contents) + '</span>' +
    '</button><select class="reader-lang-select" aria-label="' + esc(app("modal.settings.language")) + '">' +
    options + '</select><select data-theme-select aria-label="' + esc(app("modal.settings.theme")) + '">' + themes +
    '</select><button data-wide type="button" aria-pressed="false">' + esc(u.readWide) +
    '</button><a class="reader-about" href="#about-credits" data-chapter="about-credits">' +
    esc(u.aboutLink) + '</a></div></div></header>' +
    printContents + '<div class="reader-layout"><aside class="reader-rail"><nav id="reader-index-' + lang + '" aria-label="' +
    esc(u.contents) + '"><div class="reader-index-heading"><h2>' + esc(u.contents) +
    '</h2><button data-leave type="button" aria-label="' + esc(u.back) + '" title="' + esc(u.back) + '">' +
    (lang === "ar" ? "↪" : "↩") + ' PCT</button><button data-dismiss type="button" hidden>' + esc(app("window.close")) +
    '</button></div><input type="search" placeholder="' + esc(u.search) + '" aria-label="' + esc(u.search) +
    '"><button data-clear hidden type="button">' + esc(u.clear) + '</button><p role="status" class="reader-sr" data-count-label="' +
    esc(u.matches) + '"></p><p data-empty hidden>' + esc(u.empty) + '</p><div class="reader-nav-list">' + nav + '</div>' +
    '<button data-print type="button">' + esc(u.print) + '</button><p class="reader-edition">' +
    'PCT · v' + esc(json("src-tauri/tauri.conf.json").version) + '</p></nav></aside><main class="reader-articles">' +
    articles + '</main><aside class="reader-outline" aria-label="' + esc(u.onPage) +
    '"><h2>' + esc(u.onPage) + '</h2><div data-outline></div><div data-see-also></div>' +
    '<button type="button" data-find>' + esc(u.search) + ' <kbd>/</kbd></button></aside></div>' +
    '<dialog class="reader-index-dialog" aria-label="' + esc(u.contents) + '"></dialog>' +
    '<dialog class="reader-zoom" aria-label="' + esc(u.outputFigures) + '"><div class="reader-photo-header">' +
    '<b></b><button type="button" data-zoom data-enlarge="' + esc(u.enlarge) + '" data-fit="' + esc(u.fit) +
    '">' + esc(u.enlarge) + '</button><button type="button" data-close-photo>' + esc(app("window.close")) +
    '</button></div><div class="reader-photo" tabindex="0"></div></dialog></div></template>';
}

export function buildManual({ check = false } = {}) {
  const en = json("Documentation/manual-source/locales/en.json");
  const panes = languageMenu.map(([lang]) => {
    const source = json("Documentation/manual-source/locales/" + lang + ".json");
    validateLocale(lang, source, en);
    return localePane(lang, source, json("web/i18n/" + lang + ".json"));
  }).join("\n");
  // One offline set shared by all languages, including the embedded reader.
  const icon = name => "data:image/svg+xml;base64," +
    Buffer.from(read("assets/icon-" + name + ".svg")).toString("base64");
  const logos = { terminal: icon("obsidian"), daylight: icon("daylight"), retro: icon("retro") };
  const marks = Object.entries(logos).map(([theme, url]) => ' data-' + theme + '="' + url + '"').join("");
  const body = '<div class="pct-reader"' + marks + '><div class="reader-live"></div>' + sharedDecks() + panes + '</div>';
  const css = ["web/styles/tokens.css", "web/styles/launch.css", "web/manual/manual.css"].map(read).join("\n");
  // Give a visible progress update a frame before laying out the selected
  // language. Background tabs must still open when animation frames pause.
  const js = read("web/src/prepaint.js") + '\nwindow.addEventListener("DOMContentLoaded", async function () {\n' +
    '  window.pcalcOpening?.advance(2);\n' +
    '  if (window.pcalcOpening?.visible() && !document.hidden) await new Promise(resolve => {\n' +
    '    const timer = setTimeout(resolve, 150);\n' +
    '    requestAnimationFrame(() => requestAnimationFrame(() => { clearTimeout(timer); resolve(); }));\n' +
    '  });\n  try {\n' + read("web/manual/manual.js") +
    '\n  } catch (error) { window.pcalcStartupHelp(); throw error; }\n' +
    '  window.pcalcOpening?.finish();\n}, { once: true });\n';
  const csp = "default-src 'none'; script-src 'sha256-" + hash(js) + "'; style-src 'sha256-" +
    hash(css) + "'; img-src data:; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";
  const html = '<!DOCTYPE html>\n<html lang="en" data-theme="terminal" data-reader-start><head><meta charset="UTF-8">\n' +
    '<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer">\n' +
    '<meta http-equiv="Content-Security-Policy" content="' + csp + '">\n<title>PCT · ' + en.ui.title +
    // A missing href makes Firefox try /favicon.ico before syncReaderMark can apply a saved choice.
    '</title>\n<link rel="icon" type="image/svg+xml" href="' + logos.terminal + '">\n<script>' + js + '</script>\n<style>' + css +
    '</style>\n</head><body class="manual-page">\n' + body + '\n</body></html>\n';
  const digest = bytes => createHash("sha256").update(bytes).digest("hex");
  const sha256 = digest(html);
  if (check) assert.equal(digest(readFileSync(new URL("web/manual/index.html", root))), sha256, "Manual bytes are stale. Run build-manual.mjs.");
  else writeFileSync(new URL("web/manual/index.html", root), html, "utf8");
  return { body, bytes: Buffer.byteLength(html), sha256 };
}

if (process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))) {
  const { bytes, sha256 } = buildManual({ check: process.argv.includes("--check") });
  console.log("Manual OK: " + languageMenu.length + " languages × " + chapterOrder.length + " chapters, " + bytes + " bytes, SHA-256 " + sha256 + ".");
}
