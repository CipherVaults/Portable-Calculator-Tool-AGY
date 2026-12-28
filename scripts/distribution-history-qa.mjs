import assert from "node:assert/strict";
import { I18N_CATALOGS } from "../web/src/i18n-catalogs.js";
import { boundedResultNote, scaledResultNote } from "../web/src/tools/scientific-errors.js";
import { statsDriver } from "./stats-workbench-qa.mjs";

// A tiny probability reads as a large one once its exponent is cut off. Follow
// long lists from the display to every place that shows or carries the saved row.
const upper = tail => [0, ...tail, ...Array(16).fill(38), 40];
const lists = {
  ordinary: [38],
  exact511: upper([1, 1, 2]),
  exact512: upper([1, 2, 2]),
  long513: upper([2, 2, 2]),
  bound: [0, 215, ...Array(20).fill(38), 40],
  // Every query of a full list.
  longest: [0, ...Array(997).fill(38), 40],
};

export async function ready(page) {
  await page.locator('html[data-engine-ready="true"]').waitFor({ state: "attached" });
}

// Watch the text that Copy and the export buttons hand over. Nothing leaves the page.
export function watchOutput() {
  window.copied = [];
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
    writeText: async text => { window.copied.push(text); },
  } });
  window.savedFiles = [];
  const create = URL.createObjectURL;
  URL.createObjectURL = blob => {
    blob.text().then(text => window.savedFiles.push(text));
    return create.call(URL, blob);
  };
  HTMLAnchorElement.prototype.click = function () {
    if (!this.hasAttribute("download")) HTMLElement.prototype.click.call(this);
  };
}

export async function exportFile(page, id) {
  await page.evaluate(id => { window.savedFiles.length = 0; document.getElementById(id).click(); }, id);
  await page.waitForFunction(() => window.savedFiles.length === 1);
  return page.evaluate(() => window.savedFiles[0]);
}

export const importFile = (page, text) => page.evaluate(text => {
  const data = new DataTransfer();
  data.items.add(new File([text], "history.json", { type: "application/json" }));
  const input = document.getElementById("importFileInput");
  input.files = data.files;
  input.dispatchEvent(new Event("change", { bubbles: true }));
}, text);

// Read a result column without a spreadsheet's own number handling.
function csvResults(text) {
  const rows = [];
  for (const [, quoted, plain, end] of text.replace(/^\uFEFF/, "").matchAll(/(?:"((?:[^"]|"")*)"|([^,\r\n]*))(,|\r\n)/g)) {
    if (!rows.length || rows.at(-1).done) rows.push({ cells: [] });
    rows.at(-1).cells.push(quoted === undefined ? plain : quoted.replaceAll('""', '"'));
    rows.at(-1).done = end !== ",";
  }
  const column = rows[0].cells.indexOf("result");
  return rows.slice(1).map(row => row.cells[column]);
}

async function checkRow(page, full, tag, notices = []) {
  const row = page.locator("#historyList .history-item").first();
  const shown = await row.locator(".history-result").evaluate(node => node.textContent);
  const cut = full.length > 512;
  const text = shown.replace(/^≈ /, "");
  assert.equal(text, cut ? full.slice(0, 512) + "…" : full, tag + " card");
  await page.evaluate(() => { window.copied.length = 0; document.querySelector("#historyList .copy-btn").click(); });
  await page.waitForFunction(() => window.copied.length === 1);
  const [copy, ...notes] = (await page.evaluate(() => window.copied[0])).split("\n");
  assert.equal(copy, full, tag + " copy");
  for (const notice of notices) assert.equal(notes.filter(line => line === notice).length, 1, tag + " copied notice");
  assert(csvResults(await exportFile(page, "exportCsvBtn")).includes(full), tag + " CSV");
  await page.evaluate(() => document.querySelector("#historyList .hcard-replay-btn").click());
  const saved = page.locator(".lcd-content .sci-saved-answer");
  await saved.waitFor();
  const lines = await saved.locator("p").evaluateAll(nodes => nodes.map(node => node.textContent));
  assert.equal(lines[0], full, tag + " original");
  for (const notice of notices) assert.equal(lines.filter(line => line === notice).length, 1, tag + " original notice");
  assert(await saved.evaluate(node => node.scrollWidth - node.clientWidth <= 1), tag + " fits the display");
}

