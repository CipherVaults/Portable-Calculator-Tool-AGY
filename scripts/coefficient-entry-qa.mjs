import assert from "node:assert/strict";
import { I18N_CATALOGS } from "../web/src/i18n-catalogs.js";
import { formatLocaleScalarInput } from "../web/src/locale-number.js";
import { assignedCoefficients, coefficientBindings, coefficientNames, coefficientStep, substituteCoefficients } from "../web/src/tools/graph-coefficients.js";

function checkBindings() {
  assert.deepEqual(assignedCoefficients(new Map([
    ["A","-3.5"], ["B","1e400"], ["C","-1e-400"], ["D","0e-400"],
    ["E","5"], ["X","6"], ["Y","7"], ["T","2"], ["F","0x10"],
  ])), { A:-3.5, B:NaN, C:NaN, D:0, T:2, F:NaN });
  const doc = {
    coefficient: 1, modifyCoefficients: { A:3, B:5, C:7, D:9, T:11 },
    functions: [
      { expression:"Aexp(x) + Bsin(x) + Cx + 1.2E-3" },
      { expression:"y1 + Dcos(x)" },
      { expression:"Q*x", enabled:false },
      { expression:"R*x [R=1,2]" },
      { expression:"t", xExpression:"T*t", plotType:"parametric" },
    ],
  };
  assert.deepEqual(coefficientNames(doc), ["A","B","C","D","T"]);
  assert.deepEqual(coefficientBindings(doc), doc.modifyCoefficients);
  assert.equal(substituteCoefficients(doc,"A*x+B (A=1)"), "A*x+(5) (A=1)");
  assert.equal(substituteCoefficients(doc,"2E-5+D*x"), "2E-5+(9)*x");
  doc.functions = [{ expression:"Y2(x)+Bx" }, { expression:"Ax+T", enabled:false }];
  assert.deepEqual(coefficientNames(doc), ["B","A","T"]);
  let n = 0;
  for (let i = 0; i < 30; i++) n = coefficientStep(n, 0.1, 1);
  assert.equal(n, 3);
  for (let i = 0; i < 30; i++) n = coefficientStep(n, 0.1, -1);
  assert.equal(n, 0);
}

