// Use only the shipped entry controls, displayed fields and visible notes.
// A test that bypasses localized parsing cannot catch premature rounding.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium } from "playwright-core";
import { startStaticServer } from "./serve-web.mjs";
import { findLocalBrowser } from "./browser-boot.mjs";
import { checkOrdinaryTails, checkTailArea } from "./plot-tail-qa.mjs";
import { statsDriver } from "./stats-workbench-qa.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const single = process.argv.includes("--single");
const languages = ["en", "ar", "es", "fr", "de", "pt-BR", "it", "ru", "tr", "zh-Hans", "ja", "ko"];
const selected = process.argv.includes("--quick") ? ["en", "ar", "de", "ja"] : languages;
const output = join(process.env.PCT_MATH_QA_DIR || join(root, "target", "math-stress"),
  single ? "decimal-entry-single" : "decimal-entry");
mkdirSync(output, { recursive: true });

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
    if (lang === "en") await checkOrdinaryTails(g);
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
  console.log("Decimal entry, refusal, recovery and ANOVA OK", rows.length, single ? "single-file" : "served");
} finally {
  await browser?.close();
  await server?.close();
}