export async function verifyDistributionHistory(browser, server) {
  for (const [lang, width, theme, names] of [
    ["en", 1366, "terminal", Object.keys(lists)],
    ["ar", 390, "daylight", ["ordinary", "long513", "bound"]],
    ["ja", 820, "retro", ["long513", "bound"]],
  ]) {
    const touch = width < 960;
    const errors = [];
    const open = async () => {
      const page = await browser.newPage({ viewport: { width, height: 844 }, hasTouch: touch, isMobile: touch });
      page.on("pageerror", error => errors.push(error.message));
      await page.goto(server.url + "/?view=scientific&lang=" + lang + "&theme=" + theme + "&scale=100");
      await ready(page);
      await page.evaluate(watchOutput);
      return page;
    };
    const page = await open();
    const full = new Map();
    let backup;
    try {
      const press = id => page.evaluate(id => document.querySelector('[data-key-id="' + id + '"]').click(), id);
      for (const name of names) {
        const tag = lang + " " + width + " " + name;
        await press("home");
        await page.evaluate(() => document.querySelector("#sciHomeGrid [data-app=distribution]").click());
        // A second visit opens the last answer. Go back to its fields.
        await page.waitForFunction(() => document.querySelector("#sci-distribution-query, .distribution-answer, .sci-saved-answer"));
        if (!await page.locator("#sci-distribution-query").count()) await press("prev");
        await page.locator("#sci-distribution-query").selectOption("survival");
        await page.locator("#sci-distribution-x").fill(lists[name].join(lang === "ar" ? "؛" : ";"));
        const before = await page.locator("#historyList .history-item").count();
        await press("exe");
        await page.locator(".distribution-answer").waitFor();
        await page.waitForFunction(n => document.querySelectorAll("#historyList .history-item").length > n, before);
        const trace = JSON.parse(await exportFile(page, "exportJsonBtn")).parts.history.entries
          .sort((a, b) => b.timestampMs - a.timestampMs)[0].ref.traceLines;
        const answer = trace[1];
        full.set(name, answer);
        const values = lists[name].length === 1 ? [answer] : answer.slice(1, -1).split("; ");
        assert.equal(values.length, lists[name].length, tag + " every value");
        if (name !== "ordinary") assert(answer.endsWith("; 3.655893540915 × 10^-350]"), tag + " last exponent " + answer.slice(-30));
        if (name === "bound") assert(values[1].startsWith("<"), tag + " strict bound");
        const length = /\d+$/.exec(name);
        if (length && lang === "en") assert.equal(answer.length, Number(length[0]), tag);
        await checkRow(page, answer, tag);
      }
      backup = await exportFile(page, "exportJsonBtn");
      assert.deepEqual(errors, []);
    } finally { await page.close(); }

    // The backup has the same rows as one from an earlier version. Open it in a new profile.
    const next = await open();
    try {
      await importFile(next, backup);
      await next.waitForFunction(n => document.querySelectorAll("#historyList .history-item").length === n, names.length);
      await checkRow(next, full.get(names.at(-1)), lang + " " + width + " imported " + names.at(-1));
      // Import can reorder JSON object keys. Match by ID, then compare
      // every nested value, including the order and length of each array.
      const entries = text => JSON.parse(text).parts.history.entries
        .sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
      assert.deepEqual(entries(await exportFile(next, "exportJsonBtn")), entries(backup), lang + " rows unchanged");
      assert.deepEqual(csvResults(await exportFile(next, "exportCsvBtn")).sort(), [...full.values()].sort());
      // A row that carries the working of another calculation keeps its own short text.
      const changed = JSON.parse(backup);
      const row = changed.parts.history.entries.find(entry => entry.result.length === 512);
      if (row) {
        const other = structuredClone(row);
        other.id = "qa-other-working";
        other.timestampMs = Date.now() + 1000;
        other.ref.traceLines[1] = "[9; " + other.ref.traceLines[1].slice(1);
        changed.parts.history.entries = [other];
        await importFile(next, JSON.stringify(changed));
        await next.locator('[data-entry-id="qa-other-working"]').waitFor({ state: "attached" });
        await checkRow(next, row.result, lang + " " + width + " other working");
      }
      assert.deepEqual(errors, []);
    } finally { await next.close(); }
  }
}

