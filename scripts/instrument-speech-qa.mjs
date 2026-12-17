import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const catalog = lang => JSON.parse(readFileSync(new URL("../web/i18n/" + lang + ".json", import.meta.url), "utf8"));

export async function verifyInstrumentSpeech(browser, server) {
  for (const lang of ["ja", "zh-Hans", "ko", "ar"]) {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const key = id => page.locator('[data-key-id="' + id + '"]');
    const hit = id => key(id).tap();
    const words = catalog(lang);
    const check = async (id, text) => {
      const button = page.getByRole("button", { name: text, exact: true }).and(key(id));
      assert.equal(await button.count(), 1, lang + " " + id + " should announce " + text);
    };
    const read = async state => {
      const names = await page.locator(".instrument-key").evaluateAll(keys =>
        keys.map(node => [node.dataset.keyId, node.getAttribute("aria-label")]));
      assert.equal(names.length, 50, lang + " " + state);
      for (const [id, name] of names) {
        assert(name && /[\p{L}\p{N}]/u.test(name) && !/\{\{|^sci\./.test(name), [lang, state, id, name].join(" "));
      }
      const arrows = page.locator("#sciLcdSoftbar button");
      for (const control of [arrows.first(), arrows.last()]) assert(await control.getAttribute("aria-label"));
    };
    try {
      await page.goto(server.url + "/?view=scientific&lang=" + lang);
      await page.waitForSelector("html[data-engine-ready=true]");
      await hit("home");
      const calculate = await page.locator("#sciHomeGrid [data-app=calculate]").getAttribute("aria-label");
      await check("1", words["sci.keyShortcut"].replace("{{key}}", "1").replace("{{item}}", calculate));
      await read("HOME");
      await hit("1");
      await page.waitForSelector("#sciExprInput");
      await read("Calculate");
      await check("delete", words["sci.keyErase"]);
      await check("sin", words["sci.keySine"]);
      await check("plus", words["sci.keyAdd"]);
      await check("format", words["sci.exactToggle"]);
      await hit("shift");
      await read("SHIFT");
      await check("sin", words["sci.keyArcSin"]);
      await check("var-x", words["sci.storeVariable"]);
      await check("plus", words["lcd.dms"]);
      await check("format", words["sci.format"]);
      await hit("alpha");
      await read("A-LOCK");
      await check("sin", words["sci.keyLetter"].replace("{{letter}}", "H"));
      await check("exp10", words["sci.keyQuote"]);
      await hit("alpha");
      await hit("alpha");
      await read("ALPHA");
      await check("decimal", words["sci.keySpace"]);
      await check("format", words["sci.keyAns"]);
      await hit("sin");
      assert.equal(await page.locator("#sciExprInput").inputValue(), "H");
      await check("sin", words["sci.keySine"]);
      await page.locator("#sciPhoneZoom").tap();
      await hit("shift");
      await hit("ac");
      assert.equal(await page.locator(".instrument-key[aria-disabled=true][tabindex='-1']").count(), 49);
      assert.equal(await page.evaluate(() => document.activeElement.id), "sciOnKey");
      await page.locator("#sciRestoreFace").tap();
      assert.equal(await page.evaluate(() => document.activeElement.id), "sciOnKey");
      await page.keyboard.press("Enter");
      await page.waitForSelector('#card-scientific[data-lcd-power="on"]');
      assert.equal(await page.locator(".instrument-key[aria-disabled=true][tabindex='-1']").count(), 0);
      await check("on", words["sci.keyOn"]);
      assert.deepEqual(errors, []);
    } finally {
      await page.close();
    }
  }
  console.log("Scientific spoken labels OK. HOME, worksheet, SHIFT, A-LOCK, ALPHA, sleep and wake in four languages.");
}

export async function verifySleepingKeys(page, lang) {
  const words = catalog(lang);
  assert.equal(await page.locator(".instrument-key[aria-disabled=true][tabindex='-1']").count(), 49);
  assert.equal(await page.locator("#sciOnKey").getAttribute("aria-label"), words["sci.keyOn"]);
  assert.equal(await page.locator('[data-key-id="sin"]').getAttribute("aria-label"), words["sci.keySine"]);
}
