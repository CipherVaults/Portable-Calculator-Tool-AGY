// Run against the built calculator and its saved worksheet. Check numbered
// draws independently of the generator used by Probability Simulation.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium } from "playwright-core";
import { findLocalBrowser } from "./browser-boot.mjs";
import { startStaticServer } from "./serve-web.mjs";
import { SHIPPING_LOCALES } from "./scientific-startup-qa.mjs";
import { I18N_CATALOGS } from "../web/src/i18n-catalogs.js";
import { validNumberedSeries } from "../web/src/tools/instrument-session.js";
import { statsDriver } from "./stats-workbench-qa.mjs";
import { reference } from "./numbered-draw-reference.mjs";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const single = process.argv.includes("--single");
const quick = process.argv.includes("--quick");
const directory = join(process.env.PCT_MATH_QA_DIR || join(root, "target", "math-stress"),
  single ? "numbered-draw-single" : "numbered-draw");
mkdirSync(directory, { recursive: true });

for (const step of [0, "9007199254740993", "18446744073709551615"])
  assert(validNumberedSeries({ id: 9, step }));
for (const bad of [{ id: 0, step: 0 }, { id: 10, step: 1 }, { id: 1, step: 2 ** 53 },
  { id: 1, step: "01" }, { id: 1, step: "18446744073709551616" }, { id: 1, step: 1, other: 2 }])
  assert(!validNumberedSeries(bad));

async function exercise(browser, url, lang, phone, theme) {
  const page = await browser.newPage(phone
    ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }
    : { viewport: { width: 1366, height: 812 } });
  const loc = selector => page.locator(selector);
  const key = id => loc('[data-key-id="' + id + '"]').click();
  const messages = I18N_CATALOGS[lang];
  const input = loc("#sciExprInput");
  const state = () => page.evaluate(() => JSON.parse(localStorage.getItem("pcalc:instrument:main"))?.document);
  const snap = k => page.screenshot({ path: join(directory, lang + "-" + k + ".png") });
  const ready = () => page.waitForSelector("html[data-engine-ready=true]");
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  let size = 0;
  async function execute() {
    await key("exe");
    await page.waitForFunction(n => {
      const d = JSON.parse(localStorage.getItem("pcalc:instrument:main"))?.document;
      return document.getElementById("sciExprInput").getAttribute("aria-invalid") === "true" ||
        (d?.worksheet.length === n && d.calculator.evaluated);
    }, ++size);
    assert.equal(await input.getAttribute("aria-invalid"), null, await loc("#sciError").textContent());
    return (await state()).worksheet.at(-1);
  }
  async function submit(text) {
    await key("ac");
    await input.fill(text);
    return execute();
  }
  async function reject(text) {
    const before = await state();
    await key("ac");
    await input.fill(text);
    await key("exe");
    await page.waitForSelector("#sciExprInput[aria-invalid=true]");
    assert.equal(await loc("#sciError").getAttribute("role"), "alert");
    const after = await state();
    for (const k of ["worksheet", "series", "seed"]) assert.deepEqual(after[k], before[k], text);
  }
  async function choose(token) {
    await key("ac");
    await key("catalog");
    await key("6");
    const choice = loc('#sciLcdMenu button[aria-label="' + token + '"]');
    await choice.scrollIntoViewIfNeeded();
    await choice.click();
    assert.equal(await input.inputValue(), token);
  }
  const numbers = text => text.slice(1, -1).split(", ");
  try {
    const digits = lang === "ar" ? "arabic-indic" : "latin";
    await page.goto(url + "?view=scientific&lang=" + lang + "&digits=" + digits +
      "&scale=" + (phone ? 150 : 100) + "&theme=" + theme);
    await ready();
    await key("home");
    await loc("#sciHomeGrid [data-app=calculate]").click();
    await choose("Ran#□");
    await key("1");
    const first = await execute();
    assert.equal(first.value, reference(1, 0));
    assert.equal(first.nextSeed, 1);
    assert.deepEqual((await state()).series, { id: 1, step: 1 });
    await choose("RanList#(□,□)");
    await key("2");
    await key("right");
    await key("1");
    const pair = await execute();
    assert.deepEqual(numbers(pair.special), [reference(1, 1), reference(1, 2)]);
    assert.deepEqual(pair.series, { id: 1, step: 1 });
    assert.deepEqual(pair.nextSeries, { id: 1, step: 3 });
    await page.reload();
    await ready();
    await input.waitFor();
    assert.deepEqual((await state()).series, pair.nextSeries);
    if (phone) await loc("#phoneCompanionBtn").click();
    const guide = loc(".sheet-draw-footer");
    await guide.waitFor();
    const expected = messages["sci.seriesAt"].replace("{{id}}", lang === "ar" ? "١" : "1")
      .replace("{{n}}", lang === "ar" ? "٣" : "3");
    assert((await guide.textContent()).includes(expected), expected);
    assert(!/[{}]/.test(await guide.textContent()));
    const command = guide.locator("bdi.sheet-command").first();
    assert.equal(await command.textContent(), lang === "ar" ? "Ran#٠" : "Ran#0");
    // Text content alone does not catch an Arabic digit rendered left of R.
    assert(await command.evaluate(b => {
      const range = document.createRange();
      let x = -Infinity;
      for (let i = 0; i < b.firstChild.length; i++) {
        range.setStart(b.firstChild, i);
        range.setEnd(b.firstChild, i + 1);
        const left = range.getBoundingClientRect().left;
        if (left <= x) return false;
        x = left;
      }
      return true;
    }), lang);
    assert(await loc(".sheet-review").evaluate(n => n.scrollWidth <= n.clientWidth + 1));
    const list = loc(".sheet-list");
    assert.equal(await list.getByRole("columnheader", { name: messages["lab.row"], exact: true }).count(), 1);
    assert.deepEqual((await list.locator("tbody td").allTextContents()).map(plain), numbers(pair.special));
    assert(await list.evaluate(n => [...n.querySelectorAll("td,th")].every(e => e.scrollWidth <= e.clientWidth + 1)));
    assert.equal(await list.locator(".sheet-list-index").isVisible(), phone);
    await page.evaluate(() => Object.defineProperty(navigator, "clipboard", { configurable: true,
      value: { writeText: async text => { window.copiedDraw = text; } },
    }));
    await loc(".sheet-list-head button").click();
    assert.equal(plain((await page.evaluate(() => window.copiedDraw)).split("\n")[0]), pair.special);
    await snap("continuation");
    if (phone) {
      await loc("#phoneInstrumentBtn").click();
      await page.waitForFunction(() => !history.state?.companion);
    }
    assert.equal((await submit("Ran# 1")).value, reference(1, 3));
    await reject("RanList#(2,0)");
    await reject("Ran#10");
    await reject("RanList#(2,-1)");
    await reject("Ran#0→A");
    await reject("Ran#0+1");
    await reject("RanList#(2,1.00000000000000001)");
    await reject("Ran#1/0");
    assert.equal((await submit("Ran#1")).value, reference(1, 4));
    assert.equal((await submit("Ran#9")).value, reference(9, 0));
    assert.equal((await submit("Ran#1")).value, first.value);
    const reset = await submit("Ran#0");
    assert.equal(reset.special, messages["sci.seriesReset"]);
    assert.equal(reset.value, first.value);
    assert.equal((await state()).series, undefined);
    assert.equal((await submit("Ran#1")).value, first.value);
    assert.equal((await submit("Ran#(1)")).value, "0.236455525271594524383544921875");
    assert.equal((await submit("Ran#1")).value, first.value);
    const ordinary = await submit("RanList#(1)");
    assert.equal((await state()).series, undefined);
    const fresh = await submit("Ran#1");
    assert.equal(fresh.value, first.value);
    assert.equal(fresh.nextSeed, ordinary.nextSeed);
    const difference = await submit("Ran# -1");
    assert(difference.value.startsWith("-"));
    assert.equal((await state()).series, undefined);
    assert.equal((await submit("Ran#10e-1")).value, first.value);
    if (!phone) {
      await verifyReplay({ page, state, key, input, submit, loc, snap, numbers });
    }
    assert.deepEqual(errors, []);
    return { lang, phone, theme, size: (await state()).worksheet.length };
  } catch (e) {
    console.error(lang, phone, errors, await input.inputValue().catch(() => ""), await loc("#sciError").textContent().catch(() => ""));
    await snap("issue");
    throw e;
  } finally { await page.close(); }
}

