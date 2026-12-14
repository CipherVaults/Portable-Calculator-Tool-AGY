#!/usr/bin/env node
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { languageMenu, chapterOrder, keys, values, examples, afterResultExamples, shortcuts, hardwareRows } from "../Documentation/manual-source/examples.mjs";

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

function prose(text, labels = {}) {
  return esc(text).replace(/\{(\w+)\}/g, (_, id) => {
    if (Object.hasOwn(labels, id)) return '<strong>' + esc(labels[id]) + '</strong>';
    if (Object.hasOwn(keys, id)) return key(keys[id]);
    assert(Object.hasOwn(values, id), "unknown manual token " + id);
    return math(values[id]);
  });
}

function table(caption, headings, rows) {
  assert(rows.every(row => row.length === headings.length), caption + ": invalid row width");
  return '<div class="reader-table-wrap"><table><caption>' + esc(caption) + '</caption><thead><tr>' +
    headings.map(h => '<th scope="col">' + esc(h) + '</th>').join("") + '</tr></thead><tbody>' +
    rows.map(([first, ...cells]) => '<tr><th scope="row">' + first + '</th>' +
      cells.map(c => '<td>' + c + '</td>').join("") + '</tr>').join("") + '</tbody></table></div>';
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
  const number = i => String(i + 1).padStart(2, "0");
  const title = id => source[id].title;
  const nav = chapterOrder.map((id, i) => '<a href="#' + id + '" data-id="' + id + '"><small>' +
    number(i) + '</small>' + esc(title(id)) + '</a>').join("\n");
  const articles = chapterOrder.map((id, i) => {
    const c = source[id];
    let body;
    const p = s => '<p>' + prose(s) + '</p>';
    if (id === "scientific") {
      body = '<h3 data-anchor="scientific-graph-table">' + esc(c.graphTitle) + '</h3>' +
        '<p>' + prose(c.graphSteps, { graphApp: app("lcd.graphTable"), functions: app("lcd.functions") }) +
        '</p><p>' + prose(c.graphRange, { window: app("lcd.graphWindow") }) +
        '</p><p>' + prose(c.graphRows, { table: app("graph.tableTitle") }) + '</p>' +
        parabola(u, app) + p(c.graphRead) +
        '<p>' + prose(c.graphZoom, { zoom: app("graph.zoomMenu"), box: app("graph.zoomBox"),
          previous: app("graph.viewBack"), square: app("graph.zoomSquare") }) + '</p>' +
        '<p>' + prose(c.graphSkip, { graphApp: app("lcd.graphTable"), settings: app("modal.settings.title"),
          prompt: app("lcd.checkGraphRange") }) + '</p><hr><h3>PCT AGY-100 PRO</h3>' +
        p(c.keys) + p(c.editing) + table(c.deck, [u.key, u.action],
          hardwareRows.map((row, i) => [key(row), prose(c["row" + (i + 1)])])) +
        '<h3>' + esc(app("modal.settings.afterResult")) + '</h3><p>' +
        prose(c.nextKeys, { settings: app("modal.settings.title"), section: app("modal.settings.sectionScientific"),
          calculate: app("lcd.calculate") }) + '</p>' +
        worked(afterResultExamples, steps => steps.map(math).join(" <br>")) + p(c.correction) + p(c.ansChain) +
        '<h3>' + esc(c.orderTitle) + '</h3>' + p(c.order) + p(c.typed) +
        '<p>' + prose(c.dms, { calculate: app("lcd.calculate") }) + '</p>' +
        '<h3>' + esc(u.applications) + '</h3>' + p(c.trace) + p(c.apps);
    } else if (id === "statistics-lab") {
      body = p(c.body) + p(c.csv) + '<h3>' + esc(app("lab.models")) + '</h3>' + p(c.models) +
        math("ax+b · a+bx · Med–Med · ax²+bx+c · ax³+bx²+cx+d · ax⁴+bx³+cx²+dx+e · a+b ln(x) · aeᵇˣ · abˣ · axᵇ · a sin(bx+c)+d · c/(1+a exp(−bx))") +
        '<h3>' + esc(app("lab.graph")) + '</h3>' + p(c.charts) +
        '<p>' + ["box","histogram","broken","pie","bar","qq","density"].map(k => esc(app("lab."+k))).join(" · ") + '</p>' +
        '<h3>' + esc(app("lab.tests")) + ' / ' + esc(app("lab.intervals")) + '</h3>' + p(c.inference) +
        '<p>' + ["Z, t (" + app("lab.oneSample") + " / " + app("lab.twoSample") + ")", app("lab.prop") + " Z",
          app("lab.models") + " t", "χ² (" + app("lab.gof") + " / " + app("lab.independence") + ")",
          "F", "ANOVA (" + app("lab.oneWay") + " / " + app("lab.twoWay") + ")"].map(esc).join(" · ") + '</p>';
    } else if (id === "geometry") {
      body = ["draw", "construct", "measure", "animate"].map(section =>
        '<h3>' + esc(app("geo." + section)) + '</h3>' + p(c[section])
      ).join("");
    } else if (id === "graph-3d") {
      body = p(c.body) + p(c.templates) + p(c.functions) +
        '<h3>' + esc(app("g3.window")) + '</h3>' + p(c.view) +
        '<h3>' + esc(app("g3.slice")) + '</h3>' + p(c.slice) +
        '<h3>' + esc(app("g3.relations")) + '</h3>' + p(c.relations);
    } else {
      body = p(c.body) + p(c.tip);
    }
    if (id === "quick-start") {
      const topics = ["geometry", "solve", "answer", "graph", "sound", "theme", "tray"];
      body += '<details class="reader-changes"><summary>' + esc(app("news.v3.title")) + '</summary><ul>' +
        topics.map(topic => '<li>' + esc(app("news.v3." + topic)) + '</li>').join("") + '</ul></details>';
    }
    if (id === "date-countdown") body += p(c.closures) + p(app("date.info.subtitle"));
    if (id === "minis-dock") body += p(c.history);
    if (examples[id]) body += worked(examples[id]);
    if (id === "scientific") body += p(c.errors) + '<h3>' + esc(app("platform.companion")) + '</h3>' +
      p(app("platform.linkManual")) + '<h3>' + esc(app("platform.instrumentSettings")) + '</h3>' +
      p(app("lcd.startManual")) + p(app("lcd.displayManual")) + p(app("lcd.plotManual")) +
      '<h3>' + esc(app("modal.sound.sound")) + '</h3>' + p(app("modal.sound.manual"));
    if (id === "standard") body += table(c.memory, [u.key, u.action], [
      ["MC / MR", c.recall], ["M+ / M− / MS", c.adjust], ["1/x · x² · √x", c.unary],
      ["CE / C / ⌫", c.clear], ["Delete / Esc / Backspace", c.clear],
    ].map(([k, label]) => [key(k), esc(label)]));
    if (id === "shortcuts-privacy") body += table(c.title, [u.key, u.action],
      shortcuts.map(([k, label]) => [key(k), esc(app(label) + (label === "shortcut.openMini" ? " · " + u.desktopOnly : ""))]));
    if (c.wave) body += '<h3>' + esc(u.waveGuide) + '</h3>' + p(c.wave);
    if (c.extensions) body += table(c.extensions, [c.scopeLabel, c.conventionLabel], [
      [prose(c.referenceMode), prose(c.referenceRule)], [prose(c.pctMode), prose(c.pctRule)],
    ]);
    if (id === "shortcuts-privacy") body += '<h3 data-anchor="about-credits">' + esc(u.about) + '</h3>' +
      p(u.aboutBody) + '<p><strong>' + esc(u.aiCredits) + '</strong> <bdi dir="ltr" lang="en">' +
      esc(developmentModels) + '</bdi></p><h3>' + esc(app("modal.about.tools")) + '</h3>' +
      p(app("modal.about.toolInfo")) + '<ul class="reader-tools">' +
      toolCredits.map(({key, name}) => '<li><strong>' + esc(app(key)) + '</strong><br>' +
        '<bdi dir="ltr" lang="en">' + esc(name) + '</bdi></li>').join("") + '</ul>';
    const adjacent = [i - 1, i + 1].filter(j => j >= 0 && j < chapterOrder.length).map(j => {
      const target = chapterOrder[j];
      return '<a href="#' + target + '" data-chapter="' + target + '" rel="' +
        (j < i ? "prev" : "next") + '">' + number(j) + ' · ' + esc(title(target)) + '</a>';
    }).join("");
    body += '<footer class="reader-adjacent">' + adjacent + '</footer>';
    return '<article data-id="' + id + '" id="reader-' + lang + '-' + id + '" tabindex="-1"><h2>' +
      '<small>' + number(i) + ' / </small>' + esc(c.title) + '</h2>' + body + '</article>';
  }).join("\n");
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
    '</button></div></div></header>' +
    '<div class="reader-layout"><aside class="reader-rail"><nav id="reader-index-' + lang + '" aria-label="' +
    esc(u.contents) + '"><div class="reader-index-heading"><h2>' + esc(u.contents) +
    '</h2><button data-dismiss type="button" hidden>' + esc(app("window.close")) +
    '</button></div><input type="search" placeholder="' + esc(u.search) + '" aria-label="' + esc(u.search) +
    '"><button data-clear hidden type="button">' + esc(u.clear) + '</button><p role="status" class="reader-sr" data-count-label="' +
    esc(u.matches) + '"></p><p data-empty hidden>' + esc(u.empty) + '</p>' + nav +
    '<button data-print type="button">' + esc(u.print) + '</button><p class="reader-edition">' +
    esc(u.reference) + '</p></nav></aside><main class="reader-articles">' +
    articles + '</main></div><dialog class="reader-index-dialog" aria-label="' + esc(u.contents) +
    '"></dialog></div></template>';
}

