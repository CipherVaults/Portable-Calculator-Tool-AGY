#!/usr/bin/env node
// Type decimals in Statistics and read the averages and outliers on both screens.
// Every expected number was worked out by hand. The working is in
// crates/pcalc-api/tests/decimal_quartiles.rs.
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { statsDriver } from "./stats-workbench-qa.mjs";
import { startStaticServer } from "./serve-web.mjs";
import { findLocalBrowser } from "./browser-boot.mjs";
import { I18N_CATALOGS } from "../web/src/i18n-catalogs.js";

async function openStatistics(browser, server, { lang = "en", phone = false } = {}) {
  const page = await browser.newPage({
    viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 960 }, isMobile: phone, hasTouch: phone,
  });
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  await page.goto(server.url + "/?view=scientific&lang=" + lang);
  await page.waitForSelector("html[data-engine-ready=true]");
  const press = id => page.locator('[data-key-id="' + id + '"]').click();
  await press("home");
  await page.locator("#sciHomeGrid [data-app=stat]").click();
  const lcd = page.locator("#sciLcdViewport"), stats = statsDriver(page, phone);
  const hosts = ["#sciLcdViewport .stat-lcd", ...(phone ? [] : ["#sciWbSolverPane .stat-companion"])];
  return {
    page, lcd, stats, press,
    async box(values, { frequency = null } = {}) {
      await stats.tab("lists");
      await stats.list(1, values);
      if (frequency) await stats.list(4, frequency);
      await stats.tab("chart");
      for (const [k, v] of Object.entries({ slot: 1, "graph-kind": "box", "graph-x": 1,
        "graph-freq": frequency ? 4 : 0, outliers: 1 })) await stats.edit(k, v);
      await stats.run();
      const [first, ...rest] = await Promise.all(hosts.map(host => page.evaluate(host => ["boxPlot", "outliers"].map(key =>
        [...document.querySelector(host).querySelectorAll('[data-stat-table="' + key + '"] td')]
          .map(n => n.textContent.replace("−", "-"))), host)));
      for (const other of rest) assert.deepEqual(other, first, "both screens");
      return first;
    },
    // Fill the form on the Parameters page and read the calculator's result.
    async form(action, fields) {
      if (!await page.locator("#sci-stat-action").isVisible()) await stats.tab("parameters");
      await page.locator("#sci-stat-action").selectOption(action);
      for (const [k, v] of Object.entries(fields)) await page.locator("#sci-stat-" + k).fill(v);
      await press("exe");
      await lcd.locator(".book-results, .book-stats").first().waitFor();
      return page.evaluate(() => {
        const root = document.querySelector("#sciLcdViewport");
        const cells = [...root.querySelectorAll(".book-stats dt")].map(n => [n.textContent, n.nextElementSibling.textContent]);
        return { cells: Object.fromEntries(cells), text: root.innerText };
      });
    },
    async close() {
      assert.deepEqual(errors, []);
      await page.close();
    },
  };
}

