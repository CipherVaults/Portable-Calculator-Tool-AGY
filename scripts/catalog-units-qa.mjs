import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ENGINE_WASM, WasmEngine } from "./check-wasm.mjs";
import { I18N_CATALOGS } from "../web/src/i18n-catalogs.js";
import { catalogUnitMenu, isCatalogConversion } from "../web/src/tools/catalog-units.js";
import { isCatalogHistory, rememberCatalogInput } from "../web/src/tools/catalog-history.js";

async function compareCatalog() {
  const bytes = readFileSync(ENGINE_WASM);
  const wasm = new WasmEngine((await WebAssembly.instantiate(bytes, {})).instance);
  const run = (op, req) => {
    const response = JSON.parse(wasm.call(op, JSON.stringify(req)));
    assert.equal(response.ok, "true", op + " " + JSON.stringify(req));
    return response.result;
  };
  const catalog = run("units.catalog", {});
  const expected = [];
  for (const { id, units } of [...catalog.categories, catalog.temperatureDifferences]) {
    for (const { id: from } of units) for (const { id: to } of units) {
      if (from === to) continue;
      const token = "[" + from + "]→[" + to + "]";
      expected.push(token);
      const value = "25.4";
      const converted = run("units.convert", { category: id, from, to, value });
      const calculated = run("calc.scientific.document", {
        version: 1, root: { kind: "expression", source: value + token }, angleUnit: "deg",
      });
      assert.equal(calculated.value, converted.value, token);
      assert(isCatalogHistory([{ token, pinned: true }]));
    }
  }
  for (const messages of Object.values(I18N_CATALOGS)) {
    const result = [];
    const menu = catalogUnitMenu(key => {
      assert(messages[key], key);
      return messages[key];
    }, token => result.push(token));
    for (const group of menu.rows())
      for (const source of group.rows())
        for (const target of source.rows()) target.run();
    assert.deepEqual(result, expected);
  }
  for (const token of ["[cm]→[kg]", "[cm]→[cm]", "[m]→[CM]", "[C]→[K_difference]",
    "[cm]→[in]\n", "[m]→[cm]+1", "7[cm]→[in]", "[constructor]→[toString]", {}, null]) {
    assert.equal(isCatalogConversion(token), false);
    assert.equal(isCatalogHistory([{ token, pinned: true }]), false);
    assert.deepEqual(rememberCatalogInput([], token), []);
  }
}

export async function verifyCatalogConversions(browser, server, lang = "en") {
  await compareCatalog();
  const words = I18N_CATALOGS[lang];
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  const input = page.locator("#sciExprInput");
  const keys = (...ids) => page.evaluate(list => {
    for (const id of list) document.querySelector('[data-key-id="' + id + '"]').click();
  }, ids);
  const item = text => page.locator("#sciLcdMenu button").filter({ hasText: text }).first().tap();
  const pair = async (from, to) => {
    await keys("catalog");
    await item(words["units.title"]);
    await item(words["units.cat.length"]);
    await item("[" + from + "]");
    const arrow = "[" + from + "]→[" + to + "]";
    assert.equal(await page.locator('#sciLcdMenu bdi[dir="ltr"]').filter({ hasText: arrow }).count(), 1);
    await item(arrow);
  };
  const completed = (expression, canonical) => page.waitForFunction(([expression, canonical]) => {
    const state = JSON.parse(localStorage.getItem("pcalc:instrument:main"))?.document;
    return state?.calculator.evaluated && state.calculator.canonical === canonical &&
      state.worksheet.at(-1)?.source === expression;
  }, [expression, canonical]);
  try {
    await page.goto(server.url + "/?view=scientific&lang=" + lang);
    await page.waitForSelector("html[data-engine-ready=true]");
    // Preserve the old example on an empty line, including its numeric shortcut.
    await keys("catalog", "9", "1");
    assert.equal(await input.inputValue(), "25.4[cm]→[in]");
    await keys("ac", "2", "5", "decimal", "4", "catalog", "9", "1", "exe");
    await completed("25.4[cm]→[in]", "10");
    await pair("in", "cm");
    assert.equal(await input.inputValue(), "Ans[in]→[cm]");
    await keys("exe");
    await completed("Ans[in]→[cm]", "25.4");
    // Queue a conversion against a fresh EXE, never the preceding Ans.
    await keys("ac", "5", "0", "decimal", "8", "exe", "catalog", "9", "1", "exe");
    await completed("Ans[cm]→[in]", "20");
    await keys("ac");
    await pair("cm", "in");
    assert.equal(await input.inputValue(), "□[cm]→[in]");
    await keys("5", "0", "decimal", "8", "exe");
    await completed("50.8[cm]→[in]", "20");
    await keys("catalog", "0", "tools", "back", "back");
    await page.waitForFunction(() => JSON.parse(localStorage.getItem("pcalc:instrument:main"))?.document
      .catalogHistory.some(item => item.pinned && item.token === "[cm]→[in]"));
    await page.reload();
    await page.waitForSelector("html[data-engine-ready=true]");
    await keys("ac");
    await input.fill("12.7+12.7+1");
    await input.evaluate(field => field.setSelectionRange(0, 9));
    await keys("catalog", "0", "ok");
    assert.equal(await input.inputValue(), "(12.7+12.7)[cm]→[in]+1");
    await keys("exe");
    await completed("(12.7+12.7)[cm]→[in]+1", "11");
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
  console.log("Catalog conversions passed for linked units, typed operands, answer chains, pins and selection.");
}
