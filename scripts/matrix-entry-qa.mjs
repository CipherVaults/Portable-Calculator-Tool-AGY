// A decimal comma must never manufacture a column. Observe the actual
// engine request as well as the LCD, saved inputs, and copied result.
import assert from "node:assert/strict";
import { preferLastApp } from "./instrument-start-qa.mjs";
import { getLocaleMeta } from "../web/src/i18n.js";
import { I18N_CATALOGS } from "../web/src/i18n-catalogs.js";

export async function verifyMatrixEntry(browser, server, locales = ["fr", "ar", "ja"]) {
  await verifyAnswerRegisters(browser, server, locales);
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

// Read back through the instrument controls. The independent storage API
// deliberately edits just one named register, even if its name is Ans.
export async function verifyAnswerRegisters(browser, server, locales = ["en", "fr", "ar"]) {
  for (const lang of locales) {
    const page = await browser.newPage({
      viewport: lang === "en" ? { width: 1366, height: 768 } : { width: 390, height: 844 },
    });
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    const id = k => page.locator("#sci-matrix-" + k);
    const choose = (k, v) => id(k).selectOption(String(v));
    const action = v => choose("action", v);
    const lcd = page.locator("#sciLcdViewport");
    const group = lcd.locator("details:has(#sci-matrix-register)");
    const key = k => page.locator('[data-key-id="' + k + '"]').click();
    const alert = lcd.locator(".field-error[role=alert]");
    const fill = async values => {
      for (const [k, v] of Object.entries(values)) await id(k).fill(v);
    };
    const run = async (mode, name, operand, error) => {
      if (!await group.evaluate(d => d.open)) await group.locator("summary").click();
      await choose("register", name);
      if (operand) await choose("operand", operand);
      await group.locator('[data-matrix-bank="' + mode + '"]').click();
      const output = error ? alert : group.locator(".matrix-status");
      await output.filter({ hasText: /\S/ }).waitFor();
      const message = (await output.textContent()).trim();
      if (mode === "recall" && !error) {
        assert(await group.evaluate(d => {
          const summary = d.querySelector("summary");
          const box = summary.querySelector("span").getBoundingClientRect();
          const hint = summary.querySelector(".matrix-status").getBoundingClientRect();
          const separate = box.bottom <= hint.top || Math.max(hint.left - box.right, box.left - hint.right) > 2;
          return separate && d.scrollWidth <= d.clientWidth + 1 && !d.innerText.includes("bundle.list");
        }));
      }
      const label = (operand === "u" || operand === "v" ? "Vct " : "Mat ") + name;
      if (error) assert(message.includes(I18N_CATALOGS[lang][error]), lang + " " + message);
      else {
        assert.equal(await alert.textContent(), "");
        const list = I18N_CATALOGS[lang]["bundle.list"] + " 1";
        const relation = { store: [operand, label], recall: [label, operand], toList: [label, list], fromList: [list, label] };
        assert.equal(message, relation[mode].join(" → "));
      }
    };
    const compute = async (back = true) => {
      await key("exe");
      await lcd.locator(".matrix-answer").waitFor();
      if (back) await key("prev");
    };
    const saved = async () => {
      await page.waitForFunction(() => document.querySelector("#sessionPersistBanner")?.dataset.state === "saved");
      return page.evaluate(() => JSON.parse(localStorage.getItem("pcalc:instrument:main")).document.forms.matrix.bank);
    };
    const recall = (operand, error) => run("recall", "Ans", operand, error);
    try {
      await page.goto(server.url + "/?view=scientific&lang=" + lang);
      await page.waitForSelector("html[data-engine-ready=true]");
      await preferLastApp(page);
      await key("home");
      await page.locator('#sciHomeGrid [data-app="matrix"]').click();
      await action("add");
      await group.locator("summary").press("Enter");
      assert(await group.evaluate(d => d.open && d.scrollWidth <= d.clientWidth + 1));
      await run("recall", "Z", "A", "sci.emptyRegister");
      // An unfinished B does not prevent saving A. Conversely a selected B
      // must stay selected if recall rebuilds the page at another size.
      await fill({ A00: "17", A01: "", B00: "" });
      await run("store", "P", "A", "sci.rowError");
      await run("recall", "P", "A", "sci.emptyRegister");
      await fill({ A01: "0", A10: "0", A11: "1" });
      await run("store", "P", "A");
      await choose("size", 3);
      await run("recall", "P", "B");
      assert.equal(await id("B00").inputValue(), "17");
      assert.equal(await id("operand").inputValue(), "B");
      assert.equal(await id("size").inputValue(), "2");
      await action("cross");
      await choose("size", 2);
      await fill({ u00: "1", u01: "2", v00: "3", v01: "4" });
      await compute();
      // Only a square-only operation sends a rectangle to RREF.
      await action("transpose");
      await recall("A");
      assert.equal(await id("action").inputValue(), "transpose");
      assert.equal(await id("cols").inputValue(), "3");
      await action("det");
      await recall("A");
      assert.equal(await id("action").inputValue(), "rref");
      assert.equal(await id("cols").inputValue(), "3");
      assert.equal(await id("A02").inputValue(), "-2");
      await action("norm");
      await recall("u");
      assert.equal(await id("u02").inputValue(), "-2");
      await compute();
      await action("det");
      await choose("size", 1);
      await choose("matrixMode", "complex");
      await fill({ A00: "7+i" });
      await compute();
      const cross = await saved();
      assert.deepEqual(cross.mat.Ans, [["0", "0", "-2"]]);
      assert.deepEqual(cross.vct.Ans, ["0", "0", "-2"]);
      assert.equal(cross.mat.P[0][0], "17");

      await action("rref");
      await choose("rows", 1);
      await choose("cols", 4);
      await fill({ A00: "2", A01: "4", A02: "-6", A03: "10" });
      await compute();
      await action("cross");
      await choose("size", 2);
      await fill({ u00: "19" });
      await recall("u", "sci.crossLength");
      assert.equal(await id("size").inputValue(), "2");
      assert.equal(await id("u00").inputValue(), "19");
      await action("add");
      await group.locator("summary").click();
      await choose("register", "Ans");
      await choose("operand", "B");
      await group.locator('[data-matrix-bank="recall"]').click();
      await alert.filter({ hasText: "Mat Ans" }).waitFor();
      assert((await alert.textContent()).includes("1 × 4"));
      assert.equal(await id("action").inputValue(), "add");
      assert.equal(await id("B00").inputValue(), "17");
      await action("vScale");
      await recall("u");
      assert.equal(await id("size").inputValue(), "4");
      assert.equal(await id("u03").inputValue(), "5");
      await run("store", "Z", "u");
      await run("toList", "Z", "u");
      await action("rref");
      await run("fromList", "P", "A", "sci.registerLength");
      await run("fromList", "Y", "A");
      await run("recall", "Y", "A");
      assert.equal(await id("rows").inputValue(), "4");
      assert.equal(await id("cols").inputValue(), "1");
      assert.equal(await id("A30").inputValue(), "5");
      await compute();
      const column = await saved();
      assert.deepEqual(column.mat.Ans, [["1"], ["0"], ["0"], ["0"]]);
      assert.deepEqual(column.vct.Ans, ["1", "0", "0", "0"]);
      assert.deepEqual(column.vct.Z, ["1", "2", "-3", "5"]);
      assert.deepEqual(column.mat.P, cross.mat.P);

      // A pair in a complex vector is a single cell, never a second column.
      await action("scale");
      await choose("size", 1);
      await choose("matrixMode", "complex");
      await fill({ A00: "1+i", scalar: "i" });
      await compute();
      await action("norm");
      await recall("u", "sci.complexVector");
      await run("toList", "Ans", "u", "sci.realList");
      await action("vScale");
      await recall("u");
      assert.equal(await id("u00").inputValue(), "-1+i");
      assert.equal(await id("matrixMode").inputValue(), "complex");
      await run("store", "B", "u");
      await fill({scalar: "-i"});
      await compute(false);
      const complex = await saved();
      assert.deepEqual(complex.mat.Ans, [[["1", "1"]]]);
      assert.deepEqual(complex.vct.Ans, [["1", "1"]]);
      assert.deepEqual(complex.vct.B, [["-1", "1"]]);
      // A previously saved session can contain independent answers. Merely
      // showing the last result again must never change those registers.
      await page.evaluate(() => {
        const k = "pcalc:instrument:main";
        const saved = JSON.parse(localStorage.getItem(k));
        saved.document.forms.matrix.bank.mat.Ans = [["37"]];
        localStorage.setItem(k, JSON.stringify(saved));
      });
      await page.reload();
      await page.waitForSelector("html[data-engine-ready=true]");
      await lcd.locator(".matrix-answer").waitFor();
      await key("prev");
      await action("transpose");
      await recall("A");
      assert.equal(await id("A00").inputValue(), "37");
      await action("vAdd");
      await run("recall", "B", "u");
      await recall("v");
      await compute();
      assert.deepEqual((await saved()).vct.Ans, [["0", "2"]]);
      await action("identity");
      await choose("size", 2);
      await compute();
      const final = await saved();
      assert.deepEqual(final.mat.Ans, [["1", "0"], ["0", "1"]]);
      assert.deepEqual(final.vct.Ans, [["0", "2"]]);
      if (["ar", "fr", "en"].includes(lang)) {
        // The last component uses a multi-digit grid key. Transfer it via
        // the last column of Mat Ans into a fresh one-element vector.
        await action("vSub");
        await choose("size", 16);
        // Complete all 16 cells explicitly. A fresh grid has no hidden
        // identity-matrix entries to fill the other 15 components.
        await id("example").click();
        await fill({ u0_15: "31", v0_15: "2" });
        await compute();
        const wide = await saved();
        assert.equal(wide.vct.Ans.length, 16);
        assert.equal(wide.vct.Ans[15], "29");
        assert.deepEqual(wide.mat.Ans, [wide.vct.Ans]);
        await action("transpose");
        await recall("A");
        assert.equal(await id("A0_15").inputValue(), "29");
        await id("column").fill("17");
        await run("toList", "Ans", "A", "sci.registerColumn");
        await id("column").fill("16");
        await run("toList", "Ans", "A");
        await action("norm");
        await run("fromList", "K", "u");
        await run("recall", "K", "u");
        assert.equal(await id("size").inputValue(), "1");
        assert.equal(await id("u00").inputValue(), "29");
        assert.deepEqual((await saved()).mat.Ans, wide.mat.Ans);
      }
      assert.deepEqual(errors, []);
    } finally {
      await page.close();
    }
  }
}
