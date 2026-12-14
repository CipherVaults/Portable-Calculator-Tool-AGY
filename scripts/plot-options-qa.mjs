import { preferLastApp } from "./instrument-start-qa.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SHIPPING_LOCALES } from "./scientific-startup-qa.mjs";
import { plotDefaults } from "../web/src/tools/plot-preferences.js";

// Use the actual instrument document and worker. A change in presentation
// must never sample, reset a trace or replace the user's function table.
export async function verifyPlotOptions(browser, server, languages = SHIPPING_LOCALES) {
  for (const [i, lang] of languages.entries()) {
    const phone = ["de","es","fr","ko","ja","tr"].includes(lang);
    const page = await browser.newPage({
      viewport: phone ? { width:390, height:844 } : { width:1280, height:720 },
      isMobile:phone, hasTouch:phone, reducedMotion:"reduce",
    });
    const t = JSON.parse(readFileSync(new URL("../web/i18n/" + lang + ".json", import.meta.url), "utf8"));
    const faults = [];
    page.on("pageerror", error => faults.push(error.message));
    const loc = selector => page.locator(selector);
    const pane = loc("#sciWbSettings");
    const menu = loc("#sciLcdMenu");
    const choice = key => pane.locator("[data-setting=" + key + "]");
    const lcd = key => menu.locator("[data-setting=" + key + "]");
    const tap = button => phone ? button.tap() : button.click();
    const key = k => loc('[data-key-id="' + k + '"]').evaluate(b => b.click());
    const back = () => tap(loc("#companionBackBtn"));
    const open = async () => {
      if (!await loc("#sciRightWorkbench").isVisible()) await tap(loc("#phoneCompanionBtn"));
      await tap(loc("#companionSettingsBtn"));
      await tap(choice("plot"));
    };
    const done = async () => {
      await tap(loc("#companionSettingsBtn"));
      if (phone) await tap(loc("#phoneInstrumentBtn"));
      await page.waitForFunction(() => !history.state?.companion);
    };
    const committed = () => page.waitForSelector(".lcd-content .ig-canvas:not([aria-busy])");
    const read = () => page.evaluate(() => JSON.parse(localStorage.getItem("pcalc:instrument:main")).document);
    const tick = () => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
    try {
      await page.addInitScript(() => {
        const post = Worker.prototype.postMessage;
        window.plots = [];
        Worker.prototype.postMessage = function(msg, ...args) {
          if (msg?.op?.startsWith("graph.")) window.plots.push(msg.op);
          return post.call(this, msg, ...args);
        };
        const ink = new WeakMap();
        const proto = CanvasRenderingContext2D.prototype;
        const transform = proto.setTransform, text = proto.fillText;
        proto.setTransform = function(...args) {
          ink.set(this.canvas, []);
          return transform.apply(this, args);
        };
        proto.fillText = function(s, ...args) {
          ink.get(this.canvas)?.push(s);
          return text.call(this, s, ...args);
        };
        window.plotText = canvas => ink.get(canvas) ?? [];
      });
      const theme = ["terminal","retro","daylight"][i % 3];
      await page.goto(server.url + "/?view=scientific&scale=150&lang=" + lang + "&theme=" + theme);
      await page.waitForSelector("html[data-engine-ready=true]");
      await preferLastApp(page);
      await key("home");
      await tap(loc("#sciHomeGrid [data-app=graph]"));
      await committed();
      assert.equal(await loc(".ig-companion .ig-coordinate").count(), 0, "no unexplained point under integral");
      await key("tools");
      await menu.locator("button").filter({ hasText:t["graph.traceTitle"] }).first().evaluate(n => n.click());
      await page.waitForSelector(".lcd-content .ig-readout[dir=ltr]");
      await committed();
      await page.waitForFunction(() =>
        JSON.parse(localStorage.getItem("pcalc:instrument:main"))?.document.graph.documents.graph?.traceActive);
      const prior = (await read()).graph.documents.graph;
      const original = await loc(".lcd-content .ig-readout").textContent();
      const calls = await page.evaluate(() => window.plots.length);
      await open();
      assert.equal(await pane.locator("h2").textContent(), t["lcd.plot"]);
      assert.equal(await choice("grid").getAttribute("aria-current"), "true");
      assert.equal(await lcd("labels").locator(".lcd-check").count(), 1);
      assert.equal(await lcd("labels").getAttribute("aria-label"), t["g3.labels"]);
      assert.equal(await pane.evaluate(el => el.parentElement.scrollWidth <= el.parentElement.clientWidth + 1 &&
        [...el.querySelectorAll("button")].every(row => row.scrollWidth <= row.clientWidth + 1)), true);
      await page.waitForFunction(() => window.plotText(document.querySelector(".instrument-plot-preview")).length);
      const image = () => pane.locator("canvas").evaluate(c => c.toDataURL());
      const grid = await image();
      await tap(choice("grid"));
      await tap(choice("grid").nth(1));
      await tick();
      assert.equal(await choice("grid").nth(1).getAttribute("aria-pressed"), "true");
      assert.notEqual(await image(), grid);
      await back();
      await tap(choice("axes"));
      await tap(choice("axes").nth(1));
      await back();
      await tap(choice("labels"));
      await tap(choice("coordinates"));
      await tap(choice("equations"));
      await tick();
      assert.deepEqual(await pane.locator("canvas").evaluate(c => window.plotText(c)), []);
      await done();
      await tick();
      assert.equal(await page.evaluate(() => window.plots.length), calls, "appearance requested a new sample");
      assert.equal(await loc(".lcd-content .ig-readout").isVisible(), false);
      assert.equal(await loc(".ig-companion .ig-legend").evaluate(el => el.hidden), true);
      assert.deepEqual(await loc(".lcd-content .ig-canvas").evaluate(c => window.plotText(c)), []);
      await page.waitForFunction(() =>
        JSON.parse(localStorage.getItem("pcalc:instrument:main"))?.document.options.plot?.equations === false);
      const saved = await read();
      assert.deepEqual(saved.options.plot, { grid:"dots", axes:"axes", labels:false, equations:false, coordinates:false });
      assert.deepEqual(saved.graph.documents.graph, prior);
      await page.reload();
      await committed();
      assert.equal(await loc(".lcd-content .ig-readout").isVisible(), false);
      assert.equal(await loc(".lcd-content .ig-readout").textContent(), original);
      if (lang === "en") {
        // Both exports keep the visible guides. Dots and two unlabelled axes
        // remain independent of hidden equations, readouts and numeric ticks.
        for (const [action, ext] of [["graph.exportSvg","svg"],["graph.exportPng","png"]]) {
          await key("tools");
          const link = menu.getByRole("button", { name:t[action], exact:true });
          const [download] = await Promise.all([page.waitForEvent("download"), link.click()]);
          assert.equal(download.suggestedFilename(), "graph." + ext);
          const bytes = readFileSync(await download.path());
          if (ext === "svg") {
            const svg = bytes.toString();
            assert.equal((svg.match(/<line\b/g) || []).length, 2);
            assert.match(svg, /<circle\b/);
            assert.doesNotMatch(svg, /<text\b/);
            assert.match(svg, /<polyline\b/);
          } else {
            assert.equal(bytes.readUInt32BE(16), 960);
            assert.equal(bytes.readUInt32BE(20), 540);
          }
        }
      }
      await key("settings");
      assert.equal(await lcd("plot").getAttribute("aria-keyshortcuts"), "A");
      await lcd("plot").evaluate(el => el.click());
      await lcd("resetPlot").evaluate(el => el.click());
      await key("back");
      await key("back");
      await page.waitForSelector(".lcd-content .ig-readout[dir=ltr]");
      assert.equal(await loc(".lcd-content .ig-readout").textContent(), original);
      await page.waitForFunction(() =>
        JSON.parse(localStorage.getItem("pcalc:instrument:main"))?.document.options.plot?.equations === true);
      const reset = await read();
      assert.deepEqual(reset.options.plot, plotDefaults);
      assert.deepEqual(reset.graph.documents.graph, prior);
      assert.deepEqual(faults, []);
    } catch (error) {
      throw new Error("Graph display " + lang, { cause:error });
    } finally {
      await page.close();
    }
  }
  console.log("Graph display OK.", languages.length, "locales, shared preview, trace, no extra worker calls, saved range and reset.");
}
