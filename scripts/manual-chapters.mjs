import assert from "node:assert/strict";
import { formatLocaleScalarInput } from "../web/src/locale-number.js";
import { fractionKeyPath } from "../web/src/tools/instrument-glyphs.js";
import {
  chapterOrder, groups, homeGuide, examples, hardwareRows, shortcuts, afterResultExamples, functionExamples,
} from "../Documentation/manual-source/examples.mjs";
import { LCD_APPS, LCD_NAMES, LCD_TABS, LCD_TAB_NAMES, LCD_OPTION_KEYS, conicTemplates } from "../web/src/tools/instrument-directory.js";
import { SCIENTIFIC_CATALOG, CATALOG_SYMBOLS, LIST_REDUCTIONS } from "../web/src/tools/catalog-history.js";
import { DISTRIBUTION_FUNCTIONS } from "../web/src/tools/distribution-catalog.js";
import { DISTRIBUTION_NAMES } from "../web/src/tools/distribution-data.js";
import { standards, thresholds, strd, checks, books } from "./manual-reference.mjs";
import { operationTable, errorRows, sheetExamples, conicExamples, financeRows } from "./manual-operations.mjs";
import { figure, pictures } from "./manual-figures.mjs";
import { getLocaleMeta } from "../web/src/i18n.js";

assert.equal(new Set(chapterOrder).size, chapterOrder.length);
assert.deepEqual(Object.keys(conicExamples), Object.keys(conicTemplates));
assert.deepEqual(Object.keys(homeGuide), LCD_APPS.map(([id]) => id), "Every HOME entry needs a chapter");
assert.deepEqual(Object.keys(functionExamples), SCIENTIFIC_CATALOG.flatMap(([, group]) => group),
  "Every catalog entry needs an example in the order on the instrument");

// What each distribution function returns, from the rules it runs on.
const wholeOutcomes = new Set(["binomial", "poisson", "geometric", "hypergeometric"]);
const distributionMeaning = ({ family, asks }) => ({
  density: [wholeOutcomes.has(family) ? "P(X = x)" : "f(x)"],
  interval: ["P(Lower ≤ X ≤ Upper)"],
  inverse: ["min k: P(X ≤ k) ≥ p"],
  inverseSurvival: ["P(X ≥ x) = p"],
  tail: ["L: P(X ≤ x) = p", "C: P(x₁ ≤ X ≤ x₂) = p", "R: P(X ≥ x) = p"],
})[asks];

const workspaces = {
  standard: "standard", scientific: "scientific", programmer: "programmer",
  units: "units", date: "date-countdown", percent: "percentage",
};
const others = { calculus: "calculus", complex: "complex-numbers", base: "bases" };
const instrument = { ...homeGuide, ...others };
const labels = {
  switchBar: "sci.barSwitch", openManual: "action.manual",
  settingsApp: "modal.settings.title", workspace: "modal.settings.sectionWorkspace",
  angle: "sci.angleUnit", linked: "platform.follow", independent: "platform.pin",
  history: "label.history", allTools: "history.scopeAllTools", keepTray: "desktop.keep",
  advanced: "desktop.advanced", quit: "desktop.quit", scientificSection: "modal.settings.sectionScientific",
  useResult: "modal.settings.useResult", editFormula: "modal.settings.editFormula",
  historySection: "modal.settings.sectionHistory", exportJson: "action.exportJson", importJson: "action.importJson",
  recalc: "sci.recalculate", tvm: "finance.tvm", restart: "bundle.restartSeed", continueTrial: "bundle.continueTrials",
  graphApp: "lcd.graphTable", functions: "lcd.functions", window: "lcd.graphWindow", table: "graph.tableTitle",
  zoom: "graph.zoomMenu", box: "graph.zoomBox", previous: "graph.viewBack", square: "graph.zoomSquare",
  prompt: "lcd.checkGraphRange", section: "modal.settings.sectionScientific", calculate: "lcd.calculate",
};
const neighbors = {
  "quick-start": ["scientific", "appearance", "shortcuts", "troubleshooting"],
  standard: ["percentage", "memory", "expressions"],
  percentage: ["standard", "financial", "history"],
  units: ["database", "methods", "standards"],
  "date-countdown": ["appearance", "history", "financial"],
  programmer: ["bases", "methods"],
  scientific: ["instrument-settings", "worksheet-lists", "functions", "companion"],
  "instrument-settings": ["scientific", "appearance", "limits"],
  "worksheet-lists": ["expressions", "functions", "memory", "history"],
  expressions: ["functions", "instrument-settings", "troubleshooting"],
  functions: ["expressions", "memory", "distribution", "calculus"],
  memory: ["standard", "worksheet-lists", "statistics-lab", "backup"],
  companion: ["scientific", "history", "minis-dock"],
  equations: ["inequalities", "matrices", "methods"],
  inequalities: ["equations", "graph-sketch"],
  matrices: ["equations", "complex-numbers", "methods"],
  "complex-numbers": ["instrument-settings", "functions", "matrices"],
  calculus: ["functions", "scientific-graph-table", "methods"],
  bases: ["programmer", "methods"],
  recursion: ["spreadsheet", "statistics-lab"],
  "scientific-graph-table": ["graph-sketch", "dynamic-graph", "instrument-settings", "methods"],
  "graph-sketch": ["scientific-graph-table", "conics", "parametric"],
  "dynamic-graph": ["scientific-graph-table", "parametric"],
  conics: ["parametric", "geometry"],
  parametric: ["conics", "instrument-settings", "graph-3d"],
  "graph-3d": ["geometry", "methods"],
  geometry: ["conics", "graph-3d", "spreadsheet"],
  "statistics-lab": ["distribution", "spreadsheet", "methods", "verification"],
  distribution: ["probability", "statistics-lab", "functions"],
  probability: ["distribution", "statistics-lab"],
  spreadsheet: ["statistics-lab", "geometry", "backup"],
  financial: ["percentage", "date-countdown", "methods"],
  database: ["units", "standards", "spreadsheet"],
  history: ["memory", "companion", "backup"],
  "minis-dock": ["shortcuts", "instrument-settings", "appearance"],
  appearance: ["instrument-settings", "minis-dock", "shortcuts"],
  shortcuts: ["scientific", "appearance"],
  backup: ["history", "troubleshooting", "verification"],
  troubleshooting: ["instrument-settings", "backup", "limits", "verification"],
  limits: ["methods", "standards", "verification"],
  methods: ["limits", "standards", "verification"],
  standards: ["methods", "verification", "database"],
  verification: ["limits", "methods", "standards", "about-credits"],
  "about-credits": ["quick-start", "standards", "verification"],
};
assert.deepEqual(Object.keys(neighbors), chapterOrder);
const num = i => String(i + 1).padStart(2, "0");
const gateDescriptions = ["scopeBuild", "reproduce", "methodClaim", "statCheck", "unitCheck", "warnings",
  "recovery", "independent"];
const parts = Object.entries(groups);
const appIdFor = chapter => Object.keys(instrument).find(id => instrument[id] === chapter);

