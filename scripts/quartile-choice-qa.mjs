#!/usr/bin/env node
// Choose Standard or OnData in Statistics and read Q₁ and Q₃ as a person does.
// Every expected number was worked out by hand. The working is in
// crates/pcalc-api/tests/quartile_methods.rs.
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { statsDriver } from "./stats-workbench-qa.mjs";
import { startStaticServer } from "./serve-web.mjs";
import { findLocalBrowser } from "./browser-boot.mjs";
import { I18N_CATALOGS } from "../web/src/i18n-catalogs.js";

const saveKey = "pcalc:instrument:main";
const LANGUAGES = ["en", "ar", "de", "es", "fr", "it", "ja", "ko", "pt-BR", "ru", "tr", "zh-Hans"];

async function openStatistics(browser, server, { lang = "en", phone = false } = {}) {
  const page = await browser.newPage({
    viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 960 }, isMobile: phone && browser.browserType().name() !== "firefox", hasTouch: phone,
  });
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  const load = async () => {
    await page.goto(server.url + "/?view=scientific&lang=" + lang);
    await page.waitForSelector("html[data-engine-ready=true]");
  };
  const lcd = page.locator("#sciLcdViewport"), menu = page.locator("#sciLcdMenu");
  const press = async keys => {
    for (const id of keys.trim().split(/\s+/)) await page.locator('[data-key-id="' + id + '"]').click();
  };
  const tab = () => page.locator("#card-scientific").getAttribute("data-lcd-tab");
  const goTo = async name => {
    const order = ["lists", "models", "chart", "tests", "intervals", "parameters", "result"];
    for (let i = 0; i < 8; i++) {
      const now = await tab();
      if (now === name) return;
      await press(order.indexOf(now) > order.indexOf(name) ? "prev" : "next");
    }
    throw Error("No tab " + name);
  };
  const app = async name => {
    await press("home");
    await page.locator("#sciHomeGrid [data-app=" + name + "]").click();
  };
  const s = {
    page, lcd, menu, press, tab, goTo, app, load, stats: statsDriver(page),
    // Open the row of an earlier answer from the History list in Calculate.
    async reopenRow(text) {
      await app("calculate");
      await press("next");
      await lcd.locator("button").filter({ hasText: text }).first().click();
      await lcd.locator(".sci-saved-answer").waitFor();
      return lcd.innerText();
    },
    // Start a calculation and change the choice before its answer can arrive.
    async overtake(start, name) {
      await press("settings");
      await menu.locator("[data-setting=quartiles]").first().click();
      await menu.locator("button").filter({ hasText: name }).first().waitFor();
      await page.evaluate(([start, name]) => {
        const button = document.querySelector(start);
        if (button.form) button.form.requestSubmit(); else button.click();
        [...document.querySelectorAll("#sciLcdMenu button")].find(n => n.innerText.includes(name)).click();
      }, [start, name]);
      for (let i = 0; i < 3 && await menu.count(); i++) await press("back");
      await page.waitForFunction(name => document.querySelector("#sciLcdViewport")?.textContent.includes("): " + name), name);
    },
    // The choice as the large Settings panel shows it.
    async setting() {
      await press("settings");
      const row = page.locator("#sciWbSettings [data-setting=quartiles]");
      await row.waitFor();
      const text = await row.innerText();
      await press("back");
      return text;
    },
    async choose(name) {
      await press("settings");
      await menu.locator("[data-setting=quartiles]").first().click();
      await menu.locator("button").filter({ hasText: name }).first().click();
      for (let i = 0; i < 3 && await menu.count(); i++) await press("back");
    },
    async summary(values) {
      await goTo("parameters");
      await page.locator("#sci-stat-action").selectOption("summary");
      await page.locator("#sci-stat-values").fill(values.join(", "));
      await press("exe");
      await lcd.locator(".book-stats").waitFor();
      return s.reading();
    },
    // Q₁, Med, Q₃ and the method line on the calculator's result screen.
    reading: () => page.evaluate(() => {
      const root = document.querySelector("#sciLcdViewport");
      const read = name => Number([...root.querySelectorAll(".book-stats dt")]
        .find(n => n.textContent === name)?.nextElementSibling.textContent.replace("−", "-"));
      return [read("Q₁"), read("Med"), read("Q₃"), [...root.querySelectorAll("small")].find(n => n.textContent.includes("Q₁"))?.textContent];
    }),
    async box(values, { outliers = 0, frequency = null } = {}) {
      await s.stats.tab("lists");
      await s.stats.list(1, values);
      if (frequency) await s.stats.list(4, frequency);
      await s.stats.tab("chart");
      for (const [k, v] of Object.entries({ slot: 1, "graph-kind": "box", "graph-x": 1,
        "graph-freq": frequency ? 4 : 0, outliers })) await s.stats.edit(k, v);
      await s.stats.run();
      return s.drawn();
    },
    // The five numbers, the dots and the method line, on both screens.
    async drawn() {
      const read = host => page.evaluate(host => {
        const root = document.querySelector(host);
        const cells = key => [...root.querySelectorAll('[data-stat-table="' + key + '"] td')]
          .map(n => Number(n.textContent.replace("−", "-")));
        return [cells("boxPlot"), cells("outliers"), root.querySelector("[data-stat-note=quartiles]")?.textContent];
      }, host);
      const lcdSide = await read("#sciLcdViewport .stat-lcd");
      if (!phone) assert.deepEqual(await read("#sciWbSolverPane .stat-companion"), lcdSide, "both screens");
      return lcdSide;
    },
    // Open the app again, as after closing the window, and look at the last answer.
    async reopen() {
      await load();
      await app("stat");
      await goTo("result");
      await lcd.locator(".book-stats").waitFor();
    },
    saved: () => page.evaluate(key => {
      window.dispatchEvent(new Event("pagehide"));
      return JSON.parse(localStorage.getItem(key)).document;
    }, saveKey),
    async close() {
      assert.deepEqual(errors, []);
      if (!page.isClosed()) await page.close();
    },
  };
  await load();
  await app("stat");
  return s;
}

