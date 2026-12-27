import { preferLastApp } from "./instrument-start-qa.mjs";
import assert from "node:assert/strict";
import { parseLocalizedNumber, splitLocalizedList, formatLocaleScalarInput, translateNumberDraft } from "../web/src/locale-number.js";
import { I18N_CATALOGS } from "../web/src/i18n-catalogs.js";
import {
  distributionInput, distributionResults, referencedResults, isDistributionValue,
} from "../web/src/tools/distribution-data.js";

const quantiles = {
  ja: "｛０．２５、０．７５、０．９９｝", "zh-Hans": "０．２５，０．７５，０．９９",
  ko: "０．２５；０．７５；０．９９", ar: "٠٫٢٥؛٠٫٧٥؛٠٫٩٩", de: "0,25;0,75;0,99",
};

function checkDataColumns() {
  const locales = Object.keys(I18N_CATALOGS);
  for (const from of locales) for (const to of locales) {
    if (from === to) continue;
    const numbers = ["1.5", "1.234", "-0.3e-4"];
    const entries = numbers.map(n => formatLocaleScalarInput(n, from));
    const one = translateNumberDraft(entries[1], from, to);
    assert.equal(parseLocalizedNumber(one.raw, to).canonical, "1.234", from + " → " + to);
    assert.equal(one.locale, to);
    const exponent = translateNumberDraft(entries[1] + "e-", from, to);
    assert.equal(parseLocalizedNumber(exponent.raw + "2", to).canonical, "1.234e-2");
    for (const start of ["1.", "1.2"]) {
      const typed = formatLocaleScalarInput(start, from);
      const rest = start === "1." ? "234" : "34";
      const next = translateNumberDraft(typed, from, to);
      assert.equal(next.raw, formatLocaleScalarInput(start, to), from + " → " + to + " editing");
      assert.equal(parseLocalizedNumber(next.raw + rest, to).canonical, "1.234");
      const pending = translateNumberDraft("0; " + typed, from, to, true);
      assert.deepEqual(splitLocalizedList(pending.raw + rest, to).values, ["0", "1.234"]);
    }
    const series = translateNumberDraft(entries.join("; "), from, to, true);
    assert.deepEqual(splitLocalizedList(series.raw, to).values, numbers);
    assert.equal(series.locale, to);
  }
  assert.deepEqual(translateNumberDraft("1,5", "en", "de"), { raw: "1,5", locale: "en" });
  assert.deepEqual(translateNumberDraft("1,5", "en", "de", true, 3), { raw: "1,5", locale: "en" });
  assert.deepEqual(translateNumberDraft("1,234", "en", "de"), { raw: "1234", locale: "de" });
  for (const invalid of ["", "1e800", "2i", "(3)", ["1", "3+2"], [], Array(1000).fill("1")])
    assert.equal(isDistributionValue(invalid), false);
  for (const [lang, values] of Object.entries(quantiles)) {
    assert.deepEqual(splitLocalizedList(values, lang).values, ["0.25", "0.75", "0.99"]);
    assert.equal(parseLocalizedNumber(values, lang).ok, false);
  }
  assert.deepEqual(splitLocalizedList("１，２３４", "ja").values, ["1234"]);
  assert.deepEqual(splitLocalizedList("１，２３４；５，６７８", "zh-Hans").values, ["1234", "5678"]);
  assert.deepEqual(splitLocalizedList("１，２５；２，５", "de").values, ["1.25", "2.5"]);
  const normal = { family: { kind: "normal" }, query: { kind: "interval" } };
  assert.deepEqual(distributionResults(normal, { value: 0.5, bounds: { zUp: 1 } }),
    { p: "0.5", zLow: null, zUp: "1" });
  const inverse = { family: { kind: "studentT" }, queries: [{ kind: "inverse" }, { kind: "inverse" }] };
  assert.deepEqual(distributionResults(inverse, { probabilities: [{ value: 0 }, { endpoint: "Infinity" }] }),
    { xInv: null }, "Never shift indices when a quantile is infinite");
  const vars = { p: ["0.1", "0.3"], zUp: "2", P: "8" };
  assert.deepEqual(referencedResults("P+exp(1)+pi", vars), {});
  assert.deepEqual(referencedResults("2p[2]+zUp", vars), { p: vars.p, zUp: "2" });
  assert.deepEqual(distributionInput("2p[2]+zUp", vars), { expression: "2(0.3)+zUp" });
  assert.deepEqual(referencedResults("2e3p[2]+3E-2zUp", vars), { p: vars.p, zUp: "2" });
  assert.deepEqual(distributionInput("2e3p[1]", vars), { expression: "2e3(0.1)" });
  assert.throws(() => distributionInput("p[1]", { p: ["2+3"] }, key => key), /sci.distributionMissing/);
  for (const source of ["p[0]", "p[3]", "2p", "zUp[1]", "tLow"])
    assert.throws(() => distributionInput(source, vars, key => key), /sci.distribution/);
}