export function buildManual({ check = false } = {}) {
  const en = json("Documentation/manual-source/locales/en.json");
  const panes = languageMenu.map(([lang]) => {
    const source = json("Documentation/manual-source/locales/" + lang + ".json");
    validateLocale(lang, source, en);
    return localePane(lang, source, json("web/i18n/" + lang + ".json"));
  }).join("\n");
  // One offline set shared by all languages, including the embedded reader.
  const marks = [["terminal", "obsidian"], ["daylight", "daylight"], ["retro", "retro"]]
    .map(([theme, name]) => ' data-' + theme + '="data:image/svg+xml;base64,' +
      Buffer.from(read("assets/icon-" + name + ".svg")).toString("base64") + '"').join("");
  const body = '<div class="pct-reader"' + marks + '><div class="reader-live"></div>' + panes + '</div>';
  const css = read("web/styles/tokens.css") + "\n" + read("web/manual/manual.css");
  const js = read("web/manual/manual.js");
  const csp = "default-src 'none'; script-src 'sha256-" + hash(js) + "'; style-src 'sha256-" +
    hash(css) + "'; img-src data:; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";
  const html = '<!DOCTYPE html>\n<html lang="en" data-theme="terminal"><head><meta charset="UTF-8">\n' +
    '<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer">\n' +
    '<meta http-equiv="Content-Security-Policy" content="' + csp + '">\n<title>PCT · ' + en.ui.title +
    '</title>\n<link rel="icon" type="image/svg+xml">\n<style>' + css + '</style>\n</head><body class="manual-page">\n' + body +
    '\n<script>' + js + '</script>\n</body></html>\n';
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
