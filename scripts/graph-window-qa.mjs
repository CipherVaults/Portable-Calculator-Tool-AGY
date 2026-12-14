import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Follow the manual example through the real engine, including the first
// curve's minimum outside the starting window. Keep arithmetic LTR in Arabic.
export async function verifyGraphWindow(browser, server) {
  const languages = ["en","ar","ja","zh-Hans","ko","de","es","fr","it","pt-BR","ru","tr"];
  for (const [index, lang] of languages.entries()) {
    const [width, height] = [[1366,768],[390,844],[375,667],[412,915],[768,1024],[1280,800]][index % 6];
    const theme = ["terminal","daylight","retro"][index % 3];
    const touch = width <= 768;
    const t = JSON.parse(readFileSync(new URL("../web/i18n/" + lang + ".json", import.meta.url), "utf8"));
    const page = await browser.newPage({ viewport:{ width, height }, hasTouch:touch, isMobile:touch });
    const faults = [];
    page.on("pageerror", err => faults.push(err.message));
    const key = id => page.locator("[data-key-id=" + id + "]").evaluate(n => n.click());
    const field = name => page.locator(".lcd-content [data-graph-field=" + name + "]");
    const press = control => touch ? control.tap() : control.click();
    const review = page.locator(".lcd-content .ig-window[data-review]");
    const saved = () => page.evaluate(() =>
      JSON.parse(localStorage.getItem("pcalc:instrument:main"))?.document);
    const menu = label => page.locator("#sciLcdMenu button").filter({ hasText:label });
    const draw = async () => {
      await page.waitForSelector(".lcd-content .ig-canvas");
      assert.equal(await review.count(), 0, lang);
    };
    const toggle = async enabled => {
      await key("settings");
      const label = t["lcd.checkGraphRange"];
      const item = menu(label);
      assert.equal((await item.textContent()).includes("✓"), enabled, lang);
      await press(item);
      assert.equal((await menu(label).textContent()).includes("✓"), !enabled, lang);
      assert.equal(await menu(label).getAttribute("aria-pressed"), String(!enabled));
      assert.equal(await menu(label).getAttribute("aria-current"), "true");
      await key("back");
    };
    try {
      await page.addInitScript(() => {
        const send = Worker.prototype.postMessage;
        window.drawCalls = [];
        Worker.prototype.postMessage = function(message, ...rest) {
          if (message?.op?.startsWith("graph.")) window.drawCalls.push(message.op);
          return send.call(this, message, ...rest);
        };
      });
      await page.goto(server.url + "/?view=scientific&lang=" + lang + "&theme=" + theme + "&scale=150");
      await page.waitForSelector("html[data-engine-ready=true]");
      await press(page.locator("#sciHomeGrid [data-app=graph]"));
      await draw();
      await key("prev");
      await field("y0").fill("x^2-4");
      await field("y1").fill("");
      await key("exe");
      await review.waitFor();
      assert.equal(await review.getAttribute("aria-label"), t["lcd.graphWindow"], lang);
      assert.equal(await review.evaluate(form => form.scrollWidth <= form.clientWidth + 1 &&
        form.scrollHeight <= form.clientHeight + 1 && Array.from(form.querySelectorAll("input")).every(i =>
          getComputedStyle(i).direction === "ltr")), true, lang);
      const invalid = async (id, text, code) => {
        await field(id).fill(text);
        await key("exe");
        assert.equal(await review.locator("[role=alert]").textContent(), t[code], lang + " " + id);
        assert.equal(await field(id).evaluate(el => document.activeElement === el &&
          el.getAttribute("aria-invalid") === "true" && el.getAttribute("aria-errormessage") === "ig-window-error"), true);
      };
      await invalid("xMax", "-4", "graph.windowOrder");
      await key("back");
      assert.equal(await field("y0").inputValue(), "x^2-4");
      assert.equal(await field("y1").inputValue(), "");
      await key("next");
      await review.waitFor();
      assert.equal(await field("xMax").inputValue(), "2.8", lang);
      await invalid("yMin", "", "graph.errorInvalidBounds");
      await field("yMin").fill("-5");
      assert.equal(await review.locator("[role=alert]").count(), 0);
      await invalid("xScale", "0", "graph.windowStep");
      await field("xScale").fill("");
      await field("xMin").fill("-3");
      await field("xMax").fill("3");
      await field("yMax").fill("5");
      await page.evaluate(() => { window.drawCalls.length = 0; });
      if (index % 3 === 0) await press(review.locator("button"));
      else await key(index % 3 === 1 ? "ok" : "exe");
      await draw();
      await page.waitForSelector(".ig-companion tbody tr", { state:"attached" });
      assert.deepEqual(await page.evaluate(() => window.drawCalls.slice().sort()),
        ["graph.sample", "graph.table", "graph.trace"], lang);
      await key("tools");
      await press(menu(t["graph.tableTitle"]));
      for (const [k, v] of Object.entries({ start:"-2", step:"1", count:"5", xs:"" }))
        await field(k).fill(v);
      await key("exe");
      await page.waitForFunction(() => document.querySelector(".lcd-content tr[data-row='2'] td:nth-child(2)")?.textContent === "-4");
      const rows = await page.locator(".lcd-content tbody tr").evaluateAll(all =>
        all.map(row => Array.from(row.cells).slice(0, 2).map(cell => cell.textContent)));
      assert.deepEqual(rows, [["-2","0"],["-1","-3"],["0","-4"],["1","-3"],["2","0"]], lang);
      await key("prev");
      await draw();
      await toggle(true);
      await key("prev");
      await field("y0").fill("x^2-3");
      await key("exe");
      await draw();
      await page.waitForFunction(() => {
        const doc = JSON.parse(localStorage.getItem("pcalc:instrument:main"))?.document;
        return doc?.options.confirmGraphWindow === false &&
          doc.graph.documents.graph.functions[0].expression === "x^2-3";
      });
      const doc = await saved();
      assert.deepEqual(doc.graph.documents.graph.window, { xMin:-3, xMax:3, yMin:-5, yMax:5 });
      assert.equal(doc.graph.documents.graph.drafts.drawWindow, undefined);
      assert.equal(doc.graph.documents.graph.action, "");
      await page.reload();
      await page.waitForSelector("html[data-engine-ready=true]");
      await draw();
      await key("prev");
      await key("next");
      await draw();
      await key("tools");
      await press(menu(t["lcd.graphWindow"]));
      assert.equal(await field("xMin").inputValue(), "-3");
      assert.equal(await review.count(), 0);
      await key("exe");
      await draw();
      await toggle(false);
      await key("prev");
      await key("exe");
      await review.waitFor();
      assert.deepEqual(faults, []);
    } catch (error) {
      throw new Error("Graph window " + lang + " " + width + "x" + height, { cause:error });
    } finally {
      await page.close();
    }
  }
  console.log("Graph window OK. 12 locales, three themes, Back, validation, one sample per confirmation, five table rows, direct draw, reload and manual range.");
}
