// Check a live worksheet, its saved values and the separate Distribution form.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium } from "playwright-core";
import { findLocalBrowser } from "./browser-boot.mjs";
import { startStaticServer } from "./serve-web.mjs";
import { SHIPPING_LOCALES } from "./scientific-startup-qa.mjs";
import { I18N_CATALOGS } from "../web/src/i18n-catalogs.js";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const single = process.argv.includes("--single");
const quick = process.argv.includes("--quick");
const directory = join(process.env.PCT_MATH_QA_DIR || join(root, "target", "math-stress"),
  single ? "distribution-precision-single" : "distribution-precision");
mkdirSync(directory, { recursive: true });

// Check the actual request and the committed probability, not just the label.
// For discrete data, "at least k" includes the probability mass at k.
async function verifyDiscreteTails(page, messages) {
  const field = id => page.locator("#sci-distribution-" + id);
  const key = id => page.locator('[data-key-id="' + id + '"]').click();
  const ask = async (family, params, x, relation = "rightInclusive") => {
    if (await field("action").inputValue() !== family) await field("action").selectOption(family);
    await field("query").selectOption(relation);
    const label = messages[relation === "survival" ? "sci.queryAbove" : "sci.queryAtLeast"];
    assert.equal(await field("x").evaluate(n => n.parentElement.firstElementChild.textContent), label);
    for (const [id, value] of Object.entries(params)) await field(id).fill(value);
    await field("x").fill(x);
    await key("exe");
    const result = page.locator(".distribution-answer");
    await result.waitFor();
    assert((await result.textContent()).includes(relation === "survival" ? "X >" : "X ≥"));
    await page.waitForFunction(([op, query]) => {
      const doc = JSON.parse(localStorage.getItem("pcalc:instrument:main"))?.document;
      const form = doc?.forms?.distribution;
      return form?.op === op && form.fields?.query === query &&
        document.querySelector("#sessionPersistBanner")?.dataset.state === "saved";
    }, [family, relation]);
    const value = await page.evaluate(() =>
      JSON.parse(localStorage.getItem("pcalc:instrument:main")).document.variableData.p);
    await key("prev");
    return value;
  };
  for (const family of ["normal", "studentT", "chiSquare", "f"]) {
    await field("action").selectOption(family);
    assert.equal(await field("query").locator('option[value="rightInclusive"]').count(), 0);
  }
  const four = { n: "4", p: "5e-1" };
  assert.equal(await ask("binomial", four, "2", "survival"), "0.3125");
  assert.equal(await ask("binomial", four, "2"), "0.6875");
  // Use an exponent so the same input works in decimal-comma locales.
  assert.deepEqual(await ask("binomial", four, "0;2;25e-1;4;5"), ["1", "0.6875", "0.3125", "0.0625", "0"]);
  assert.equal(Number(await ask("binomial", { n: "100" }, "100")), 2 ** -100);
  assert.match(await ask("binomial", { n: "2000" }, "2000"), /^8\.7098098162\d+[Ee]-603$/);
  assert(Math.abs(Number(await ask("poisson", {lambda:"2"}, "2")) - (1 - 3 * Math.exp(-2))) < 1e-14);
  assert.equal(Number(await ask("geometric", {p:"5e-1"}, "1")), 1);
  const hyper = { population:"4", successes:"2", draws:"2" };
  assert(Math.abs(Number(await ask("hypergeometric", hyper, "2")) - 1 / 6) < 1e-14);
  // A decimal just above an atom must not silently round down to that atom.
  await field("x").fill("200000000000000001e-17");
  await key("exe");
  await page.locator(".sci-workform .field-error:not(:empty)").waitFor();
  assert.equal(await page.locator(".distribution-answer").count(), 0);
}

