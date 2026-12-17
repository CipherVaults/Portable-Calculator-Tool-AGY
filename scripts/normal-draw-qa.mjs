// Exercise the built calculator. Check the parameters with a known seed
// so a finite answer from the wrong distribution cannot pass the test.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium } from "playwright-core";
import { startStaticServer } from "./serve-web.mjs";
import { findLocalBrowser } from "./browser-boot.mjs";
import { statsDriver } from "./stats-workbench-qa.mjs";
import { SHIPPING_LOCALES } from "./scientific-startup-qa.mjs";
import { normalOrderTag, savedWorksheetSource } from "../web/src/tools/worksheet.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const single = process.argv.includes("--single");
const quick = process.argv.includes("--quick");
const out = join(process.env.PCT_MATH_QA_DIR || join(root, "target", "math-stress"),
  single ? "normal-draw-single" : "normal-draw");
mkdirSync(out, { recursive: true });

// With seed 1, the first three standardized values of PCT's Box-Muller
// sampler have these values. These are not the physical device's sequence.
const z = [-0.03426732179185095, -2.500067493369869, 0.08772246831488666];
function match(values, sigma, mean) {
  assert.equal(values.length, z.length);
  for (const [i, text] of values.entries()) {
    const target = mean + sigma * z[i];
    assert(Math.abs(Number(text) - target) < 2e-13, text + " vs " + target);
  }
}

const untagged = "2+RanNorm#(RanInt#(1,5),3)→List 2[1]";
const earlier = "2+NormAvg#(RanInt#(1,5),3)→List 2[1]";
assert.equal(savedWorksheetSource(untagged, {}), earlier);
assert.equal(savedWorksheetSource(earlier, {}), earlier);
assert.equal(savedWorksheetSource(untagged, normalOrderTag(untagged)), untagged);
assert.equal(savedWorksheetSource("rannorm#(1,", {}), "NormAvg#(1,");
assert.equal(savedWorksheetSource("normalPdf(0,0,1)", {}), "normalPdf(0,0,1)");
assert.equal(savedWorksheetSource("customRanNorm#(1,2)", {}), "customRanNorm#(1,2)");

