import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { preferLastApp } from "./instrument-start-qa.mjs";
import { I18N_CATALOGS } from "../web/src/i18n-catalogs.js";

// Observe requests, not just pixels. A comparison of a curve with itself
// and a real comparison with no crossings can both leave the graph empty.
export async function verifyGraphRows(browser, server, languages = ["en", "ar", "ja"]) {
  for (const lang of languages) {
    const touch = !["en", "de"].includes(lang);
    const page = await browser.newPage({
      viewport: touch ? {width:390, height:844} : {width:1366, height:820},
      isMobile:touch, hasTouch:touch,
    });
    const t = I18N_CATALOGS[lang], faults = [];
    page.on("pageerror", error => faults.push(error.message));
    const lcd = page.locator("#sciLcdViewport"), menu = page.locator("#sciLcdMenu");
    const press = node => touch ? node.tap() : node.click();
    const key = name => press(page.locator('[data-key-id="' + name + '"]'));
    const control = name => lcd.locator('[data-graph-field="' + name + '"]');
    const menuButton = label => press(menu.getByRole("button", {name:label, exact:true}));
    const tool = async label => { await key("tools"); await menuButton(label); };
    const plot = () => lcd.locator(".ig-canvas:not([aria-busy])").waitFor();
    const edit = async changes => {
      for (let i = 0; i < 6 && !await control("y0").count(); i++) await key("prev");
      for (const [name, value] of Object.entries(changes)) {
        const field = control(name);
        const select = await field.evaluate(n => {
          const panel = n.closest("details");
          if (panel) panel.open = true;
          return n.tagName === "SELECT";
        });
        if (select) await field.selectOption({ value });
        else await field.fill(value);
      }
      await key("exe");
      await lcd.locator(".ig-window[data-review]").waitFor();
      await key("exe");
      await plot();
    };
    const table = async (header, row) => {
      await page.evaluate(() => { window.csv = ""; });
      await tool(t["graph.tableCopyCsv"]);
      await page.waitForFunction(() => window.csv.length > 0);
      assert.deepEqual(await page.evaluate(() => window.csv.split("\r\n").slice(0, 2)), [header, row], lang);
    };
    const strokes = async () => {
      const [download] = await Promise.all([page.waitForEvent("download"), tool(t["graph.exportSvg"])]);
      const xml = await readFile(await download.path(), "utf8");
      return [...xml.matchAll(/<polyline\b[^>]+>/g)].map(([line]) =>
        [line.match(/stroke="([^"]+)"/)?.[1], line.match(/stroke-dasharray="([^"]+)"/)?.[1] || "solid"]);
    };
    const solves = () => page.evaluate(() => window.solves);
    const choices = () => Promise.all(["selected", "other"].map(key => control(key).inputValue()));
    const solve = async (name, visible) => {
      await tool("G-Solv");
      await menuButton(t[name]);
      for (const [key, label] of [["selected","firstCurve"], ["other","secondCurve"]]) {
        const select = lcd.getByRole("combobox", {name:t["graph." + label], exact:true});
        assert.equal(await select.count(), 1, await lcd.ariaSnapshot());
        assert.deepEqual(await select.evaluate(n => [...n.options].map(o => o.value)), visible, lang + key);
      }
      assert.equal(await lcd.locator("form").evaluate(n => n.scrollWidth <= n.clientWidth + 1), true, lang);
    };
    const stored = async rows => page.waitForFunction(expected => {
      const doc = JSON.parse(localStorage.getItem("pcalc:instrument:main") || "null")?.document;
      const saved = doc?.graph?.sharedFunctions?.map(f => [f.id, f.expression, f.enabled, f.color, f.lineStyle]);
      return JSON.stringify(saved) === JSON.stringify(expected);
    }, rows);
    try {
      await page.addInitScript(() => {
        const send = Worker.prototype.postMessage;
        window.solves = [];
        Worker.prototype.postMessage = function(message, ...args) {
          if (message?.op === "graph.solve") {
            const q = JSON.parse(message.req);
            window.solves.push([q.action, q.selectedId, q.otherId]);
          }
          if (window.holdGraph && message?.op === window.holdGraph) {
            window.resumeGraph = next => {
              window.resumeGraph = null;
              window.holdGraph = next;
              send.call(this, message, ...args);
            };
            return;
          }
          return send.call(this, message, ...args);
        };
        // Keep this test independent of the person's system clipboard.
        Object.defineProperty(navigator, "clipboard", {configurable:true,
          value:{writeText:async text => { window.csv = text; }}});
      });
      await page.goto(server.url + "/?view=scientific&lang=" + lang);
      await page.waitForSelector('html[data-engine-ready="true"]');
      await preferLastApp(page);
      await key("home");
      await press(page.locator("#sciHomeGrid [data-app=graph]"));
      await edit({y0:"x+1", y1:"2*x", color0:"5", line0:"dotted", color1:"4", line1:"dashed"});
      const original = await strokes();
      await edit({y2:"1-x", color2:"1", line2:"solid"});
      await table("x,y₁,y₂,y₃", "-1,0,-2,2");
      const all = await strokes();
      assert.deepEqual(all.slice(0, 2), original);
      assert.deepEqual(all.map(row => row[1]), ["1 3", "4 3", "solid"]);
      assert.equal(new Set(all.map(row => row[0])).size, 3);
      await solve("graph.intersect", ["f1", "f2", "f3"]);
      assert.deepEqual(await choices(), ["f1", "f2"]);
      await control("selected").selectOption("f2");
      assert.deepEqual(await choices(), ["f2", "f1"]);
      await control("other").selectOption("f2");
      assert.deepEqual(await choices(), ["f1", "f2"]);
      // Reusing a curve does not mean the new intersection is ready. Hold
      // each real request separately, even on machines with a fast worker.
      await page.evaluate(() => { window.holdGraph = "graph.sample"; });
      await key("exe");
      for (const next of ["graph.solve", null]) {
        await page.waitForFunction(() => !!window.resumeGraph);
        const interim = await lcd.evaluate(async host => {
          await new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok)));
          const plot = host.querySelector(".ig-canvas");
          return [window.holdGraph, plot?.getAttribute("aria-busy"), !!host.querySelector(".ig-readout")];
        });
        assert.deepEqual(interim, [next ? "graph.sample" : "graph.solve", "true", false], lang + " pending comparison");
        await page.evaluate(op => window.resumeGraph(op), next);
      }
      await plot();
      assert.deepEqual((await solves()).at(-1), ["intersection", "f1", "f2"]);
      const result = lcd.locator(".ig-readout");
      assert.ok((await result.innerText()).includes(t["graph.intersect"]));
      assert.match(await result.innerText(), /\([1١], [2٢]\)/);
      const solved = await solves();
      await edit({enabled2:"no"});
      const first = await solves();
      assert.equal(first.length, solved.length + 1);
      assert.deepEqual(first.at(-1), ["intersection", "f1", "f2"]);
      await edit({enabled0:"no", enabled2:"yes"});
      assert.deepEqual(await solves(), first);
      await table("x,y₂,y₃", "-1,-2,2");
      assert.deepEqual(await strokes(), all.slice(1));
      const rows = [["f1","x+1",false,5,"dotted"], ["f2","2*x",true,4,"dashed"], ["f3","1-x",true,1,"solid"]];
      await stored(rows);
      await page.waitForFunction(() => {
        const doc = JSON.parse(localStorage.getItem("pcalc:instrument:main") || "null")?.document;
        return JSON.stringify(doc?.variableData?.FResult?.[0]) === '["-1",null,"-2","2"]';
      });
      if (!touch) {
        await press(page.locator("#settingsBtn"));
        await press(page.locator("[data-settings-target=scientific]"));
        await page.locator('[data-sci-finish-choice="retro"]').press("Space");
        await page.locator('html[data-sci-finish=retro]').waitFor();
        await page.keyboard.press("Escape");
      }
      await page.reload();
      if (!touch) await page.locator('html[data-sci-finish=retro]').waitFor();
      await plot();
      assert.equal((await solves()).length, 0);
      await table("x,y₂,y₃", "-1,-2,2");
      assert.deepEqual(await strokes(), all.slice(1));
      await tool(t["graph.tableTitle"]);
      await control("derivatives").selectOption("yes");
      await key("exe");
      await lcd.locator(".ig-table").waitFor();
      await table("x,y₂,y₃,dy₂/dx,dy₃/dx", "-1,-2,2,2,-1");
      const headers = ["x", "y₂", "y₃", "dy₂/dx", "dy₃/dx"];
      assert.deepEqual(await lcd.locator(".ig-table th").allTextContents(), headers);
      await tool(t["graph.tableTitle"]);
      await control("column").locator("option").first().waitFor({state:"attached"});
      assert.deepEqual(await control("column").locator("option").allTextContents(), headers);
      const buttons = lcd.locator(".ig-table-tools > button");
      assert.equal(await buttons.count(), 3);
      assert.ok(await buttons.evaluateAll(nodes => nodes.every(n => {
        const box = n.getBoundingClientRect();
        return box.height >= 23.9 && box.width >= 23.9 && n.scrollWidth <= n.clientWidth + 1;
      })));
      await control("column").selectOption({label:"y₃"});
      await control("list").selectOption({value:"26"});
      await press(lcd.locator(".ig-copy-column"));
      assert.ok((await lcd.locator(".ig-table-notice").innerText()).includes(t["pct.saved"]));
      await press(lcd.getByRole("button", {name:t["bundle.list"] + " → x", exact:true}));
      const values = await control("xs").inputValue();
      assert.equal(values.split(";").length, 5, values);
      assert.match(values, /^[2٢]/);
      await control("xs").fill("");
      await edit({enabled0:"yes"});
      await table("x,y₁,y₂,y₃,dy₁/dx,dy₂/dx,dy₃/dx", "-1,0,-2,2,1,2,-1");
      assert.deepEqual(await strokes(), all);
      await tool(t["graph.tableTitle"]);
      assert.equal(await control("column").evaluate(n => n.selectedOptions[0]?.text), "y₃");
      await edit({enabled2:"no"});
      await tool(t["graph.tableTitle"]);
      assert.equal(await control("column").evaluate(n => n.selectedIndex), -1);
      await press(lcd.locator(".ig-copy-column"));
      assert.equal(await lcd.locator(".ig-table-notice").innerText(), t["graph.chooseColumn"]);
      await press(lcd.getByRole("button", {name:t["bundle.list"] + " → x", exact:true}));
      assert.equal(await control("xs").inputValue(), values);
      await control("xs").fill("");
      await edit({enabled2:"yes", enabled0:"no"});
      await solve("lcd.areaBetween", ["f2","f3"]);
      await key("exe");
      await plot();
      assert.match(await result.innerText(), /∫ = [2٢][.٫][5٥]/);
      const second = await solves();
      assert.deepEqual(second.at(-1), ["areaBetween", "f2", "f3"]);
      await edit({enabled0:"yes"});
      const preserved = await solves();
      assert.deepEqual(preserved.at(-1), second.at(-1));
      assert.equal(preserved.length, second.length + 1);
      await edit({enabled2:"no"});
      assert.deepEqual(await solves(), preserved);
      await edit({enabled0:"no"});
      await tool("G-Solv");
      await menuButton(t["graph.intersect"] + " · " + t["graph.unsupportedTag"]);
      await lcd.getByText(t["graph.needTwo"], {exact:true}).waitFor();
      assert.deepEqual(await solves(), preserved);
      await edit({relation0:"x=", y0:"1", enabled0:"yes", enabled2:"yes"});
      await solve("graph.intersect", ["f2","f3"]);
      await key("exe");
      await plot();
      assert.deepEqual((await solves()).at(-1), ["intersection","f2","f3"]);
      await edit({y1:""});
      await table("x / y,x1,y3", "-1,1,2");
      await edit({relation0:"y=",y0:"x"});
      await table("x,y₁,y₃,dy₁/dx,dy₃/dx", "-1,-1,2,1,-1");
      // G-Solv must search the common domain even when a relation in an
      // unrelated row selects the mixed-graph rendering path.
      const compare = async (name, first, expected) => {
        await solve(name, ["f1","f2"]);
        await control("selected").selectOption(first);
        await key("exe");
        await plot();
        assert.equal(await result.innerText(), expected, lang + " " + first + " " + name);
        assert.ok(await result.evaluate(n => {
          const b = n.getBoundingClientRect(), host = n.closest(".ig-plot").getBoundingClientRect();
          return b.height > 0 && b.top >= host.top - 1 && b.bottom <= host.bottom + 1 &&
            b.left >= host.left - 1 && b.right <= host.right + 1;
        }), lang + " readout");
      };
      await edit({enabled1:"yes", y1:"0 [1,2]", y2:""});
      for (const first of ["f1", "f2"]) {
        await compare("graph.intersect", first, t["graph.noSolution"]);
        await compare("lcd.areaBetween", first, t["graph.areaRange"]);
      }
      await edit({y1:"0", xMin1:"1", xMax1:"2"});
      await compare("graph.intersect", "f1", t["graph.noSolution"]);
      await edit({relation2:"x=", y2:"1"});
      await compare("graph.intersect", "f1", t["graph.noSolution"]);
      await compare("lcd.areaBetween", "f2", t["graph.areaRange"]);
      await edit({xMax0:"-1"});
      await compare("graph.intersect", "f1", t["graph.searchOverlap"]);
      await tool("G-Solv");
      await menuButton(t["graph.intercept"]);
      await control("selected").selectOption("f1");
      await key("exe");
      await plot();
      assert.equal(await result.innerText(), t["graph.pointDomain"]);
      await edit({xMax0:"", xMin1:"", xMax1:"", y1:"0 [-1,1]"});
      await solve("graph.intersect", ["f1","f2"]);
      await key("exe");
      await plot();
      assert.match(await result.innerText(), /\([0٠], [0٠]\)/);
      await solve("lcd.areaBetween", ["f1","f2"]);
      await key("exe");
      await plot();
      assert.match(await result.innerText(), /∫ = [0٠][.٫][5٥]/);
      await edit({y1:"0 [1,2]"});
      await solve("lcd.areaBetween", ["f1","f2"]);
      await control("a").fill("1");
      await control("b").fill("2");
      await key("exe");
      await plot();
      assert.match(await result.innerText(), /∫ = [1١][.٫][5٥]/);
      await edit({y0:"x [0,1]", y1:"1 [1,2]"});
      await solve("graph.intersect", ["f1","f2"]);
      await key("exe");
      await plot();
      assert.match(await result.innerText(), /\([1١], [1١]\)/);
      await edit({y0:"x", y1:"x+1e-12"});
      await compare("graph.intersect", "f2", t["graph.noSolution"]);
      assert.deepEqual(faults, []);
      console.log("Graph rows OK", lang, "· visibility, curve bounds in both orders, derivatives, list, CSV, SVG and reload");
    } finally {
      await page.close();
    }
  }
}
