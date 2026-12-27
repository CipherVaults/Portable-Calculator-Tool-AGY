// Use only the shipped entry controls, displayed fields and visible notes.
// A test that bypasses localized parsing cannot catch premature rounding.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium } from "playwright-core";
import { startStaticServer } from "./serve-web.mjs";
import { findLocalBrowser } from "./browser-boot.mjs";
import { checkOrdinaryTails, checkTailArea, checkSignedTail } from "./plot-tail-qa.mjs";
import { checkDiscrete } from "./discrete-statistics-qa.mjs";
import { statsDriver } from "./stats-workbench-qa.mjs";
import { fullHistoryResult } from "../web/src/engine.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const single = process.argv.includes("--single");
const languages = ["en", "ar", "es", "fr", "de", "pt-BR", "it", "ru", "tr", "zh-Hans", "ja", "ko"];
const selected = process.argv.includes("--quick") ? ["en", "ar", "de", "ja"] : languages;
const output = join(process.env.PCT_MATH_QA_DIR || join(root, "target", "math-stress"),
  single ? "decimal-entry-single" : "decimal-entry");
mkdirSync(output, { recursive: true });

// An earlier version retained two complete working lines next to its
// 512-code-point Statistics preview. Never substitute unrelated text.
function checkPriorStatistics() {
  const preview = "𝜎".repeat(512), full = preview + " = 2";
  const old = {
    tool: "scientific", expression: "Z", result: preview,
    inputs: { workbench: "stat", statTab: "tests" }, ref: { traceLines: ["Z", full] },
  };
  assert.equal(fullHistoryResult(old), full);
  assert.equal(fullHistoryResult({ ...old, instrumentState: { result: "saved" } }), "saved");
  for (const changes of [
    { ref: { traceLines: ["t", full] } }, { ref: { traceLines: ["Z", "other"] } },
    { ref: { traceLines: ["Z", full, 1] } }, { ref: null }, { tool: "date" },
    { inputs: { workbench: "stat", statTab: "lists" } }, { result: "𝜎".repeat(511) },
    { inputs: { workbench: "graph" } },
  ]) {
    const row = { ...old, ...changes };
    assert.equal(fullHistoryResult(row), row.result);
  }
}
checkPriorStatistics();

function asNumber(text) {
  const plain = text.trim().replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 1632))
    .replace(/[,٫]/g, ".").replace(/−/g, "-");
  assert(plain && Number.isFinite(Number(plain)), "Missing or invalid number " + text);
  return Number(plain);
}

function localList(lang, values) {
  const raw = values.join(" ; ");
  if (lang === "ar") return raw.replace(/[0-9]/g, n => "٠١٢٣٤٥٦٧٨٩"[n])
    .replaceAll(".", "٫").replaceAll(";", "؛");
  return ["es", "fr", "de", "pt-BR", "it", "ru", "tr"].includes(lang) ? raw.replaceAll(".", ",") : raw;
}