export const decimalCases = {
  // 9.6 + 1.5 * 8.8 is 22.8, so 22.8 lies on the limit and is no outlier.
  async limit(open) {
    const s = await open();
    const start = ["0.7", "0.8", "1.3", "7.6", "9.6"];
    assert.deepEqual(await s.box([...start, "22.8"]), [["0.7", "0.8", "4.45", "9.6", "22.8"], []]);
    assert.deepEqual(await s.box([...start, "22.8000000000001"]),
      [["0.7", "0.8", "4.45", "9.6", "9.6"], ["22.8000000000001"]]);
    assert.deepEqual(await s.box([...start, "22.7999999999999"]),
      [["0.7", "0.8", "4.45", "9.6", "22.7999999999999"], []]);
    // Longer than a binary64 number can hold, and still just outside. The table shows 15 digits.
    assert.deepEqual(await s.box([...start, "22.80000000000000000001"]), [["0.7", "0.8", "4.45", "9.6", "9.6"], ["22.8"]]);
    return s;
  },
  async frequency(open) {
    const s = await open();
    const values = ["-0.7", "-0.8", "-1.3", "-7.6", "-9.6", "-22.8", "-22.9", "-99"];
    assert.deepEqual(await s.box(values, { frequency: [2, 2, 2, 2, 2, 1, 1, 0] }),
      [["-22.8", "-9.6", "-4.45", "-0.8", "-0.7"], ["-22.9"]]);
    return s;
  },
  async averages(open) {
    const s = await open();
    const values = "6.9, 3.4, 2.2, 1.6, 7.8";
    assert.deepEqual(await s.box(values.split(", ")), [["1.6", "1.9", "3.4", "7.35", "7.8"], []]);
    const { cells } = await s.form("summary", { values });
    assert.deepEqual([cells["Q₁"], cells.Med, cells["Q₃"]], ["1.9", "3.4", "7.35"]);
    return s;
  },
  async paired(open) {
    const s = await open();
    const { text } = await s.form("paired", { xs: "6.9, 3.4, 2.2, 1.6, 7.8", ys: "-1.6, -2.2, -3.4, -6.9, -7.8" });
    for (const line of ["x · Q₁ = 1.9", "x · Q₃ = 7.35", "y · Q₁ = −7.35", "y · Q₃ = −1.9"])
      assert.ok(text.replaceAll("-", "−").split("\n").some(row => row.trim() === line), line + "\n" + text);
    return s;
  },
  // Computed lists can hold 1 and 0.999... Such a list still gets a box plot.
  async range(open) {
    const s = await open();
    assert.deepEqual(await s.box(["1", "0.9999999999999999999999999999999999", "2"]), [["1", "1", "1", "2", "2"], []]);
    assert.deepEqual(await s.box(["1.6e200", "2.2e200", "3.4e200", "6.9e200", "7.8e200"]),
      [["1.6e+200", "1.9e+200", "3.4e+200", "7.35e+200", "7.8e+200"], []]);
    return s;
  },
  // A value that would silently turn into zero gets a clear message.
  async refused(open) {
    const s = await open();
    await s.box(["1", "2", "3"]);
    await assert.rejects(s.box(["1", "1e-400", "2"]), error => {
      assert.ok(error.message.includes(I18N_CATALOGS.en["sci.spreadLimit"]), error.message);
      return true;
    });
    return s;
  },
  async comma(open) {
    const s = await open({ lang: "de" });
    await s.stats.tab("lists");
    await s.stats.edit("list", 1);
    await s.stats.reveal(s.stats.field("batch"));
    await s.stats.field("batch").fill("0,7; 0,8; 1,3; 7,6; 9,6; 22,8");
    await s.stats.action("saveList").click();
    await s.stats.pane.locator(".stat-feedback").waitFor();
    await s.stats.tab("chart");
    for (const [k, v] of Object.entries({ slot: 1, "graph-kind": "box", "graph-x": 1, outliers: 1 })) await s.stats.edit(k, v);
    await s.stats.run();
    assert.deepEqual(await s.stats.pane.locator('[data-stat-table="boxPlot"] td').allTextContents(),
      ["0,7", "0,8", "4,45", "9,6", "22,8"]);
    assert.equal(await s.stats.pane.locator('[data-stat-table="outliers"] td').count(), 0);
    return s;
  },
  async phone(open) {
    const s = await open({ phone: true });
    assert.deepEqual(await s.box(["0.7", "0.8", "1.3", "7.6", "9.6", "22.8"]), [["0.7", "0.8", "4.45", "9.6", "22.8"], []]);
    return s;
  },
};

export async function verifyDecimalQuartiles(browser, server, names = Object.keys(decimalCases)) {
  const failed = [];
  for (const name of names) {
    const opened = [];
    try {
      await decimalCases[name](async options => {
        const next = await openStatistics(browser, server, options);
        opened.push(next);
        return next;
      });
      for (const s of opened) await s.close();
      console.log("ok    " + name);
    } catch (error) {
      console.log("FAIL  " + name + "  " + String(error.message).split("\n").slice(0, 14).join("\n"));
      failed.push(name);
      for (const s of opened) await s.page.close().catch(() => {});
    }
  }
  assert.equal(failed.length, 0, "Decimal quartiles failed: " + failed.join(", "));
  console.log("Decimal quartiles OK. " + names.length + " cases.");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { chromium, firefox, webkit } = await import("playwright-core");
  const server = await startStaticServer();
  const name = process.env.PCT_BROWSER || "chromium";
  const browser = await { chromium, firefox, webkit }[name].launch(
    name === "chromium" ? { executablePath: process.env.PCT_CHROMIUM || findLocalBrowser() } : {});
  try {
    await verifyDecimalQuartiles(browser, server, process.argv.slice(2).length ? process.argv.slice(2) : undefined);
  } finally {
    await browser.close();
    server.close();
  }
}
