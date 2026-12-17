import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { I18N_CATALOGS } from "../web/src/i18n-catalogs.js";
import { formatLocaleScalarInput } from "../web/src/locale-number.js";

// Exercise the same controls that are shown in the reader. Wait on completed
// frames, not a wall-clock estimate of how quickly a worker should return.
export async function verifyDynamicGraph(browser, server) {
  for (const [lang, width, theme] of [["en", 1366, "terminal"], ["ar", 390, "daylight"], ["de", 820, "retro"]]) {
    const touch = width < 1000;
    const page = await browser.newPage({ viewport:{ width, height:850 }, isMobile:touch, hasTouch:touch });
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    const words = I18N_CATALOGS[lang];
    const key = id => page.locator('[data-key-id="' + id + '"]').evaluate(el => el.click());
    const field = k => page.locator(".lcd-content [data-graph-field=" + k + "]");
    const select = (k, v) => field(k).selectOption(v);
    const press = node => touch ? node.tap() : node.click();
    const control = page.locator(".lcd-content .ig-play");
    const readout = page.locator(".lcd-content .ig-readout");
    const toTab = async tab => {
      for (let n = 0; n < 4; n++) {
        if (await page.locator("#card-scientific").getAttribute("data-lcd-tab") === tab) return;
        await key("next");
      }
      assert.fail("Missing tab " + tab);
    };
    const error = async (k, code) => {
      const before = await field(k).inputValue();
      await key("exe");
      const message = page.locator(".lcd-content .ig-window-error");
      await message.waitFor();
      assert.equal(await message.textContent(), words[code]);
      assert.equal(await field(k).inputValue(), before);
      assert.ok(await field(k).evaluate(f => f === document.activeElement &&
        f.getAttribute("aria-invalid") === "true" &&
        document.getElementById(f.getAttribute("aria-errormessage"))?.getAttribute("role") === "alert"));
    };
    const waitFor = async text => {
      await page.waitForFunction(t => document.querySelector(".lcd-content .ig-readout")?.textContent === t, text);
      await page.waitForSelector(".lcd-content .ig-canvas:not([aria-busy])");
    };
    const number = value => formatLocaleScalarInput(value, lang);
    try {
      await page.goto(server.url + "/?view=scientific&lang=" + lang + "&theme=" + theme + "&scale=150");
      await page.waitForSelector("#sciExprInput");
      await page.bringToFront();
      await key("home");
      await press(page.locator("#sciHomeGrid [data-app=dynamic]"));
      await toTab("functions");
      await field("y0").fill("A*x");
      await field("y1").fill("A+B*x");
      await select("enabled1", "no");
      // Tools must submit the current draft before building the row menu.
      await key("tools");
      const menu = page.locator("#sciLcdMenu");
      await press(menu.getByRole("button", { name:words["lcd.parameters"], exact:true }));
      await field("sweepRow").waitFor();
      assert.ok(await field("sweepRow").evaluate(el => el.options[2]?.textContent.includes("B")));
      await select("sweepRow", "f2");
      await select("paramId", "B");
      assert.equal(await field("step").evaluate(el => el.labels[0].firstChild.textContent), "ΔB");
      assert.equal(await field("min").isVisible(), false);
      await field("fixed").fill("A=1;A=2");
      await error("fixed", "graph.sweepFixed");
      await field("fixed").fill("A=1;B=1");
      await error("fixed", "graph.sweepFixed");
      await field("fixed").fill("A=1");
      await field("start").fill("0");
      await field("end").fill("200");
      await field("step").fill("1");
      await error("step", "graph.sweepRange");
      await field("start").fill("9007199254740992");
      await field("end").fill("9007199254740996");
      await error("step", "graph.sweepResolution");
      await field("start").fill("0");
      await field("end").fill(number("0.3"));
      await field("step").fill(number("-0.1"));
      await error("step", "graph.sweepRange");
      await field("step").fill(number("0.1"));
      await select("speed", "step");
      await select("trail", "yes");
      await key("exe");
      await waitFor("B = 0");
      assert.ok((await control.getAttribute("aria-label")).endsWith("1/4"));
      assert.ok(await control.evaluate(el => {
        const box = el.getBoundingClientRect();
        const ink = getComputedStyle(el);
        return box.height >= 23 && ink.backgroundColor !== "rgba(0, 0, 0, 0)" &&
          ink.color !== ink.backgroundColor && box.left >= el.parentElement.querySelector(".ig-readout").getBoundingClientRect().right;
      }));
      await press(control);
      await waitFor("B = 0.1");
      await key("ok");
      await waitFor("B = 0.2");
      await key("right");
      await waitFor("B = 0.3");
      assert.equal(await control.isDisabled(), true);
      await key("tools");
      const [download] = await Promise.all([page.waitForEvent("download"),
        press(menu.getByRole("button", { name:words["graph.exportSvg"], exact:true }))]);
      const xml = readFileSync(await download.path(), "utf8");
      assert.ok(xml.includes("B = 0.3"));
      assert.equal((xml.match(/<polyline\b/g) || []).length, 4);
      assert.equal((xml.match(/stroke-opacity="0.22"/g) || []).length, 3);
      await toTab("parameters");
      await select("speed", "fast");
      await select("playMode", "once");
      await key("exe");
      await waitFor("B = 0");
      await readout.evaluate(node => {
        const log = [node.textContent];
        const change = new MutationObserver(() => {
          if (node.textContent !== log.at(-1)) log.push(node.textContent);
          if (node.textContent === "B = 0.3") change.disconnect();
          node.dataset.observed = JSON.stringify(log);
        });
        change.observe(node, { childList:true, subtree:true, characterData:true });
      });
      await key("ok");
      await waitFor("B = 0.3");
      assert.deepEqual(JSON.parse(await readout.getAttribute("data-observed")), ["B = 0","B = 0.1","B = 0.2","B = 0.3"]);
      assert.ok((await control.getAttribute("aria-label")).startsWith(words["geo.play"]));
      await key("home");
      await press(page.locator("#sciHomeGrid [data-app=graph]"));
      await toTab("functions");
      assert.equal(await field("enabled0").inputValue(), "yes");
      assert.equal(await field("enabled1").inputValue(), "no");
      assert.deepEqual(errors, []);
    } finally {
      await page.close();
    }
  }
  console.log("Dynamic Graph rows, validation, decimal frames, playback and SVG trails OK (en, ar, de).");
}