export function renderBook(ctx) {
  const { lang, app, source, esc, prose, math, key, table, worked, parabola, developmentModels, toolCredits } = ctx;
  const u = source.ui;
  const { shoot, pair, deck, used } = pictures({ lang, app, u, esc });
  const mapped = Object.fromEntries(Object.entries(labels).map(([token,id]) => [token, app(id)]));
  const title = slug => source[slug].title;
  const link = (slug, label = title(slug), attrs = "") => {
    assert(chapterOrder.includes(slug), "Missing cross reference " + slug);
    return '<a href="#' + slug + '" data-chapter="' + slug + '"' + attrs + '>' + esc(label) + '</a>';
  };
  const appList = ids => ids.map(id => '<bdi>' + esc(app(id)) + '</bdi>').join(" · ");
  const named = text => '<bdi lang="en" dir="ltr">' + esc(text) + '</bdi>';
  const diagram = (id, name) => figure(id, name, esc);
  const p = (s, extra) => {
    // After escaping the source, group punctuation with the short key or
    // expression it follows. Keep punctuation outside the LTR isolate in RTL.
    const text = prose(s, extra ? { ...mapped, ...extra } : mapped);
    const term = /(<(bdi|kbd) dir="ltr">[^<]*<\/\2>)([.,!?،؛؟。，！？、：:;…%)）»”」』]+)/gu;
    return '<p>' + text.replace(term, '<span class="reader-term">$1$3</span>') + '</p>';
  };
  const list = lines => '<ul>' + lines.map(text => '<li>' + text + '</li>').join("") + '</ul>';
  const callout = (label, s, render = esc) => '<div class="reader-note"><strong>' + render(label) + '</strong>' + p(s) + '</div>';
  const withPicture = (text, screen) => '<div class="reader-illustrated"><div>' + text + '</div>' + screen + '</div>';
  const screen = (id, label, text = u.onScreen) => shoot(id, label, text, "app-shot");
  const partsFor = slug => parts.find(([, chapters]) => chapters.includes(slug))[0];
  const nav = parts.map(([group, slugs]) => '<section data-group="' + group + '"><h3>' + esc(u[group]) + '</h3>' +
    slugs.map(slug => '<a href="#' + slug + '" data-id="' + slug + '"><small dir="ltr">' +
      num(chapterOrder.indexOf(slug)) + '</small><span>' + esc(title(slug)) + '</span></a>').join("\n") +
    '</section>').join("\n");
  const route = slug => {
    const id = appIdFor(slug);
    let steps = [];
    if (id) {
      const idx = Object.keys(homeGuide).indexOf(id);
      steps = idx < 0 ? [key("HOME"), key("1"), esc(mapped.calculate), key("TOOLS"),
        key(String(1 + Object.keys(others).indexOf(id))), id === "base" ? math("Base-N") : esc(app("sci." + id))] :
        [key("HOME"), key(LCD_OPTION_KEYS[idx]), esc(app(LCD_NAMES[id]))];
    } else if (["functions", "memory", "expressions"].includes(slug)) {
      steps = [key("HOME"), key("1"), esc(mapped.calculate)];
      if (slug !== "expressions") steps.push(key(slug === "functions" ? "CATALOG" : "VARIABLE"));
    } else if (slug === "graph-sketch") steps = [key("HOME"), key("5"), esc(mapped.graphApp), key("TOOLS")];
    else if (slug === "appearance" || slug === "backup") steps = [esc(mapped.settingsApp),
      esc(slug === "appearance" ? app("modal.settings.sectionAppearance") : mapped.historySection)];
    else if (slug === "companion") steps = [esc(app("tool.scientific")), esc(app("platform.companion"))];
    else if (slug === "history") steps = [key("Alt+H"), esc(mapped.history)];
    else if (slug === "minis-dock") steps = [key("Ctrl+Shift+M"), esc(u.desktopOnly)];
    else {
      const tool = Object.keys(workspaces).find(k => workspaces[k] === slug);
      if (tool) steps = [key("Alt+" + (Object.keys(workspaces).indexOf(tool) + 1)), esc(app("tool." + tool))];
    }
    if (!steps.length) return "";
    const tabs = LCD_TABS[id];
    const trail = steps.map(item => '<span>' + item + '</span>').join('<i aria-hidden="true">›</i>');
    return '<div class="reader-route"><div><b>' + esc(u.path) + '</b>' + trail + '</div>' +
      (tabs ? '<div><b>' + esc(u.routes) + '</b>' + appList(tabs.map(tab => LCD_TAB_NAMES[tab])) + '</div>' : "") +
      '</div>';
  };

  const articles = chapterOrder.map((id,i) => {
    const c = source[id], anchors = new Set();
    const h = (part, label) => {
      assert(/^[a-z0-9-]+$/.test(part) && !anchors.has(part), id + "/" + part);
      anchors.add(part);
      return '<h3 tabindex="-1" data-anchor="' + id + '--' + part + '">' + esc(label) + '</h3>';
    };
    const appendices = () => {
      const panel = appIdFor(id);
      const fields = ["equation", "matrix", "distribution", "calculus", "complex"].includes(panel) ?
        h("operations", app("sci.operation")) + operationTable(panel, { ...ctx, u }) : "";
      const more = ["matrix", "calculus", "complex"].includes(panel) ? "" :
        examples[id] ? h("examples", u.example) + worked(examples[id]) : "";
      return fields + more;
    };
    const more = s => h("limits", u.ifWrong) + p(s);
    let body = "";
    switch (id) {
      case "quick-start": {
        const tools = Object.entries(workspaces);
        const tasks = [
          "(2 + 3) × 4 = 20", "sin(30°) = 0.5", "FF₁₆ = 255₁₀", "1 in = 0.0254 m",
          "2024-01-31 → 2024-02-29", "80 → 100 = +25%",
        ];
        body = p(c.lead) + screen("tabs", app("focus.profileAll"), u.control) +
          h("tools", u.basics) + table(u.path, [u.key, u.control, u.example], tools.map(([name, slug], n) =>
            [key("Alt+" + (n + 1)), link(slug, app("tool." + name)), math(tasks[n])])) +
          p(c.tip) + p(c.phone) + callout(u.ifWrong, c.recover) + h("lookup", u.referenceCard) +
          p(u.intro) + p(u.rawScreens) + list(["scientific", "instrument-settings", "functions", "companion", "history",
            "troubleshooting", "standards"].map(slug => link(slug))) +
          '<details class="reader-changes"><summary>' + esc(app("news.v3.title")) + '</summary>' +
          list(["geometry", "solve", "answer", "graph", "sound", "theme", "tray"].map(k => esc(app("news.v3." + k)))) +
          '</details>';
        break;
      }
      case "standard":
        body = withPicture(p(c.test) + p(c.body), screen(id, "(2 + 3) × 4 = 20", app("tool.standard"))) +
          h("keys", c.memory) + p(c.compare) + table(u.keyMap, [u.key, u.action], [
            ["MC / MR", c.recall], ["M+ / M− / MS", c.adjust], ["1/x · x² · √x", c.unary],
            ["CE / C / ⌫", c.clear], ["Delete / Esc / Backspace", c.clear],
          ].map(([k,label]) => [key(k), esc(label)])) + p(c.tip) + appendices();
        break;
      case "percentage": {
        const split = "1 × 3.34 + 2 × 3.33 = 10.00".replaceAll(".", getLocaleMeta(lang).decimal);
        body = p(c.modes, { tool: app("tool.percent"), part: app("nav.percent"), amount: app("nav.what") }) +
          p(c.check) + screen("percent", "80 → 100 · +25%", app("percent.change.title")) +
          h("which", c.choose) + p(c.body) + p(c.tip) + p(c.negative) +
          h("rate", app("percent.change.digits")) +
          p(c.short, { part: app("nav.percent"), digits: app("percent.change.digits"), copy: app("action.copy") }) +
          p(c.precision, { digits: app("percent.change.digits") }) +
          screen("percent-small", "1000000 → 1000001 · +" + formatLocaleScalarInput("0.0001", lang) +
            (lang === "ar" ? "٪" : "%"), app("percent.change.title")) +
          p(c.record, { copy: app("action.copy"), steps: app("action.copySteps") }) +
          h("bill", app("percent.tip.title")) + p(c.payments, { payments: app("pct.paymentGroups") }) +
          screen("bill", split, app("pct.total")) + p(c.average, {
            copy: app("action.copy"), average: app("pct.averageShare"),
            standard: app("tool.standard"), scientific: app("tool.scientific"),
          }) + appendices() + more(c.recover);
        break;
      }
      case "units":
        body = p(c.body) + screen(id, "1 in = 0.0254 m", app("units.cat.length")) +
          h("conversion", app("units.cat.speed")) + p(c.check) + appendices() + more(c.tip) + p(c.recover);
        break;
      case "date-countdown":
        body = p(c.modes, { tool: app("tool.date"), between: app("nav.between"), add: app("nav.add") }) +
          p(c.check) + screen("date", "2024-01-31 → 2024-02-29", app("date.add.title")) +
          h("count", app("date.countdown.title")) + p(c.saved, {
            saved: app("date.countdown.saved"), open: app("palette.hintOpen"), new: app("action.new"),
          }) + p(c.body) +
          h("business", app("date.business.title")) + p(c.tip) + p(c.closures) + p(app("date.info.subtitle")) +
          appendices() + more(c.recover);
        break;
      case "programmer":
        body = withPicture(p(c.body) + p(c.tip), screen(id, "FF · 1111 1111", app("tool.programmer"))) +
          h("logic", "AND · XOR · XNOR") + p(c.check) + p(c.details) + appendices() + more(c.recover);
        break;
      case "scientific": {
        body = withPicture(p(c.access) + p(c.return), shoot("home", app("sci.home"))) +
          h("apps", u.applications) + table(app("home.choose"), [u.key, u.control, u.action],
            LCD_APPS.map(([appId, label], n) => [
              key(LCD_OPTION_KEYS[n]), link(homeGuide[appId], app(label)), esc(app("home." + appId)),
            ])) +
          h("keys", u.keyMap) + withPicture(p(c.keys) + list([
            link("expressions"), link("memory"), link("functions"), link("instrument-settings"), link("shortcuts"),
          ]), deck()) +
          table(c.deck, [u.key, u.action], hardwareRows.map((row, n) => [key(row), prose(c["row" + (n + 1)])])) +
          h("tools", app("sci.tools")) + table(mapped.calculate + " · TOOLS", [u.key, u.action],
            Object.values(others).map((slug,n) => [key(String(n+1)), link(slug)]));
        break;
      }
      case "instrument-settings": {
        const onOff = appList(["lcd.on", "lab.off"]);
        body = withPicture(p(app("lcd.startManual")) + p(c.wake), shoot("settings", app("lcd.startScreen"), "HOME › I › 0")) +
          h("values", u.referenceCard) + table(app("platform.instrumentSettings"), [u.key, u.control, u.validRange], [
            [key("0"), esc(app("lcd.startScreen")), appList(["lcd.calculate","sci.home","lcd.resume"])],
            [key("1"), esc(app("sci.largeKeys")), esc(app("sci.regularKeys"))],
            [key("2"), esc(mapped.angle), math("DEG · RAD · GRAD")],
            [key("3"), esc(app("sci.decimalMode")), math("NORM 1–2 · FIX 0–9 · SCI 1–10 · ENG")],
            [key("4"), esc(app("sci.complexMode")), math("Real · a+bi · r∠θ")],
            [key("5"), esc(app("lcd.optionNumbers")), onOff],
            [key("6"), math("×10ˣ"), math("×10^(□) · a ᴇ n · (a × 10ⁿ)")],
            [key("7"), key("FORMAT"), appList(["sci.exactToggle", "sci.format"])],
          ]) + p(c.options) + p(c.hold, { hold: app("lcd.holdDelete") }) + h("angle", mapped.angle) + p(c.test) +
          '<div class="reader-pair">' + shoot("start", app("lcd.startScreen"), "0") +
            shoot("deg", mapped.angle, "2") + '</div>' +
          table(u.defaults, [u.control, u.validRange, "sin(30)"], [
            [esc(mapped.calculate), math("DEG"), math("0.5")],
            [esc(mapped.graphApp), math("RAD"), math("≈ −0.9880316241")],
          ]) + h("number", app("sci.decimalMode")) + p(c.check) +
          p(c.decimalAnswer) + table("1 ÷ 3", [u.control, u.displayValue], [
            ["FIX 2", "0.33"], ["SCI 2", "3.3 × 10⁻¹"], ["ENG", "333.333… × 10⁻³"],
          ].map(row => row.map(math))) +
          h("rounding", "Rnd · RndFix") + p(c.roundLast, { format: app("sci.decimalMode") }) + p(c.roundTies) +
          p(c.roundExample) + table("FIX 3", [u.key, u.displayValue], [
            [key("SETTINGS 3 2 4 ↩"), math("FIX 3")],
            [key("10 ÷ 3 SHIFT EXE"), math("3.333")],
            [key("CATALOG 3 4 EXE"), math("3.333")],
            [key("× 3 SHIFT EXE"), math("9.999")],
          ]) + p(c.roundLines) +
          h("result-settings", mapped.calculate + " · " + app("sci.decimalMode")) +
          p(c.resultGuide, { numberMode: app("sci.decimalMode") }) +
          table(app("sci.decimalMode"), [u.key, u.control + " · " + u.defaults], [
            ["5", "sci.fractionResult", "lcd.improper"],
            ["6", "sci.rootPi", "lcd.on"],
            ["7", "sci.engineeringSymbols", "lab.off"],
          ].map(([choice, label, initial]) => [
            key(choice),
            esc(app(label)) + " · " + esc(app(initial)),
          ])) + p(c.fractionChoice, { mixedChoice: app("sci.formatMixed") }) +
          p(c.rootChoice, { rootMode: app("sci.rootPi") }) +
          p(c.symbolChoice, { engineeringChoice: app("sci.engineeringSymbols"), reverseEng: app("sci.reverseEng") }) +
          h("display", app("lcd.display")) + p(app("lcd.displayManual")) +
          table(app("lcd.display"), [u.control, u.validRange, u.defaults], [
            [esc(app("lcd.typeface")), appList(["lcd.classic","lcd.book","lcd.mono"]), esc(app("lcd.classic"))],
            [esc(app("lcd.typeSize")), math("100% · 115% · 130%"), math("100%")],
            [esc(app("lcd.brightness")), appList(["lcd.bright","lcd.gentle","lcd.dim"]), esc(app("lcd.bright"))],
          ]) + h("plot", app("lcd.plot")) + p(app("lcd.plotManual")) +
          table(app("lcd.plot"), [u.control, u.validRange], [
            [esc(app("g3.grid")), appList(["lcd.gridLines","lcd.gridDots","lab.off"])],
            [esc(app("g3.axis")), appList(["lcd.scaled","lcd.plainAxes","lab.off"])],
            ...["g3.labels","lcd.equations","lcd.coordinates","lcd.checkGraphRange"].map(k => [esc(app(k)), onOff]),
          ]);
        break;
      }
      case "worksheet-lists":
        body = withPicture(p(c.first) + p(c.body), shoot("answer", "1/3 + 1/6 = 1/2")) + p(c.tip) +
          h("next", app("modal.settings.afterResult")) + p(c.nextKeys, { settings: mapped.settingsApp }) +
          worked(afterResultExamples, steps => steps.map(math).join(" <br>")) + p(c.correction) +
          h("edit", u.continueWork) + p(c.replaceLine) + p(c.edit) + p(c.variableFactors) +
          p(c.fractionTools, { factor: app("lcd.factor") }) + p(c.ansChain) + p(c.resources) +
          h("reuse-answer", app("sci.copyAnswer")) +
          p(c.reuseValue, { historyTab: app("label.history") }) +
          p(c.insertValue, { insertResult: app("sci.insertExactResult") }) +
          h("function-values", mapped.functions + " · Y1–Y20") +
          withPicture(p(c.recall) + p(c.point), shoot("function-value", "Y1(10) ≈ 30")) +
          table(u.example + " · Y1 = 3x", [u.input, u.output], [
            ["Y1(10)", "30"], ["2 × Y1(1) + 1", "7"], ["10 → X", "10"], ["Y1", "30"],
          ].map(row => row.map(math))) + p(c.bindings) + p(c.savedGraph, {
            historyName: app("nav.history"), working: app("action.working"), copyLines: app("action.copySteps"),
            original: app("math.restore"), live: app("graph.recalculateCurrent"),
          }) + appendices();
        break;
      case "expressions": {
        const fractionName = app("sci.keyFraction");
        const fractionKey = '<kbd dir="ltr"><svg class="reader-fraction-key" role="img" aria-label="' +
          esc(fractionName) + '" viewBox="0 0 24 24"><path fill="currentColor" d="' + esc(fractionKeyPath) + '"/></svg></kbd>';
        const sequence = (a, b) => '<bdi dir="ltr">' + key(a) + ' ' + fractionKey + ' ' + key(b) + '</bdi>';
        body = p(c.first) + p(c.editing) + p(c.nestedCursor) +
          h("decimal-input", app("access.decimal")) + p(c.groupedInput) +
          h("fractions", app("sci.formatMixed")) +
          withPicture(p(c.mixedEntry, { fractionName }) + p(c.grouping), shoot("mixed-number", "3 × 2¼ = 27/4")) +
          table(fractionName, [u.input, u.key, u.output], [
            [math("3 × 2¼"), sequence("3 × SHIFT", "2 → 1 ↓ 4 EXE"), math("27/4")],
            [math("−2¼"), sequence("− SHIFT", "2 → 1 ↓ 4 EXE"), math("−9/4")],
            [math("6 ÷ (2/3)"), sequence("6 ÷ 2", "3 EXE"), math("9")],
            [math("(1/2)²"), sequence("1", "2 → ▫² EXE"), math("1/4")],
          ]) + h("implicit", c.implicitTitle) +
          p(c.implicit, { sheet: app("lcd.sheet"), recursion: app("lcd.recursion") }) +
          h("powers", c.powersTitle) + p(c.powers) +
          table(c.powersTitle, [u.input, u.onScreen, "x = 2"], [
            ["x^23", "x²³", "8388608"], ["x^2^3", "x^(2³)", "256"], ["(x^2)^3", "(x²)³", "64"],
          ].map(row => row.map(math))) + p(c.signs) +
          h("order", c.orderTitle) + p(c.order) + p(c.typed) +
          table(u.referenceCard, [u.key, u.input, u.output], [
            [key("SHIFT · ▫ˣ"), math("log(16,2)"), math("4")],
            [key("SHIFT · √▫"), math("root(32,5)"), math("2")],
          ]) + h("dms", "° ′ ″") + p(c.dms) +
          '<div class="reader-key-reference">' + h("copy-text", app("math.copyScreen")) +
          table(app("sci.keyClip"), [u.key, u.action], [
            [key("SHIFT 0"), prose(c.clipSelection, { copyAction: app("sci.keyCopy"), cutAction: app("sci.cut") })],
            [key("SHIFT ."), prose(c.pasteText)],
            [key("SHIFT ×10ˣ"), prose(c.screenText, {
              calculate: mapped.calculate, savedText: app("lcd.capture"), selectAll: app("sci.selectAll"),
            })],
          ]) + p(c.screenExample) + '</div>' + appendices() + more(c.check);
        break;
      }
      case "functions":
        body = withPicture(p(c.pin) + p(c.input), shoot("catalog", app("sci.catalog"))) + p(c.test) +
          h("operators", c.operatorTitle) + p(c.operatorEntry) +
          table(c.operatorTitle, [u.key, u.input, u.output], [
            [key("10 CATALOG 6 2 3 EXE"), math("10 nCr 3"), math("120")],
            [key("10 EXE CATALOG 6 1 3 EXE"), math("Ans nPr 3"), math("720")],
            [key("5 EXE ×10ˣ 3 EXE"), math("5 × 10³"), math("5000")],
            [key("17 CATALOG 3 8 7 EXE"), math("17 IntDiv 7"), math("2")],
            [key("17 CATALOG 3 9 7 EXE"), math("17 Rmdr 7"), math("3")],
            [key("3 CATALOG B 8 5 EXE"), math("3 ≤ 5"), math("1")],
          ]) + p(c.operatorOrder) +
          SCIENTIFIC_CATALOG.map(([name, tokens], n) => h("group-" + (n+1), app(name)) +
            table(app(name), [app("sci.catalog"), u.input, u.output], tokens.map(token => [
              math(token), ...functionExamples[token].map(math),
            ])) +
            (name === "sci.probComb"
              ? '<div class="reader-draw-example">' + p(c.numbered) + p(c.seriesSeed) + '</div>' +
                '<div class="reader-draw-example">' + p(c.normalOrder) + p(c.normalRecall) + '</div>'
              : "")
          ).join("") +
          h("list-functions", app("bundle.list")) + p(c.listChoice) +
          '<p>' + [app("sci.catalog"), app("bundle.list"), "Mean", app("bundle.list") + " 3"].map(key).join(" › ") + '</p>' +
          table(app("bundle.list") + " 3", [u.input, u.output], [
            [math("{2,4,6}→List 3"), math("{2,4,6}")],
            [math("Mean(List 3)"), math("4")],
            [math("Dim(List 3)"), math("3")],
          ]) +
          '<p>' + LIST_REDUCTIONS.map(key).join(" ") + '</p>' +
          h("symbols", app("lcd.symbols")) + '<p>' + CATALOG_SYMBOLS.map(key).join(" ") + '</p>' +
          h("stored", app("sci.distribution")) + p(source.distribution.batch) +
          table(app("lcd.variableData"), [app("lcd.result"), app("lab.lists")],
            DISTRIBUTION_NAMES.map(name => [math(name), math(name + "[□]")]));
        break;
      case "memory":
        body = p(c.store) + h("alpha", app("lcd.variables")) +
          p(c.alphaRegisters) + p(c.alphaRange, { symbols: app("lcd.symbols") }) +
          table(app("lcd.variables"), [u.input, u.output], [
            ["5 → r", "r = 5"],
            ["3 → θ", "θ = 3"],
            ["r² + θ²", "34"],
            ["10 → A~F", "A = B = C = D = E = F = 10"],
            ["A + F", "20"],
          ].map(row => row.map(math)), { formulaPairs: true }) +
          h("lists", app("lab.lists")) + p(c.lists) + callout(u.warning, c.warn) +
          h("functions", c.functionTitle) +
          withPicture(p(c.map), shoot("list-sine", "sin({30,45,60}) · Deg")) +
          table(u.example + " · Deg", [u.input, u.output], [
            ["sin({30,45,60})", "≈ {0.5, 0.70710678, 0.86602540}"],
            ["sin(30 × List 1)", "≈ {0.5, 0.86602540, 1}"],
            ["sin(30 × List 1[1])", "0.5"],
            ["sqrt({1,4,9})", "{1, 2, 3}"],
            ["List Ans[2]", "2"],
          ].map(row => row.map(math)), { formulaPairs: true }) +
          callout("tan({0,90}) → List 1", c.itemError, math) +
          h("real", c.unaryTitle) +
          list([
            "sin cos tan asin acos atan", "sinh cosh tanh asinh acosh atanh",
            "abs sqrt cbrt", "ln log log2 exp exp2 exp10", "floor ceil round trunc frac",
          ].map(line => line.split(" ").map(math).join(" · "))) +
          p(c.unary) +
          h("rows", c.findRow) +
          withPicture(p(c.pages, { copyResult: app("sci.copyAnswer") }), shoot("list-rows", "25² = 625 · 31² = 961")) +
          p(c.listKeys) +
          h("variables", app("lcd.variableData")) + p(source["worksheet-lists"].resources) + appendices();
        break;
      case "companion":
        body = p(app("platform.linkManual")) + screen("companion", app("platform.companion"), u.routes) +
          h("mode", mapped.linked + " / " + mapped.independent) + p(c.dual) +
          table(u.control, [u.control, u.behavior], [
            [esc(mapped.linked), esc(app("platform.followTip"))],
            [esc(mapped.independent), esc(app("platform.pinTip"))],
          ]) + h("compact", u.path) + p(c.help);
        break;
      case "equations":
        body = p(c.first) + pair("equation", "x² − 4 = 0", "x₁ = −2 · x₂ = 2") +
          h("linear", "A · x = b") + p(c.linear) + h("solve", app("sci.solver")) + p(c.general) + p(c.bound) +
          pair("solver", "H = V × T · H = 12 · T = 2", "V = 6 · 12 − 12 = 0") +
          p(c.unconfirmed, { solveStatus: app("sci.solveUnconfirmed"), solveEdit: app("sci.solveEdit") }) +
          h("polynomial", "x⁵") + p(c.coefficients) + appendices();
        break;
      case "inequalities":
        body = p(c.first) + pair("inequality", "x² − 5x + 6 < 0", "2 < x < 3") +
          h("ends", u.expectedResult) + p(c.test) + p(c.window) + diagram("interval", c.title) + appendices();
        break;
      case "matrices":
        body = p(c.first) + pair("matrix", "det(A)", "det(A) = −2") + callout(u.ifWrong, c.check) +
          h("inverse", c.inverseTitle + " · A⁻¹") +
          p(c.inverseKeys, {matrixMode: app("sci.matrix"), operation: app("sci.operation"), dimensions: app("sci.dimensions")}) +
          p(c.inverseGrid) +
          p(c.inverseRead, {exactChoice: app("sci.formatExact"), decimalChoice: app("sci.formatDecimal")}) +
          p(c.inverseLimits) +
          h("row-reduction", "RREF(A)") +
          withPicture(p(c.grid, {rows: app("sci.rows"), cols: app("sci.cols")}) +
            p(c.pivots, {rank: app("sci.rank"), pivot: app("sci.pivotCols")}),
            shoot("matrix-rows", "A · 2 × 3")) +
          table(u.example + " · RREF(A)", [u.input, u.output, app("sci.rank"), app("sci.pivotCols")], [
            ["[1,2,5; 2,5,12]", "[1,0,1; 0,1,2]", "2", "1 · 2"],
            ["[3,1]", "[1,1/3]", "1", "1"],
            ["[0,5; 0,0]", "[0,1; 0,0]", "1", "2"],
            ["[0,0]", "[0,0]", "0", "—"],
          ].map(row => row.map(math))) +
          p(c.precision, {exactRows: app("sci.exactValues"), method: app("sci.method")}) +
          h("paste-rows", app("sci.pasteRows")) +
          p(c.paste, {paste: app("sci.pasteRows"), format: app("sci.rowFormat")}) +
          table(app("sci.rowFormat"), [u.input, u.output], [
            ["1.5 2 ↵ 3 4", "[1.5, 2; 3, 4]"],
            ["1,5 2 ↵ 3 4", "[1.5, 2; 3, 4]"],
            ["1.5,2 ↵ 3,4", "[1.5, 2; 3, 4]"],
          ].map(row => row.map(math))) + p(c.apply, {apply: app("sci.applyRows")}) +
          h("eigenvalues", app("sci.eigen")) + p(c.eigen) + h("vectors", "‖v‖") + p(c.vector) +
          p(c.exactVector) +
          table(u.example + " · RAD", [u.input, u.output], [
            ["‖(1, 3)‖", "√10 ≈ 3.16"],
            ["(5, 5) / ‖(5, 5)‖", "[√2/2, √2/2] ≈ [0.707, 0.707]"],
            ["∠((1, 1), (−1, 1))", "π/2 ≈ 1.57"],
          ].map(row => row.map(math))) +
          p(c.exactProof) +
          h("registers", app("sci.register")) +
          withPicture(p(c.register, { name: app("db.name"), gridName: app("sci.operand"), saveTo: app("db.save") }) +
            p(c.recall, { recallFrom: app("platform.recall") }), shoot("matrix-registers", "Vct Ans → u")) +
          p(c.answers) +
          table(u.example + " · Mat Ans / Vct Ans", [u.input, "Mat Ans", "Vct Ans"], [
            ["[1,2] × [3,4]", "[0,0,−2]", "[0,0,−2]"],
            ["RREF([0;2;0])", "[1;0;0]", "[1,0,0]"],
            ["I₂", "[1,0;0,1]", "[1,0,0]"],
            ["det([1,2;3,4]) = −2", "[1,0;0,1]", "[1,0,0]"],
          ].map(row => row.map(math))) +
          p(c.components) +
          h("transfer-column", "Mat / Vct ↔ " + app("bundle.list")) +
          p(c.lists, { colLabel: app("sci.column"), listName: app("bundle.list") }) +
          p(c.column) +
          h("notation", "A · I₂") + p(c.read) + appendices();
        break;
      case "complex-numbers":
        body = p(c.first) + h("parts", "Re(A) · Im(A)") +
          withPicture(p(c.test), shoot("complex", "(1 + i) + (2 + 0i) = 3 + i", u.example)) +
          h("polar", "r ∠ θ") + p(c.polar) + appendices();
        break;
      case "calculus":
        body = p(c.first) + h("differentiation", "d/dx") +
          withPicture(p(c.check), shoot("calculus", "d(x²)/dx = 2x · x = 2 → 4", u.example)) +
          h("area", "∫₀¹ x² dx") + diagram("calculus", c.title) +
          h("breaks", app("sci.breaks")) + p(c.breaks) +
          h("endpoint", app("sci.improper")) +
          p(c.endpoints, { openEnd: app("sci.areaOpen") }) + p(c.reverseBounds) +
          h("status", app("sci.areaDetails")) +
          table(app("lcd.integral"), [u.onScreen, u.action], [
            ["sci.goalMet", "sci.limitedSamples"],
            ["sci.areaEstimate", "sci.areaLimit"],
            ["sci.areaEstimate", "sci.areaRounding"],
            ["sci.areaUnknown", "sci.areaSplit"],
          ].map(pair => pair.map(id => esc(app(id))))) + p(c.pole) + appendices();
        break;
      case "bases":
        body = p(c.first) + withPicture(p(c.check), shoot("base", "DEC 42 · HEX 2A", u.example)) + appendices();
        break;
      case "recursion":
        body = p(c.first) + pair("recursion", "a(n + 1) = 2a(n)", "1, 2, 4, 8") +
          h("initial", u.expectedResult) + p(c.check) + p(c.rule) + appendices();
        break;
      case "scientific-graph-table":
        body = p(c.graphRead) + h("plot", c.graphTitle) + p(c.graphSteps) + p(c.graphRange) +
          pair("window", "x ∈ [−3, 3] · y ∈ [−5, 5]", "y₁ = x² − 4", "graph") +
          h("values", app("sci.table")) + p(c.graphRows) +
          pair("graph-tools", "TOOLS › 6 · " + mapped.table, "x ∈ [−2, 2] · Δx = 1", "graph-values") +
          parabola(u, app) + p(c.graphLists, {
            list:app("bundle.list"), column:app("sci.column"), replace:app("graph.replaceList")
          }) +
          h("visibility", app("graph.visible") + " · G-Solv") +
          p(c.graphVisibility, { plotType:app("graph.plotType"), visible:app("graph.visible") }) +
          p(c.graphCompare, { intersect:app("graph.intersect") }) +
          p(c.graphDomains) + p(c.overlap) +
          p(c.answers, { savePlot:app("graph.saveHistory"), original:app("math.restore") }) +
          table("G-Solv", [u.action, app("graph.firstCurve"), app("graph.secondCurve"), u.output], [
            [esc(app("graph.intersect")), math("y₁ = x + 1"), math("y₂ = 2x"), math("(1, 2)")],
            [esc(app("lcd.areaBetween")) + "<br>" + math("a = −1, b = 0"), math("y₂ = 2x"),
              math("y₃ = 1 − x"), math("∫ = 2.5")],
          ]) +
          h("roots", c.rootTitle) + p(c.root) +
          h("zoom", mapped.zoom) + p(c.graphZoom) + p(c.graphSkip, { settings: app("sci.barSettings") }) +
          h("cycles", app("graph.oneCycle")) + p(c.wave) +
          p(c.waveArea, { absolute:app("graph.absoluteIntegral") }) +
          '<div class="reader-pair">' +
          shoot("graph-band", "y ∈ [−1, 1] · 0 ≤ x ≤ 1", app("graph.waveArea")) +
          shoot("graph-cycle", "y = sin(1024πx) · T = 1/512", app("graph.oneCycle")) +
          '</div>' + p(c.oneCycle, { cycle:app("graph.oneCycle") }) + appendices();
        break;
      case "graph-sketch":
        body = p(c.input) + p(c.check) + h("trace", "Trace · G-Solv") + p(c.trace) +
          p(c.traceFamily, { link:app("graph.graphLink") }) +
          h("tangent", app("bundle.tangent")) + p(c.tangent, { sketch:app("bundle.sketch"), tangent:app("bundle.tangent") }) +
          h("modify", app("bundle.modify")) +
          withPicture(p(c.coefficients, { modify:app("bundle.modify") }) + p(c.adjust),
            shoot("graph-modify", "A = 2 · B = 0.5 · C = −0.25 · Δ = 0.25")) +
          table(u.example + " · y = 2x² + Bx − 0.25", [u.action, u.displayValue, u.output], [
            [math("B"), math("B = 0.5"), math("y(1) = 2.25")],
            [key("→"), math("B = 0.75"), math("y(1) = 2.5")],
            [key("←"), math("B = 0.5"), math("y(1) = 2.25")],
          ]) + p(c.snapshot, { copyLine:app("graph.copySlot") }) +
          h("lines", "ax + by + c = 0") + p(c.lines, { functions:app("lcd.functions"), insert:app("lcd.insert") }) +
          table(u.example, ["a, b, c", u.input, u.output], [
            [math("2, 0, −2"), math("2x − 2 = 0"), math("x = 1")],
            [math("0, −2, 1"), math("−2y + 1 = 0"), math("y = 1/2")],
            [math("2, −1, −3"), math("2x − y − 3 = 0"), math("y = 2x − 3")],
            [math("0, 0, 0"), math("0 = 0"), esc(app("graph.lineAll"))],
            [math("0, 0, 3"), math("3 = 0"), esc(app("graph.lineNone"))],
          ]) +
          h("regions", u.control) + p(c.body) + p(c.tip) + p(c.details) + appendices();
        break;
      case "dynamic-graph": {
        const n = value => formatLocaleScalarInput(value, lang);
        const sweep = "B = 0 → " + n("0.3") + " · ΔB = " + n("0.1");
        const curve = "A+B*x · A = 1";
        const controls = {
          setup: app("lcd.parameters"), rows: app("graph.sweepRow"), all: app("graph.sweepAll"),
          letter: app("graph.sweepLetter"), fixed: app("graph.fixedCoefficients"),
          trail: app("graph.trail"), clear: app("graph.clearTrail"),
        };
        body = withPicture(p(c.first), shoot("dynamic", "A = −1 · y = −x²")) + p(c.check) +
          h("playback", c.playTitle) +
          withPicture(p(c.rows, controls) + p(c.constants, controls), shoot("sweep", curve + " · " + sweep)) +
          table(u.example + " · " + sweep, ["B", "y = 1 + B×x", "y (x = 2)"], [
            [math("0"), math("1"), math("1")],
            ...["1", "2", "3"].map((digit, i) => {
              const b = n("0." + digit);
              return [math(b), math("1 + " + b + "×x"), math(n("1." + (i + 1) * 2))];
            }),
          ]) +
          p(c.counter) +
          table(app("graph.playMode"), [u.control, u.output], [
            [esc(app("graph.once")), prose(c.once)],
            [esc(app("graph.pingPong")), prose(c.reverse)],
            [esc(app("graph.loop")), prose(c.loop)],
            [esc(app("graph.speed") + " · " + app("graph.speedStep")), prose(c.oneStep)],
          ], { formulaPairs:true }) +
          p(c.limits) + p(c.traces, controls) +
          h("ranges", c.rangeTitle) +
          withPicture(p(c.rangeGuide),
            shoot("moving-region", "A = −1 · y > x − 1 · −1 ≤ x ≤ 1 · x = 2")) +
          p(c.rangeMode, { region:app("bundle.region") }) +
          table(u.example + " · A = −1", [app("lcd.functions"), u.expectedResult], [
            [math("y>A+x,[-1,1]") + "<br>" + math("x=2"), prose(c.strict)],
            [math("A+x,[-1,1]"), prose(c.common)],
            [math("A*x+B,[B=1,2]"), prose(c.family)],
          ], { formulaPairs: true }) +
          h("shared", c.sharedTitle) +
          withPicture(p(c.shared, { dynaApp: app("lcd.dynamic") }) + p(c.compare),
            shoot("graph-drafts", app("graph.currentRow") + " · A*x^2 / " + app("graph.myEdit") + " · x+4")) +
          table(c.sharedTitle, [u.action, u.output], [
            [esc(app("graph.keepEdit")), prose(c.keepRow)],
            [esc(app("graph.useCurrent")), prose(c.loadRow)],
          ]) + appendices();
        break;
      }
      case "conics":
        body = p(c.first) + pair("conic", "h = k = 0 · a = 5 · b = 3", "x ∈ [−9, 9] · y ∈ [−4, 4]", "ellipse") +
          h("features", app("lcd.features")) + p(c.check) + diagram("ellipse", c.title) +
          h("models", app("graph.plotType")) + p(c.syntax) +
          table(u.referenceCard, [app("graph.plotType"), app("lcd.parameters"), u.expectedResult],
            Object.entries(conicTemplates).map(([id, { label, fields, range, rule }]) => {
              const [values, result] = conicExamples[id];
              return [
                [math(rule || label), range && math(range)].filter(Boolean).join("<br>"),
                math(fields) + "<br>" + math(values.join("; ")), result.map(math).join("<br>"),
              ];
            })) + appendices();
        break;
      case "parametric":
        body = p(c.first) + pair("projected", "x = cos(t) · y = sin(t)", "x ∈ [−2.9, 2.9] · y ∈ [−1.3, 1.3]", "circle") +
          h("circle", "r(θ) = 1") + p(c.check) + appendices();
        break;
      case "graph-3d":
        body = withPicture(p(c.body), shoot("graph3d", app("g3.sphere"))) +
          h("objects", app("g3.objects")) + p(c.templates) + p(c.functions) +
          h("view", app("g3.window")) + p(c.view) +
          h("slice", app("g3.slice")) + p(c.check) + p(c.slice) + p(c.details) +
          h("relations", app("g3.relations")) + p(c.relations) + appendices();
        break;
      case "geometry":
        body = withPicture(p(c.draw), shoot("geometry", app("geo.canvas"))) +
          h("construction", app("geo.construct")) + p(c.construct) + p(c.details) +
          h("measure", app("geo.measure")) + p(c.measure) + p(c.check) +
          pair("triangle", "A(−6, 4) · B(−6, −4) · C(6, −4)", "∠ABC = 90°", "angle") + diagram("triangle", c.title) +
          h("move", app("geo.animate")) + p(c.animate) + appendices();
        break;
      case "statistics-lab": {
        const n = value => formatLocaleScalarInput(value, lang);
        const groups = (label, rows) => table("ANOVA · " + app(label), [u.input, app("lab.values")],
          rows.map(([variable, values], i) => [
            math(variable) + " · " + esc(app("bundle.list") + " " + n(i + 1)),
            math(values.map(n).join("  ")),
          ]));
        const a = ["A", [1, 1, 2, 2, 3, 3]];
        body = p(c.body) +
          h("csv", app("lab.csvFormat")) + p(c.csv) +
          h("fit", app("lab.models")) + p(c.test) +
          pair("stat", "x = 1, 2, 3, 4 · y = 3, 5, 7, 9", "ŷ = 2x + 1 · ŷ(5) = 11", "line") +
          diagram("regression", app("lab.models")) +
          p(c.models) + p(c.check) + '<p>' +
          math("ax+b · a+bx · Med–Med · ax²+bx+c · ax³+bx²+cx+d · ax⁴+bx³+cx²+dx+e · a+b ln(x) · aeᵇˣ · abˣ · axᵇ · a sin(bx+c)+d · c/(1+a exp(−bx))") +
          '</p>' + h("plots", app("lab.graph")) + p(c.charts) + '<p>' +
          appList(["box","histogram","broken","pie","bar","qq","density"].map(k => "lab." + k)) + '</p>' +
          h("quartiles", app("lab.quartiles")) + p(c.quartiles, {
            settings: app("platform.instrumentSettings"), quartiles: app("lab.quartiles"),
          }) + p(c.quartileExample) +
          h("inference", app("lab.tests") + " / " + app("lab.intervals")) + p(c.inference) +
          list(["Z, t (" + app("lab.oneSample") + " / " + app("lab.twoSample") + ")", app("lab.prop") + " Z",
            app("lab.models") + " t", "χ² (" + app("lab.gof") + " / " + app("lab.independence") + ")",
            "F", "ANOVA (" + app("lab.oneWay") + " / " + app("lab.twoWay") + ")"].map(esc)) +
          p(c.details) +
          h("test-mean", app("lab.oneSample") + " t") +
          p(c.meanTest, { tests: app("lab.tests"), data: app("lab.data") }) +
          screen("stat-tails", "t = 1 · df = 1 · p = " + formatLocaleScalarInput("0.5", lang), app("lab.tests")) +
          p(c.meanReading) +
          h("mean-range", app("lab.oneSample") + " Z") +
          p(c.meanInterval, { intervals: app("lab.intervals"), summary: app("lab.summary") }) +
          screen("stat-interval", "95" + (lang === "ar" ? "٪" : "%") + " · ≈ [48.04 … 51.96]".replaceAll(".", getLocaleMeta(lang).decimal),
            app("lab.intervals")) +
          p(c.meanPrecision, { gap: app("lab.meanDifference") }) +
          h("counts", app("lab.prop") + " · χ²") + p(c.trialCounts) + p(c.observedCounts) +
          table("χ² · " + app("lab.gof"), [u.input, app("lab.values")], [
            [esc(app("lab.observed")), math("10  20  30")],
            [esc(app("lab.expected")), math("15  20  25")],
            [esc(u.output), math("χ² ≈ " + n("2.6667") + " · df = 2 · p ≈ " + n("0.2636"))],
          ]) +
          h("one-way", "ANOVA · " + app("lab.oneWay")) + p(c.oneWayGroups, { tests: app("lab.tests") }) +
          groups("lab.oneWay", [a, ["Y", [0, 2, 10, 12, 20, 22]]]) +
          h("two-way", "ANOVA · " + app("lab.twoWay")) + p(c.twoWayGroups) +
          groups("lab.twoWay", [a, ["B", [0, 1, 0, 1, 0, 1]], ["Y", [0, 2, 10, 13, 20, 22]]]) +
          screen("stat-groups", "B = 0 → 0, 10, 20 · B = 1 → 2, 13, 22", app("lab.interaction")) +
          p(app("lab.isolate")) + p(c.readGroups) + p(c.groupCodes) + appendices();
        break;
      }
      case "distribution": {
        const n = value => formatLocaleScalarInput(value, lang);
        body = p(c.first) + diagram("probability", c.title) + h("cdf", "P(X ≤ x)") + p(c.check) +
          pair("distribution", "n = 4 · p = 0.5 · x = 2", "P(X ≤ 2) = 0.6875") +
          h("batch", app("lab.lists")) + p(c.batch) + p(c.shape) +
          h("tails", c.tailsTitle) + p(c.tails) + p(c.reuseTail) + p(c.catalogTail) +
          table(app("sci.distribution"), [u.input, u.output], [
            [math("normalCdf(-40,0,1)"), math("≈ " + n("3.65589") + " × 10⁻³⁵⁰")],
            [math("normalPdf(40,0,1)"), math("≈ " + n("1.46327") + " × 10⁻³⁴⁸")],
            [math("binomialPmf(2000,0,0.5)"), math("≈ " + n("8.70981") + " × 10⁻⁶⁰³")],
            [math("Ans*10^603"), math("≈ " + n("8.70981"))],
          ]) +
          h("calls", c.callsTitle) + p(c.callsIntro, { distribution: app("sci.distribution") }) +
          table(app("sci.distribution"), [u.input, u.output], Object.values(DISTRIBUTION_FUNCTIONS).map(rule =>
            [math(rule.use), distributionMeaning(rule).map(math).join("<br>")])) +
          p(c.callsTail) + p(c.callsNear) + p(c.callsLists) + p(c.callsRefuse) + p(c.callsLimits) + appendices();
        break;
      }
      case "probability":
        body = p(c.first) + pair("probsim", "n = 60 · 123", "13 + 8 + 7 + 12 + 6 + 14 = 60") +
          p(c.check) + h("trials", app("bundle.trials")) + p(c.sum) +
          table(app("prob.app"), [u.control, app("bundle.outcomes"), app("bundle.draws")], [
            ["binaryTrial", "0, 1", "1–3"], ["dice", "4–20", "1–3"], ["spinner", "2–8", "1"],
            ["marble", "2–5", "1"], ["card", "32 / 52", "1"], ["integer", "1–1000", "1–6"],
          ].map(([mode, range, draws]) => [
            esc(app("bundle." + mode)), math(range) + (mode === "card" ? "<br>" + esc(app("bundle.decks")) +
              " " + math("1–3") : ""), math(draws),
          ])) +
          h("weights", app("bundle.weights")) + p(c.extra) +
          table(u.validRange, [u.control, u.input], [
            ["bundle.weights", "prob.invalidWeights"], ["bundle.bias", "prob.invalidSeries"],
            ["bundle.integer", "prob.range"],
          ].map(([k, rule]) => [esc(app(k)), esc(app(rule))])) +
          h("replacement", app("bundle.replacement")) + p(c.replace) + p(app("prob.inventory")) +
          h("lists", app("bundle.exportList")) + p(c.export) + appendices();
        break;
      case "spreadsheet":
        body = p(c.first) + pair("sheet-input", "C1 = A1*B1", "C1 = 12", "sheet") + p(c.check) +
          h("cells", app("lcd.formula")) + p(c.cells) +
          table("A1 = 2 · A2 = 4 · A3 = 6", [u.input, u.output], sheetExamples.map(([expr, result]) => [math(expr), math(result)])) +
          h("copy", app("sci.keyCopy")) + p(c.copying, { copy: app("sci.keyCopy"), fill: app("lcd.fill") }) +
          p(c.replacing, { undo: app("geo.undo") }) +
          p(c.clearing, { paste: app("sci.keyPaste"), fill: app("lcd.fill"), formula: app("lcd.formula"), clear: app("action.clear") }) +
          p(c.exchanging, { undo: app("geo.undo") }) +
          h("fault", c.faultTitle) + p(c.fault) +
          pair("sheet-error", "B1 = A1+2 · A1 = 1/0", "A1 = 3 · B1 = 5", "sheet-repaired") +
          p(c.repair, {
            go: app("lcd.sheetGo").replace("{{cell}}", "A1"),
            backCell: app("lcd.sheetBack").replace("{{cell}}", "B1"),
          }) + p(c.branch) +
          h("address", c.addressTitle) + p(c.address) +
          h("chart", app("lcd.chart")) + p(c.chart) +
          h("csv", app("lab.csvFormat")) + callout(u.warning, c.preserve) + appendices();
        break;
      case "financial":
        body = withPicture(p(c.body), shoot("financial", "SI = 300 · SFV = 3300", app("finance.simple"))) +
          h("loan", mapped.tvm) + p(c.glossary) + p(c.test) +
          pair("loan", "n = 24 · PV = 1200 · FV = I% = 0", "PMT = −50") + p(c.check) +
          h("modes", u.referenceCard) + p(c.methods) +
          table(app("finance.app"), [u.control, u.input, u.output], financeRows(app, esc, math)) +
          h("calendar", app("modal.settings.calendar")) +
          p(c.dateEntry, { dayMode: app("finance.days"), bondMode: app("finance.bond") }) +
          p(c.datePicker, { todayLabel: app("cal.legendToday"), clearLabel: app("action.clear") }) +
          h("rates", app("finance.conversion")) + p(c.rate) +
          h("cash", app("finance.cash")) + p(c.tip) +
          h("irr", "IRR · " + app("finance.irrRate")) +
          withPicture(p(c.irr) + p(c.rates), shoot("cash-rates", "IRR · 10% / 20%")) +
          table(u.example + " · IRR", [u.input, u.output], [
            [math("−100; 230; −132"), math("10% / 20%")],
            [math("−100; 200; −99"), math("−10% / 10%")],
            [math("100; −120; −99; 121"), math("10%") + " · " + esc(app("finance.irrRepeat"))],
            [math("−100; 200; −101"), esc(app("finance.irrNone"))],
            [math("0; 0"), esc(app("finance.irrSame"))],
          ]) + p(c.residual) + p(c.savedRates, {
            cashSeries: app("finance.irrFlows"), restoreRate: app("math.restore"), reprice: app("math.recalculate"),
          }) + appendices();
        break;
      case "database":
        body = p(c.body) + p(c.test) + pair("database", app("db.elements"), "79 · Au", "gold") +
          h("constants", app("db.constants")) + p(c.precision) +
          h("drawer", app("db.drawer")) + p(c.tip) + p(c.keys, { cellStore: app("db.toCell") }) + p(c.check) + h("sheet", app("lcd.sheet")) + p(c.details) + appendices();
        break;
      case "history":
        body = p(c.history) + p(c.find) + p(c.preview, { copy: app("action.copy"), csv: app("action.exportCsv") }) +
          h("record", app("modal.settings.historyMode")) +
          table(mapped.history, [u.control, u.behavior], ["Auto", "Manual"].map(name =>
            [esc(app("modal.settings.mode" + name)), esc(app("modal.settings.history" + name + "Hint"))])) +
          h("retain", app("modal.settings.retention")) + p(app("label.historySubtitle")) +
          '<p>' + appList(["30d", "90d", "1y", "Forever"].map(s => "modal.settings.retention" + s)) + '</p>' +
          callout(u.warning, c.safe);
        break;
      case "minis-dock":
        body = p(c.body) + h("tray", mapped.keepTray) + p(c.tray) + h("size", app("modal.settings.dockMode")) + p(c.tip);
        break;
      case "appearance":
        body = p(c.body) + h("theme", app("modal.settings.theme")) +
          table(app("modal.settings.sectionAppearance"), [u.control, u.validRange], [
            [esc(app("modal.settings.theme")), appList(["Terminal","Daylight","Retro","System"].map(s => "modal.settings.theme"+s))],
            [esc(app("modal.settings.sciFinish")), appList(["Obsidian","Daylight","Retro"].map(s => "modal.settings.sciFinish"+s))],
            [esc(app("modal.settings.textSize")), math("100% · 115% · 130% · 150%")],
            [esc(app("modal.settings.contrast")), appList(["Normal","More","System"].map(s => "modal.settings.contrast"+s))],
          ]) + p(c.tip) + h("profile", mapped.workspace) +
          table(mapped.workspace, [u.control, u.behavior], ["All","Casual","Student","Engineer","Custom"].map(s =>
            [esc(app("focus.profile"+s)), esc(app("focus.profile"+s+"Desc"))])) +
          h("scientific", mapped.scientificSection) + p(c.after) +
          h("sounds", app("modal.sound.sound")) + p(app("modal.sound.manual"));
        break;
      case "shortcuts":
        body = p(c.note) + h("workspace", u.workspace) + table(c.title, [u.key,u.action],
          shortcuts.map(([k,label]) => [key(k), esc(app(label) + (label === "shortcut.openMini" ? " · " + u.desktopOnly : ""))])) +
          h("handheld", u.instrument) + table(source.scientific.deck, [u.key,u.action],
            hardwareRows.map((row, n) => [key(row), prose(source.scientific["row" + (n + 1)])]));
        break;
      case "backup":
        body = p(c.body) + h("export", mapped.exportJson) + p(c.do) + h("import", mapped.importJson) + p(c.recover) +
          p(c.size, { recovery: app("persist.exportRecovery") });
        break;
      case "troubleshooting":
        body = h("power", "ON") + p(c.sleep) + h("workspace", mapped.workspace) + p(c.noTool) +
          h("expression", u.input) + withPicture(p(c.input) + p(c.errors), shoot("error", app("calc.divide"), "1 ÷ 0")) +
          h("messages", u.commonErrors) + table(u.diagnosis, [u.input, u.diagnosis, u.expectedResult], errorRows(app,esc,math)) +
          h("graphs", mapped.graphApp) + p(c.graph) + h("data", mapped.history) + p(c.memory) +
          h("diagnostics", app("diagnostic.title")) + p(app("diagnostic.manual"));
        break;
      case "limits":
        body = p(c.tip) + h("tiers", u.accuracy) + table(u.accuracy, [u.scope,u.behavior], [
          [esc(app("sci.formatExact")), prose(c.exact)], [math("decimal34"), prose(c.decimal)], [math("binary64"), prose(c.binary)],
        ]) + diagram("precision", c.title) + h("screen", u.displayValue) + p(c.details) + callout(u.warning, c.model) +
          h("scope", c.extensions) + p(c.compare) + table(c.extensions, [c.scopeLabel, c.conventionLabel], [
            [prose(c.referenceMode), prose(c.referenceRule)], [prose(c.pctMode), prose(c.pctRule)],
          ]);
        break;
      case "methods":
        body = p(c.warning) + h("solver", title("equations")) + p(c.algebra) +
          h("samples", title("calculus")) + p(c.calculus) + h("statistics", app("lcd.stats")) + p(c.statistics) +
          h("quantities", title("units")) + p(c.measurement) + h("bits", title("programmer")) + p(c.words);
        break;
      case "standards":
        body = p(c.lead) + p(u.sourceNote) +
          standards.map(([code, field, name, addresses]) =>
            h(field, code + " · " + name) + p(c[field]) +
            '<details class="reader-sources"><summary>' + esc(u.sources) + '</summary>' +
              list(addresses.map(named)) + '</details>').join("");
        break;
      case "verification":
        body = p(c.lead) + p(c.versions) + h("checks", u.tests) + p(c.assessment) +
          table(u.tests, [u.scope,u.evidence], checks.map(([id,slug,item], n) => [
            math(id) + "<br>" + link(slug), esc(u[gateDescriptions[n]]) + "<br>" + named(item),
          ])) + h("compare", u.accuracy) + p(c.compare) + p(c.check) +
          table("scripts/math-stress-v3-sprint.mjs", [u.scope,"atol","rtol"], thresholds.map(row => row.map(math))) +
          h("strd", "NIST · StRD") + p(u.plainLre) + table("STD-07", ["StRD",u.output,"LRE ≥"], strd.map(row => row.map(math))) +
          h("repeat", u.replay) + p(c.follow) + p(c.evidence) + list(books.map(named)) +
          '<p class="reader-file">' + named("node scripts/math-stress-qa.mjs --v3-sprint") + '</p>' +
          callout(u.measuredLimit, c.exclusions);
        break;
      case "about-credits":
        body = p(u.aboutBody) + p(c.build) + h("contributors", u.aiCredits) + '<p>' + named(developmentModels) +
          '</p>' + h("tools", app("modal.about.tools")) + p(app("modal.about.toolInfo")) + '<ul class="reader-tools">' +
          toolCredits.map(({ key, name }) => '<li><strong>' + esc(app(key)) + '</strong><br>' +
            named(name) + '</li>').join("") + '</ul>';
        break;
      default:
        throw new Error("No reader for " + id);
    }
    const foot = '<div class="reader-related" data-skip-search><strong>' + esc(u.related) + '</strong>' +
      neighbors[id].map(slug => link(slug)).join("") + '</div>';
    const adjacent = [i - 1, i + 1].filter(j => j >= 0 && j < chapterOrder.length).map(j => {
      const target = chapterOrder[j];
      return link(target, num(j) + " · " + title(target), ' rel="' + (j < i ? "prev" : "next") + '"');
    }).join("");
    const intro = '<div class="reader-category"><span>' + esc(u[partsFor(id)]) + '</span>' +
      '<div class="reader-jumps" data-skip-search><button data-find type="button">' + esc(u.contents) +
      '</button><button data-leave type="button" aria-label="' + esc(u.back) + '" title="' + esc(u.back) +
      '">' + (lang === "ar" ? "↪" : "↩") + ' PCT</button></div></div>';
    return '<article data-id="' + id + '" data-section="' + partsFor(id) + '" id="reader-' + lang + '-' + id + '" tabindex="-1">' + intro +
      '<h2><small dir="ltr">' + num(i) + ' / </small>' + esc(c.title) + '</h2>' + route(id) +
      body + foot + '<footer class="reader-adjacent" data-skip-search>' + adjacent + '</footer></article>';
  }).join("\n");
  assert.equal(used.size, 73, lang + " missing a screen");
  const printContents = '<section class="reader-paper-index"><h2>' + esc(u.contents) + '</h2><div>' +
    parts.map(([part, ids]) => '<section><h3>' + esc(u[part]) + '</h3>' +
      ids.map(id => '<a href="#reader-' + lang + '-' + id + '"><bdi dir="ltr">' +
        num(chapterOrder.indexOf(id)) + '</bdi> ' + esc(title(id)) + '</a>').join("") + '</section>').join("") +
    '</div></section>';
  return { nav, articles, printContents };
}