const Standard = "Quartiles (Q₁, Q₃): Standard", OnData = "Quartiles (Q₁, Q₃): OnData";

export const quartileCases = {
  async listChoice(open) {
    // Drive the List Editor and read both views. A settings refresh must not
    // turn an existing answer into a second, unsolicited History entry.
    for (const [lang, phone] of [["en", false], ["ar", true]]) {
      const s = await open({ lang, phone });
      const lcd = s.lcd.locator(".stat-lcd");
      const field = name => lcd.locator('[data-stat-field="' + name + '"]');
      const panels = phone ? [lcd] : [lcd, s.page.locator("#sciWbSolverPane")];
      const verify = async expected => {
        for (const root of panels) {
          for (const [key, value] of Object.entries(expected)) {
            const item = root.locator('.stat-summary [data-stat-result="' + key + '"]');
            await item.waitFor({ timeout: 7000 });
            const text = (await item.innerText()).replace(/^≈\s*/, "")
              .replace(/[٠-٩]/g, n => String(n.charCodeAt(0) - 1632)).replace(/[٫,]/, ".");
            assert.equal(Number(text), value, lang + " " + key + " = " + text);
          }
        }
      };
      const entries = () => s.page.evaluate(() => new Promise((resolve, reject) => {
        const db = indexedDB.open("portable-calculator-tool-v1");
        db.onerror = () => reject(db.error);
        db.onsuccess = () => {
          const tx = db.result.transaction("history_entries", "readonly");
          const rows = tx.objectStore("history_entries").getAll();
          tx.oncomplete = () => { db.result.close(); resolve(rows.result); };
          tx.onerror = () => { db.result.close(); reject(tx.error); };
        };
      }));
      await s.press("1 exe 2 exe 3 exe 4 exe right 2 exe 4 exe 6 exe 8 exe right 0 exe 1 exe 1 exe 2 exe");
      await s.press("next 1 exe");
      await verify({ q1:1.5, median:2.5, q3:3.5 });
      const first = await entries();
      assert.equal(first.length, 1);
      await s.choose("OnData");
      await verify({ q1:1, median:2.5, q3:3 });
      assert.deepEqual(await entries(), first);
      await s.press("prev");
      assert.equal(await field("summaryQuartiles").inputValue(), "onData");
      await field("summaryKind").selectOption("paired");
      await field("pairedFreq").selectOption("3");
      await field("summaryQuartiles").selectOption("standard");
      if (!phone) assert.match(await s.setting(), /Standard/);
      await s.press("next");
      // Positive frequencies expand X to 2,3,4,4 and Y to 4,6,8,8.
      await verify({ n:4, q1:2.5, q3:4, "y.q1":5, "y.q3":8 });
      const paired = await entries();
      assert.equal(paired.length, 2);
      await s.choose("OnData");
      await verify({ n:4, q1:2, q3:4, "y.q1":4, "y.q3":8, mean:3.25 });
      assert.deepEqual(await entries(), paired);
      assert.equal((await s.saved()).options.quartiles, "onData");
      await s.close();
    }
  },
  async summary(open) {
    const s = await open();
    assert.match(await s.setting(), /Quartiles \(Q₁, Q₃\)[\s\S]*Standard/);
    assert.deepEqual(await s.summary([2, 4, 4, 6]), [3, 4, 5, Standard]);
    await s.choose("OnData");
    assert.match(await s.setting(), /OnData/);
    assert.deepEqual(await s.summary([13, 2, 8, 5, 17, 3, 11, 6, 10]), [5, 8, 11, OnData]);
    await s.choose("Standard");
    assert.deepEqual(await s.summary([13, 2, 8, 5, 17, 3, 11, 6, 10]), [4, 8, 12, Standard]);
    return s;
  },
  // The answer on screen changes with the choice, and nobody is moved to another tab.
  async live(open) {
    const s = await open();
    await s.summary([2, 4, 4, 6]);
    await s.choose("OnData");
    await s.page.waitForFunction(() => document.querySelector("#sciLcdViewport")?.textContent.includes("OnData"));
    assert.equal(await s.tab(), "result");
    assert.deepEqual(await s.reading(), [2, 4, 4, OnData]);
    await s.goTo("parameters");
    await s.choose("Standard");
    await s.page.waitForTimeout(300);
    assert.equal(await s.tab(), "parameters");
    await s.goTo("result");
    assert.deepEqual(await s.reading(), [3, 4, 5, Standard]);
    return s;
  },
  async box(open) {
    const s = await open();
    assert.deepEqual(await s.box([1, 2, 3, 4, 10], { outliers: 1 }), [[1, 1.5, 3, 7, 10], [], Standard]);
    await s.choose("OnData");
    await s.page.waitForFunction(() =>
      document.querySelector("#sciLcdViewport [data-stat-note=quartiles]")?.textContent.includes("OnData"));
    assert.deepEqual(await s.drawn(), [[1, 2, 3, 4, 4], [10], OnData]);
    // The method can be read without opening the table of numbers.
    assert.equal(await s.lcd.locator("[data-stat-note=quartiles]").isVisible(), true);
    return s;
  },
  async frequency(open) {
    const s = await open();
    const table = [[1, 2, 3, 4], { frequency: [3, 1, 2, 2] }];
    assert.deepEqual(await s.box(...table), [[1, 1, 2.5, 3.5, 4], [], Standard]);
    await s.choose("OnData");
    assert.deepEqual(await s.box(...table), [[1, 1, 2.5, 3, 4], [], OnData]);
    return s;
  },
  // The results page and the box plot give the same quartiles in both methods.
  async agree(open) {
    const s = await open();
    const sets = [[2, 4, 4, 6], [1, 2, 4, 5, 7, 8, 10, 13], [5, 3, 9, 5, 3, 8, 5, 3, 9]];
    for (const method of ["Standard", "OnData"]) {
      await s.choose(method);
      for (const values of sets) {
        const [q1, median, q3] = await s.summary(values);
        const [[, boxQ1, boxMedian, boxQ3]] = await s.box(values);
        assert.deepEqual([boxQ1, boxMedian, boxQ3], [q1, median, q3], method + " " + values);
      }
    }
    return s;
  },
  async paired(open) {
    const s = await open();
    await s.choose("OnData");
    await s.goTo("parameters");
    await s.page.locator("#sci-stat-action").selectOption("paired");
    await s.page.locator("#sci-stat-xs").fill("2, 4, 4, 6");
    await s.page.locator("#sci-stat-ys").fill("1, 2, 3, 10");
    await s.press("exe");
    await s.lcd.locator(".book-results").first().waitFor();
    const text = await s.lcd.innerText();
    const lines = ["x · Q₁ = 2", "x · Q₃ = 4", "y · Q₁ = 1", "y · Q₃ = 3", OnData];
    for (const line of lines) assert.ok(text.includes(line), line);
    // The saved row brings the method back too.
    await s.choose("Standard");
    await s.summary([1, 3, 5, 7]);
    const saved = await s.reopenRow("Paired statistics");
    for (const line of lines) assert.ok(saved.includes(line), saved);
    assert.match(await s.setting(), /OnData/);
    return s;
  },
  async reload(open) {
    const s = await open();
    await s.choose("OnData");
    await s.summary([2, 4, 4, 6]);
    assert.equal((await s.saved()).options.quartiles, "onData");
    await s.reopen();
    assert.deepEqual(await s.reading(), [2, 4, 4, OnData]);
    assert.match(await s.setting(), /OnData/);
    // A session from before this choice, or with a damaged one, opens with Standard.
    for (const old of [undefined, "neither"]) {
      await s.page.addInitScript(([key, value]) => {
        const kept = JSON.parse(localStorage.getItem(key));
        if (value === undefined) delete kept.document.options.quartiles;
        else kept.document.options.quartiles = value;
        localStorage.setItem(key, JSON.stringify(kept));
      }, [saveKey, old]);
      await s.reopen();
      assert.deepEqual(await s.reading(), [3, 4, 5, Standard]);
    }
    return s;
  },
  // A History row keeps its numbers and its method, also after the choice changed.
  async history(open) {
    const s = await open();
    await s.choose("OnData");
    await s.summary([2, 4, 4, 6]);
    await s.choose("Standard");
    await s.summary([1, 3, 5, 7]);
    // This box plot must follow the method that the row brings back.
    assert.deepEqual(await s.box([1, 2, 3, 4, 10]), [[1, 1.5, 3, 7, 10], [], Standard]);
    const text = await s.reopenRow("2, 4, 4, 6");
    for (const part of ["Q₁=2", "Q₃=4", OnData]) assert.ok(text.includes(part), text);
    assert.match(await s.setting(), /OnData/);
    await s.stats.tab("chart");
    await s.lcd.locator("[data-stat-note=quartiles]").waitFor();
    assert.deepEqual(await s.drawn(), [[1, 2, 3, 4, 10], [], OnData]);
    await s.goTo("parameters");
    await s.press("exe");
    await s.lcd.locator(".book-stats").waitFor();
    assert.deepEqual(await s.reading(), [2, 4, 4, OnData]);
    return s;
  },
  // A row from before the choice existed says that its numbers are Standard.
  async old(open) {
    const s = await open();
    await s.summary([2, 4, 4, 6]);
    assert.equal(await s.page.evaluate(() => new Promise((done, fail) => {
      window.dispatchEvent(new Event("pagehide"));
      const open = indexedDB.open("portable-calculator-tool-v1");
      open.onerror = () => fail(open.error);
      open.onsuccess = () => {
        const change = open.result.transaction("history_entries", "readwrite");
        const rows = change.objectStore("history_entries");
        let changed = 0;
        rows.openCursor().onsuccess = event => {
          const at = event.target.result;
          if (!at) return;
          const row = at.value;
          if (row.inputs?.quartiles) {
            delete row.inputs.quartiles;
            const cut = text => text.replace(" · Quartiles (Q₁, Q₃): Standard", "");
            const texts = value => typeof value === "string" ? cut(value) : Array.isArray(value) ? value.map(texts)
              : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, texts(v)])) : value;
            at.update(texts(row));
            changed++;
          }
          at.continue();
        };
        change.oncomplete = () => { open.result.close(); done(changed); };
        change.onerror = () => fail(change.error);
      };
    })), 1);
    await s.load();
    await s.app("stat");
    await s.choose("OnData");
    const text = await s.reopenRow("2, 4, 4, 6");
    assert.ok(text.includes("Q₁=3") && text.includes("Q₃=5"), text);
    assert.equal(text.split(Standard).length, 2, text);
    assert.match(await s.setting(), /Standard/);
    return s;
  },
  // The last choice wins, also when it is made before the answer has arrived.
  async overtaken(open) {
    const s = await open();
    await s.summary([2, 4, 4, 6]);
    await s.goTo("parameters");
    await s.page.locator("#sci-stat-values").fill("13, 2, 8, 5, 17, 3, 11, 6, 10");
    await s.overtake("#sci-stat-values", "OnData");
    assert.deepEqual(await s.reading(), [5, 8, 11, OnData]);
    await s.box([1, 2, 3, 4, 10]);
    await s.overtake('#sciWbSolverPane [data-stat-action="run"]', "Standard");
    assert.deepEqual(await s.drawn(), [[1, 1.5, 3, 7, 10], [], Standard]);
    await s.app("calculate");
    await s.press("next");
    const row = text => s.lcd.locator("button").filter({ hasText: text });
    assert.equal(await row("13, 2, 8, 5").count(), 1, "one History row");
    // EXE again on an unchanged list, and then the choice.
    await s.app("stat");
    await s.summary([2, 4, 4, 6]);
    await s.goTo("parameters");
    await s.overtake("#sci-stat-values", "OnData");
    assert.equal(await s.tab(), "result");
    assert.deepEqual(await s.reading(), [2, 4, 4, OnData]);
    await s.app("calculate");
    await s.press("next");
    assert.equal(await row("2, 4, 4, 6").filter({ hasText: "OnData" }).count(), 1, "the second EXE has its own row");
    // The answer is on screen, but its History row is still being written.
    await s.app("stat");
    await s.goTo("parameters");
    await s.press("settings");
    await s.menu.locator("[data-setting=quartiles]").first().click();
    await s.menu.locator("button").filter({ hasText: "Standard" }).first().waitFor();
    await s.page.evaluate(() => {
      const screen = document.querySelector("#sciLcdViewport"), choice = name =>
        [...document.querySelectorAll("#sciLcdMenu button")].find(n => n.innerText.includes(name));
      const standard = choice("Standard");
      window.quartilesSeen = false;
      const seen = new MutationObserver(() => {
        if (!screen.querySelector(".book-stats")) return;
        seen.disconnect();
        window.quartilesSeen = true;
        standard.click();
      });
      seen.observe(screen, { childList: true, subtree: true });
      document.querySelector("#sci-stat-values").form.requestSubmit();
    });
    await s.page.waitForFunction(() => window.quartilesSeen);
    for (let i = 0; i < 3 && await s.menu.count(); i++) await s.press("back");
    await s.page.waitForFunction(() => document.querySelector("#sciLcdViewport")?.textContent.includes("): Standard"));
    assert.deepEqual(await s.reading(), [3, 4, 5, Standard]);
    return s;
  },
  // Nothing else in Settings moves, and other apps don't show the choice.
  async place(open) {
    const s = await open();
    const names = () => s.menu.locator("[data-setting]").evaluateAll(all => [...new Set(all.map(n => n.dataset.setting))]);
    await s.press("settings");
    const here = await names();
    await s.press("back");
    assert.equal(here.at(-1), "quartiles");
    for (const app of ["calculate", "distribution", "equation"]) {
      await s.app(app);
      await s.press("settings");
      assert.deepEqual(await names(), here.slice(0, -1), app);
      await s.press("back");
    }
    return s;
  },
  async phone(open) {
    const s = await open({ phone: true });
    await s.choose("OnData");
    assert.deepEqual(await s.summary([2, 4, 4, 6]), [2, 4, 4, OnData]);
    return s;
  },
  async languages(open) {
    let last;
    for (const lang of LANGUAGES) {
      const s = await open({ lang });
      await s.press("settings");
      const row = s.menu.locator("[data-setting=quartiles]").first();
      assert.match(await row.innerText(), /Q₁.*Q₃/, lang);
      await row.click();
      const seen = await s.page.evaluate(() => ["#sciLcdMenu button", "#sciWbSettings button"].map(place =>
        [...document.querySelectorAll(place)].map(n => [n.innerText, n.scrollWidth <= n.clientWidth + 1])));
      const words = I18N_CATALOGS[lang];
      for (const [i, name] of ["Standard", "OnData"].entries()) {
        const [small, large] = seen.map(rows => rows[i]);
        assert.ok(small[0].includes(name) && small[1], lang + " " + small);
        const hint = words[["lab.quartileHalves", "lab.quartileValues"][i]];
        assert.ok(large[0].includes(name) && large[0].includes(hint) && large[1], lang + " " + large);
      }
      await s.press("back back");
      await s.goTo("parameters");
      // A fresh profile now opens an empty List 1. Use explicit data and
      // semicolons so decimal-comma locales see the same four observations.
      await s.page.locator("#sci-stat-values").fill("2; 4; 4; 6");
      await s.press("exe");
      await s.lcd.locator(".book-stats").waitFor();
      assert.equal((await s.reading())[3], words["lab.quartiles"] + ": Standard", lang);
      const [line, screen] = await s.page.evaluate(() => {
        const n = [...document.querySelectorAll("#sciLcdViewport small")].find(n => n.textContent.includes("Q₁"));
        return [n, document.querySelector("#sciLcdViewport")].map(n => { const r = n.getBoundingClientRect(); return [r.left, r.right]; });
      });
      assert.ok(line[0] >= screen[0] && line[1] <= screen[1] + 1, lang + " " + line + " in " + screen);
      await s.close();
      last = s;
    }
    return last;
  },
};

export async function verifyQuartileChoice(browser, server, names = Object.keys(quartileCases)) {
  const failed = [];
  for (const name of names) {
    const opened = [];
    try {
      await quartileCases[name](async options => {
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
  assert.equal(failed.length, 0, "Quartile choice failed: " + failed.join(", "));
  console.log("Quartile choice OK. " + names.length + " cases.");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { chromium, firefox, webkit } = await import("playwright-core");
  const server = await startStaticServer();
  const name = process.env.PCT_BROWSER || "chromium";
  const browser = await { chromium, firefox, webkit }[name].launch(
    name === "chromium" ? { executablePath: process.env.PCT_CHROMIUM || findLocalBrowser() } : {});
  try {
    await verifyQuartileChoice(browser, server, process.argv.slice(2).length ? process.argv.slice(2) : undefined);
  } finally {
    await browser.close();
    server.close();
  }
}
