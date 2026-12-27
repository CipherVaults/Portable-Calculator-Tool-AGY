// Capture the actual PCT keypad and localized LCDs for the offline book.
// Run against a built app. The output directory is only for reviewing new plates.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve, join } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright-core";
import { findLocalBrowser } from "./browser-boot.mjs";
import { statsDriver } from "./stats-workbench-qa.mjs";
import { I18N_CATALOGS } from "../web/src/i18n-catalogs.js";
import { formatLocaleScalarInput } from "../web/src/locale-number.js";
import { languageMenu } from "../Documentation/manual-source/examples.mjs";

const out = resolve(process.argv[2] || "target/manual-plates");
mkdirSync(out, { recursive: true });
const url = pathToFileURL(resolve(process.argv[3] || "target/web-single/portable-calculator-tool.html")).href;
const browser = await chromium.launch({ executablePath: findLocalBrowser(), args: ["--mute-audio"] });
try {
  // Fresh profile for each sequence keeps these illustrations independent.
  for (const batch of ["overview", "inputs", "results", "modify", "recall", "irr", "rows", "registers", "mixed", "drafts", "regions", "repairs", "cycles", "lists", "changes", "inference", "factors"]) {
    if (process.argv[5] && process.argv[5] !== batch) continue;
    for (const [lang] of languageMenu) {
      if (process.argv[4] && process.argv[4] !== "all" && process.argv[4] !== lang) continue;
      const page = await browser.newPage({
        viewport: { width: 1536, height: 1000 }, deviceScaleFactor: 2, reducedMotion: "reduce",
      });
      page.setDefaultTimeout(7000);
      const press = id => page.locator('[data-key-id="' + id + '"]').click();
      const card = page.locator("#card-scientific");
      const lcd = page.locator("#sciLcd");
      const shoot = async (name, clip) => {
        await page.mouse.move(2, 2);
        await page.evaluate(() => document.fonts.ready);
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        const image = await page.screenshot({ clip, animations: "disabled", caret: "hide" });
        writeFileSync(join(out, name + ".png"), image);
      };
      await page.goto(url + "?view=scientific&lang=" + lang);
      await page.locator('html[data-engine-ready="true"]').waitFor();
      assert.equal(await page.locator("html").getAttribute("lang"), lang);
      const screen = async name => shoot(lang + "-" + name, await lcd.boundingBox());
      const box = id => page.locator("#" + id);
      const geometry = async node => {
        await node.waitFor({ state: "visible" });
        return node.boundingBox();
      };
      const area = async (name, start, end = start, gutter = 0) => {
        const first = await geometry(start);
        const last = await geometry(end);
        const left = Math.min(first.x, last.x), right = Math.max(first.x + first.width, last.x + last.width);
        await shoot(lang + "-" + name, { x: left - gutter, y: first.y - gutter,
          width: right - left + 2 * gutter, height: last.y + last.height - first.y + 2 * gutter });
      };
      const field = key => page.locator(".lcd-content [data-graph-field=" + key + "]");
      const open = async name => {
        await press("home");
        await page.locator("#sciHomeGrid [data-app=" + name + "]").click();
        await page.locator('#card-scientific[data-lcd-app="' + name + '"]').waitFor();
        await page.waitForTimeout(110);
      };
      const fill = async (kind, values) => {
        for (const [field, value] of Object.entries(values)) {
          const node = kind.startsWith("#") ? page.locator(kind + field) : lcd.locator("[data-" + kind + "-field=" + field + "]");
          if (await node.evaluate(n => n.tagName) === "SELECT") await node.selectOption(value);
          else await node.fill(value);
        }
      };
      const graph = spec => fill("graph", spec);
      if (batch === "factors") {
        await open("stat");
        const g = statsDriver(page);
        await g.tab("lists");
        for (const [i, data] of [[1, [1, 1, 2, 2, 3, 3]], [2, [0, 1, 0, 1, 0, 1]], [3, [0, 2, 10, 13, 20, 22]]]) {
          await g.edit("list", i);
          await g.reveal(g.field("batch"));
          await g.field("batch").fill(data.map(v => formatLocaleScalarInput(v, lang)).join("; "));
          await g.action("saveList").click();
          await g.pane.locator(".stat-feedback").waitFor();
        }
        await g.tab("tests");
        await g.edit("test", "anova2");
        await g.edit("sample", 1);
        await g.edit("sample2", 2);
        await g.edit("values", 3);
        await g.run();
        const plot = g.pane.locator('svg[data-stat-plot^="interaction"]');
        const grid = g.pane.locator('[data-stat-table="interaction"]');
        assert.deepEqual(await grid.locator("tbody td").allTextContents(),
          [0, 10, 20, 2, 13, 22].map(v => formatLocaleScalarInput(v, lang)));
        await g.pane.locator(".stat-result .stat-legend").last().evaluate(n =>
          n.scrollIntoView({ block: "center", behavior: "instant" }));
        await area("stat-groups", plot, grid, 4);
      } else if (batch === "inference") {
        await open("stat");
        const g = statsDriver(page);
        const local = value => formatLocaleScalarInput(value, lang);
        await g.tab("lists");
        await g.reveal(g.field("batch"));
        await g.field("batch").fill([0, 2].map(local).join("; "));
        await g.action("saveList").click();
        await g.pane.locator(".stat-feedback").waitFor();
        await g.tab("tests");
        await g.edit("test", "t1");
        await g.edit("source", "list");
        await g.edit("sample", 1);
        await g.edit("nullMean", local(0));
        await g.run();
        const primary = g.pane.locator(".stat-primary");
        const plot = g.pane.locator("svg[data-stat-plot=tails]");
        assert.equal(await primary.locator("[data-stat-result=p]").textContent(), local("0.5"));
        assert.equal(await plot.getAttribute("data-stat-x-scale"), "asinh");
        await primary.scrollIntoViewIfNeeded();
        await area("stat-tails", primary, plot, 6);
        await g.tab("intervals");
        await g.edit("interval", "z1");
        await g.edit("source", "summary");
        for (const [id, value] of Object.entries({ n: 4, mean: 50, sigma: 2, level: "0.95" }))
          await g.edit(id, local(value));
        await g.run();
        const value = name => primary.locator('[data-stat-result="' + name + '"]').textContent();
        assert.equal(await value("estimate"), local(50));
        assert((await value("lower")).startsWith(local("48.04003")));
        assert((await value("upper")).startsWith(local("51.95996")));
        await primary.scrollIntoViewIfNeeded();
        await area("stat-interval", primary, plot, 6);
      } else if (batch === "changes") {
        await box("tabPercentBtn").click();
        const change = async (a, b) => {
          await box("changeOrig").fill(a);
          await box("changeNew").fill(b);
          await box("calcChangeBtn").click();
          await box("changeRatioLabel").filter({ hasText: b }).waitFor();
        };
        await change("80", "100");
        await box("changeResult").filter({ hasText: "25" }).waitFor();
        assert.equal(await page.locator("#changeRatioBar progress").nth(2).evaluate(el => el.value), 5);
        await area("percent", box("card-change"));
        await change("1000000", "1000001");
        await page.locator("#changePrecision[open]").waitFor();
        const amount = "+" + formatLocaleScalarInput("0.0001", lang) + (lang === "ar" ? "٪" : "%");
        assert.equal(await box("changePreciseValue").textContent(), amount, lang);
        await area("percent-small", page.locator("#card-change .pct-hero-well"));
      } else if (batch === "lists") {
        await open("calculate");
        const compute = async (source, rows) => {
          await press("ac");
          await box("sciExprInput").fill(source);
          await press("exe");
          await page.waitForFunction(n => document.querySelectorAll(".sheet-list tbody tr").length === n, rows);
        };
        await compute("sin({30,45,60})", 3);
        await screen("list-sine");
        await compute("Seq(X,X,1,31)^2", 8);
        await page.locator(".sheet-pages select").selectOption("3");
        assert.equal(await page.locator(".sheet-list tbody tr").count(), 7);
        assert.equal(await page.locator(".sheet-list tbody td").last().textContent(), "961");
        await area("list-rows", page.locator(".sheet-answer"));
      } else if (batch === "cycles") {
        const labels = I18N_CATALOGS[lang];
        const menu = value => page.locator("#sciLcdMenu button").filter({ hasText:value }).click();
        await open("graph");
        await press("prev");
        await graph({ y0:"sin(1024*pi*x)", y1:"" });
        await press("exe");
        await lcd.locator(".ig-window[data-review]").waitFor();
        await graph({ xMin:"0", xMax:"1", yMin:"-2", yMax:"2" });
        await press("exe");
        const cycle = lcd.locator(".ig-cycle");
        await cycle.waitFor();
        await press("tools");
        await menu("G-Solv");
        await menu(labels["graph.absoluteIntegral"]);
        await graph({ a:"0", b:"1" });
        await press("exe");
        const answer = lcd.locator(".ig-readout");
        const ready = lcd.locator(".ig-canvas:not([aria-busy=true])");
        await answer.waitFor();
        await ready.waitFor();
        assert.equal(await answer.innerText(), "∫ = 0.6366198");
        assert.equal(await cycle.innerText(), labels["graph.oneCycle"]);
        await screen("graph-band");
        await cycle.click();
        await ready.waitFor();
        assert.equal(await cycle.innerText(), labels["graph.viewBack"]);
        assert.equal(await answer.innerText(), "∫ = 0.6366198");
        await screen("graph-cycle");
      } else if (batch === "repairs") {
        // Use two broken cells as they are shown to the reader. Include
        // the link back after repair so both directions are identifiable.
        await open("sheet");
        const cell = address => lcd.locator('[data-address="' + address + '"]');
        const edit = lcd.locator("[data-field=source]");
        for (const [address, expression] of [["A1", "=1/0"], ["B1", "=A1+2"]]) {
          await cell(address).click();
          await edit.fill(expression);
          await press("exe");
          await lcd.locator('[data-address="' + address + '"][data-sheet-error]').waitFor();
        }
        await cell("B1").click();
        const jump = address => lcd.locator('[data-sheet-jump="' + address + '"]:visible');
        await jump("A1").waitFor();
        await jump("A1").scrollIntoViewIfNeeded();
        await screen("sheet-error");
        await jump("A1").click();
        assert.equal(await edit.inputValue(), "=1/0");
        await edit.fill("3");
        await press("exe");
        await jump("B1").waitFor();
        assert.match(await cell("B1").textContent(), /^[5٥]$/);
        await screen("sheet-repaired");
        await jump("B1").click();
        await page.locator("#tabPercentBtn").click();
        await page.locator("[data-pct-mode=tip]").click();
        await box("tipPeople").fill("3");
        await box("tipBill").fill("10");
        await box("tipPercent").fill("0");
        await page.locator("#tipResult .pct-number").first().waitFor();
        assert.deepEqual(await page.locator("#tipResult .pct-amount-name").allTextContents(),
          ["pct.paymentGroups", "pct.averageShare", "pct.total", "pct.tip"].map(key => I18N_CATALOGS[lang][key]));
        await page.setViewportSize({ width: 630, height: 960 });
        const result = box("tipResult");
        const bounds = await geometry(result);
        await shoot(lang + "-bill", {
          x: bounds.x - 8, y: bounds.y - 8, width: bounds.width + 16, height: bounds.height + 16,
        });
      } else if (batch === "regions") {
        await open("dynamic");
        for (let i = 0; i < 4 && await card.getAttribute("data-lcd-tab") !== "functions"; i++)
          await press("prev");
        await graph({y0:"y>A+x,[-1,1]", y1:"x=2"});
        await press("exe");
        const plot = lcd.locator(".ig-canvas:not([aria-busy])");
        await plot.waitFor();
        const caption = await plot.getAttribute("aria-description");
        assert.ok(caption.includes("y>A+x") && caption.includes("[") && caption.includes("x="));
        assert.equal(await lcd.locator(".ig-readout").textContent(), "A = -1");
        const counter = lcd.locator(".ig-play");
        assert.ok((await counter.textContent()).endsWith("1/3"));
        await screen("moving-region");
        for (let i = 0; i < 4 && await card.getAttribute("data-lcd-tab") !== "functions"; i++)
          await press("prev");
        await graph({ y0: "A*x^2", y1: "" });
        await press("exe");
        await plot.waitFor();
        assert.equal(await lcd.locator(".ig-readout").textContent(), "A = -1");
        assert.ok((await counter.textContent()).endsWith("1/3"));
        await screen("dynamic");
        for (let i = 0; i < 4 && await card.getAttribute("data-lcd-tab") !== "functions"; i++)
          await press("prev");
        await graph({ y1: "A+B*x" });
        await press("exe");
        await card.locator(".ig-canvas:not([aria-busy]), .ig-error").first().waitFor();
        await press("prev");
        await field("sweepRow").waitFor();
        await graph({ sweepRow: "f2", paramId: "B", fixed: "A=1", start: "0",
          end: formatLocaleScalarInput("0.3", lang), step: formatLocaleScalarInput("0.1", lang) });
        await field("step").evaluate(el => {
          el.blur();
          el.closest("form").scrollTop = 0;
        });
        await screen("sweep");
        await press("exe");
        await plot.waitFor();
        assert.ok((await counter.textContent()).endsWith("1/4"));
        assert.equal(await lcd.locator(".ig-readout").textContent(), "B = 0");
      } else if (batch === "drafts") {
        const functions = async name => {
          await open(name);
          for (let i = 0; i < 4 && await card.getAttribute("data-lcd-tab") !== "functions"; i++)
            await press("prev");
          await lcd.locator("[data-graph-field=y0]").waitFor();
        };
        await functions("graph");
        await graph({ y0: "x+4" });
        await functions("dynamic");
        await graph({ y0: "A*x^2" });
        await press("exe");
        await page.locator("#card-scientific[data-lcd-tab=graph]").waitFor();
        await functions("graph");
        const choice = lcd.locator(".ig-compare");
        await choice.waitFor();
        assert.deepEqual(await choice.locator("summary bdi").allTextContents(), ["A*x^2", "x+4"]);
        assert.deepEqual(await choice.locator("button").allTextContents(), [
          I18N_CATALOGS[lang]["graph.keepEdit"], I18N_CATALOGS[lang]["graph.useCurrent"],
        ]);
        await screen("graph-drafts");
      } else if (batch === "mixed") {
        await open("calculate");
        for (const key of ["ac", "3", "times", "shift", "fraction", "2", "right", "1", "down", "4", "exe"])
          await press(key);
        await page.waitForFunction(() => {
          const exact = document.getElementById("sciExactDisplay");
          return !exact.hidden && exact.getAttribute("aria-label") === "27/4";
        });
        assert.equal(await box("sciExprInput").inputValue(), "3*((2)+(1)/(4))");
        await screen("mixed-number");
      } else if (batch === "registers") {
        await open("matrix");
        await fill("#sci-matrix-", { action: "cross", size: "2", u00: "1", u01: "2", v00: "3", v01: "4" });
        await press("exe");
        await lcd.locator(".matrix-answer").waitFor();
        await press("prev");
        await fill("#sci-matrix-", { action: "norm" });
        const details = lcd.locator("details:has(#sci-matrix-register)");
        await details.locator("summary").click();
        await fill("#sci-matrix-", { register: "Ans" });
        await details.locator('[data-matrix-bank="recall"]').click();
        await lcd.locator(".matrix-status").filter({ hasText: "Vct Ans" }).waitFor();
        assert.equal(await box("sci-matrix-u02").inputValue(), "-2");
        await details.evaluate(d => {
          document.activeElement?.blur();
          d.scrollIntoView({ block: "start" });
        });
        assert.equal(await details.locator(".sci-field > span").nth(2).innerText(), I18N_CATALOGS[lang]["bundle.list"]);
        await screen("matrix-registers");
      } else if (batch === "rows") {
        await open("matrix");
        await fill("#sci-matrix-", { action: "det", A00: "1", A01: "2", A10: "3", A11: "4" });
        await screen("matrix");
        await press("exe");
        await page.locator("#card-scientific[data-lcd-tab=result]").waitFor();
        await screen("matrix-result");
        await press("prev");
        await fill("#sci-matrix-", { action: "rref" });
        assert.equal(await box("sci-matrix-cols").inputValue(), "3");
        assert.equal(await box("sci-matrix-A12").inputValue(), "12");
        await screen("matrix-rows");
      } else if (batch === "irr") {
        await open("financial");
        await fill("finance", { mode:"cash", solve:"irr", flows:"-100; 230; -132" });
        await press("exe");
        await lcd.locator('[data-irr-status="multiple"]').waitFor();
        assert.equal(await lcd.locator('[data-finance-result="irr"]').innerText(), "10");
        assert.equal(await lcd.locator('[data-irr-value="other"]').innerText(), "20%");
        await screen("cash-rates");
      } else if (batch === "recall") {
        await open("graph");
        const plot = lcd.locator(".ig-canvas:not([aria-busy=true])");
        await plot.waitFor();
        await press("prev");
        await graph({ y1:"", y0:"3x" });
        await press("exe");
        if (await page.locator(".ig-window[data-review]").count()) await press("exe");
        await plot.waitFor();
        await open("calculate");
        for (const id of ["variable", "0", "1", "1", "0", "exe"]) await press(id);
        await box("sciGraphSource").waitFor();
        assert.equal(await box("sciExprInput").inputValue(), "Y1(10)");
        assert.equal(await box("sciDisplay").innerText(), "30");
        await screen("function-value");
      } else if (batch === "modify") {
        await open("graph");
        const settled = lcd.locator(".ig-canvas:not([aria-busy=true])");
        await settled.waitFor();
        await press("prev");
        await graph({ y1: "", y0: "Ax^2+Bx+C" });
        await press("exe");
        if (await page.locator(".ig-window[data-review]").count()) await press("exe");
        await settled.waitFor();
        await press("tools");
        await page.locator("#sciLcdMenu").getByRole("button",
          { name:I18N_CATALOGS[lang]["bundle.modify"], exact:true }).click();
        await press("right");
        for (const [id, value] of [["Δ",0.25], ["C",-0.25], ["B",0.5]]) {
          await lcd.locator('[data-coefficient="' + id + '"]').click();
          const number = formatLocaleScalarInput(value, lang);
          await field("coefficient").fill(number);
          await press("exe");
          await lcd.locator(".ig-current-coefficient").filter({ hasText:id + " = " + number }).waitFor();
        }
        await settled.waitFor();
        assert.equal(await lcd.locator('[data-coefficient="A"]').innerText(), "A = 2");
        await screen("graph-modify");
      } else if (batch === "overview") {
        if (lang === "en") for (const finish of ["daylight", "retro", "obsidian"]) {
          await page.locator("#settingsBtn").click();
          await page.locator("[data-settings-target=scientific]").click();
          await page.locator('[data-sci-finish-choice="' + finish + '"]').click();
          await page.locator('html[data-sci-finish="' + finish + '"]').waitFor();
          await page.keyboard.press("Escape");
          await page.locator("#settingsModal").waitFor({ state: "hidden" });
          const rect = await card.boundingBox();
          const bottom = await page.locator(".instrument-glass").boundingBox();
          const y = Math.round(bottom.y + bottom.height);
          await shoot("deck-" + finish, { x: Math.round(rect.x + 15), y,
            width: Math.round(rect.width - 30), height: Math.round(rect.y + rect.height - y - 28) });
        }
        await page.locator("#sciExprInput").fill("1/3+1/6");
        await press("exe");
        await page.waitForFunction(() => document.getElementById("sciDisplay").textContent !== "0");
        await screen("answer");
        await press("catalog");
        await screen("catalog");
        await press("home");
        await page.locator("#sciLcd [data-app=calculate]").first().waitFor();
        await screen("home");
        await page.locator("#sciLcd [data-app=settings]").first().click();
        await screen("settings");
        await press("back");
        await press("back");
        await area("companion", page.locator(".companion-header"), page.locator(".sci-wb-topbar"));
        for (const [index, id] of ["calculus", "complex", "base"].entries()) {
          await open("calculate");
          await press("tools");
          await press(String(index + 1));
          await page.locator('#card-scientific[data-lcd-app="' + id + '"]').waitFor();
          await screen(id);
        }
        for (const app of ["equation", "distribution", "inequality", "recursion", "conic", "graph3d", "dynamic", "database", "financial", "probsim", "projected", "matrix", "geometry", "graph"]) {
          await open(app);
          if (app === "equation") await fill("#sci-equation-", { a: "1", b: "0", c: "-4" });
          if (app === "matrix") await fill("#sci-matrix-", { action: "det", A00: "1", A01: "2", A10: "3", A11: "4" });
          if (app === "distribution") await fill("#sci-distribution-", { action: "binomial", n: "4", x: "2", query: "cdf" });
          if (app === "inequality") {
            await lcd.locator("[data-field=a2]").fill("1");
            await lcd.locator("[data-field=a1]").fill("-5");
            await lcd.locator("[data-field=a0]").fill("6");
            await lcd.locator("[data-field=relation]").selectOption("lt");
          }
          if (app === "recursion") {
            await lcd.locator("[data-field=seeds]").fill("1");
            await lcd.locator("[data-field=rhs]").fill("2*a(n)");
            await lcd.locator("[data-field=count]").fill("4");
            await lcd.locator("[data-field=rhs]").focus();
          }
          if (app === "probsim") await fill("prob", { kind: "dice", trials: "60", seed: "123" });
          if (app === "graph3d") {
            await fill("g3", { kind: "sphere", radius: "5" });
            await lcd.locator("[data-g3-action=draw]").click();
            await lcd.locator("[data-g3-mode=graph]").waitFor();
          }
          if (app === "conic") await graph({ model: "ellipse", params: "0;0;5;3" });
          if (app === "graph" || app === "dynamic") {
            if (app === "graph") await press("prev");
            await graph({ y1: "", y0: app === "graph" ? "x^2-4" : "A*x^2" });
            await press("exe");
            if (app === "graph") {
              await lcd.locator(".ig-window[data-review]").waitFor();
              await graph({ xMin: "-3", xMax: "3", yMin: "-5", yMax: "5" });
              await screen("window");
              await press("exe");
              await lcd.locator(".ig-canvas").waitFor();
            }
          }
          await screen(app);
          if (["equation", "matrix", "distribution", "probsim", "inequality", "recursion"].includes(app)) {
            await press(app === "equation" ? "ok" : "exe");
            await page.waitForTimeout(200);
            await screen(app + "-result");
          }
        }
        await area("tabs", box("mainToolTabs"));
        const tab = id => box("tab" + id + "Btn").click();
        await tab("Standard");
        await page.setViewportSize({ width: 1152, height: 836 });
        for (const token of ["2", "add", "3", "mul", "4", "equals"])
          await page.locator('[data-std-key="' + token + '"]').click();
        await box("stdDisplay").filter({ hasText: "20" }).waitFor();
        await area("standard", box("card-standard"));
        await tab("Programmer");
        await box("progWidthByte").click();
        await box("progRowHex").click();
        for (let n = 0; n < 2; n++) await page.locator('[data-prog-key="f"]').click();
        await box("progRowDec").filter({ hasText: "255" }).waitFor();
        await area("programmer", box("card-programmer"));
        await tab("Units");
        await box("unitsFromSelect").selectOption("in");
        await box("unitsToSelect").selectOption("m");
        await box("unitsValueInput").fill("1");
        await box("calcUnitsBtn").click();
        await box("unitsResult").filter({ hasText: "0254" }).waitFor();
        await area("units", box("unitsFromSelect").locator("xpath=../.."), box("unitsResult"));
        await tab("Date");
        await page.locator("#dctModeStrip button").nth(2).click();
        await box("addStart").fill("2024-01-31");
        await box("addMonths").fill("1");
        await box("calcAddBtn").click();
        await box("addResult").filter({ hasText: "29" }).waitFor();
        await area("date", box("card-add"));
      } else if (batch === "inputs") {
        await open("calculate");
        await box("sciExprInput").fill("1/0");
        await press("exe");
        await box("sciError").waitFor();
        await screen("error");
        await press("ac");
        await open("equation");
        await fill("#sci-equation-", {action: "solver", equation:"H=V*T", target:"V", bindings:"H=12; T=2", x0:"1"});
        await box("sci-equation-target").focus();
        await screen("solver");
        await press("exe");
        await card.and(page.locator('[data-lcd-tab="result"]')).waitFor();
        const messages = JSON.parse(readFileSync(resolve("web/i18n", lang + ".json"), "utf8"));
        assert((await lcd.innerText()).includes(messages["sci.solveRange"]), lang + " solver warning");
        await screen("solver-result");
        await open("sheet");
        await lcd.locator("[data-address=C1]").click();
        await lcd.locator("[data-field=source]").fill("=A1*B1");
        await screen("sheet-input");
        await press("exe");
        await lcd.locator("[data-address=C1]").filter({hasText:"12"}).waitFor();
        await screen("sheet");
        await open("database");
        await fill("db", { search: "79" });
        await lcd.locator("[data-db-entry]").first().click();
        await screen("gold");
        await open("financial");
        await fill("finance", { mode:"tvm", n:"24", pv:"1200", fv:"0", rate:"0", payments:"12", compounds:"12" });
        await lcd.locator("[data-finance-field=n]").focus();
        await screen("loan");
        await press("exe");
        await lcd.locator("[data-finance-result]").first().waitFor();
        await screen("loan-result");
        await open("geometry");
        const draw = async (group, tool, spec) => {
          await lcd.locator("[data-geo-group=" + group + "]").click();
          await lcd.locator("[data-geo-tool=" + tool + "]").click();
          await fill("geo",spec);
          await lcd.locator("[data-geo-action=apply]").click();
          await lcd.locator("[data-geo-action=apply]").waitFor({state:"hidden"});
        };
        for (const [x, y] of [["-6","4"],["-6","-4"],["6","-4"]]) await draw("draw","point",{x,y});
        await draw("draw","polygon",{ref0:"A",ref1:"B",ref2:"C"});
        await screen("triangle");
        await draw("measure","angle",{ref0:"A",ref1:"B",ref2:"C"});
        await screen("angle");
      } else if (batch === "results") {
        await open("conic");
        await graph({ model: "ellipse", params: "0;0;5;3" });
        await press("exe");
        await lcd.locator(".ig-canvas").waitFor();
        const graphWindow = async (wide, high) => {
          await press("tools");
          await press("1");
          await graph({ xMin: "-" + wide, xMax: wide, yMin: "-" + high, yMax: high });
          await press("exe");
          await lcd.locator(".ig-canvas").waitFor();
        };
        await graphWindow("9","4");
        await screen("ellipse");
        await open("projected");
        await press("exe");
        await lcd.locator(".ig-canvas").waitFor();
        await graphWindow("2.9","1.3");
        await screen("circle");
        await open("graph");
        await press("prev");
        await graph({ y1: "", y0: "x^2-4" });
        await press("exe");
        await lcd.locator(".ig-window[data-review]").waitFor();
        await graph({ xMin: "-3", xMax: "3", yMin: "-5", yMax: "5" });
        await press("exe");
        await lcd.locator(".ig-canvas").waitFor();
        await press("tools");
        await screen("graph-tools");
        await press("6");
        await graph({ start: "-2", step: "1", count: "5" });
        await press("exe");
        await lcd.locator("table").first().waitFor();
        await screen("graph-values");
        await open("stat");
        await lcd.locator("[data-stat-field=csv]").setInputFiles({ name: "pairs.csv", mimeType:"text/csv", buffer:Buffer.from("1,3\n2,5\n3,7\n4,9\n") });
        await lcd.locator("[data-stat-cell]").filter({hasText:/9|٩/}).first().waitFor();
        await screen("stat");
        await press("next");
        await fill("stat",{ forecast:"5" });
        await press("exe");
        await lcd.locator("[data-stat-result]").first().waitFor();
        await lcd.locator('[data-stat-result="forecast"]').filter({hasText:/11|١١/}).waitFor();
        await screen("line");
        await press("home");
        await lcd.locator("[data-app=settings]").first().click();
        await press("0");
        await screen("start");
        await press("back");
        await press("2");
        await screen("deg");
      }
      console.log(batch, lang);
      await page.close();
    }
  }
} finally {
  await browser.close();
}
