import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Exercise the shared LCD and workbench selection over an actual sampled plot.
export async function verifyGraphZoom(browser, server, locales = ["en", "ar", "ja", "zh-Hans", "ko", "de", "es", "fr", "it", "pt-BR", "ru", "tr"]) {
  for (const [i, lang] of locales.entries()) {
    const t = JSON.parse(readFileSync(new URL("../web/i18n/" + lang + ".json", import.meta.url), "utf8"));
    const [width, height] = [[1366,768], [390,844], [375,667], [768,1024], [1440,900], [412,915]][i % 6];
    const touch = width < 1000;
    const theme = ["terminal", "daylight", "retro"][i % 3];
    const page = await browser.newPage({ viewport:{width, height}, hasTouch:touch, isMobile:touch });
    const failures = [];
    page.on("pageerror", err => failures.push(err.message));
    const lcd = page.locator(".lcd-content .ig-canvas");
    const companion = page.locator(".ig-companion .ig-canvas");
    const prompt = page.locator("#igRegionLcd");
    const key = id => page.locator('[data-key-id="' + id + '"]').evaluate(n => n.click());
    const hit = control => touch ? control.tap() : control.click();
    const choose = code => hit(page.locator("#sciLcdMenu button").filter({hasText:t[code]}));
    const use = async code => {
      await key("tools");
      await choose("graph.zoomMenu");
      await choose(code);
    };
    const plot = async () => {
      await page.waitForSelector(".lcd-content .ig-canvas:not([aria-busy])");
      await page.locator(".ig-companion tbody tr").first().waitFor({state:"attached"});
    };
    const box = async () => {
      await use("graph.zoomBox");
      await prompt.waitFor();
      assert.equal(await lcd.getAttribute("aria-describedby"), "igRegionLcd");
      assert.equal(await lcd.getAttribute("aria-label"), t["graph.zoomBox"]);
    };
    const sampleCount = () => page.evaluate(() => window.zoomSamples);
    const view = () => page.evaluate(() =>
      JSON.parse(localStorage.getItem("pcalc:instrument:main"))?.document.graph.documents.graph.window);
    const waitWindow = async expected => {
      await page.waitForFunction(e => {
        const w = JSON.parse(localStorage.getItem("pcalc:instrument:main"))?.document.graph.documents.graph.window;
        return !!w && Object.entries(e).every(([k,v]) => Math.abs(w[k] - v) < 1e-8);
      }, expected);
      await plot();
    };
    const expectText = async code => {
      await page.waitForFunction(s => document.querySelector("#igRegionLcd span")?.textContent === s, t[code]);
      assert.equal(await prompt.evaluate(el => {
        const r = el.getBoundingClientRect(), p = el.parentElement.getBoundingClientRect();
        const bdi = el.querySelector("bdi");
        return r.left >= p.left - 1 && r.right <= p.right + 1 && r.bottom <= p.bottom + 1 &&
          r.top >= p.top - 1 && getComputedStyle(bdi).direction === "ltr" && el.scrollWidth <= el.clientWidth + 1;
      }), true, lang + " " + code);
    };
    const initial = {xMin:-2.8, xMax:2.8, yMin:-1.2, yMax:1.2};
    try {
      await page.addInitScript(() => {
        window.zoomSamples = 0;
        const send = Worker.prototype.postMessage;
        Worker.prototype.postMessage = function(message, ...rest) {
          if (message?.op === "graph.sample") window.zoomSamples++;
          return send.call(this, message, ...rest);
        };
      });
      await page.goto(server.url + "/?view=scientific&lang=" + lang + "&theme=" + theme + "&scale=150");
      await page.waitForSelector("html[data-engine-ready=true]");
      await key("home");
      await hit(page.locator("#sciHomeGrid [data-app=graph]"));
      await plot();
      const baseline = await sampleCount();
      assert(baseline > 0, lang);
      await box();
      await expectText("graph.zoomFirst");
      await key("ok");
      await expectText("graph.zoomOpposite");
      await key("exe");
      await expectText("graph.zoomInvalid");
      await key("back");
      await expectText("graph.zoomFirst");
      await key("back");
      await prompt.waitFor({state:"detached"});
      assert.equal(await sampleCount(), baseline, lang + " cancel");
      const prior = await view();
      if (prior) assert.deepEqual(prior, initial);
      await box();
      await lcd.focus();
      await page.keyboard.press("ArrowLeft");
      await page.keyboard.press("ArrowUp");
      await page.keyboard.press("Enter");
      await expectText("graph.zoomOpposite");
      for (const command of ["right", "right", "down", "down", "down"]) await key(command);
      await expectText("graph.zoomOpposite");
      assert.equal(await sampleCount(), baseline, lang + " preview");
      await key("exe");
      await waitWindow({xMin:-0.14, xMax:0.14, yMin:-0.12, yMax:0.06});
      assert.equal(await sampleCount(), baseline + 1, lang + " one draw");
      await use("graph.viewBack");
      await waitWindow(initial);
      assert.equal(await sampleCount(), baseline + 2, lang + " one previous");
      const r = await lcd.boundingBox();
      const span = 2.4 * r.width / r.height;
      await use("graph.zoomSquare");
      await waitWindow({ ...initial, xMin:-span / 2, xMax:span / 2 });
      await use("graph.viewBack");
      await waitWindow(initial);
      const position = async (target, u, v) => {
        const b = await target.boundingBox();
        return [b.x + b.width * u, b.y + b.height * v];
      };
      await box();
      if (touch) {
        await page.touchscreen.tap(...await position(lcd, .75, .75));
        await expectText("graph.zoomOpposite");
        await page.touchscreen.tap(...await position(lcd, .25, .25));
      } else {
        await page.mouse.move(...await position(companion, .75, .25));
        await page.mouse.down();
        await page.mouse.move(...await position(companion, .25, .75), { steps:4 });
        await expectText("graph.zoomOpposite");
        await page.mouse.up();
      }
      await prompt.waitFor({state:"detached"});
      await page.waitForFunction(() => {
        const w = JSON.parse(localStorage.getItem("pcalc:instrument:main"))?.document.graph.documents.graph.window;
        return w && Math.abs(w.yMax - .6) < .06;
      });
      const range = await view();
      for (const axis in initial) assert(Math.abs(range[axis] - initial[axis] / 2) < .07, lang + " " + axis);
      assert.equal(await sampleCount(), baseline + 5, lang + " pointer");
      await plot();
      if (touch && !await companion.isVisible()) await hit(page.locator("#phoneCompanionBtn"));
      const command = name => page.locator("[data-zoom-command=" + name + "]");
      const workPlot = () => page.waitForSelector(".ig-companion .ig-canvas:not([aria-busy])");
      await workPlot();
      const original = await companion.boundingBox();
      await hit(command("box"));
      await page.locator("#igRegionCompanion").waitFor();
      assert.equal(await command("box").getAttribute("aria-label"), t["graph.zoomCancel"]);
      assert.equal(await command("previous").isDisabled(), true);
      const selected = await companion.boundingBox();
      assert.equal(selected.width, original.width);
      assert.equal(selected.height, original.height, lang + " moving plot");
      assert.equal(await page.locator(".ig-zoom-tools").evaluate(el => el.scrollWidth <= el.clientWidth + 1),
        true, lang + " buttons");
      await hit(command("box"));
      await page.locator("#igRegionCompanion").waitFor({state:"detached"});
      assert.equal(await sampleCount(), baseline + 5);
      await hit(command("previous"));
      await workPlot();
      await page.waitForFunction(e => {
        const w = JSON.parse(localStorage.getItem("pcalc:instrument:main"))?.document.graph.documents.graph.window;
        return w && w.xMin === e.xMin && w.yMax === e.yMax;
      }, initial);
      assert.equal(await command("previous").isDisabled(), true);
      assert.equal(await sampleCount(), baseline + 6);
      if (!touch) {
        await command("in").focus();
        await page.keyboard.press("Enter");
        await workPlot();
        assert.equal(await command("in").evaluate(el => el === document.activeElement), true, "zoom focus");
        await hit(command("previous"));
        await workPlot();
        await hit(page.locator("#companionPinBtn"));
        assert.equal(await page.locator(".ig-zoom-tools").count(), 0);
        await hit(page.locator("#companionLinkBtn"));
        await command("box").waitFor();
      }
      assert.deepEqual(failures, []);
    } catch (cause) {
      throw new Error("Graph zoom in " + lang + " at " + width + " × " + height, { cause });
    } finally {
      await page.close();
    }
  }
  console.log("Graph zoom OK.", locales.length, "languages, box, cancel, line, keyboard, touch, drag, equal scales, previous window and linked workbench controls.");
}
