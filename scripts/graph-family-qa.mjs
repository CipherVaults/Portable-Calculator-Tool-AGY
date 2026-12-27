import assert from "node:assert/strict";
import { I18N_CATALOGS } from "../web/src/i18n-catalogs.js";
import { preferLastApp } from "./instrument-start-qa.mjs";

// Compare an independently known row to the cursor on the LCD. Matching
// table values are insufficient if the graph links a different member.
export async function verifyGraphFamily(browser, server, languages = ["en", "ar", "ja"]) {
  for (const lang of languages) {
    const phone = lang !== "en", t = I18N_CATALOGS[lang], errors = [];
    const page = await browser.newPage({
      viewport: phone ? { width: 414, height: 896 } : { width: 1366, height: 860 },
      isMobile: phone && browser.browserType().name() !== "firefox", hasTouch: phone,
    });
    page.setDefaultTimeout(12000);
    page.on("pageerror", error => errors.push(error.message));
    const hit = node => phone ? node.tap() : node.click();
    const key = async sequence => {
      for (const id of sequence.split(" ")) await hit(page.locator('[data-key-id="' + id + '"]'));
    };
    const lcd = page.locator("#sciLcdViewport"), menu = page.locator("#sciLcdMenu");
    const split = lcd.locator(".ig-link[data-window]");
    const tool = async name => {
      await key("tools");
      await hit(menu.getByRole("button", { name: t[name], exact: true }));
    };
    const idle = () => split.locator(".ig-canvas:not([aria-busy])").waitFor();
    const row = split.locator('tr[data-row="0"]');
    const cursor = async (index, expected) => {
      await idle();
      const active = row.locator('td[aria-current="true"]');
      const trace = (await split.locator(".ig-readout").first().innerText()).replaceAll("−","-");
      const headers = await split.locator("th").allTextContents();
      const values = (await row.locator("td").allTextContents()).map(v => v.replaceAll("−","-"));
      console.log(lang, headers.join(" "), values.join(" "), "active", await active.allTextContents(), "plot", trace);
      assert.equal(await active.count(), 1);
      assert.equal(await active.evaluate(node => node.cellIndex), index + 1);
      assert.equal(values[index + 1], expected);
      assert.equal(new Set(headers).size, headers.length);
      assert.ok(trace.includes("(-1, " + expected + ")"), trace);
      if (index < 3) {
        const member = "[" + (index + 1) + "]";
        assert.ok(headers[index + 1].includes(member));
        assert.ok(trace.includes(member), trace);
      }
      assert(await active.evaluate(node => {
        const a = node.getBoundingClientRect(), b = node.closest(".ig-link-table").getBoundingClientRect();
        return a.left >= b.left - 2 && a.right <= b.right + 2;
      }));
    };
    try {
      await page.goto(server.url + "/?view=scientific&lang=" + lang + "&digits=latin");
      await page.waitForSelector("html[data-engine-ready=true]");
      await preferLastApp(page);
      await key("home 5 prev up");
      await lcd.locator('[data-graph-field="y0"]').fill("Ax^2-1,[A=1,2,3]");
      await key("next exe next");
      await lcd.locator("tbody tr").first().waitFor();
      await key("settings");
      const item = menu.locator('[data-setting="tableWithGraph"]');
      if (await item.getAttribute("aria-pressed") === "false") await hit(item);
      await key("back");
      await split.locator("tbody tr").first().waitFor();
      await tool("graph.switchWindow");
      await idle();
      await tool("graph.graphLink");
      await split.locator('td[aria-current="true"]').first().waitFor();
      await key("up");
      await cursor(0, "0");
      await key("right");
      await cursor(1, "1");
      await key("right");
      await cursor(2, "2");
      await key("right");
      await cursor(3, "-0.7");
      await key("left");
      await cursor(2, "2");
      await hit(row.locator("td").nth(2));
      await cursor(1, "1");
      await key("down up");
      await cursor(1, "1");
      await page.reload();
      await page.waitForSelector("html[data-engine-ready=true]");
      await split.locator("tbody tr").first().waitFor();
      await tool("graph.switchWindow");
      await idle();
      await tool("graph.graphLink");
      await split.locator('td[aria-current="true"]').first().waitFor();
      await cursor(1, "1");
      // All three curves pass through the same point. A pin on one
      // member must not erase the pin on its sibling at that point.
      await key("back prev");
      const settled = () => lcd.locator(".ig-canvas:not([aria-busy])").first().waitFor();
      await settled();
      await tool("graph.traceTitle");
      await settled();
      await key("0 exe");
      await settled();
      const pins = () => lcd.locator(".ig-trace-pin").allTextContents();
      const point = async tag => {
        await settled();
        const readout = (await lcd.locator(".ig-readout").first().innerText()).replaceAll("−", "-");
        assert(readout.includes("y1[" + tag + "]") && readout.includes("(0, -1)"), readout);
      };
      await point(2);
      await key("ok down");
      await point(3);
      await key("ok");
      assert.deepEqual((await pins()).map(v => v.split(" ")[0]), ["y1[2]", "y1[3]"]);
      await key("up");
      await point(2);
      await key("ok");
      assert.deepEqual((await pins()).map(v => v.split(" ")[0]), ["y1[3]"]);
      assert.deepEqual(errors, []);
    } catch (err) {
      console.error(lang, (await lcd.innerText()).slice(0, 320), errors);
      throw err;
    } finally {
      await page.close();
    }
  }
}
