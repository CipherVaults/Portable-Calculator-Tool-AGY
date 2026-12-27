// Follow real keys through Graph & Table, Calculate and a corrected worksheet.
import assert from "node:assert/strict";
import { I18N_CATALOGS } from "../web/src/i18n-catalogs.js";
import { graphDefinitionLines, graphInputs, savedFunctionGraph, validFunctionRecall, validGraphInputs } from "../web/src/tools/function-recall.js";

export async function verifyFunctionRecall(browser, server, locales = ["en", "ar", "ja"]) {
  const operands = graphInputs("Y1(Ans+2A)+1E3→T", "grad", "2", { A:"4", E:"9", T:"7", X:"8" });
  assert.deepEqual(operands, { angleUnit:"grad", values:{ Ans:"2", A:"4" } });
  assert.equal(validGraphInputs(operands, "Y1(Ans+2A)+1E3→T"), true);
  assert.equal(validGraphInputs(operands, "Y1(X)"), false);
  assert.deepEqual(graphInputs("Y1", "rad", "2", { X:"7" }).values, { X:"7" });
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
      // Check what would be copied or exported without touching the user's
      // clipboard or creating a download.
      await page.evaluate(() => {
        Object.defineProperty(navigator, "clipboard", { value: {
          writeText: async value => { window.copied = value; },
        } });
        const create = URL.createObjectURL.bind(URL);
        URL.createObjectURL = blob => {
          if (blob.type?.startsWith("text/csv")) blob.text().then(text => { window.csv = text; });
          return create(blob);
        };
        document.addEventListener("click", event => {
          if (event.target.matches("a[download]")) event.preventDefault();
        }, true);
      });
      const copy = async button => {
        await page.evaluate(() => { window.copied = null; });
        await button.evaluate(el => el.click());
        await page.waitForFunction(() => window.copied != null);
        return page.evaluate(() => window.copied);
      };
      const past = await page.evaluate(async () => {
        const { loadHistoryEntries } = await import("./src/main.js");
        return (await loadHistoryEntries()).entries.find(e => e.expression === "Y2(X)→T");
      });
      const original = past.instrumentState;
      assert.equal(original.result, "22");
      assert.deepEqual(original.steps, ["Y2(X)→T ≈ 22"]);
      assert.equal(original.inputs.capsule.bindingsSnapshot.X, "1");
      assert.deepEqual(savedFunctionGraph(original.inputs), snapshot);
      assert.deepEqual((await state()).calculator.functionInputs, { angleUnit:"deg", values:{ X:"1" } });
      assert.equal(savedFunctionGraph({ ...original.inputs, functionGraph: { ...snapshot, functions:[null] } }), null);
      const card = page.locator('[data-entry-id="' + past.id + '"]');
      const lines = text => {
        assert.match(text, /Y2\(X\)→T ≈ 22/);
        assert.ok(text.includes(t("lcd.calculate") + " · DEG · X = 1"));
        assert.match(text, /Y2 = Y1\(x\)\+1/);
        assert.ok(text.includes("Y1 = Ax^4+Bx^3+Cx^2+Dx+F"));
        assert.ok(text.includes("B = 4"));
        assert.ok(text.includes(t("lcd.graphTable") + " · RAD · binary64"));
        assert.ok(!text.includes("Y3") && !text.includes("x+8"));
      };
      if (!mobile) {
        assert.equal(await copy(page.locator('[data-sheet-action="copy"]')), "22");
        lines(await copy(page.locator('[data-sheet-action="steps"]')));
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

      // The corrected worksheet gives 97. The historical point still
      // uses X=1, while a fresh call now uses X=2 and Y1=x+8.
      assert.equal(await card.locator(".history-result").textContent(), "≈ 22");
      await card.locator("button[aria-expanded]").evaluate(el => el.click());
      const work = card.locator(".history-working-panel");
      await work.waitFor({ state: "attached" });
      const ascii = text => text.replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 1632));
      lines(ascii(await work.textContent()));
      const trace = await copy(work.locator(".working-copy button"));
      lines(trace);
      assert.ok(!trace.includes("T = ") && !trace.includes("A = 3"));
      assert.equal(await copy(card.locator(".copy-btn")), "22");
      await page.locator("#exportCsvBtn").evaluate(b => b.click());
      await page.waitForFunction(() => window.csv);
      const csv = await page.evaluate(() => window.csv);
      const archived = csv.split("\r\n").find(line => line.includes(past.id + ",") && line.includes("Y2(X)→T,22,"));
      assert.ok(archived?.includes('"' + JSON.stringify(original).replaceAll('"', '""') + '"'));
      const actions = card.locator(".hcard-replay-btn");
      assert.equal(await actions.nth(1).textContent(), t("graph.recalculateCurrent"));
      await actions.nth(1).evaluate(b => b.click());
      count++;
      await page.waitForFunction(() => {
        const doc = JSON.parse(localStorage.getItem("pcalc:instrument:main")).document;
        return doc.symbols.T === "11" && doc.calculator.canonical === "11";
      });
      const recalculated = await state();
      assert.equal(recalculated.worksheet.at(-1).functionGraph.functions.at(-1).expression, "x+8");
      assert.equal(await copy(work.locator(".working-copy button")), trace);
      await actions.first().evaluate(b => b.click());
      await page.waitForFunction(() => {
        const doc = JSON.parse(localStorage.getItem("pcalc:instrument:main")).document;
        return doc.calculator.canonical === "22" && doc.symbols.X === "1";
      });
      assert.deepEqual((await state()).calculator.functionGraph, snapshot);
      assert.deepEqual((await state()).calculator.functionInputs, { angleUnit:"deg", values:{ X:"1" } });
      await note.waitFor();
      // Restoring the result leaves the current graph alone.
      assert.equal((await state()).options.graphAngle, "rad");
      await calculate("Y2(X)", 10);
      await app("graph");
      await key("prev");
      await field("y0").fill("sin(x)");
      await draw();
      await app("calculate");
      await calculate("Y1(1)", 0.8414709848078965);
      // Calculate and the live graph share named registers. A local
      // parameter and an explicit Modify edit can shadow one at a time.
      const resetModify = async () => {
        await key("tools");
        await page.locator("#sciLcdMenu button").filter({ hasText:t("db.resetAll") }).click();
        await plot.waitFor();
      };
      await calculate("5→A", 5);
      await app("graph");
      await resetModify();
      await key("prev");
      await field("y0").fill("Ax");
      await field("y1").fill("Ax+B (A=3)");
      await field("y2").fill("");
      await draw();
      await key("next");
      const last = page.locator(".lcd-content tr[data-row='4']");
      await last.waitFor();
      assert.deepEqual(await last.locator("td").allTextContents(), ["1","5","3"]);
      await key("prev");
      await app("calculate");
      const linked = await calculate("Y1(2)", 10);
      assert.deepEqual(linked.worksheet.at(-1).functionGraph.coefficients, { A:5 });
      await calculate("Y2(2)", 6);
      await app("graph");
      await tool("bundle.modify");
      await coefficient("B", 4);
      await key("back");
      await app("calculate");
      const changed = await calculate("7→A", 7);
      assert.equal(changed.variableData.FResult, undefined);
      assert.deepEqual(changed.graph.documents.graph.coefficientsByName, { B:4 });
      assert.deepEqual(changed.worksheet.at(-3).functionGraph.coefficients, { A:5 });
      await calculate("Y1(2)", 14);
      await calculate("Y2(2)", 10);
      await app("graph");
      await resetModify();
      await app("calculate");
      await calculate("Y2(2)", 6);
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
        const bounded = await copy(page.locator('[data-sheet-action="steps"]'));
        assert.ok(bounded.includes("Y1 = sqrt(x) [0,4]"), bounded);
        // Some saved documents have distinct range fields instead.
        assert.deepEqual(graphDefinitionLines({
          functions: [{ id: "f1", expression: "sqrt(x)", xMin: 0, xMax: 4 }], coefficients: {},
        }), ["Y1 = sqrt(x) · 0 ≤ x · x ≤ 4"]);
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