export async function verifyCoefficientEntry(browser, server, locales = ["en", "ar", "ja"]) {
  checkBindings();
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
    const field = id => page.locator('.lcd-content [data-graph-field="' + id + '"]');
    const t = id => I18N_CATALOGS[lang][id];
    const tool = async label => {
      await key("tools");
      await page.locator("#sciLcdMenu").getByRole("button", { name:t(label), exact:true }).click();
    };
    const plot = page.locator(".lcd-content .ig-canvas:not([aria-busy=true])");
    const modify = () => tool("bundle.modify");
    const editor = field("coefficient");
    const current = page.locator(".lcd-content .ig-current-coefficient");
    const row = page.locator(".lcd-content .ig-coefficients");
    const button = id => row.locator('[data-coefficient="' + id + '"]');
    const number = value => formatLocaleScalarInput(value, lang);
    const expectValue = async (id, expected) => {
      const label = id + " = " + number(expected);
      await current.filter({hasText:label}).waitFor();
      assert.equal(await current.innerText(), label);
      assert.equal(await current.getAttribute("aria-pressed"),"true");
      await plot.waitFor();
      if (!mobile) {
        const linked = page.locator("#sciWbGraphPane .ig-current-coefficient");
        assert.equal(await linked.innerText(), label);
      }
    };
    const draw = async () => {
      await key("exe");
      if (await page.locator(".ig-window[data-review]").count()) await key("exe");
      await plot.waitFor();
    };
    try {
      await page.goto(server.url + "/?view=scientific&lang=" + lang + "&scale=" + (mobile ? 150 : 100));
      await page.waitForSelector("html[data-engine-ready=true]");
      await key("home");
      await page.locator("#sciHomeGrid [data-app=graph]").click();
      await plot.waitFor();
      await modify();
      await field("y0").waitFor();
      assert.equal(await page.locator(".lcd-content .ig-modify-guide").innerText(), t("graph.modifyGuide"));
      assert.equal(await row.count(), 0);
      await field("y0").fill("Ax^2+Bx+C");
      await field("y1").fill("D*x");
      await page.locator('.lcd-content details:has([data-graph-field="enabled1"]) > summary').click();
      await field("enabled1").selectOption("no");
      await draw();
      await modify();
      await expectValue("A",1);
      assert.deepEqual(await row.locator("[data-coefficient]").evaluateAll(nodes =>
        nodes.map(el => el.dataset.coefficient)), ["A","B","C","Δ"]);
      await key("right","down","right");
      await expectValue("B",1);
      await key("3");
      assert.equal(await editor.inputValue(), "3");
      await key("back");
      await expectValue("B",1);
      assert.equal(await editor.count(),0);
      await key("3","exe");
      await expectValue("B",3);
      await button("Δ").click();
      await editor.fill("0");
      await key("ok");
      await page.locator(".ig-trace-entry output").waitFor();
      assert.equal(await editor.getAttribute("aria-invalid"), "true");
      await editor.fill(number(0.25));
      await key("exe");
      await expectValue("Δ",0.25);
      await key("up","left");
      await expectValue("C",-0.25);
      await button("C").click();
      await editor.fill("1e308");
      await key("exe");
      await expectValue("C",1e308);
      await key("right");
      assert.equal(await page.locator(".lcd-content .ig-modify-issue").innerText(), t("graph.modifyRange"));
      await key("ok");
      await editor.fill(number(-0.25));
      await key("ok");
      await expectValue("C",-0.25);
      await button("B").click();
      await editor.fill("1/2");
      await key("ok");
      await expectValue("B",0.5);
      await key("back");
      assert.equal(await row.count(),0);
      assert.equal(await page.locator("#card-scientific").getAttribute("data-lcd-tab"), "graph");
      assert.equal(await page.locator("#sciHomeGrid").isVisible(), false);
      await page.waitForFunction(() => document.querySelector("#sessionPersistBanner")?.dataset.state === "saved");
      const doc = await page.evaluate(() => JSON.parse(localStorage.getItem("pcalc:instrument:main")).document.graph.documents.graph);
      assert.deepEqual(doc.coefficientsByName, { A:2, B:0.5, C:-0.25 });
      assert.equal(doc.modifyStep,0.25);
      assert.equal(doc.modify,false);
      if (!mobile) {
        const values = page.locator("#sciWbGraphPane tr[data-row='4'] td");
        assert.equal(Number(await values.nth(1).innerText()), 2.25);
        await modify();
        await page.locator('#sciWbGraphPane [data-coefficient="B"]').click();
        await editor.fill("8");
        await editor.press("Escape");
        await expectValue("B",0.5);
        await tool("graph.copySlot");
        await field("selected").selectOption("f1");
        await field("destination").selectOption("2");
        await key("exe");
        await plot.waitFor();
        await key("prev");
        await field("y2").waitFor();
        const snapshot = "(2)x^2+(0.5)x+(-0.25)";
        assert.equal(await field("y2").inputValue(), snapshot);
        assert.equal(await field("y1").inputValue(), "D*x");
        await draw();
        await modify();
        await button("B").click();
        await editor.fill("0.75");
        await key("exe");
        await expectValue("B",0.75);
        assert.equal(await values.nth(1).innerText(), "2.5");
        assert.equal(await values.last().innerText(), "2.25");
        await tool("graph.copySlot");
        assert.deepEqual(await field("selected").locator("option").evaluateAll(options =>
          options.map(o => o.value)), ["f1", "f3"]);
        await field("selected").selectOption("f3");
        assert.equal(await field("destination").inputValue(),"3");
        await key("exe");
        await plot.waitFor();
        await key("prev");
        assert.equal(await field("y3").inputValue(), snapshot);
      }
      assert.deepEqual(errors, []);
    } finally {
      await page.close();
    }
  }
}
