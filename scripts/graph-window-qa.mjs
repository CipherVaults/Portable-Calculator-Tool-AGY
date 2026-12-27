import { preferLastApp } from "./instrument-start-qa.mjs";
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
    const key = id => page.locator('[data-key-id="' + id + '"]').evaluate(n => n.click());
    const field = name => page.locator(".lcd-content [data-graph-field=" + name + "]");
    const press = control => touch ? control.tap() : control.click();
    const review = page.locator(".lcd-content .ig-window[data-review]");
    const saved = () => page.evaluate(() =>
      JSON.parse(localStorage.getItem("pcalc:instrument:main"))?.document);
    const menu = label => page.locator("#sciLcdMenu button").filter({ hasText:label });
    const chooseAngle = async unit => {
      await key("settings");
      await press(menu(t["sci.angleUnit"]));
      await press(page.locator("#sciLcdMenu").getByRole("button", { name:unit, exact:true }));
    };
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
        const labels = new WeakMap();
        window.inkFor = canvas => labels.get(canvas) || [];
        const context = CanvasRenderingContext2D.prototype;
        const transform = context.setTransform, draw = context.fillText;
        context.setTransform = function(...args) {
          if (this.canvas.classList.contains("ig-canvas")) labels.set(this.canvas, []);
          return transform.apply(this, args);
        };
        context.fillText = function(text, ...rest) {
          labels.get(this.canvas)?.push({ text, squeezed:rest.length > 2 });
          return draw.call(this, text, ...rest);
        };
        Worker.prototype.postMessage = function(message, ...rest) {
          if (message?.op?.startsWith("graph.")) window.drawCalls.push(message.op);
          if (window.holdBound && message?.op === "calc.scientific.document") {
            window.holdBound = false;
            const done = event => {
              if (event.data.id !== message.id) return;
              this.removeEventListener("message", done);
              window.boundAnswered = true;
            };
            this.addEventListener("message", done);
            window.finishBound = () => send.call(this, message, ...rest);
            return;
          }
          if (window.holdSample && message?.op === "graph.sample") {
            window.holdSample = false;
            window.finishSample = () => send.call(this, message, ...rest);
            return;
          }
          return send.call(this, message, ...rest);
        };
      });
      await page.goto(server.url + "/?view=scientific&lang=" + lang + "&theme=" + theme + "&contrast=" + (index % 2 ? "normal" : "high") + "&scale=150");
      await page.waitForSelector("html[data-engine-ready=true]");
      await preferLastApp(page);
      if (index === 0) await chooseAngle("GRAD");
      await key("home");
      await press(page.locator("#sciHomeGrid [data-app=graph]"));
      await draw();
      if (index === 0) {
        // The first Graph document may be created after changing Calculate.
        await page.waitForFunction(() => JSON.parse(localStorage.getItem("pcalc:instrument:main"))
          ?.document.graph.documents.graph?.angleUnit === "grad");
        assert.equal((await saved()).options.graphAngle, "grad");
        await chooseAngle("RAD");
        await draw();
      }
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
      const comma = ["de","es","fr","it","pt-BR","ru","tr"].includes(lang);
      assert.equal(await field("xMax").inputValue(), comma ? "2,8" : "2.8", lang);
      await invalid("yMin", "", "graph.errorInvalidBounds");
      await field("yMin").fill("-5");
      assert.equal(await review.locator("[role=alert]").count(), 0);
      await invalid("xScale", "0", "graph.windowStep");
      await field("xScale").fill("");
      await field("xMin").fill("-3");
      await field("xMax").fill("3");
      await field("yMax").fill("5");
      // Force the first paint to precede the response. A busy graph cannot
      // reuse the last curve or table against newly confirmed axes.
      await page.evaluate(() => {
        window.drawCalls.length = 0;
        window.holdSample = true;
      });
      if (index % 3 === 0) await press(review.locator("button"));
      else await key(index % 3 === 1 ? "ok" : "exe");
      await draw();
      await page.waitForFunction(() => window.finishSample &&
        window.inkFor(document.querySelector(".lcd-content .ig-canvas")).length);
      const interim = await page.evaluate(() => {
        const canvas = document.querySelector(".lcd-content .ig-canvas");
        const ink = window.inkFor(canvas);
        return { busy:canvas.getAttribute("aria-busy"), rows:document.querySelectorAll(".ig-companion tbody tr").length,
          formula:ink.some(label => label.text.includes("y₁")) };
      });
      assert.deepEqual(interim, { busy:"true", rows:0, formula:false }, lang + " pending plot");
      await page.evaluate(() => window.finishSample());
      await page.waitForSelector(".ig-companion tbody tr", { state:"attached" });
      assert.deepEqual(await page.evaluate(() => window.drawCalls.slice().sort()),
        ["graph.sample", "graph.table", "graph.trace"], lang);
      const painted = await page.waitForFunction(() => {
        const canvas = document.querySelector(".lcd-content .ig-canvas");
        if (!canvas || canvas.getAttribute("aria-busy") === "true") return false;
        const ink = window.inkFor(canvas);
        return ink.length && { description:canvas.getAttribute("aria-description"), ink };
      });
      const { description, ink } = await painted.jsonValue();
      assert.equal(description, "y₁  x²−4", lang);
      for (const text of ["-2", "2", "y₁  x²−4"])
        assert(ink.some(label => label.text === text && !label.squeezed), lang + " " + text + " " + JSON.stringify(ink));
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
      // An offset can erase every small x in both engines. Check the
      // displayed values against x itself, using the same five inputs.
      await key("prev");
      await field("y0").fill("(1e20+x)-1e20");
      await field("y1").fill("x");
      await key("exe");
      await draw();
      await key("next");
      const values = page.locator(".lcd-content tbody tr");
      await values.nth(4).waitFor({ state:"attached" });
      const paired = await values.evaluateAll(all =>
        all.map(row => Array.from(row.cells).slice(0, 2).map(cell => cell.textContent)));
      assert.deepEqual(paired, ["-2","-1","0","1","2"].map(x => [x, x]), lang + " paired offsets");
      await key("prev");
      await draw();
      // These three expressions once shared the label x²³. At x = 2
      // their values are 64, 8388608 and 256. Check the ink as well as
      // the accessible name, the companion legend and the table.
      const readyPlot = page.locator(".lcd-content .ig-canvas:not([aria-busy=true])");
      for (const [source, expected, atTwo] of [
        [["x²³","x^23","x^2³"], ["(x²)³","x²³","x^(2³)"], [64,8388608,256]],
        [["x^2^3","x^1e-3","(x^2)^3"], ["x^(2³)","x^(1e−3)","(x²)³"], [256,1.000693,64]],
        [["1e-3*x","1e−3*x","x^-2x"], ["1e−3×x","1e−3×x","x^(−2x)"], [0.002,0.002,0.0625]],
      ]) {
        await key("prev");
        for (const [i, formula] of source.entries()) await field("y" + i).fill(formula);
        await key("exe");
        await readyPlot.waitFor();
        const compact = expected.map((text,i) => "y" + "₁₂₃"[i] + "  " + text);
        assert.equal(await readyPlot.getAttribute("aria-description"), compact.join(" · "), lang);
        const inked = await readyPlot.evaluate(canvas => window.inkFor(canvas).map(item => item.text));
        for (const label of compact) assert(inked.includes(label), lang + " " + JSON.stringify(inked));
        assert.deepEqual(await page.locator(".ig-companion .ig-series").allTextContents(),
          expected.map((text,i) => "●Y" + "₁₂₃"[i] + " = " + text), lang);
        await key("next");
        await values.nth(4).waitFor({ state:"attached" });
        assert.deepEqual(await values.nth(4).evaluate(r => Array.from(r.cells, c => Number(c.textContent))),
          [2, ...atTwo], lang);
        await key("prev");
        await readyPlot.waitFor();
      }
      // A coarse polyline invents a slow wave here. A full-interval
      // area should survive inspecting one cycle and going back.
      await key("prev");
      await field("y0").fill("sin(1024*pi*x)");
      await field("y1").fill("");
      await field("y2").fill("");
      await key("exe");
      const chart = page.locator(".lcd-content .ig-canvas:not([aria-busy=true])");
      const cycle = page.locator(".lcd-content .ig-cycle");
      await chart.waitFor();
      const descriptionWithBand = await chart.getAttribute("aria-description");
      assert(descriptionWithBand.includes("sin(1024×π×x)") && descriptionWithBand.includes(t["graph.waveRange"]), lang);
      await key("tools");
      await press(menu("G-Solv"));
      await press(menu(t["graph.absoluteIntegral"]));
      await field("a").fill("0");
      await field("b").fill("1");
      await key("exe");
      const area = page.locator(".lcd-content .ig-readout");
      await area.waitFor();
      const full = await area.innerText();
      assert.equal(full, "∫ = 0.6366198", lang);
      assert.equal(await cycle.innerText(), t["graph.oneCycle"]);
      const contrast = await cycle.evaluate(n => {
        const metric = n.parentElement.querySelector(".ig-cycle-metric");
        const luminance = rgb => rgb.match(/\d+/g).slice(0,3).reduce((sum, v, i) => {
          const s = Number(v)/255;
          return sum + [.2126,.7152,.0722][i] * (s <= .04045 ? s/12.92 : ((s+.055)/1.055)**2.4);
        }, 0);
        const light = luminance(getComputedStyle(metric).color);
        let layer = metric;
        while (getComputedStyle(layer).backgroundColor === "rgba(0, 0, 0, 0)") layer = layer.parentElement;
        const dark = luminance(getComputedStyle(layer).backgroundColor);
        const plot = n.closest(".ig-plot").querySelector("canvas");
        return {
          ratio:(Math.max(light,dark)+.05)/(Math.min(light,dark)+.05),
          high:document.documentElement.dataset.contrast === "more",
          clear:plot.getBoundingClientRect().bottom <= n.getBoundingClientRect().top + .5,
        };
      });
      assert(contrast.clear && contrast.ratio >= (contrast.high ? 7 : 4.5), lang + " visible graph scale");
      await press(cycle);
      await chart.waitFor();
      assert.equal(await cycle.innerText(), t["graph.viewBack"]);
      assert.equal(await area.innerText(), full);
      assert(!(await chart.getAttribute("aria-description")).includes(t["graph.waveRange"]), lang);
      await page.waitForFunction(() => {
        const d = JSON.parse(localStorage.getItem("pcalc:instrument:main"))?.document.graph.documents.graph;
        return d?.window.xMin === 0 && d.window.xMax === 1/512;
      });
      assert.deepEqual((await saved()).graph.documents.graph.bounds, [0,1]);
      if (touch) await press(cycle);
      else await key("back");
      await chart.waitFor();
      assert.equal(await cycle.innerText(), t["graph.oneCycle"]);
      assert.equal(await area.innerText(), full);
      await key("back");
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
      // A displayed bound must round-trip. In German a generated "1.005"
      // would silently change 1.005 into 1005 on the next EXE.
      const change = async name => {
        await page.evaluate(locale => {
          const select = document.getElementById("settingsLangSelect");
          select.value = locale;
          select.dispatchEvent(new Event("change", { bubbles:true }));
        }, name);
        await page.waitForFunction(locale => document.documentElement.lang === locale, name);
      };
      const max = field("xMax");
      const expected = comma ? "1,005" : "1.005";
      await max.fill("1");
      await max.evaluate(input => input.setSelectionRange(1, 1));
      for (const button of ["decimal","0","0","5"]) await key(button);
      assert.equal(await max.inputValue(), expected, lang + " decimal key");
      // A tap on a deck key intentionally hides the phone keyboard.
      await max.focus();
      await max.evaluate(input => input.setSelectionRange(1, 4, "backward"));
      await change(comma ? "ja" : "de");
      assert.equal(await max.inputValue(), comma ? "1.005" : "1,005", lang);
      assert.deepEqual(await max.evaluate(input => [input === document.activeElement,
        input.selectionStart, input.selectionEnd, input.selectionDirection]), [true, 1, 4, "backward"], lang);
      await change(lang);
      assert.equal(await max.inputValue(), expected, lang);
      await key("exe");
      await draw();
      await key("prev");
      await key("exe");
      await review.waitFor();
      assert.equal(await max.inputValue(), expected, lang + " unedited bound");
      await field("yMax").fill("8");
      await key("exe");
      await draw();
      await page.waitForFunction(() => JSON.parse(localStorage.getItem("pcalc:instrument:main"))
        ?.document.graph.documents.graph.window.yMax === 8);
      assert.deepEqual((await saved()).graph.documents.graph.window,
        { xMin:-3, xMax:1.005, yMin:-5, yMax:8 }, lang + " persisted bounds");
      await key("prev");
      await field("y0").fill("x");
      await key("exe");
      await review.waitFor();
      await invalid("xMax", "1e-400", "graph.errorInvalidBounds");
      await invalid("xMax", "1/0", "graph.errorInvalidBounds");
      if (index === 0) {
        await max.fill("π+1");
        await page.evaluate(() => { window.holdBound = true; });
        await key("exe");
        await page.waitForFunction(() => !!window.finishBound);
        await max.fill("4π");
        await page.evaluate(() => window.finishBound());
        await page.waitForFunction(() => window.boundAnswered);
        assert.equal(await max.inputValue(), "4π");
        assert.equal((await saved()).graph.documents.graph.window.xMax, 1.005);
      }
      await press(max);
      for (const id of ["ac","2","shift","7"]) await key(id);
      assert.equal(await max.inputValue(), "2π");
      await field("xScale").fill("π/2");
      await key("exe");
      await chart.waitFor();
      await page.waitForFunction(() => JSON.parse(localStorage.getItem("pcalc:instrument:main"))
        ?.document.graph.documents.graph.window.xMax === 2*Math.PI);
      const manual = (await saved()).graph.documents.graph;
      assert.equal(manual.window.xMin, -3);
      assert.equal(manual.scales.xScale, Math.PI/2);
      if (index === 0) {
        let before = manual.window;
        for (const [unit, limit] of [["DEG",360],["GRAD",400],["RAD",2*Math.PI]]) {
          await chooseAngle(unit);
          await chart.waitFor();
          await page.waitForFunction(value => JSON.parse(localStorage.getItem("pcalc:instrument:main"))
            ?.document.graph.documents.graph.angleUnit === value, unit.toLowerCase());
          assert.deepEqual((await saved()).graph.documents.graph.window, before);
          await key("tools");
          await press(menu(t["graph.presetsLabel"]));
          await press(menu("sin · " + unit));
          await chart.waitFor();
          await page.waitForFunction(x => JSON.parse(localStorage.getItem("pcalc:instrument:main"))
            ?.document.graph.documents.graph.window.xMax === x, limit);
          before = { xMin:-limit, xMax:limit, yMin:-1.5, yMax:1.5 };
          assert.deepEqual((await saved()).graph.documents.graph.window, before);
        }
      }
      if (lang === "de") {
        await key("prev");
        await key("exe");
        await field("xMin").fill("0,995");
        await field("xScale").fill("0,001");
        await page.waitForFunction(() => JSON.parse(localStorage.getItem("pcalc:instrument:main"))
          ?.document.graph.documents.graph.drafts.drawWindow?.xScale === "0,001");
        await page.goto(server.url + "/?view=scientific&lang=ja");
        await review.waitFor();
        assert.equal(await field("xMin").inputValue(), "0.995");
        assert.equal(await field("xScale").inputValue(), "0.001");
        await max.fill("0.004");
        await key("exe");
        const alert = review.getByRole("alert");
        const previous = await alert.textContent();
        await change("de");
        assert.notEqual(previous, t["graph.windowOrder"]);
        assert.equal(await alert.textContent(), t["graph.windowOrder"]);
        assert.equal(await max.inputValue(), "0,004");
        await change("ja");
        await max.dispatchEvent("compositionstart", { bubbles:true });
        await max.fill("１．２３６");
        await change("de");
        assert.equal(await max.inputValue(), "１．２３６");
        await max.dispatchEvent("compositionend", { bubbles:true });
        await page.waitForFunction(() => document.querySelector("[data-graph-field=xMax]")?.value === "1,236");
        await key("exe");
        await draw();
        await key("prev");
        await field("xMin0").evaluate(n => { n.closest("details").open = true; });
        await field("xMin0").fill("1,005");
        await field("xMax0").fill("1.005");
        await change("ja");
        assert.equal(await field("xMin0").inputValue(), "1.005");
        assert.equal(await field("xMax0").inputValue(), "1005");
        assert(await field("xMax0").isVisible());
      }
      assert.deepEqual(faults, []);
    } catch (error) {
      throw new Error("Graph window " + lang + " " + width + "x" + height, { cause:error });
    } finally {
      await page.close();
    }
  }
  console.log("Graph window OK. 12 locales, three themes, Back, validation, one sample per confirmation, five table rows, paired offsets, powers, exponent signs, cycle zoom and area, direct draw, manual range, reload, decimal key, localized bounds, formula entry, stale replies and angle presets.");
}