async function checkLanguageChange(browser, server) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const field = id => page.locator("#sci-distribution-" + id);
  const key = id => page.locator('[data-key-id="' + id + '"]').evaluate(button => button.click());
  const load = async code => {
    await page.goto(server.url + "/?view=scientific&lang=" + code);
    await page.waitForSelector("html[data-engine-ready=true]");
  };
  const switchTo = async code => {
    await page.evaluate(lang => {
      const setting = document.getElementById("settingsLangSelect");
      setting.value = lang;
      setting.dispatchEvent(new Event("change", { bubbles: true }));
    }, code);
    await page.waitForFunction(lang => document.documentElement.lang === lang, code);
  };
  try {
    await load("de");
    await preferLastApp(page);
    await key("home");
    await key("3");
    await field("x").fill("1,5");
    await field("sigma").fill("1,234");
    await page.waitForFunction(() => {
      const saved = JSON.parse(localStorage.getItem("pcalc:instrument:main"))?.document.forms?.distribution;
      return saved?.fields.sigma === "1,234" && saved.numberLocales?.sigma === "de";
    });
    await load("ja");
    assert.equal(await field("x").inputValue(), "1.5");
    assert.equal(await field("sigma").inputValue(), "1.234");
    await field("sigma").evaluate(x => { x.focus(); x.setSelectionRange(1, 2, "backward"); });
    await switchTo("de");
    assert.deepEqual(await field("sigma").evaluate(x =>
      [x.value, x === document.activeElement, x.selectionStart, x.selectionEnd, x.selectionDirection]),
      ["1,234", true, 1, 2, "backward"]);
    await switchTo("ja");
    await key("exe");
    await page.waitForSelector(".distribution-answer");
    const value = await page.locator(".distribution-answer strong").textContent();
    assert(Math.abs(Number(value) - 0.8879235496620782) < 1e-14);
    await page.locator(".distribution-details summary").tap();
    await switchTo("zh-Hans");
    assert.equal(await page.locator(".distribution-answer strong").textContent(), value);
    assert(await page.locator(".distribution-details").evaluate(e => e.open));
    assert((await page.locator(".distribution-details").innerText()).includes(I18N_CATALOGS["zh-Hans"]["sci.distFinite"]));
    assert((await page.locator(".lcd-stat-result [aria-label]").first().getAttribute("aria-label"))
      .includes(I18N_CATALOGS["zh-Hans"]["sci.graph"]));
    await key("prev");
    // An unfinished or invalid draft cannot turn into a valid number on its own.
    await field("sigma").fill("1,5");
    await switchTo("de");
    await key("exe");
    await page.waitForSelector(".sci-workform .field-error:not(:empty)");
    assert.equal(await field("sigma").inputValue(), "1,5");
    assert.equal(await page.locator(".distribution-answer").count(), 0);
    await field("sigma").fill("1,50");
    await key("exe");
    await page.waitForSelector(".distribution-answer");
    assert(Math.abs(Number(await page.locator(".distribution-answer strong").textContent()) - 0.8413447460685429) < 1e-14);
    // A cancelled candidate is not an edit. An accepted correction belongs
    // to the locale in which that composition began, even if the UI moved on.
    await key("prev");
    await switchTo("zh-Hans");
    await field("sigma").fill("1,6");
    await switchTo("de");
    await field("sigma").evaluate(node => {
      node.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
      node.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "" }));
    });
    await key("exe");
    await page.waitForSelector(".sci-workform .field-error:not(:empty)");
    assert.equal(await field("sigma").inputValue(), "1,6");
    await field("sigma").evaluate(node => {
      node.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
      node.value = "1,50";
      node.dispatchEvent(new InputEvent("input", { bubbles: true, isComposing: true, data: node.value }));
    });
    await switchTo("ja");
    assert.equal(await field("sigma").inputValue(), "1,50");
    await field("sigma").evaluate(node => {
      node.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: node.value }));
      document.querySelector('[data-key-id="exe"]').click();
    });
    await page.waitForSelector(".distribution-answer");
    assert(Math.abs(Number(await page.locator(".distribution-answer strong").textContent()) - 0.8413447460685429) < 1e-14);
  } finally {
    await page.close();
  }
}

