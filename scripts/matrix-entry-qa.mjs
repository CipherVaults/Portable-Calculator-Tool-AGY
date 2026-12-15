// A decimal comma must never manufacture a column. Observe the actual
// engine request as well as the LCD, saved inputs, and copied result.
import assert from "node:assert/strict";
import { getLocaleMeta } from "../web/src/i18n.js";
import { I18N_CATALOGS } from "../web/src/i18n-catalogs.js";

export async function verifyMatrixEntry(browser, server, locales = ["fr", "ar", "ja"]) {
  for (const lang of locales) {
    const mobile = !["en", "fr", "de"].includes(lang);
    const page = await browser.newPage({
      viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 960 },
      isMobile: mobile, hasTouch: mobile,
    });
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    const lcd = page.locator("#sciLcdViewport");
    const id = k => page.locator("#sci-matrix-" + k);
    const key = k => page.locator('[data-key-id="' + k + '"]').click();
    const field = (key, value) => id(key).selectOption(String(value));
    const status = lcd.locator(".matrix-size");
    const catalog = I18N_CATALOGS[lang];
    const decimal = getLocaleMeta(lang).decimal;
    const local = text => text.replaceAll(".", decimal);
    const sample = ({ ar: "١٫٥ ٠؛٠ ٢٫٥", ja: "１．５ ０；０ ２．５" })[lang] || local("1.5 0;0 2.5");
    const card = page.locator("#historyList .history-item").filter({ hasText: "RREF(A)" }).first();
    const grid = () => lcd.locator(".book-matrix-row").evaluateAll(rows =>
      rows.map(row => Array.from(row.children, cell => cell.textContent)));
    const requests = () => page.evaluate(() => window.matrixCalls);
    const submit = async () => {
      await key("exe");
      await page.locator("#card-scientific[data-lcd-tab=result]").waitFor();
      return (await requests()).at(-1);
    };
    const fit = async () => {
      const overflow = await lcd.evaluate(root => [root, root.querySelector(".lcd-content"), root.querySelector(".matrix-entry")]
        .filter(Boolean).map(n => n.scrollWidth - n.clientWidth));
      assert(overflow.every(w => w <= 1), lang + " overflow " + overflow);
    };
    try {
      await page.addInitScript(() => {
        window.matrixCalls = [];
        const send = Worker.prototype.postMessage;
        Worker.prototype.postMessage = function(message, ...args) {
          if (message?.op === "calc.matrix") window.matrixCalls.push(JSON.parse(message.req));
          return send.call(this, message, ...args);
        };
        Object.defineProperty(navigator, "clipboard", { value: { writeText: async text => { window.matrixCopy = text; } } });
      });
      await page.goto(server.url + "/?view=scientific&lang=" + lang + "&scale=" + (mobile ? 125 : 100));
      await page.waitForSelector("html[data-engine-ready=true]");
      await key("home");
      await page.locator('#sciHomeGrid [data-app="matrix"]').click();
      await field("action", "rref");
      await fit();
      assert.equal(await id("rows").inputValue(), "2");
      assert.equal(await id("cols").inputValue(), "3");
      await id("paste").click();
      await id("rowText").fill(sample);
      await fit();
      assert.equal(await status.innerText(), "A · 2 × 2");
      await key("exe");
      assert.equal((await requests()).length, 0);
      await id("A11").waitFor();
      assert.equal(await id("cols").inputValue(), "2");
      assert.deepEqual((await submit()).a, [["1.5", "0"], ["0", "2.5"]]);
      assert.deepEqual(await grid(), [["1", "0"], ["0", "1"]]);
      await key("prev");
      await id("paste").click();
      await field("rowSyntax", "csv");
      for (const invalid of ["1,,2;3,4,5", "1,2;3", "1,2;;3,4", "1;2;", "1,".repeat(16) + "2",
        "1;".repeat(16) + "2", "12x", "1".repeat(257)]) {
        await id("rowText").fill(invalid);
        await id("apply").click();
        assert.equal(await status.innerText(), catalog["sci.rowError"], invalid);
        assert.equal(await id("rowText").inputValue(), invalid);
      }
      await field("rowSyntax", "point");
      for (const invalid of ["1\t\t2", "1\t2\t", "\t2", "1,2 0;0 2,5", "1\u00a0234 0"]) {
        await id("rowText").fill(invalid);
        assert.equal(await status.innerText(), catalog["sci.rowError"], invalid);
      }
      await id("cancel").click();
      assert.deepEqual((await submit()).a, [["1.5", "0"], ["0", "2.5"]]);
      await key("prev");
      await id("paste").click();
      await field("rowSyntax", "csv");
      await id("rowText").fill("3,1");
      await id("rowText").press("Enter");
      await id("rowText").pressSequentially("0,0");
      assert.equal(await id("rowText").inputValue(), "3,1\n0,0");
      await id("apply").click();
      assert.deepEqual((await submit()).a, [["3", "1"], ["0", "0"]]);
      await lcd.locator(".matrix-exact summary").click();
      assert.equal(await lcd.locator(".matrix-exact td").nth(1).innerText(), "1/3");
      assert((await lcd.innerText()).includes(catalog["sci.pivotCols"]));
      await fit();
      await card.waitFor({ state: "attached" });
      await page.waitForFunction(() => document.querySelector("#historyList .history-result")?.textContent.includes("1/3"));
      await card.locator(".copy-btn").evaluate(b => b.click());
      assert((await page.evaluate(() => window.matrixCopy)).includes("1/3"));
      await key("prev");
      await id("A00").fill("6");
      await card.locator(".hcard-replay-btn").first().evaluate(b => b.click());
      await lcd.locator(".sci-saved-answer").waitFor();
      assert((await lcd.innerText()).includes("1/3"));
      assert.equal((await requests()).length, 3);
      await key("prev");
      assert.equal(await id("A00").inputValue(), "3");
      await id("A00").fill("7");
      await card.locator(".hcard-replay-btn").nth(1).evaluate(b => b.click());
      await lcd.locator(".matrix-exact").waitFor();
      assert.deepEqual((await requests()).at(-1).a, [["3", "1"], ["0", "0"]]);
      await key("prev");
      await field("matrixMode", "complex");
      await id("paste").click();
      await field("rowSyntax", "comma");
      await id("rowText").fill("1,234+2,5i\t0\n0\t-i\n");
      await id("apply").click();
      assert.deepEqual((await submit()).aComplex, [[["1.234", "2.5"], ["0", "0"]], [["0", "0"], ["0", "-1"]]]);
      await key("prev");
      await field("rows", 16);
      await field("cols", 16);
      assert.equal(await lcd.locator(".sci-matrix-input input").count(), 256);
      await id("A15_15").fill("17");
      await fit();
      assert((await id("A00").inputValue()).includes("234"));
      await field("cols", 2);
      await field("rows", 2);
      await id("paste").click();
      await id("rowText").fill(sample);
      await field("action", "transpose");
      assert(await id("submit").isVisible());
      await field("action", "rref");
      assert.equal(await id("rowText").inputValue(), sample);
      await id("cancel").click();
      await field("matrixMode", "real");
      await id("paste").click();
      await field("rowSyntax", "point");
      await id("rowText").fill("0 1.234 0\n0 0 0");
      await id("apply").click();
      const next = lang === "en" ? "de" : "en";
      await page.locator("#settingsLangSelect").selectOption(next, { force: true });
      await page.waitForFunction(l => document.documentElement.lang === l, next);
      assert.deepEqual((await submit()).a, [["0", "1.234", "0"], ["0", "0", "0"]]);
      assert.equal(await lcd.locator(".matrix-facts bdi").nth(1).innerText(), "2");
      await key("prev");
      await page.waitForFunction(() => document.querySelector("#sessionPersistBanner")?.dataset.state === "saved");
      // An older record predates grid inputs and used points for decimals,
      // commas or spaces for columns, and semicolons for rows in all locales.
      await page.evaluate(() => {
        const k = "pcalc:instrument:main";
        const saved = JSON.parse(localStorage.getItem(k));
        if (!saved.document.forms.matrix) throw Error("Missing matrix session");
        saved.document.forms.matrix = {
          op: "rref", size: "2", fields: { matrix: "1.234,2,5;2 5 12", matrixMode: "real" },
        };
        localStorage.setItem(k, JSON.stringify(saved));
      });
      await page.goto(server.url + "/?view=scientific&lang=" + lang + "&matrix=legacy");
      await page.waitForSelector("html[data-engine-ready=true]");
      await key("home");
      await page.locator('#sciHomeGrid [data-app="matrix"]').click();
      await id("A12").waitFor();
      assert.deepEqual((await submit()).a, [["1.234", "2", "5"], ["2", "5", "12"]]);
      if (lang === "en" || lang === "ja" || lang === "ar") {
        await key("prev");
        const identity = Array.from({ length: 16 }, (_, r) =>
          Array.from({ length: 16 }, (_, c) => String(Number(r === c))));
        await id("paste").click();
        await field("rowSyntax", "point");
        await id("rowText").fill(identity.map(row => row.join("\t")).join("\n"));
        await id("apply").click();
        assert.deepEqual((await submit()).a, identity);
        assert.deepEqual(await grid(), identity);
        await fit();
        const text = identity.map(row => "[" + row.join(", ") + "]").join(" ");
        assert(text.length > 512);
        await page.waitForFunction(() => document.querySelector("#historyList .history-item")?.textContent.includes("16 × 16"));
        const state = await page.evaluate(async () => {
          const create = URL.createObjectURL.bind(URL);
          URL.createObjectURL = blob => {
            if (blob.type?.startsWith("text/csv")) blob.text().then(text => { window.matrixCsv = text; });
            return create(blob);
          };
          document.addEventListener("click", event => {
            if (event.target.matches("a[download]")) event.preventDefault();
          }, true);
          const { loadHistoryEntries } = await import("./src/main.js");
          return (await loadHistoryEntries()).entries[0].instrumentState;
        });
        assert.equal(state.inputs.fields.A15_15, "1");
        assert.equal(state.inputs.numberLocales.A15_15, lang);
        assert(state.result.startsWith(text));
        await card.locator(".copy-btn").evaluate(b => b.click());
        assert.equal(await page.evaluate(() => window.matrixCopy), state.result);
        await page.locator("#exportCsvBtn").evaluate(b => b.click());
        await page.waitForFunction(() => window.matrixCsv);
        const csv = (await page.evaluate(() => window.matrixCsv)).replaceAll('""', '"');
        assert(csv.split(text).length >= 3 && csv.includes('"A15_15":"1"'));
        assert((await card.locator(".history-result").textContent()).endsWith("…"));
        await card.locator(".hcard-replay-btn").first().evaluate(b => b.click());
        await lcd.locator(".sci-saved-answer").waitFor();
        assert((await lcd.innerText()).includes(text));
        await key("prev");
        assert.equal(await id("A15_15").inputValue(), "1");
      }
      assert.deepEqual(errors, []);
    } finally {
      await page.close();
    }
  }
}
