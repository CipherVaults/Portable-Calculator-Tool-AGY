#!/usr/bin/env node
// Type decimals in Statistics and read the histogram bars on both screens.
// Every expected number was worked out by hand. The rule is in
// crates/pcalc-api/tests/decimal_histogram.rs: a bar holds its left edge.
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
  const stats = statsDriver(page, phone);
  const hosts = ["#sciLcdViewport .stat-lcd", ...(phone ? [] : ["#sciWbSolverPane .stat-companion"])];
  const load = async () => {
    await page.goto(server.url + "/?view=scientific&lang=" + lang);
    await page.waitForSelector("html[data-engine-ready=true]");
    await page.locator('[data-key-id="home"]').click();
    await page.locator("#sciHomeGrid [data-app=stat]").click();
  };
  await load();
  // The rows of one table, the same on both screens.
  const table = async key => {
    const [first, ...rest] = await Promise.all(hosts.map(host => page.evaluate(([host, key]) =>
      [...document.querySelector(host).querySelectorAll('[data-stat-table="' + key + '"] tbody tr')]
        .map(row => [...row.cells].map(n => n.textContent.replace("−", "-"))), [host, key])));
    for (const other of rest) assert.deepEqual(other, first, "both screens");
    return first;
  };
  return {
    page, stats, load, table,
    async setup(values, { frequency = null, start = "0", width = "0.1", kind = "histogram", separator = ", " } = {}) {
      await stats.tab("lists");
      for (const [id, list] of [[1, values], [4, frequency]]) {
        if (!list) continue;
        await stats.edit("list", id);
        await stats.reveal(stats.field("batch"));
        await stats.field("batch").fill(list.join(separator));
        await stats.action("saveList").click();
        await stats.pane.locator(".stat-feedback").waitFor();
      }
      await stats.tab("chart");
      for (const [k, v] of Object.entries({ slot: 1, "graph-kind": kind, "graph-x": 1,
        "graph-freq": frequency ? 4 : 0, start, width })) await stats.edit(k, v);
    },
    async bars(values, options) {
      await this.setup(values, options);
      await stats.run();
      return table("bins");
    },
    async close() {
      assert.deepEqual(errors, []);
      await page.close();
    },
  };
}
// Bars 0.1 wide from a number of tenths, as the table prints them.
const tenths = (from, counts) => counts.map((n, i) => [from + i, from + i + 1].map(k => String(k / 10)).concat(String(n)));

