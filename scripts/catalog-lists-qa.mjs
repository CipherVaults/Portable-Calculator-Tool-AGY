import assert from "node:assert/strict";
import { I18N_CATALOGS } from "../web/src/i18n-catalogs.js";
import { LIST_REDUCTIONS, LIST_REGISTERS, isCatalogHistory } from "../web/src/tools/catalog-history.js";

export async function verifyCatalogLists(browser, server) {
  assert.deepEqual(LIST_REDUCTIONS, ["Sum", "Mean", "Min", "Max", "Median", "StdDev", "Dim", "Prod"]);
  assert.deepEqual(LIST_REGISTERS, Array.from({ length: 26 }, (_, i) => i + 1));
  for (const op of LIST_REDUCTIONS) {
    for (const id of LIST_REGISTERS) assert(isCatalogHistory([{ token: op + "(List " + id + ")", pinned: false }]));
    for (const id of ["0", "01", "27", "Ans", "1)+7", "1,3", "A", " 1", "3 "])
      assert(!isCatalogHistory([{ token: op + "(List " + id + ")", pinned: false }]));
  }
  for (const lang of ["en", "ar", "ja"]) {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    page.setDefaultTimeout(7500);
    const input = page.locator("#sciExprInput");
    const name = I18N_CATALOGS[lang]["bundle.list"];
    const press = async (...ids) => {
      for (const id of ids) await page.locator('[data-key-id="' + id + '"]').first().tap();
    };
    const menu = page.locator("#sciLcdMenu button");
    const state = () => page.evaluate(() => JSON.parse(localStorage.getItem("pcalc:instrument:main"))?.document);
    const done = s => page.waitForFunction(source => {
      const data = JSON.parse(localStorage.getItem("pcalc:instrument:main"))?.document;
      return data?.calculator.evaluated && data?.worksheet.at(-1)?.source === source;
    }, s);
    try {
      await page.goto(server.url + "/?view=scientific&digits=latin&lang=" + lang);
      await page.locator('html[data-engine-ready="true"]').waitFor({state:"attached"});
      const seed = "{2,4,6}→List 26";
      await input.fill(seed);
      await press("exe");
      await done(seed);
      const expected = ["12", "4", "2", "6", "4", "2", "3", "48"];
      for (const i of lang === "en" ? LIST_REDUCTIONS.keys() : [1]) {
        const op = LIST_REDUCTIONS[i], token = op + "(List 26)";
        await press("catalog");
        assert.equal(await menu.last().getAttribute("aria-label"), name);
        // The last entry can be reached from the top with Up, with no taps on the screen.
        if (i === 0 || lang !== "en") await press("up"); // Empty History is initially skipped.
        await press("up", "ok");
        assert.deepEqual(await menu.evaluateAll(items => items.map(n => n.getAttribute("aria-label"))), LIST_REDUCTIONS);
        await press(String(i + 1));
        const more = (await menu.last().getAttribute("aria-label")).includes("…");
        if (more) await press("up", "ok");
        const label = await menu.last().getAttribute("aria-label");
        assert(label.startsWith(name) && label.endsWith("n = 3"), label);
        assert(await menu.evaluateAll(items => items.every(b => b.scrollWidth <= b.clientWidth + 1)));
        await press("up", "ok");
        assert.equal(await input.inputValue(), token);
        await press("exe");
        await done(token);
        const saved = await state();
        assert.equal(saved.catalogHistory[0].token, token);
        assert.equal(saved.calculator.canonical, expected[i], token);
      }
      // A register that is still empty must cause a visible error and never use List 26.
      await press("catalog", "up", "ok", "2", "1");
      assert.equal(await input.inputValue(), "Mean(List 1)");
      await press("exe");
      await page.waitForFunction(() => document.getElementById("sciExprInput").getAttribute("aria-invalid") === "true");
      assert.deepEqual(errors, []);
    } finally {
      await page.close();
    }
  }
}