async function exercise(browser, url, lang, phone, theme) {
  const page = await browser.newPage(phone
    ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }
    : { viewport: { width: 1366, height: 812 } });
  page.setDefaultTimeout(15000);
  const messages = JSON.parse(readFileSync(join(root, "web/i18n", lang + ".json"), "utf8"));
  const faults = [];
  page.on("pageerror", e => faults.push(e.message));
  const loc = s => page.locator(s);
  const key = k => loc('[data-key-id="' + k + '"]').click();
  const input = loc("#sciExprInput");
  const error = loc("#sciError");
  const ready = () => page.waitForSelector("html[data-engine-ready=true]");
  const read = () => page.evaluate(() => JSON.parse(localStorage.getItem("pcalc:instrument:main"))?.document);
  const digits = lang === "ar" ? "arabic-indic" : "latin";
  const local = s => lang === "ar" ? s.replace(/[0-9]/g, n => "٠١٢٣٤٥٦٧٨٩"[n]) : s;
  const plain = s => s.replace(/[٠-٩]/g, n => String("٠١٢٣٤٥٦٧٨٩".indexOf(n))).replaceAll("−", "-");
  const capture = name => page.screenshot({ path: join(out, lang + "-" + name + ".png") });
  async function submit(source, size) {
    await key("ac");
    await input.fill(source);
    await key("exe");
    await page.waitForFunction(n => {
      const d = JSON.parse(localStorage.getItem("pcalc:instrument:main"))?.document;
      return d?.worksheet.length === n && d.calculator.evaluated;
    }, size);
    assert.equal(await input.getAttribute("aria-invalid"), null);
    return (await read()).worksheet.at(-1);
  }
  try {
    const query = "?view=scientific&lang=" + lang + "&theme=" + theme + "&scale=" + (phone ? 150 : 100);
    await page.goto(url + query + "&digits=" + digits);
    await ready();
    await page.evaluate(() => document.fonts.ready);
    await key("home");
    await loc("#sciHomeGrid [data-app=calculate]").click();
    for (const bad of ["0,1", "-1,2", "1,0,0", "1,0,1000", "1,0,1.00000000000000001"]) {
      await key("ac");
      await input.fill("RanNorm#(" + bad + ")");
      await key("exe");
      await page.waitForSelector("#sciExprInput[aria-invalid=true]");
      assert.equal(await error.getAttribute("role"), "alert");
      if (bad === "0,1" || bad === "-1,2") assert.equal(await error.textContent(), messages["sci.positiveSigma"]);
    }
    const first = await submit("RanNorm#(1,0)", 1);
    assert.equal(first.seed, 1);
    assert(Math.abs(Number(first.value) - z[0]) < 1e-15);
    assert.equal(first.nextSeed, "4354685564936845355");
    assert.equal(first.normalOrder, "sigmaFirst");
    assert.equal(await error.getAttribute("role"), "status");
    assert.equal(await error.textContent(), messages["lab.normalTailLimit"]);
    assert.equal(await input.getAttribute("aria-describedby"), "sciDrawHint");
    assert((await loc("#sciDrawHint").textContent()).includes("RanNorm#(σ, μ[, n])"));
    if (phone) await loc("#phoneCompanionBtn").click();
    const scope = loc(".sheet-review");
    await scope.waitFor();
    assert.equal(await scope.locator(".sheet-draw-footer p:first-child").textContent(), local(messages["sci.normalArgs"]));
    const line = scope.locator(".sheet-value");
    assert.equal(plain(await line.textContent()), first.value);
    const layout = await line.evaluate(n => {
      const css = getComputedStyle(n);
      return { lines: Math.round(n.clientHeight / parseFloat(css.lineHeight)), font: parseFloat(css.fontSize),
        width: n.clientWidth, extra: n.scrollWidth - n.clientWidth };
    });
    assert(layout.extra <= 1 && layout.font >= (phone ? 22 : 15) && layout.lines <= (phone ? 3 : 1), JSON.stringify(layout));
    assert.equal(await scope.evaluate(n => n.scrollWidth > n.clientWidth + 1), false);
    assert.equal(await scope.locator(".sheet-draw-footer .sheet-note").textContent(), messages["lab.normalTailLimit"]);
    const copy = scope.locator('[data-sheet-action="copy"]');
    const bounds = await copy.boundingBox();
    assert(bounds && bounds.y + bounds.height <= page.viewportSize().height, lang + " · Copy visible");
    await capture("result");
    if (phone) {
      await loc("#phoneInstrumentBtn").click();
      await page.waitForFunction(() => !history.state?.companion);
    }
    const next = await submit("RanNorm#(4,-2,3)", 2);
    assert.equal(next.seed, first.nextSeed);
    assert.equal(next.special.split(", ").length, 3);
    await page.reload();
    await ready();
    await input.waitFor();
    assert.equal(await input.inputValue(), "RanNorm#(4,-2,3)");
    assert.equal(plain(await loc("#sciDisplay").textContent()), next.special);
    assert.equal(await error.textContent(), messages["lab.normalTailLimit"]);
    assert.equal(await error.getAttribute("role"), "status");
    if (!phone) {
      assert.equal(await loc(".sheet-review .sheet-note").count(), 1);
      assert.equal(await loc(".sheet-previous button .sr-only").first().textContent(), messages["lab.normalTailLimit"]);
    }
    const end = await submit("4+5", 3);
    assert.equal(end.value, "9");
    assert.equal(await loc("#sciDrawHint").isVisible(), false);
    assert.equal(await input.getAttribute("aria-describedby"), null);
    assert.equal(await error.isVisible(), false);
    if (!phone) {
      if (lang === "en" || lang === "ar") {
        // Open an unmarked preview row alongside three rows from this build.
        // Both arguments are positive, so a reversed call also looks valid.
        const prior = await submit("NormAvg#(8,68,3)", 4);
        await page.addInitScript(() => {
          if (window !== window.top) return;
          const name = "pcalc:instrument:main";
          const session = JSON.parse(localStorage.getItem(name));
          const { calculator, worksheet } = session.document;
          const old = "RanNorm#(8,68,3)";
          calculator.expression = old;
          delete calculator.normalOrder;
          worksheet[3].source = old;
          delete worksheet[3].normalOrder;
          localStorage.setItem(name, JSON.stringify(session));
        });
        await page.reload();
        await ready();
        await input.waitFor();
        assert.equal(await input.inputValue(), "NormAvg#(8,68,3)");
        assert.equal(plain(await loc("#sciDisplay").textContent()), prior.special);
        await loc(".sheet-previous button").filter({ hasText: local("4+5") }).click();
        await page.waitForFunction(() => document.querySelector("#sciExprInput")?.value === "4+5");
        await input.fill("4+6");
        await key("exe");
        await page.waitForFunction(() => {
          const d = JSON.parse(localStorage.getItem("pcalc:instrument:main")).document;
          return d.worksheet[2].value === "10" && !d.calculator.correction;
        });
        const rows = (await read()).worksheet;
        assert.equal(rows.length, 4);
        assert.equal(rows[1].source, "RanNorm#(4,-2,3)");
        assert.equal(rows[1].normalOrder, "sigmaFirst");
        assert.equal(rows[3].source, "NormAvg#(8,68,3)");
        assert.equal(rows[3].special, prior.special);
        assert.equal(rows[3].nextSeed, prior.nextSeed);
      }
      await key("home");
      await loc("#sciHomeGrid [data-app=stat]").click();
      const g = statsDriver(page);
      await g.tab("lists");
      for (const [source,sigma,mean] of [["RanNorm#(8,68,3)",8,68],["NormAvg#(8,68,3)",68,8]]) {
        await g.edit("formula", source);
        assert.equal(await loc('[data-stat-field="formula"] + .sheet-draw-hint').count(), 2);
        const previous = await g.field("batch").inputValue();
        await g.action("fill").click();
        await page.waitForFunction(text => {
          const field = document.querySelector('#sciWbSolverPane [data-stat-field="batch"]');
          return field?.value && field.value !== text;
        }, previous);
        const raw = plain(await g.field("batch").inputValue()).replaceAll("٫", ".").replace(/,(?=\d)/g, ".");
        match(raw.split(/[,;؛،]\s+/), sigma, mean);
      }
      await capture("fill");
    }
    assert.deepEqual(faults, []);
    return { lang, phone, theme, layout, first: first.value, next: next.special };
  } catch (e) {
    console.error(lang, phone, faults, await error.textContent().catch(() => ""));
    await capture("issue");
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
    const phone = i % 2 === +single;
    const result = await exercise(browser, url, lang, phone, ["retro", "daylight", "terminal"][i % 3]);
    results.push(result);
    console.log(lang, phone ? "phone" : "desktop", result.layout);
  }
  writeFileSync(join(out, "checks.json"), JSON.stringify(results, null, 2) + "\n");
} finally {
  await browser?.close();
  await server?.close();
}
