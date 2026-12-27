import assert from "node:assert/strict";
import { I18N_CATALOGS } from "../web/src/i18n-catalogs.js";

// Use the deck to enter expressions. Verify the numbers that reach the worker,
// since a plausible graph can still conceal a discarded factor of pi.
export async function verifyGraphCoefficients(browser, server) {
  for (const [lang, phone] of [["en", false], ["de", true], ["ar", true]]) {
    const page = await browser.newPage({
      viewport: phone ? { width: 414, height: 896 } : { width: 1366, height: 860 },
      hasTouch: phone, isMobile: phone && browser.browserType().name() !== "firefox",
    });
    page.setDefaultTimeout(11000);
    const faults = [], t = I18N_CATALOGS[lang];
    page.on("pageerror", error => faults.push(error.message));
    const hit = node => phone ? node.tap() : node.click();
    const key = async sequence => {
      for (const name of sequence.split(" ")) await hit(page.locator('[data-key-id="' + name + '"]'));
    };
    const lcd = page.locator("#sciLcdViewport");
    const field = name => lcd.locator('[data-graph-field="' + name + '"]');
    const enter = async (name, keys) => {
      await hit(field(name));
      await key("ac " + keys);
    };
    const tool = async name => {
      await key("tools");
      await hit(page.locator("#sciLcdMenu").getByRole("button", { name: t[name], exact: true }));
    };
    const graph = () => lcd.locator(".ig-canvas:not([aria-busy])").waitFor();
    const calls = op => page.evaluate(op => window.coefficientInputs.filter(v => v.op === op).map(v => v.req), op);
    const draw = async op => {
      const n = (await calls(op)).length;
      await key("exe");
      await graph();
      const submitted = await calls(op);
      assert.equal(submitted.length, n + 1);
      return submitted.at(-1);
    };
    const reject = async (name, raw) => {
      const n = await page.evaluate(() => window.coefficientInputs.length);
      await field(name).fill(raw);
      await key("exe");
      await lcd.locator('#ig-window-error[role="alert"]:not(:empty)').waitFor();
      assert.equal(await field(name).getAttribute("aria-invalid"), "true");
      assert.equal(await field(name).inputValue(), raw);
      assert.equal(await page.evaluate(() => window.coefficientInputs.length), n);
    };
    try {
      await page.addInitScript(() => {
        window.coefficientInputs = [];
        const send = Worker.prototype.postMessage;
        Worker.prototype.postMessage = function(message, ...rest) {
          if (["graph.sample", "graph.conic.analyze", "graph.table"].includes(message?.op))
            window.coefficientInputs.push({ op: message.op, req: JSON.parse(message.req) });
          if (message?.op === "calc.scientific.document" && window.deferField) {
            window.deferField = false;
            window.releaseField = () => send.call(this, message, ...rest);
            return;
          }
          return send.call(this, message, ...rest);
        };
      });
      await page.goto(server.url + "/?view=scientific&lang=" + lang);
      await page.waitForSelector("html[data-engine-ready=true]");
      await key("home 8");
      await field("A").waitFor();
      await enter("A", "2 shift 7");
      await enter("C", "2 exp10 3");
      await enter("D", "1 divide 3");
      await enter("E", "radical 2");
      const conic = await draw("graph.conic.analyze");
      assert.deepEqual(conic.coefficients, [2 * Math.PI, 0, 2000, 1 / 3, Math.SQRT2, -36]);
      await key("prev");
      await reject("A", "2πxyz");
      await field("model").selectOption("circleCenter");
      await reject("params", "0; 2π; 3oops");
      await reject("params", "0; 2π");
      await enter("params", "0 comma 0 comma 2 shift 7");
      assert.deepEqual((await draw("graph.conic.analyze")).params, [0, 0, 2 * Math.PI]);

      await key("home 5");
      await graph();
      await key("prev");
      await hit(lcd.locator("details summary").first());
      await field("type0").selectOption("parametric");
      await field("x0").fill("cos(t)");
      await field("y0").fill("sin(t)");
      await reject("parameterMax0", "2πoops");
      await enter("parameterMin0", "1 divide 3");
      await enter("parameterMax0", "2 shift 7");
      await enter("parameterPitch0", "fraction 1 down 2");
      await key("exe");
      await lcd.locator(".ig-window[data-review]").waitFor();
      await enter("xMax", "2 shift 7");
      assert.equal(await field("xMax").inputValue(), "2π");
      const graphInput = await draw("graph.sample");
      assert.equal(graphInput.xMax, 2 * Math.PI);
      const f = graphInput.functions[0];
      assert.equal(f.plotType, "parametric");
      assert.deepEqual([f.parameterMin, f.parameterMax, f.parameterPitch], [1 / 3, 2 * Math.PI, 0.5]);
      await tool("graph.tableTitle");
      await reject("count", "2π");
      await enter("count", "3");
      await enter("start", "1 divide 3");
      await enter("step", "radical 2");
      await key("exe");
      await lcd.locator("tbody tr").first().waitFor();
      const table = (await calls("graph.table")).at(-1);
      assert.deepEqual([table.xStart, table.xStep, table.count], [1 / 3, Math.SQRT2, 3]);

      await tool("graph.tableTitle");
      await enter("xs", "1 comma 5 comma 7");
      assert.equal(await field("xs").inputValue(), "1;5;7");
      await key("exe");
      await lcd.locator("tbody tr").first().waitFor();
      assert.deepEqual((await calls("graph.table")).at(-1).xs, [1, 5, 7]);
      await tool("graph.tableTitle");
      await reject("xs", "1;;2");
      await hit(field("count"));
      assert.equal(await lcd.locator("#ig-window-error").textContent(), t["graph.listSeparators"]);
      if (lang === "de") await reject("xs", "1,2,3,4");
      const pasted = lang === "de" ? [["1,5;2,5", [1.5, 2.5]], ["1,5", [1.5]]] :
        [["1,5,7", [1, 5, 7]], ["1,234", [1234]]];
      for (const [text, expected] of [...pasted, ["2π; 1/2", [2 * Math.PI, 0.5]]]) {
        await field("xs").fill(text);
        await key("exe");
        await lcd.locator("tbody tr").first().waitFor();
        assert.deepEqual((await calls("graph.table")).at(-1).xs, expected);
        await tool("graph.tableTitle");
      }

      await key("home");
      await hit(page.locator('#sciHomeGrid [data-app="projected"]'));
      await tool("lcd.parameters");
      await reject("max", "1e-400");
      await reject("max", "0");
      const before = (await calls("graph.sample")).length;
      await enter("max", "radical 2");
      await page.evaluate(() => { window.deferField = true; });
      await key("exe");
      await page.waitForFunction(() => typeof window.releaseField === "function");
      await enter("max", "2 shift 7");
      await page.evaluate(() => window.releaseField());
      await enter("min", "2 decimal 5 divide 0 decimal 5");
      const projected = await draw("graph.sample");
      assert.equal((await calls("graph.sample")).length, before + 1);
      assert.deepEqual([projected.parameterMin, projected.parameterMax], [5, 2 * Math.PI]);
      await page.waitForFunction(() => {
        const saved = JSON.parse(localStorage.getItem("pcalc:instrument:main"))?.document.graph.documents.projected;
        return saved?.parameterMin === 5 && saved.parameterMax === 2 * Math.PI;
      });
      assert.deepEqual(faults, []);
    } catch (cause) {
      throw Error(lang + " " + cause.message + " " + (await lcd.innerText()).slice(-300), { cause });
    } finally {
      await page.close();
    }
  }
}