export const histogramCases = {
  async tenths(open) {
    const s = await open();
    assert.deepEqual(await s.bars(["0.1", "0.2", "0.3", "0.3", "0.6", "0.7"]), tenths(0, [0, 1, 1, 2, 0, 0, 1, 1]));
    return s;
  },
  async negative(open) {
    const s = await open();
    assert.deepEqual(await s.bars(["-0.7", "-0.6", "-0.5", "-0.4", "-0.3", "-0.2", "-0.1", "0", "0.1"], { start: "-0.7" }),
      tenths(-7, [1, 1, 1, 1, 1, 1, 1, 1, 1]));
    assert.deepEqual(await s.bars(["-0.3", "-0.3000000000000001", "-0.2999999999999999"], { start: "-0.5" }),
      tenths(-5, [0, 1, 2]));
    return s;
  },
  // The second and the fourth are the binary64 number 0.3 once the digits are gone.
  async neighbours(open) {
    const s = await open();
    for (const [value, counts] of [["0.2999999999999999", [0, 0, 1, 1]], ["0.29999999999999999999", [0, 0, 1, 1]],
      ["0.3", [0, 0, 0, 2]], ["0.3000000000000000000000000000000001", [0, 0, 0, 2]]])
      assert.deepEqual(await s.bars([value, "0.35"]), tenths(0, counts), value);
    // The width counts to its last digit too: the third edge is just above 0.3.
    assert.deepEqual(await s.bars(["0.3", "0.35"], { width: "0.10000000000000000001" }), tenths(0, [0, 0, 1, 1]));
    assert.deepEqual(await s.bars(["0.3", "0.35"], { start: "-0.00000000000000000001" }),
      [["-1e-20", "0.1", "0"], ["0.1", "0.2", "0"], ["0.2", "0.3", "0"], ["0.3", "0.4", "2"]]);
    return s;
  },
  async frequency(open) {
    const s = await open();
    assert.deepEqual(await s.bars(["0.3", "0.25", "0.6", "9.9"], { frequency: ["3", "2", "1000", "0"] }),
      tenths(0, [0, 0, 2, 3, 0, 0, 1000]));
    return s;
  },
  // Start and width left empty: 3 values make 2 steps of 0.15 from 0.1.
  async automatic(open) {
    const s = await open();
    assert.deepEqual(await s.bars(["0.1", "0.4", "0.25"], { start: "", width: "" }),
      [["0.1", "0.25", "1"], ["0.25", "0.4", "1"], ["0.4", "0.55", "1"]]);
    return s;
  },
  async line(open) {
    const s = await open();
    assert.deepEqual(await s.bars(["0.1", "0.3", "0.3"], { kind: "brokenLine" }), tenths(0, [0, 1, 0, 2]));
    assert.deepEqual(await s.table("points"), [["0.05", "0"], ["0.15", "1"], ["0.25", "0"], ["0.35", "2"]]);
    return s;
  },
  // A list worked out from a formula holds decimals as well.
  async formula(open) {
    const s = await open();
    await s.stats.tab("lists");
    await s.stats.edit("list", 1);
    await s.stats.edit("formula", "Seq(x/10,x,0,7,1)");
    await s.stats.action("fill").click();
    for (let i = 0; i < 100 && !/^0, 0\.1, .*0\.7$/.test(await s.stats.field("batch").inputValue()); i++)
      await s.page.waitForTimeout(50);
    assert.equal(await s.stats.field("batch").inputValue(), "0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7");
    await s.stats.tab("chart");
    for (const [k, v] of Object.entries({ slot: 1, "graph-kind": "histogram", "graph-x": 1, start: "0", width: "0.1" }))
      await s.stats.edit(k, v);
    await s.stats.run();
    assert.deepEqual(await s.table("bins"), tenths(0, [1, 1, 1, 1, 1, 1, 1, 1]));
    return s;
  },
  // Lists, start and width come back with every digit after the page closes.
  async reload(open) {
    const s = await open();
    const values = ["0.29999999999999999999", "0.3", "0.6"], want = tenths(0, [0, 0, 1, 1, 0, 0, 1]);
    assert.deepEqual(await s.bars(values), want);
    await s.page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
    await s.load();
    await s.stats.tab("chart");
    assert.equal(await s.stats.field("width").inputValue(), "0.1");
    await s.stats.run();
    assert.deepEqual(await s.table("bins"), want);
    return s;
  },
  // A box plot of the same list next to the histogram stays as it was.
  async box(open) {
    const s = await open();
    await s.setup(["0.7", "0.8", "1.3", "7.6", "9.6", "22.8"], { width: "7.6" });
    for (const [k, v] of Object.entries({ slot: 2, "graph-kind": "box", "graph-x": 1, outliers: 1 })) await s.stats.edit(k, v);
    await s.stats.run();
    assert.deepEqual(await s.table("bins"), [["0", "7.6", "3"], ["7.6", "15.2", "2"], ["15.2", "22.8", "0"], ["22.8", "30.4", "1"]]);
    assert.deepEqual(await s.table("boxPlot"), [["0.7", "0.8", "4.45", "9.6", "22.8"]]);
    assert.deepEqual(await s.table("outliers"), []);
    return s;
  },
  async refused(open) {
    const s = await open();
    const rejects = async (options, text) => {
      await s.setup(["0.1", "0.3"], options);
      await assert.rejects(s.stats.run(), error => {
        assert.ok(error.message.includes(text), error.message);
        return true;
      });
    };
    const words = I18N_CATALOGS.en;
    await rejects({ width: "0" }, words["sci.invalid"]);
    await rejects({ width: "-0.1" }, words["sci.invalid"]);
    await rejects({ start: "0.30000000000000000001" }, words["sci.invalid"]);
    await rejects({ width: "1e-400" }, words["sci.spreadLimit"]);
    await rejects({ width: "x" }, words["error.invalidNumber"]);
    await rejects({ start: "-1e400" }, words["error.invalidNumber"]);
    assert.deepEqual(await s.bars(["0.1", "0.3"]), tenths(0, [0, 1, 0, 1]));
    return s;
  },
  async comma(open) {
    const s = await open({ lang: "de" });
    const rows = await s.bars(["0,1", "0,2", "0,3", "0,3", "0,6", "0,7"], { width: "0,1", separator: "; " });
    assert.deepEqual(rows, tenths(0, [0, 1, 1, 2, 0, 0, 1, 1]).map(row => row.map(x => x.replace(".", ","))));
    return s;
  },
  async phone(open) {
    const s = await open({ phone: true });
    assert.deepEqual(await s.bars(["0.1", "0.2", "0.3", "0.3", "0.6", "0.7"]), tenths(0, [0, 1, 1, 2, 0, 0, 1, 1]));
    return s;
  },
};

export async function verifyDecimalHistograms(browser, server, names = Object.keys(histogramCases)) {
  const failed = [];
  for (const name of names) {
    const opened = [];
    try {
      await histogramCases[name](async options => {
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
  assert.equal(failed.length, 0, "Decimal histograms failed: " + failed.join(", "));
  console.log("Decimal histograms OK. " + names.length + " cases.");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { chromium, firefox, webkit } = await import("playwright-core");
  const server = await startStaticServer();
  const name = process.env.PCT_BROWSER || "chromium";
  const browser = await { chromium, firefox, webkit }[name].launch(
    name === "chromium" ? { executablePath: process.env.PCT_CHROMIUM || findLocalBrowser() } : {});
  try {
    await verifyDecimalHistograms(browser, server, process.argv.slice(2).length ? process.argv.slice(2) : undefined);
  } finally {
    await browser.close();
    server.close();
  }
}
