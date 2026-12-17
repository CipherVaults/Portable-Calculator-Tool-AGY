import assert from "node:assert/strict";
import { I18N_CATALOGS } from "../web/src/i18n-catalogs.js";

// Exercise the template in the actual calculator. Read the WebAssembly reply
// as well as the row labels so swapped axes cannot pass on appearance alone.
export async function verifyGraphLines(browser, server, languages = ["en", "ar", "ja", "de"]) {
  for (const lang of languages) {
    const touch = !["en", "de"].includes(lang);
    const page = await browser.newPage({
      viewport: touch ? { width: 390, height: 844 } : { width: 1366, height: 768 },
      hasTouch: touch, isMobile: touch,
    });
    const faults = [];
    page.on("pageerror", e => faults.push(e.message));
    const t = I18N_CATALOGS[lang];
    const lcd = page.locator("#sciLcdViewport");
    const control = name => lcd.locator('[data-graph-field="' + name + '"]');
    const panel = lcd.locator(".ig-linear");
    const alert = lcd.locator('[role="alert"]');
    const press = button => touch ? button.tap() : button.click();
    const key = id => press(page.locator('[data-key-id="' + id + '"]'));
    const values = async (a, b, c) => {
      for (const [k, value] of Object.entries({ a, b, c })) await control("linear" + k).fill(value);
    };
    const insert = () => press(panel.locator("button"));
    const switchLanguage = async next => {
      await page.evaluate(value => {
        const select = document.getElementById("settingsLangSelect");
        select.value = value;
        select.dispatchEvent(new Event("change", { bubbles: true }));
      }, next);
      await page.waitForFunction(value => document.documentElement.lang === value, next);
    };
    const row = async (i, relation, text) => {
      assert.equal(await control("relation" + i).inputValue(), relation, lang);
      const input = control("y" + i);
      assert.equal(await input.inputValue(), text, lang);
      assert.equal(await input.getAttribute("data-graph-variable"), relation === "x=" ? "y" : "x");
      assert.equal(await input.evaluate(n => n === document.activeElement), true, lang);
      assert.equal(await alert.count(), 0);
    };
    const issue = async (name, message) => {
      assert.equal(await alert.innerText(), t[message], lang);
      const input = control(name);
      assert.equal(await input.getAttribute("aria-invalid"), "true");
      assert.equal(await input.getAttribute("aria-errormessage"), await alert.getAttribute("id"));
      assert.ok(await input.evaluate(n => n === document.activeElement), lang);
      assert.ok(await alert.evaluate(n => {
        const form = n.closest("form");
        const bounds = form.getBoundingClientRect();
        const visible = e => {
          const box = e.getBoundingClientRect();
          return box.height > 0 && box.top >= bounds.top - 1 && box.bottom <= bounds.bottom + 1;
        };
        return visible(n) && visible(document.activeElement) && form.scrollWidth <= form.clientWidth + 1;
      }), lang + " visible " + message);
    };
    try {
      await page.addInitScript(() => {
        const send = Worker.prototype.postMessage;
        Worker.prototype.postMessage = function (request, ...args) {
          if (request?.op === "graph.explore") {
            const accept = ({ data }) => {
              if (data.id !== request.id) return;
              this.removeEventListener("message", accept);
              const reply = JSON.parse(data.raw);
              window.explored = reply.error || reply.result;
            };
            this.addEventListener("message", accept);
          }
          return send.call(this, request, ...args);
        };
      });
      await page.goto(server.url + "/?view=scientific&lang=" + lang);
      await page.waitForSelector("html[data-engine-ready=true]");
      await key("home");
      await press(page.locator("#sciHomeGrid [data-app=graph]"));
      for (let i = 0; i < 5 && !await control("y0").count(); i++) await key("prev");
      await press(panel.locator("summary"));
      const first = await control("y0").inputValue();
      for (const [a, b, c, name, reason] of [
        ["0", "0", "0", "a", "graph.lineAll"], ["0", "0", "3", "a", "graph.lineNone"],
        ["1", "z", "3", "b", "error.invalidNumber"], ["1", "2", "", "c", "error.invalidNumber"],
        ["1", "1e-400", "-1", "b", "graph.coefficientSmall"],
      ]) {
        await values(a, b, c);
        await insert();
        await issue("linear" + name, reason);
        assert.equal(await control("y2").inputValue(), "");
      }
      if (lang === "ar") {
        await switchLanguage("ja");
        assert.equal(await alert.innerText(), I18N_CATALOGS.ja["graph.coefficientSmall"]);
        assert.equal(await control("linearb").inputValue(), "1e-400");
        await switchLanguage(lang);
        await issue("linearb", "graph.coefficientSmall");
      }
      await values("2", "0", "-2");
      await control("linearc").press("Enter");
      await row(2, "x=", "1");
      await values("0", "-2", "1");
      await key("exe");
      await row(3, "y=", "1/2");
      const oneHalf = lang === "ar" ? "١٫٥" : lang === "ja" ? "１．５" :
        ["de", "es", "fr", "it", "pt-BR", "ru", "tr"].includes(lang) ? "1,5" : "1.5";
      await values(oneHalf, "−1", "-1");
      await insert();
      await row(4, "y=", "1.5*x-1");
      assert.equal(await control("y0").inputValue(), first);
      await key("exe");
      await lcd.locator(".ig-window[data-review]").waitFor();
      await key("exe");
      await page.waitForFunction(() => !!window.explored);
      const plotted = await page.evaluate(() => window.explored);
      assert.equal(plotted.curves?.length, 5, lang);
      for (const [i, expected] of [[2, (x, y) => x === 1], [3, (x, y) => y === 0.5],
        [4, (x, y) => Math.abs(y - (1.5 * x - 1)) < 1e-12]]) {
        const points = plotted.curves[i].segments.flat();
        assert.ok(points.length > 1 && points.every(([x, y]) => expected(x, y)), lang + " line " + i);
      }
      assert.ok(plotted.table.rows.length > 1);
      for (const { x, values } of plotted.table.rows) {
        assert.deepEqual(values.slice(2), [1, 0.5, 1.5 * x - 1]);
      }
      await key("prev");
      assert.equal(await control("relation2").inputValue(), "x=");
      assert.equal(await control("y3").inputValue(), "1/2");
      assert.equal(await control("y4").inputValue(), "1.5*x-1");

      // A closed settings panel must open at the actual invalid pair.
      await control("parameterMin2").evaluate(n => { n.closest("details").open = true; });
      await control("parameterMin2").fill("3");
      await control("parameterMax2").fill("2");
      await control("parameterMax2").evaluate(n => { n.closest("details").open = false; });
      await key("exe");
      await issue("parameterMax2", "graph.windowOrder");
      await control("parameterMax2").fill("4");
      assert.equal(await alert.count(), 0);

      if (lang === "en" || lang === "ar") {
        await press(panel.locator("summary"));
        await values("1", "1", "0");
        for (let i = 5; i < 20; i++) await insert();
        await row(19, "y=", "-x");
        await insert();
        assert.equal(await alert.innerText(), t["graph.linesFull"]);
        if (lang === "en") {
          await switchLanguage("ar");
          assert.equal(await alert.innerText(), I18N_CATALOGS.ar["graph.linesFull"]);
          await switchLanguage(lang);
        }
        assert.equal(await control("y20").count(), 0);
        assert.equal(await control("y0").inputValue(), first);
        await control("y1").fill("");
        await values("3", "0", "-1");
        await insert();
        await row(1, "x=", "1/3");
        assert.equal(await control("y19").inputValue(), "-x");
      }
      assert.deepEqual(faults, []);
    } finally {
      await page.close();
    }
  }
  console.log("Graph line templates OK: field errors, axes, table values and draft slots", languages.join(", "));
}