// Edit the count of an earlier draw. The later scalar depends on the
// resulting position even though there is a non-random row in between.
async function verifyReplay({ page, state, key, input, submit, loc, snap, numbers }) {
  async function recall(source, corrected) {
    const rows = loc(".sheet-previous button");
    const index = await rows.evaluateAll((buttons, raw) => buttons.findIndex(b =>
      b.querySelector(".sci-history-math")?.textContent.replace(/[٠-٩]/g, d => "٠١٢٣٤٥٦٧٨٩".indexOf(d)) === raw), source);
    assert(index >= 0, source);
    await rows.nth(index).click();
    await page.waitForFunction(s => document.querySelector("#sciExprInput")?.value === s, source);
    await input.fill(corrected);
    await key("exe");
  }
  const start = await state();
  const i = start.worksheet.length;
  await submit("RanList#(2,1)");
  await submit("23+19");
  const last = await submit("Ran#1");
  assert.equal(last.value, reference(1, 3));
  await recall("RanList#(2,1)", "RanList#(4,1)");
  await page.waitForFunction(i => {
    const d = JSON.parse(localStorage.getItem("pcalc:instrument:main"))?.document;
    return d.worksheet[i]?.source === "RanList#(4,1)" && !d.calculator.correction;
  }, i);
  const revised = await state();
  assert.equal(revised.worksheet.length, i + 3);
  assert.deepEqual(numbers(revised.worksheet[i].special), [1, 2, 3, 4].map(n => reference(1, n)));
  assert.equal(revised.worksheet[i + 1].value, "42");
  assert.equal(revised.worksheet[i + 2].value, reference(1, 5));
  assert.deepEqual(revised.series, { id: 1, step: 6 });
  assert.equal(revised.seed, start.seed);
  await snap("correction");

  const full = await submit("RanList#(999,1)");
  const expected = Array.from({ length: 999 }, (_, n) => reference(1, n + 6));
  assert.deepEqual(numbers(full.special), expected);
  await loc(".sheet-pages select").selectOption({ index: 124 });
  assert.deepEqual((await loc(".sheet-list tbody td").allTextContents()).map(plain), expected.slice(992));
  assert.equal(plain(await loc(".sheet-list tbody th").last().textContent()), "999");
  assert.deepEqual((await state()).series, { id: 1, step: 1005 });
  await page.reload();
  await page.waitForSelector("html[data-engine-ready=true]");
  await input.waitFor();
  assert.deepEqual((await state()).series, { id: 1, step: 1005 });
  assert.equal((await submit("Ran#1")).value, reference(1, 1005));

  // A later division by zero must roll back even an intervening switch.
  await submit("3→A");
  await submit("Ran#2");
  await submit("1/A");
  const before = await state();
  await recall("3→A", "0→A");
  await page.waitForSelector("#sciExprInput[aria-invalid=true]");
  await key("ac");
  const after = await state();
  for (const k of ["worksheet", "series", "seed", "symbols"]) assert.deepEqual(after[k], before[k], k);
  assert.equal((await submit("Ran#2")).value, reference(2, 1));

  // Recalculate uses today's position. Open original restores the
  // position immediately before the saved calculation, including its seed.
  const original = await submit("RanList#(3,2)");
  assert.equal((await submit("Ran#2")).value, reference(2, 5));
  const card = loc("#historyList .history-item").filter({
    has: loc(".history-inputs").filter({ hasText: "RanList#(3,2)" }),
  }).first();
  await card.waitFor({ state: "attached" });
  const id = await card.getAttribute("data-entry-id");
  assert(id);
  const actions = loc('#historyList [data-entry-id="' + id + '"] .hcard-replay-btn');
  assert.equal(await actions.count(), 2);
  await actions.last().evaluate(button => button.click());
  await page.waitForFunction(() => JSON.parse(localStorage.getItem("pcalc:instrument:main"))?.document?.series?.step === 9);
  const replayed = await state();
  assert.deepEqual(numbers(replayed.worksheet.at(-1).special), [6, 7, 8].map(n => reference(2, n)));
  await actions.first().evaluate(button => button.click());
  await page.waitForFunction(() => JSON.parse(localStorage.getItem("pcalc:instrument:main"))?.document?.series?.step === 2);
  const restored = await state();
  assert.equal(restored.calculator.special, original.special);
  assert.equal(restored.seed, original.seed);
  assert.deepEqual(restored.series, original.series);
  assert.equal(restored.worksheet.length, replayed.worksheet.length);
  await snap("original");

  // A Statistics formula starts at the beginning and does not consume
  // the current position of Calculate, even for the same series.
  await key("home");
  await loc("#sciHomeGrid [data-app=stat]").click();
  const g = statsDriver(page);
  await g.tab("lists");
  await g.edit("formula", "RanList#(3,2)");
  const previous = await g.field("batch").inputValue();
  await g.action("fill").click();
  await page.waitForFunction(text => {
    const field = document.querySelector('#sciWbSolverPane [data-stat-field="batch"]');
    return field?.value && field.value !== text;
  }, previous);
  const raw = plain(await g.field("batch").inputValue()).replaceAll("٫", ".").replace(/,(?=\d)/g, ".");
  assert.deepEqual(raw.split(/[,;؛،]\s+/), [0, 1, 2].map(n => reference(2, n)));
  assert.deepEqual((await state()).series, { id: 2, step: 2 });
  await snap("fill");
}
function plain(text) {
  return text.replace(/[٠-٩]/g, d => "٠١٢٣٤٥٦٧٨٩".indexOf(d));
}

const server = single ? null : await startStaticServer();
let browser;
try {
  const url = single ? pathToFileURL(join(root, "target/web-single/portable-calculator-tool.html")).href : server.url + "/";
  browser = await chromium.launch({ executablePath: process.env.PCT_CHROMIUM || findLocalBrowser() });
  const results = [];
  for (const [i, lang] of (quick ? ["en", "ar", "de", "ja"] : SHIPPING_LOCALES).entries()) {
    const result = await exercise(browser, url, lang, i % 2 === +single, ["retro", "daylight", "terminal"][i % 3]);
    results.push(result);
    console.log(lang, result.phone ? "phone" : "desktop", result.size, "rows");
  }
  writeFileSync(join(directory, "checks.json"), JSON.stringify(results, null, 2) + "\n");
} finally {
  await browser?.close();
  await server?.close();
}