// The live answer explains a separate exponent and a strict bound. The saved row has to say so too.
export async function verifyProbabilityNotes(browser, server) {
  for (const [lang, width] of [["en", 1366], ["ar", 390], ["ja", 820]]) {
    const touch = width < 960;
    const errors = [];
    const open = async () => {
      const page = await browser.newPage({ viewport: { width, height: 844 }, hasTouch: touch, isMobile: touch });
      page.on("pageerror", error => errors.push(error.message));
      await page.goto(server.url + "/?view=scientific&lang=" + lang + "&scale=100");
      await ready(page);
      await page.evaluate(watchOutput);
      return page;
    };
    const notes = { scaled: I18N_CATALOGS[lang]["sci.distScaled"], bound: I18N_CATALOGS[lang]["sci.distBound"] };
    const times = (text, note) => text.split(note).length - 1;
    async function check(page, index, tag, want) {
      const card = await page.evaluate(i => document.querySelectorAll("#historyList .history-item")[i].querySelector(".history-card-body").innerText, index);
      const sign = await page.evaluate(i => document.querySelectorAll("#historyList .history-item")[i].querySelector(".history-result").textContent, index);
      await page.evaluate(i => { window.copied.length = 0; document.querySelectorAll("#historyList .copy-btn")[i].click(); }, index);
      await page.waitForFunction(() => window.copied.length === 1);
      const copy = await page.evaluate(() => window.copied[0]);
      await page.evaluate(i => document.querySelectorAll("#historyList .history-item")[i].querySelector(".hcard-replay-btn").click(), index);
      await page.waitForFunction(() => document.querySelector(".lcd-content :is(.sci-saved-answer, .stat-result)"));
      const original = await page.evaluate(() => document.querySelector(".lcd-content").textContent);
      for (const [where, text] of Object.entries({ card, copy, original }))
        for (const [name, note] of Object.entries(notes))
          assert.equal(times(text, note), want === name ? 1 : 0, tag + " " + where + " " + name + "\n" + text);
      if (want === "bound") {
        assert.match(copy, /<\s*1 × 10\^-9999/, tag + " bound");
        assert(!sign.startsWith("≈"), tag + " strict bound " + sign);
      }
    }
    const page = await open();
    const kinds = ["", "scaled", "scaled", "bound"], saved = [];
    let backup;
    try {
      const press = id => page.evaluate(id => document.querySelector('[data-key-id="' + id + '"]').click(), id);
      const count = n => page.waitForFunction(n => document.querySelectorAll("#historyList .history-item").length === n, n);
      for (const [i, x] of ["1", "38", "40", "215"].entries()) {
        await press("home");
        await page.evaluate(() => document.querySelector("#sciHomeGrid [data-app=distribution]").click());
        await page.waitForFunction(() => document.querySelector("#sci-distribution-query, .distribution-answer, .sci-saved-answer"));
        if (!await page.locator("#sci-distribution-query").count()) await press("prev");
        await page.locator("#sci-distribution-query").selectOption("survival");
        await page.locator("#sci-distribution-x").fill(x);
        await press("exe");
        await count(saved.push(kinds[i]));
        await check(page, 0, lang + " distribution " + x, kinds[i]);
      }
      await press("home");
      await page.evaluate(() => document.querySelector("#sciHomeGrid [data-app=stat]").click());
      const stats = statsDriver(page, touch);
      await stats.tab("tests");
      for (const [k, v] of Object.entries({ test: "z1", alternative: "greater", source: "summary", n: 100, sigma: 10, nullMean: 100 }))
        await stats.edit(k, v);
      for (const [i, mean] of [101, 138, 140, 315].entries()) {
        await stats.tab("tests");
        await stats.edit("mean", mean);
        await stats.run();
        await count(saved.push(kinds[i]));
        await check(page, 0, lang + " statistics " + mean, kinds[i]);
      }
      // Only the rows. The other parts would also bring the first window's language.
      const bundle = JSON.parse(await exportFile(page, "exportJsonBtn"));
      backup = JSON.stringify({ ...bundle, parts: { history: bundle.parts.history } });
    } finally { await page.close(); }
    const next = await open();
    try {
      await importFile(next, backup);
      await next.waitForFunction(n => document.querySelectorAll("#historyList .history-item").length === n, saved.length);
      for (const [i, want] of saved.reverse().entries()) await check(next, i, lang + " imported " + i, want);
      const csv = await exportFile(next, "exportCsvBtn");
      assert.equal(times(csv, scaledResultNote) >= 4 && times(csv, boundedResultNote) >= 2, true, lang + " CSV");
      assert.deepEqual(errors, []);
    } finally { await next.close(); }
  }
}
