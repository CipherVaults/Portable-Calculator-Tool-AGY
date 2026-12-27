import assert from "node:assert/strict";
import { buildExportBundle, validateImportBundle } from "../web/src/storage-core.js";
import { verifyCatalogLists } from "./catalog-lists-qa.mjs";
import { verifyCatalogConversions } from "./catalog-units-qa.mjs";
import { I18N_CATALOGS } from "../web/src/i18n-catalogs.js";
import {
  isCatalogHistory, rememberCatalogInput, orderedCatalogHistory,
} from "../web/src/tools/catalog-history.js";

function checkCatalogStorage() {
  const tokens = ["sin(", "cos(", "tan(", "asin(", "acos(", "atan(", "sinh(", "cosh(", "tanh(", "ln("];
  const all = tokens.map(token => Object.freeze({ token, pinned: true }));
  assert(isCatalogHistory(all));
  assert.deepEqual(rememberCatalogInput(all, "log("), all);
  assert.deepEqual(rememberCatalogInput(all, "ln("), [all[9], ...all.slice(0, 9)]);
  const mixed = all.map((r, i) => i === 6 || i === 8 ? { ...r, pinned: false } : r);
  const next = rememberCatalogInput(mixed, "log(");
  assert.deepEqual(next, [{ token: "log(", pinned: false }, ...mixed.slice(0, 8), all[9]]);
  assert.deepEqual(orderedCatalogHistory(next).slice(-2), [next[0], mixed[6]]);
  assert.deepEqual(rememberCatalogInput(next, "something typed"), next);
  for (const invalid of [
    null, {}, [null], ["sin("], [all[0], all[0]], [...all, { token: "π", pinned: false }],
    [{ token: "sin(35)", pinned: false }], [{ token: "π", pinned: 1 }], [{ ...all[0], value: "35" }],
  ]) assert.equal(isCatalogHistory(invalid), false);
}

async function verifyCatalogBundle(document) {
  const roundTrip = catalogHistory => validateImportBundle(JSON.stringify(buildExportBundle({
    appVersion: "3.0.0", settings: null,
    project: { projectVersion: 1, scientificSession: { ...document, catalogHistory } },
  })));
  assert((await roundTrip(undefined)).ok, "Older projects can omit history");
  assert((await roundTrip(document.catalogHistory)).ok, "Pins survive export and import");
  const units = [{ token: "25.4[cm]→[in]", pinned: false }, { token: "[m]→[cm]", pinned: true }];
  assert((await roundTrip(units)).ok);
  assert.equal((await roundTrip([{ token: "[m]→[kg]", pinned: true }])).code, "invalid_scientific_session");
  const bad = await roundTrip([{ token: "sin(35)", pinned: false }]);
  assert.equal(bad.code, "invalid_scientific_session");
}

export async function verifyCatalogHistory(browser, server) {
  checkCatalogStorage();
  await verifyCatalogLists(browser, server);
  await verifyCatalogConversions(browser, server);
  for (const lang of ["ja", "zh-Hans", "ko", "ar"]) {
    const page = await browser.newPage({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true });
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    const words = I18N_CATALOGS[lang];
    const keys = (...ids) => page.evaluate(list => {
      for (const id of list) document.querySelector('[data-key-id="' + id + '"]').click();
    }, ids);
    const order = () => page.locator(".catalog-row bdi").allTextContents();
    const stored = () => page.evaluate(() => JSON.parse(localStorage.getItem("pcalc:instrument:main"))?.document);
    const expr = page.locator("#sciExprInput");
    const pins = page.locator(".catalog-pin");
    const integral = "integral(□,□,□)";
    try {
      await page.goto(server.url + "/?view=scientific&scale=150&lang=" + lang);
      await page.waitForSelector("html[data-engine-ready=true]");
      await keys("catalog", "0");
      assert.equal(await page.locator(".catalog-hint").textContent(), words["sci.catalogEmpty"]);
      await keys("ok", "1", "3");
      assert.equal(await expr.inputValue(), integral);
      await keys("ac", "catalog", "4", "1", "ac", "7", "catalog", "0");
      assert.deepEqual(await order(), ["sin(", integral]);
      // A real touch on a non-highlighted row changes just its pin.
      await pins.nth(1).tap();
      assert.deepEqual(await order(), ["sin(", integral]);
      assert.equal(await pins.nth(1).getAttribute("aria-pressed"), "true");
      const unpin = words["sci.unpinTemplate"].replace("{{token}}", integral);
      assert((await page.locator("#sciToolsKey").getAttribute("aria-label")).includes(unpin));
      assert.equal(await expr.inputValue(), "7");
      await keys("back", "0");
      assert.deepEqual(await order(), [integral, "sin("]);
      await keys("tools");
      assert.equal(await pins.first().getAttribute("aria-pressed"), "false");
      await page.keyboard.press("Tab");
      assert(await pins.first().evaluate(b => b === document.activeElement));
      await page.keyboard.press("Enter");
      assert.equal(await pins.first().getAttribute("aria-pressed"), "true");
      await page.keyboard.press("ArrowDown");
      assert(await pins.nth(1).evaluate(b => b === document.activeElement));
      await page.keyboard.press("Space");
      assert.equal(await pins.nth(1).getAttribute("aria-pressed"), "true");
      await keys("tools", "back", "back");
      assert.equal(await expr.inputValue(), "7");
      await page.waitForFunction(() => {
        const h = JSON.parse(localStorage.getItem("pcalc:instrument:main"))?.document.catalogHistory;
        return h?.length === 2 && h[1].pinned && !h[0].pinned;
      });
      const snapshot = await stored();
      await verifyCatalogBundle(snapshot);
      const saved = snapshot.catalogHistory;
      assert.deepEqual(saved, [{ token: "sin(", pinned: false }, { token: integral, pinned: true }]);
      await page.reload();
      await page.waitForSelector("html[data-engine-ready=true]");
      await keys("catalog", "0");
      assert.deepEqual(await order(), [integral, "sin("]);
      await page.locator(".catalog-row bdi").first().tap();
      assert.equal(await expr.inputValue(), "7" + integral);
      assert.equal(await expr.evaluate(e => e.value.slice(e.selectionStart, e.selectionEnd)), "□");
      await keys("8", "catalog", "0");
      assert.deepEqual(await order(), [integral, "sin("]);
      assert.equal(await pins.first().getAttribute("aria-pressed"), "true");
      await keys("back", "back");
      // Only successful insertions belong in the list.
      await expr.evaluate(e => {
        e.value = "1".repeat(e.maxLength);
        e.setSelectionRange(e.maxLength, e.maxLength);
        e.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await keys("catalog", "4", "2", "catalog", "0");
      assert.deepEqual(await order(), [integral, "sin("]);
      if (lang === "ja") {
        // A bad local record stays untouched even if a calculator key is pressed.
        const raw = JSON.stringify({ version: 1, revision: 17, document: {
          ...snapshot, catalogHistory: [{ token: "sin(35)", pinned: true }],
        } });
        await page.evaluate(value => localStorage.setItem("pcalc:instrument:main", value), raw);
        await page.reload();
        await page.waitForSelector('#sessionPersistBanner[data-state="read-only"]');
        await keys("1", "2", "catalog", "0");
        assert.equal(await pins.count(), 0);
        await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
        assert.equal(await page.evaluate(() => localStorage.getItem("pcalc:instrument:main")), raw);
      }
      assert.deepEqual(errors, []);
    } finally {
      await page.close();
    }
  }
  console.log("Catalog QA passed for ten-slot eviction, pins, touch, keyboard, storage, reload and bounded insertion.");
}
