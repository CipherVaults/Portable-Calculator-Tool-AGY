import assert from "node:assert/strict";
import { I18N_CATALOGS } from "../web/src/i18n-catalogs.js";
import { preferLastApp } from "./instrument-start-qa.mjs";

// Exercise both forms of tracing. Free graph movement must not edit a table
// value, and a linked cursor follows the table's actual (possibly edited) x.
export async function verifyGraphTableWindow(browser, server, languages = ["en", "de", "ar"]) {
  for (const lang of languages) {
    const phone = lang !== "en", t = I18N_CATALOGS[lang], faults = [];
    const page = await browser.newPage({
      viewport: phone ? { width: 414, height: 896 } : { width: 1366, height: 860 },
      isMobile: phone && browser.browserType().name() !== "firefox", hasTouch: phone,
    });
    page.setDefaultTimeout(11000);
    page.on("pageerror", error => faults.push(error.message));
    const hit = node => phone ? node.tap() : node.click();
    const key = async sequence => {
      for (const id of sequence.split(" ")) await hit(page.locator('[data-key-id="' + id + '"]'));
    };
    const lcd = page.locator("#sciLcdViewport"), menu = page.locator("#sciLcdMenu");
    const split = lcd.locator(".ig-link[data-window]");
    const mode = name => lcd.locator('.ig-link[data-window="' + name + '"]').waitFor();
    const graph = () => split.locator(".ig-canvas:not([aria-busy])").waitFor();
    const editor = split.locator(".ig-trace-entry input");
    const field = name => lcd.locator('[data-graph-field="' + name + '"]');
    const button = key => menu.getByRole("button", { name: t[key], exact: true });
    const tool = async name => { await key("tools"); await hit(button(name)); };
    const switchWindow = () => tool("graph.switchWindow");
    const toggle = async enabled => {
      await key("settings");
      const item = menu.locator('[data-setting="tableWithGraph"]');
      assert.ok((await item.textContent()).includes(t["lcd.tableWithGraph"]));
      assert.equal(await item.getAttribute("aria-pressed"), String(!enabled));
      await hit(item);
      assert.equal(await item.getAttribute("aria-pressed"), String(enabled));
      await key("back");
    };
    const saved = expected => page.waitForFunction(expected => {
      const doc = JSON.parse(localStorage.getItem("pcalc:instrument:main"))?.document;
      const data = doc?.graph?.documents?.graph;
      return doc?.tab === "table" && Object.entries(expected).every(([key, value]) =>
        JSON.stringify(data?.[key]) === JSON.stringify(value));
    }, expected);
    const blank = async () => {
      await mode("table");
      await split.locator("tbody tr").first().waitFor();
      assert.equal(await split.locator("canvas").count(), 0);
      await key("tools");
      assert.equal(await button("graph.graphLink").count(), 0);
      assert.equal(await button("graph.switchWindow").count(), 1);
      await key("back");
      assert.equal(await split.evaluate(node => {
        const left = node.querySelector(".ig-link-plot").getBoundingClientRect();
        const right = node.querySelector(".ig-link-table").getBoundingClientRect();
        return left.right <= right.left && left.width > 100 && right.width > 100;
      }), true);
    };
    try {
      await page.goto(server.url + "/?view=scientific&lang=" + lang);
      await page.waitForSelector("html[data-engine-ready=true]");
      await preferLastApp(page);
      await key("home 5 next");
      await lcd.locator("tbody tr").first().waitFor();
      assert.equal(await split.count(), 0);
      await toggle(true);
      await blank();
      await key("7");
      await editor.waitFor();
      assert.ok(await split.locator(".ig-draw-table").isDisabled());
      await key("back");
      assert.ok(await split.locator(".ig-draw-table").isEnabled());

      await switchWindow();
      await mode("graph");
      await graph();
      assert.equal(await split.locator(".ig-picked").count(), 0);
      await key("right");
      await saved({ row: 1, traceActive: true, xs: [] });
      await key("2 exe");
      await saved({ row: 1, trace: 2, xs: [] });
      await page.keyboard.press("Escape");
      await saved({ traceActive: false });
      await mode("graph");
      await key("back");
      await mode("table");
      await graph();
      await switchWindow();
      await mode("graph");
      await switchWindow();
      await mode("table");
      await tool("graph.graphLink");
      await mode("link");
      await saved({ row: 1, selected: 0, trace: -0.5, traceActive: true });
      await split.locator('tr[data-row="1"] td[aria-current="true"]').waitFor();
      await key("down right");
      await saved({ row: 2, selected: 1, trace: 0 });
      await split.locator('tr[data-row="2"] td:nth-child(3)[aria-current="true"]').waitFor();
      await hit(split.locator('tr[data-row="1"] td:nth-child(2)'));
      await saved({ row: 1, selected: 0, trace: -0.5 });
      await key("0 decimal 1 2 3 4 5 6 exe");
      const xs = [-1, 0.123456, 0, 0.5, 1];
      await saved({ row: 2, trace: 0, xs });
      await key("up");
      await saved({ row: 1, trace: 0.123456, xs });
      await graph();
      await key("right");
      await saved({ selected: 1, row: 1, trace: 0.123456, xs });
      await split.locator('tr[data-row="1"] td:nth-child(3)[aria-current="true"]').waitFor();
      assert.ok(await split.evaluate(node => {
        const selected = node.querySelector(".ig-linked-cell").getBoundingClientRect();
        const pane = node.querySelector(".ig-link-table").getBoundingClientRect();
        return selected.left >= pane.left - 1 && selected.right <= pane.right + 1;
      }));
      await key("4");
      await editor.waitFor();
      await key("tools");
      assert.equal(await button("graph.switchWindow").count(), 0);
      await key("back");
      assert.equal(await editor.inputValue(), "4");
      await page.keyboard.press("Escape");
      await editor.waitFor({ state: "detached" });
      await mode("link");
      await saved({ row: 1, trace: 0.123456, xs });
      await key("back");
      await mode("table");
      await saved({ traceActive: false, xs });
      await switchWindow();
      await mode("graph");
      await tool("graph.graphLink");
      await mode("link");

      await page.reload();
      await page.waitForSelector("html[data-engine-ready=true]");
      await blank();
      await saved({ row: 1, xs });
      await key("8");
      await editor.waitFor();
      await toggle(false);
      const resumed = lcd.locator(".ig-table-entry input");
      assert.equal(await resumed.inputValue(), "8");
      await key("back");
      await resumed.waitFor({ state: "detached" });
      await saved({ xs });
      assert.equal(await split.count(), 0);
      await key("next");
      await lcd.locator(".ig-link:not([data-window]) canvas").waitFor();
      await key("prev");
      await toggle(true);
      await blank();

      // No active curve means no drawing or point linking. Display a reason.
      await key("prev prev");
      for (const i of [0, 1]) {
        await hit(lcd.locator("details summary").nth(i));
        await field("enabled" + i).selectOption("no");
      }
      await key("exe exe");
      await key("next");
      await mode("table");
      await split.locator(".ig-link-table p").waitFor();
      assert.equal(await split.locator("canvas").count(), 0);
      await key("tools");
      assert.equal(await button("graph.switchWindow").count(), 0);
      assert.equal(await button("graph.graphLink").count(), 0);
      await key("back");
      assert.deepEqual(faults, []);
    } catch (cause) {
      throw Error(lang + " " + cause.message + " " + (await lcd.innerText()).slice(-230) +
        " " + (await menu.innerText()).slice(0, 160), { cause });
    } finally {
      await page.close();
    }
  }
}
