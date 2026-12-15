// Follow real keys through Graph & Table, Calculate and a corrected worksheet.
import assert from "node:assert/strict";
import { I18N_CATALOGS } from "../web/src/i18n-catalogs.js";
import { validFunctionRecall } from "../web/src/tools/function-recall.js";

export async function verifyFunctionRecall(browser, server, locales = ["en", "ar", "ja"]) {
  for (const lang of locales) {
    const mobile = lang !== "en";
    const page = await browser.newPage({
      viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 960 },
      isMobile: mobile, hasTouch: mobile,
    });
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    const key = async (...ids) => {
      for (const id of ids) await page.locator('[data-key-id="' + id + '"]').click();
    };
    const t = id => I18N_CATALOGS[lang][id];
    const input = page.locator("#sciExprInput");
    const note = page.locator("#sciGraphSource");
    const field = id => page.locator('.lcd-content [data-graph-field="' + id + '"]');
    const tool = async label => {
      await key("tools");
      await page.locator("#sciLcdMenu").getByRole("button", { name:t(label), exact:true }).click();
    };
    const plot = page.locator(".lcd-content .ig-canvas:not([aria-busy=true])");
    async function app(id) {
      await key("home");
      await page.locator('#sciHomeGrid [data-app="' + id + '"]').click();
      if (id === "graph") await plot.waitFor();
      else await input.waitFor();
    }
    async function draw() {
      await key("exe");
      if (await page.locator(".ig-window[data-review]").count()) await key("exe");
      await plot.waitFor();
    }
    const coefficient = async (id, value) => {
      await page.locator('.lcd-content [data-coefficient="' + id + '"]').click();
      await field("coefficient").fill(String(value));
      await key("exe");
      await plot.waitFor();
    };
    const state = () => page.evaluate(() => JSON.parse(localStorage.getItem("pcalc:instrument:main")).document);
    let count = 0;
    async function accept(source, expected, edit = false) {
      await key("exe");
      if (!edit) count++;
      await page.waitForFunction(({source, count}) => {
        const doc = JSON.parse(localStorage.getItem("pcalc:instrument:main"))?.document;
        return document.getElementById("sciExprInput").getAttribute("aria-invalid") === "true" ||
          (doc?.calculator?.evaluated && doc.calculator.expression === source && doc.worksheet.length === count);
      }, {source, count});
      assert.equal(await page.locator("#sciError").isVisible(), false, lang + " " + source);
      const doc = await state();
      assert.equal(doc.calculator.canonical, String(expected), lang + " " + source);
      if (/[Yy]\d/.test(source)) {
        assert.equal(doc.calculator.exact, null);
        await note.waitFor();
        assert.match(await note.innerText(), /RAD.*binary64/);
        assert.equal(doc.worksheet.at(-1).capsule.exactness, "approximate");
        assert.equal(doc.worksheet.at(-1).capsule.arithmeticTier, "binary64");
      } else assert.equal(await note.isVisible(), false);
      return doc;
    }
    async function calculate(source, expected) {
      await key("ac");
      await input.fill(source);
      return accept(source, expected);
    }
    async function reject(source, message) {
      await key("ac");
      await input.fill(source);
      await key("exe");
      await page.locator('#sciExprInput[aria-invalid="true"]').waitFor();
      if (message) assert.equal(await page.locator("#sciError").innerText(), t(message));
      assert.equal(await note.isVisible(), false);
      assert.equal(await page.locator("#sciDisplay").isVisible(), false);
    }
    try {
      await page.goto(server.url + "/?view=scientific&lang=" + lang + "&scale=" + (mobile ? 150 : 100));
      await page.waitForSelector("html[data-engine-ready=true]");
      await app("graph");
      await key("prev");
      await field("y0").fill("3x");
      await field("y1").fill("sin(x)");
      await draw();
      await app("calculate");
      await reject("Y20(1)", "graph.recallSlot");
      await reject("Y1", "graph.recallX");
      await key("ac", "variable", "0", "1");
      assert.equal(await input.inputValue(), "Y1(□)");
      await key("1","0");
      await accept("Y1(10)", 30);
      await calculate("y1(2+3)", 15);
      await calculate("Y2(0)", 0);
      await calculate("Y1(Ans+2)", 6);
      await calculate("Y2(sin(90))", 0.8414709848078965);
      await calculate("2Y1(-2)", -12);
      await calculate("Y1(1)→A", 3);
      await calculate("Y1(Ans+A)", 18);
      await reject("Y1(3)→Y1", "sci.assignHint");
      await reject("Y1(1e400)", "error.invalidNumber");
      await reject("Y1(1e-400)", "error.invalidNumber");
      await calculate("Y1(sin(90))", 3);
      await reject("Y0(1)", "graph.recallSlot");
      await reject("Y21(1)", "graph.recallSlot");
      await reject("Y1()", "sci.needNumber");
      await reject("Y1(2", "sci.closeGroup");
      await reject("integral(Y1(x),0,1)", "graph.recallPoint");
      await reject(Array(17).fill("Y1(1)").join("+"), "graph.recallLimit");

      await app("graph");
      await key("prev");
      await field("y0").fill("Ax^4+Bx^3+Cx^2+Dx+F");
      await field("y1").fill("Y1(x)+1");
      await draw();
      await tool("bundle.modify");
      for (const [i,name] of Array.from("ABCDF").entries()) await coefficient(name, i + 2);
      await tool("graph.copySlot");
      await field("selected").selectOption("f1");
      await field("destination").selectOption("2");
      await draw();
      await tool("bundle.modify");
      await coefficient("B", 4);
      await key("back");
      await app("calculate");
      await calculate("Y3(1)+2*Y1(1)", 62);
      await calculate("Y2(Y3(0))", 3637);
      await calculate("1→X",1);
      await key("ac","variable","0","1","var-x");
      await accept("Y1(x)",21);
      await calculate("Y1",21);
      let doc = await calculate("Y2(X)→T",22);
      const snapshot = doc.worksheet.at(-1).functionGraph;
      assert.equal(validFunctionRecall(snapshot), true);
      assert.equal(validFunctionRecall({...snapshot,angleUnit:"turn"}), false);
      assert.equal(validFunctionRecall({...snapshot,coefficients:{X:1}}),false);
      assert.equal(validFunctionRecall({...snapshot,functions:[...snapshot.functions, snapshot.functions[0]]}),false);
      assert.deepEqual(snapshot.functions.map(f => f.id), ["f2","f1"]);
      assert.deepEqual(snapshot.coefficients, {A:2, B:4, C:4, D:5, F:6});
      assert.equal(doc.symbols.T, "22");
      await page.reload();
      await page.waitForSelector("html[data-engine-ready=true]");
      await note.waitFor();
      if (!mobile) {
        const details = page.locator(".sheet-graph");
        await details.locator("summary").click();
        assert.match(await details.innerText(), /Y2 = Y1\(x\)\+1/);
        assert.match(await details.innerText(), /B = 4/);
      }
      await app("graph");
      await key("prev");
      await field("y0").fill("x+8");
      await draw();
      await app("calculate");
      await key("next");
      await page.locator('#sciLcdViewport [data-history-index="3"]').click();
      assert.equal(await input.inputValue(), "1→X");
      await input.fill("2→X");
      doc = await accept("2→X",2,true);
      assert.deepEqual(doc.worksheet.slice(-4).map(r => r.value), ["2","96","96","97"]);
      assert.equal(doc.symbols.T, "97");
      assert.deepEqual(doc.worksheet.at(-1).functionGraph, snapshot);
      await calculate("Y2(X)",11);
      await calculate("T+1",98);
      if (!mobile) {
        // Exercise a hidden but addressable graph with a closed interval.
        await app("graph");
        await key("prev");
        await field("y0").fill("sqrt(x) [0,4]");
        await field("y1").fill("x");
        await page.locator('.lcd-content details:has([data-graph-field="enabled0"]) > summary').click();
        await field("enabled0").selectOption("no");
        await draw();
        await app("calculate");
        await calculate("Y1(4)",2);
        await reject("Y1(5)", "graph.recallDomain");
        await reject("Y1(-1)", "graph.recallDomain");
        await app("graph");
        await key("prev");
        await field("y0").fill("Y1(x)+1");
        await draw();
        await app("calculate");
        await reject("Y1(3)", "graph.recallDomain");
      }
      assert.deepEqual(errors, []);
    } finally {
      await page.close();
    }
  }
}