async function exercise(browser, url, lang) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  const messages = JSON.parse(readFileSync(join(root, "web", "i18n", lang + ".json"), "utf8"));
  const loc = q => page.locator(q);
  const key = id => loc('[data-key-id="' + id + '"]').click();
  const stats = async () => {
    await key("home");
    await loc('[data-app="stat"]').click();
  };
  const card = loc("#card-scientific");
  async function parameters() {
    let direction = "next";
    for (let i = 0; i < 9; i++) {
      if (await card.getAttribute("data-lcd-tab") === "parameters") return;
      if (await loc("#sciLcdSoftbar button:last-child").isDisabled()) direction = "prev";
      await key(direction);
    }
    throw Error("Could not reach the Statistics parameters");
  }
  const record = { lang };
  try {
    await page.goto(url + "?view=scientific&lang=" + lang);
    await loc('html[data-engine-ready="true"]').waitFor({ timeout: 30000 });
    assert.equal(await loc("html").getAttribute("lang"), lang);
    await stats();
    await parameters();
    await loc("#sci-stat-action").selectOption("summary");
    const field = loc("#sci-stat-values");
    const lcd = loc(".lcd-content");
    // Distinct absolute measurements map to the same double here. Do not
    // publish a standard deviation of zero or leave an old result visible.
    await field.fill(localList(lang, ["100000000000000000000.1", "100000000000000000000.2"]));
    await key("exe");
    await lcd.locator(".field-error").filter({ hasText: messages["sci.spreadLimit"] }).waitFor();
    assert.equal(await lcd.locator(".book-stats").count(), 0);
    await field.fill(localList(lang, ["1000000000000.3", "1000000000000.4", "1000000000000.5"]));
    let start = performance.now();
    await key("exe");
    const spread = lcd.locator(".book-stats dt").filter({ hasText: /^sx$/ }).locator("+ dd");
    await spread.waitFor();
    record.summaryMs = Math.round(performance.now() - start);
    record.sample = asNumber(await spread.textContent());
    assert(Math.abs(record.sample - 0.1) < 1e-13, "Sample standard deviation " + record.sample);
    const result = await lcd.textContent();
    for (const name of ["sci.centeredMethod", "sci.centeredNote", "sci.varianceDivisor"])
      assert(result.includes(messages[name]), "Missing localized summary note " + name);
    assert(!result.includes("shiftedWeightedMoments"));

    await stats();
    const g = statsDriver(page);
    await g.tab("lists");
    async function list(id, values) {
      await g.edit("list", id);
      await g.reveal(g.field("batch"));
      await g.field("batch").fill(localList(lang, values));
      await g.action("saveList").click();
      await g.pane.locator(".stat-feedback").waitFor();
    }
    await list(1, [1, 1, 1, 2, 2, 2]);
    await list(2, [1, 2, 3, 4, 5, 6].map(i => "1000000000000." + i));
    await g.tab("tests");
    await g.edit("test", "anova1");
    await g.edit("sample", 1);
    await g.edit("sample2", 2);
    start = performance.now();
    await g.run();
    record.anovaMs = Math.round(performance.now() - start);
    for (const scope of [g.pane, g.lcd]) {
      const f = asNumber(await scope.locator('[data-stat-result="statistic"]').textContent());
      assert(Math.abs(f - 13.5) < 1e-12, "One-way F " + f);
      const note = scope.locator('[data-stat-precision="decimal34"]');
      assert.equal(await note.textContent(), messages["sci.centeredNote"]);
      record.f = f;
      const fraction = await checkTailArea(scope, messages, asNumber);
      if (record.tail !== undefined) assert.equal(fraction, record.tail);
      record.tail = fraction;
    }
    await g.reveal(g.pane.locator('[data-stat-precision="decimal34"]'));
    await g.pane.locator('[data-stat-precision="decimal34"]').waitFor();
    if (["ar", "en", "ja", "zh-Hans"].includes(lang))
      await page.screenshot({ path: join(output, lang + ".png") });
    // The comparison value moves with the sample. Converting first to a
    // JS number puts the answer on the other side of 0.05.
    const local = text => localList(lang, [text]);
    const numericText = text => text.replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 1632))
      .replace(/[,٫]/g, ".").replace(/−/g, "-");
    await g.tab("lists");
    await list(1, ["10000000000000001", "10000000000000002", "10000000000000003", "10000000000000004"]);
    await g.tab("tests");
    await g.edit("test", "t1");
    await g.edit("source", "list");
    await g.edit("sample", 1);
    await g.edit("nullMean", local("10000000000000000"));
    await g.run();
    for (const scope of [g.pane, g.lcd]) {
      const text = async k => numericText(await scope.locator('[data-stat-result="' + k + '"]').textContent());
      assert.equal(await text("estimate"), "10000000000000002.5");
      assert.equal(await text("difference"), "2.5");
      record.shiftedT = Number(await text("statistic"));
      record.shiftedP = Number(await text("p"));
      assert(Math.abs(record.shiftedT - Math.sqrt(15)) < 1e-12);
      assert(Math.abs(record.shiftedP - 0.030466291662170977) < 1e-13);
      assert.equal(await scope.locator("[data-stat-precision]").textContent(), messages["sci.momentsNote"]);
    }
    const storedMean = await g.pane.locator('[data-stat-result="estimate"]').textContent();
    await g.edit("nullMean", local("10000000000000002.5"));
    await g.run();
    assert.equal(asNumber(await g.pane.locator('[data-stat-result="p"]').textContent()), 1);
    await g.tab("intervals");
    await g.edit("interval", "z1");
    await g.edit("source", "summary");
    await g.edit("mean", local("100000000000000000000.25"));
    await g.edit("n", local("4.000000000000000001"));
    await g.edit("sigma", local("1"));
    await g.action("run").click();
    await g.pane.locator(".stat-error").waitFor();
    assert.equal(await g.pane.locator(".stat-result").count(), 0);
    await g.edit("n", local("40e-1"));
    await g.edit("level", local("0.95"));
    await g.run();
    for (const scope of [g.pane, g.lcd]) {
      const text = async k => numericText(await scope.locator('[data-stat-result="' + k + '"]').textContent());
      assert.equal(await text("estimate"), "100000000000000000000.25");
      assert.match(await text("lower"), /^99999999999999999999\.270018/);
      assert.match(await text("upper"), /^100000000000000000001\.229981/);
    }
    // Mean = 1, sample SD = sqrt(2), n = 2 gives t = 1 on one degree
    // of freedom. The two shaded tails should each occupy a quarter.
    await g.tab("lists");
    await list(1, [0, 2]);
    await g.tab("tests");
    await g.edit("test", "t1");
    await g.edit("source", "list");
    await g.edit("sample", 1);
    await g.edit("nullMean", local("0"));
    await g.run();
    record.tShaded = await checkSignedTail(g.pane, messages, asNumber);
    assert.equal(await checkSignedTail(g.lcd, messages, asNumber), record.tShaded);
    if (lang === "en") await checkOrdinaryTails(g);

    // Inspect an earlier result after a different calculation and reload.
    // Open the card through its button without depending on the dock layout.
    await page.reload();
    await loc('html[data-engine-ready="true"]').waitFor({ timeout: 30000 });
    const row = loc("#historyList .history-item").filter({ hasText: storedMean }).first();
    await row.waitFor({ state: "attached" });
    const preview = await row.locator(".history-result").textContent();
    assert(preview.includes(storedMean) && preview.endsWith("…"), preview);
    await page.evaluate(() => Object.defineProperty(navigator, "clipboard", { configurable: true,
      value: { writeText: async text => { window.statsCopy = text; } },
    }));
    await row.locator(".copy-btn").evaluate(b => b.click());
    await page.waitForFunction(() => typeof window.statsCopy === "string");
    const copied = await page.evaluate(() => window.statsCopy);
    await row.locator(".hcard-replay-btn").first().evaluate(b => b.click());
    for (const scope of [g.pane, g.lcd]) {
      const saved = scope.locator(".stat-saved");
      await saved.waitFor({ state: "attached" });
      const full = await saved.textContent();
      // The approximation marker and ellipsis belong to the History preview.
      assert(preview.startsWith("≈ "), lang);
      assert(full.startsWith(preview.slice(2, -1) + "\n"), lang);
      assert(full.includes(messages["lab.meanDifference"]), lang);
      assert(full.includes(messages["lab.scope"]), lang);
      assert.equal(copied, full, lang);
      assert(full.endsWith(messages["sci.momentsNote"]), lang);
      assert.equal(await saved.evaluate(n => n.scrollWidth <= n.clientWidth + 1), true);
      record.savedCharacters = Array.from(full).length;
    }
    record.discrete = await checkDiscrete({ g, list, local, lang, numericText, asNumber, messages });
    assert.deepEqual(errors, []);
    return record;
  } catch (error) {
    await page.screenshot({ path: join(output, lang + "-failure.png") }).catch(() => {});
    throw new Error(lang + " failed", { cause: error });
  } finally {
    await page.close();
  }
}

const server = single ? null : await startStaticServer();
let browser;
try {
  const url = single ? pathToFileURL(join(root, "target/web-single/portable-calculator-tool.html")).href
    : server.url + "/";
  browser = await chromium.launch({ executablePath: process.env.PCT_CHROMIUM || findLocalBrowser() });
  const rows = [];
  for (const lang of selected) {
    const record = await exercise(browser, url, lang);
    rows.push(record);
    console.log(JSON.stringify(record));
  }
  writeFileSync(join(output, "observations.json"), JSON.stringify({ single, browser: browser.version(), rows }, null, 2) + "\n");
  console.log("Decimal entry, refusal, recovery, decimal labels, count validation, ANOVA, shifted means, intervals and saved results OK", rows.length, single ? "single-file" : "served");
} finally {
  await browser?.close();
  await server?.close();
}
