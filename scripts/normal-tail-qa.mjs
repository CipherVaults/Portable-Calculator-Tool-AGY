import assert from "node:assert/strict";
import { I18N_CATALOGS } from "../web/src/i18n-catalogs.js";
import { statsDriver } from "./stats-workbench-qa.mjs";

// These probabilities cannot safely be compared by coercing both sides
// to Number. A silently rounded zero would pass that comparison.
export async function verifyNormalTails(browser, server, locales = ["en", "ar", "ja"]) {
  for (const lang of locales) {
    const mobile = lang !== "en";
    const page = await browser.newPage({
      viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 960 },
      isMobile: mobile, hasTouch: mobile,
    });
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    const key = id => page.locator('[data-key-id="' + id + '"]').click();
    const open = async app => {
      await key("home");
      await page.locator('#sciHomeGrid [data-app="' + app + '"]').click();
    };
    const field = id => page.locator("#sci-distribution-" + id);
    const answer = page.locator(".distribution-answer");
    const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem("pcalc:instrument:main")).document);
    const tail = async (x, expected, note = "sci.distScaled") => {
      await field("query").selectOption("survival");
      await field("x").fill(x);
      await key("exe");
      await answer.waitFor();
      const text = await answer.innerText();
      assert.match(text, expected, lang + " " + text);
      assert(!/≈\s*</.test(text));
      assert((await page.locator(".distribution-details").textContent()).includes(I18N_CATALOGS[lang][note]));
      await page.waitForFunction(() =>
        document.querySelector("#sessionPersistBanner")?.dataset.state === "saved");
      return (await saved()).variableData.p;
    };
    try {
      await page.goto(server.url + "/?view=scientific&scale=" + (mobile ? "150" : "100") + "&lang=" + lang);
      await page.waitForSelector("html[data-engine-ready=true]");
      await open("distribution");
      assert.match(await tail("38", /2[.,]8854.*316/), /^2\.8854283600\d+e-316$/);
      await key("prev");
      assert.match(await tail("40", /3[.,]6558.*350/), /^3\.6558935409\d+e-350$/);
      await page.locator('.distribution-reuse [data-result-name="p"]').click();
      const expr = page.locator("#sciExprInput");
      assert.equal(await expr.inputValue(), "p");
      await expr.fill("p*10^350");
      await key("exe");
      await page.waitForFunction(() => {
        const d = JSON.parse(localStorage.getItem("pcalc:instrument:main")).document;
        return d.worksheet?.at(-1)?.source === "p*10^350" ||
          document.querySelector("#sciExprInput").getAttribute("aria-invalid") === "true";
      });
      assert.notEqual(await expr.getAttribute("aria-invalid"), "true", await page.locator("#sciError").innerText());
      assert.match((await saved()).worksheet.at(-1).value, /^3\.6558935409\d+$/);
      await open("distribution");
      await answer.waitFor();
      await key("prev");
      assert.equal(await tail("215", /<\s*1 × 10\^-9999/, "sci.distBound"), undefined);
      assert.equal(await page.locator('.distribution-reuse [data-result-name="p"]').count(), 0);
      await key("prev");
      await field("action").selectOption("studentT");
      await field("df").fill("999");
      const precise = await tail("100", /5[.,]60646.*523/);
      assert.match(precise, /^5\.6064616394\d+e-523$/);
      await page.reload();
      await page.waitForSelector("html[data-engine-ready=true]");
      assert.equal((await saved()).variableData.p, precise);
      await open("calculate");
      await expr.fill("p*10^523");
      await key("exe");
      await page.waitForFunction(() => {
        const d = JSON.parse(localStorage.getItem("pcalc:instrument:main")).document;
        return d.worksheet?.at(-1)?.value?.startsWith("5.6064616394");
      });
      await open("distribution");
      await answer.waitFor();
      await key("prev");
      await field("action").selectOption("studentT");
      await field("df").fill("2000000");
      assert.equal(await tail("500", /<\s*1 × 10\^-9999/, "sci.distBound"), undefined);
      assert.equal(await page.locator('.distribution-reuse [data-result-name="p"]').count(), 0);
      await open("stat");
      const stats = statsDriver(page, mobile);
      await stats.tab("tests");
      for (const [k, v] of Object.entries({
        test: "z1", alternative: "greater", source: "summary",
        n: 100, mean: 40, sigma: 10, nullMean: 0,
      })) await stats.edit(k, v);
      for (const [z, want] of [[40, /3[.,]6558.*350/], [215, /<\s*1 × 10\^-9999/]]) {
        await stats.edit("mean", z);
        await stats.run();
        for (const p of new Set([stats.pane, stats.lcd])) {
          const actual = await p.locator('[data-stat-result="p"]').innerText();
          assert.match(actual, want, lang + " " + actual);
        }
      }
      for (const [k, v] of Object.entries({
        test: "t2", alternative: "twoSided", source: "summary",
        n: 50000, mean: 1, sd: 1, n2: 50000, mean2: 0, sd2: 1, pooled: 1, nullMean: 0,
      })) await stats.edit(k, v);
      await stats.run();
      for (const p of new Set([stats.pane, stats.lcd])) {
        assert.match(await p.locator('[data-stat-result="p"]').innerText(), /1[.,]82309.*4848/);
        assert((await p.innerText()).includes(I18N_CATALOGS[lang]["sci.distScaled"]));
      }
      const history = page.locator(mobile ? "#phoneHistoryBtn" : "#historyDockToggleBtn");
      if (await history.getAttribute("aria-expanded") !== "true") await history.click();
      await page.locator("#historySection").getByText(/1[.,]82309.*4848/).first().waitFor();
      assert.deepEqual(errors, []);
    } finally {
      await page.close();
    }
  }
}