async function exercise(browser, url, lang, phone, theme) {
  const page = await browser.newPage(phone
    ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }
    : { viewport: { width: 1366, height: 812 } });
  page.setDefaultTimeout(12000);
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
  try {
    const digits = lang === "ar" ? "arabic-indic" : "latin";
    await page.goto(url + "?view=scientific&lang=" + lang + "&digits=" + digits +
      "&scale=" + (phone ? 150 : 100) + "&theme=" + theme);
    await ready();
    await key("home");
    await loc("#sciHomeGrid [data-app=calculate]").click();
    const normal = "normalCdf(-40,0,1)";
    const first = await submit(normal);
    const tiny = /^3\.6558935409\d+[Ee]-350$/;
    assert.match(first.value, tiny);
    assert.equal(first.capsule.exactness, "approximate");
    assert.equal(first.capsule.arithmeticTier, "mixed");
    assert.equal(await loc("#sciError").getAttribute("role"), "status");
    assert((await loc("#sciError").textContent()).includes(messages["sci.distScaled"]));
    const shown = await loc("#sciDisplay").textContent();
    assert.match(shown, /350|٣٥٠/);
    const card = loc("#historySection .history-item").filter({ hasText: normal }).first();
    assert.match(await card.locator(".history-result").textContent(), /^≈ /);
    await card.locator("button[aria-expanded]").evaluate(button => button.click());
    assert((await card.locator(".history-working-panel li").first().textContent()).includes(" ≈ "));
    await snap("normal");
    await page.reload();
    await ready();
    const saved = await state();
    assert.equal(saved.worksheet.at(-1).value, first.value);
    assert.equal((await submit("Ans*10^350")).value, first.value.split(/[Ee]/)[0]);
    assert(Math.abs(Number((await submit("ln(" + normal + ")")).value) + 804.6084420137538) < 1e-12);
    assert.match((await submit("normalPdf(40,0,1)")).value, /^1\.4632702508\d+[Ee]-348$/);
    const centered = await submit("normalCdf(1.0000000000000001,1,1e-16)");
    assert(Math.abs(Number(centered.value) - 0.8413447460685429) < 5e-15);
    await reject("normalCdf(-215,0,1)");
    assert((await loc("#sciError").textContent()).includes(messages["sci.distBound"]));
    const positions = async selector => loc(selector).evaluate(el => {
      const text = el.firstChild;
      const range = document.createRange();
      return [...text.data].map((c, i) => {
        range.setStart(text, i);
        range.setEnd(text, i + 1);
        const r = range.getBoundingClientRect();
        return { c, x: r.x, y: r.y };
      });
    });
    const order = await positions("#sciError bdi");
    assert.equal(order[0].c, "<");
    assert(order.every(({ x, y }, i) => !i || y > order[i-1].y || x >= order[i-1].x), JSON.stringify(order));
    await snap("bound");
    assert.equal((await submit("Ans")).value, centered.value);
    await reject("normalPdf(0,0,1e-400)");
    assert.equal(await loc("#sciError").textContent(), messages["sci.spreadLimit"]);
    await reject("normalPdf(0,0,0)");
    assert.equal(await loc("#sciError").textContent(), messages["sci.positiveSigma"]);
    await reject("binomialPmf(1.0000000000000001,1,0.5)");
    await reject("binomialCdf(2,0.99999999999999999,0.5)");
    for (const p of ["1.0000000000000001", "0.99999999999999999", "1e-501"]) {
      await reject("binomialCdf(2,1," + p + ")");
      assert.equal(await loc("#sciError").textContent(), messages["sci.probabilityRange"]);
    }
    assert.equal((await submit("binomialCdf(2.0,1,1)")).value, "0");
    assert.equal((await submit("binomialPmf(2e1,-1,0.5)")).value, "0");
    const rare = await submit("binomialPmf(2000,0,0.5)");
    assert.match(rare.value, /^8\.7098098162\d+[Ee]-603$/);
    assert.equal((await submit("Ans*10^603")).value, rare.value.split(/[Ee]/)[0]);
    await key("home");
    await loc("#sciHomeGrid [data-app=distribution]").click();
    const field = name => loc("#sci-distribution-" + name);
    const run = async () => {
      await key("exe");
      await loc(".distribution-answer").waitFor();
      await page.waitForFunction(() =>
        document.querySelector("#sessionPersistBanner")?.dataset.state === "saved");
      return (await state()).variableData;
    };
    await field("query").selectOption("cdf");
    await field("x").fill("-40");
    assert.equal((await run()).p, first.value);
    await key("prev");
    await field("mean").fill("10000000000000001");
    await field("x").fill("10000000000000002");
    const shifted = await run();
    assert.equal(shifted.p, centered.value);
    assert.equal(shifted.zUp, "1");
    await key("prev");
    await field("action").selectOption("binomial");
    await field("query").selectOption("density");
    await field("n").fill("2000");
    await field("x").fill("0");
    const discrete = await run();
    assert.equal(discrete.p, rare.value);
    await snap("binomial");
    await key("prev");
    await field("n").fill("100000");
    const bounded = await run();
    assert.equal(bounded.p, undefined);
    const glyphs = await positions(".distribution-answer strong");
    assert.equal(glyphs[0].c, "<");
    assert(glyphs.every(({ x, y }, i) => !i || y > glyphs[i-1].y || x >= glyphs[i-1].x), JSON.stringify(glyphs));
    await snap("binomial-bound");
    assert.equal(await loc('.distribution-reuse [data-result-name="p"]').count(), 0);
    assert((await loc(".distribution-details").textContent()).includes(messages["sci.distBound"]));
    await key("prev");
    await verifyDiscreteTails(page, messages);
    assert.deepEqual(errors, []);
    return { lang, phone, theme, size };
  } catch (e) {
    console.error(lang, phone, errors, await input.inputValue().catch(() => ""), await loc("#sciError").textContent().catch(() => ""));
    await snap("issue");
    throw e;
  } finally { await page.close(); }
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