export async function verifyDistributionData(browser, server) {
  checkDataColumns();
  await checkLanguageChange(browser, server);
  for (const lang of ["ja", "zh-Hans", "ko", "ar", "de"]) {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const words = I18N_CATALOGS[lang];
    const keys = (...list) => page.evaluate(ids => {
      for (const id of ids) document.querySelector('[data-key-id="' + id + '"]').click();
    }, list);
    const open = async app => {
      await keys("home");
      await page.locator("#sciHomeGrid [data-app=" + app + "]").tap();
    };
    const input = page.locator("#sciExprInput");
    const field = id => page.locator("#sci-distribution-" + id);
    const names = page.locator(".distribution-reuse button");
    const submit = async (query, x, lo) => {
      await field("query").selectOption(query);
      assert.equal(await field("lo").isVisible(), query === "interval");
      if (lo !== undefined) await field("lo").fill(lo);
      await field("x").fill(x);
      await keys("exe");
      await page.waitForSelector(".distribution-answer");
    };
    const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem("pcalc:instrument:main")).document);
    const waitSave = async () => page.waitForFunction(() =>
      document.querySelector("#sessionPersistBanner")?.dataset.state === "saved");
    const run = async source => {
      await input.fill(source);
      await keys("exe");
      await page.waitForFunction(expression => {
        const d = JSON.parse(localStorage.getItem("pcalc:instrument:main"))?.document;
        return d?.worksheet?.at(-1)?.source === expression || sciExprInput.getAttribute("aria-invalid") === "true";
      }, source);
      assert.notEqual(await input.getAttribute("aria-invalid"), "true", source + " " + await page.locator("#sciError").textContent());
      return (await saved()).worksheet.at(-1);
    };
    try {
      await page.goto(server.url + "/?view=scientific&scale=150&lang=" + lang);
      await page.waitForSelector("html[data-engine-ready=true]");
      await preferLastApp(page);
      await open("distribution");
      assert.equal(await field("lo").isVisible(), false);
      await field("mean").fill("4");
      await field("sigma").fill("2");
      await submit("interval", lang === "ar" ? "٨" : lang === "de" ? "8,0" : "８", "-2");
      const preview = page.locator("#historyList .history-result").first();
      await preview.waitFor({ state: "attached" });
      assert.match(await preview.textContent(), /^P\(.+ ≤ X ≤ .+\) ≈ /);
      assert.deepEqual(await names.evaluateAll(b => b.map(x => x.dataset.resultName)), ["p", "zLow", "zUp"]);
      assert(await names.evaluateAll(buttons => buttons.every(b => b.offsetWidth >= 36 && b.offsetHeight >= 30)));
      assert.equal(await page.locator(".distribution-details").getAttribute("open"), null);
      await page.locator(".distribution-details summary").tap();
      assert((await page.locator(".distribution-details").innerText()).includes(words["sci.distFinite"]));
      await names.nth(1).tap();
      assert.equal(await input.inputValue(), "zLow");
      assert.equal((await run("zLow+7")).value, "4");
      const data = (await saved()).variableData;
      assert.equal(data.zLow, "-3");
      assert.equal(data.zUp, "2");
      assert(Math.abs(Number(data.p) - 0.9758999700201907) < 1e-15);
      await keys("ac", "catalog", "9", "0", "1");
      assert.equal(await input.inputValue(), "p");
      await page.reload();
      await page.waitForSelector("html[data-engine-ready=true]");
      assert.equal((await run("100p")).value, "97.58999700201907");
      if (lang === "ja") {
        assert.equal((await run("7→P")).value, "7");
        assert.equal((await run("P+p")).value, "7.9758999700201907");
        // Hold the real plotting request until the user has returned to the
        // parameters. The old result may finish but must never steal the tab.
        await page.evaluate(() => {
          const send = Worker.prototype.postMessage;
          Worker.prototype.postMessage = function(message, ...rest) {
            if (message?.op !== "calc.stats" || JSON.parse(message.req).action !== "distributionBatch")
              return send.call(this, message, ...rest);
            Worker.prototype.postMessage = send;
            window.releaseSavedPlot = () => new Promise(resolve => {
              const done = event => {
                if (event.data.id !== message.id) return;
                this.removeEventListener("message", done);
                requestAnimationFrame(() => resolve(event.data.ok));
              };
              this.addEventListener("message", done);
              send.call(this, message, ...rest);
            });
          };
        });
        await open("distribution");
        await page.waitForFunction(() => typeof window.releaseSavedPlot === "function");
        assert.equal(await field("action").count(), 0);
        await keys("prev");
        await field("x").focus();
        assert(await page.evaluate(() => window.releaseSavedPlot()));
        assert(await field("x").evaluate(e => e === document.activeElement));
        assert.equal(await field("x").inputValue(), "８");
        await submit("cdf", "4");
        await names.first().tap();
        const half = await run("p(2)");
        assert.equal(half.value, "1");
        assert.equal(half.bindings.p, "0.5");
        assert.equal((await saved()).variableData.zLow, undefined);
        assert.equal((await saved()).symbols.P, "7");
        await open("distribution");
        if (!await field("action").isVisible()) await keys("prev");
        await submit("invNormCenter", "0.95");
        await waitSave();
        const { x1InvN, x2InvN } = (await saved()).variableData;
        assert(Math.abs(+x1InvN - 0.080072030919892) < 1e-12);
        assert(Math.abs(+x2InvN - 7.919927969080108) < 1e-12);
        await keys("prev");
        await submit("inverse", "0.5");
        await waitSave();
        assert.equal((await saved()).variableData.x1InvN, "4");
        assert.equal((await saved()).variableData.x2InvN, undefined);
        await keys("prev");
        await submit("inverse", "1");
        assert.equal(await page.locator(".distribution-answer strong").textContent(), "+∞");
        assert.equal(await names.count(), 0);
        await waitSave();
        assert.equal((await saved()).variableData.x1InvN, undefined);
        await keys("prev");
        await field("action").selectOption("studentT");
        await submit("interval", "2", "-1");
        await waitSave();
        assert.equal((await saved()).variableData.tLow, "-1");
        assert.equal((await saved()).variableData.tUp, "2");
      } else await open("distribution");
      if (!await field("action").isVisible()) await keys("prev");
      await field("action").selectOption("binomial");
      await field("n").fill("2");
      await submit("inverse", quantiles[lang]);
      await names.first().tap();
      assert.equal((await run("xInv[2]+xInv[3]")).value, "3");
      assert.deepEqual((await run("xInv")).values, ["0", "1", "2"]);
      await input.fill("xInv[4]");
      await keys("exe");
      await page.waitForSelector("#sciExprInput[aria-invalid=true]");
      assert.equal(await page.locator("#sciError").textContent(), words["sci.distributionIndex"].replace("{{name}}", "xInv"));
      if (lang === "ja") assert.equal((await saved()).symbols.P, "7");
      assert.deepEqual(errors, []);
    } finally {
      await page.close();
    }
  }
  console.log("Distribution QA passed for reusable results, tails, lists, memory P, localized data and reload.");
}
