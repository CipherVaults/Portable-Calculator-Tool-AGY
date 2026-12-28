import assert from "node:assert/strict";
import { ready, watchOutput, exportFile, importFile } from "./distribution-history-qa.mjs";

// Pressing EXE again on the same request keeps one row. Two different requests
// keep two rows, also when their short texts or complete answers look alike.
const ones = (count, ...rest) => [...Array(count).fill(1), ...rest];
const cases = [
  ["the last value differs after the preview", { x: ones(25, 2) }, { x: ones(25, 3) }, 2],
  ["only the last exponent differs", { x: ones(25, 38) }, { x: ones(25, 40) }, 2],
  ["another mean with the same answer", { x: [1, 1] }, { x: [2, 2], mean: "1" }, 2],
  ["another question with the same answer", { x: [0, 0] }, { x: [0, 0], query: "cdf" }, 2],
  ["an unchanged list", { x: [1, 1] }, { x: [1, 1] }, 1],
  ["an unchanged long list", { x: ones(25, 38) }, { x: ones(25, 38) }, 1],
  ["another first value", { x: ones(25, 38) }, { x: [3, ...ones(24, 38)] }, 2],
  ["an unchanged single value", { x: [1] }, { x: [1] }, 1],
  ["another single value", { x: [1] }, { x: [2] }, 2],
];

export async function verifyHistoryRepeats(browser, server) {
  for (const [lang, width, theme, names] of [
    ["en", 1366, "terminal", cases],
    ["ar", 390, "daylight", cases.slice(0, 5)],
  ]) {
    const touch = width < 960;
    const url = server.url + "/?view=scientific&lang=" + lang + "&theme=" + theme + "&scale=100";
    const errors = [];
    const open = async () => {
      const page = await browser.newPage({ viewport: { width, height: 844 }, hasTouch: touch, isMobile: touch });
      page.on("pageerror", error => errors.push(error.message));
      await page.goto(url);
      await ready(page);
      await page.evaluate(watchOutput);
      return page;
    };
    const rows = page => page.locator("#historyList .history-item").count();
    const count = (page, n, tag) => page.waitForFunction(n =>
      document.querySelectorAll("#historyList .history-item").length === n, n, { timeout: 8000 })
      .catch(async () => assert.equal(await rows(page), n, tag));
    const page = await open();
    const press = id => page.evaluate(id => document.querySelector('[data-key-id="' + id + '"]').click(), id);
    const entries = text => JSON.parse(text).parts.history.entries.sort((a, b) => b.timestampMs - a.timestampMs);
    const openApp = async app => {
      await press("home");
      await page.evaluate(app => document.querySelector("#sciHomeGrid [data-app=" + app + "]").click(), app);
      await page.waitForFunction(() => document.querySelector(".lcd-content :is(select, input, .distribution-answer, .sci-saved-answer, .book-results, strong, span)"));
      const field = page.locator("#sci-" + app + "-action");
      if (!await field.count() || !await field.isVisible()) await press("prev");
      await field.waitFor();
    };
    const saved = () => page.waitForFunction(() => document.querySelector("#sessionPersistBanner")?.dataset.state === "saved");
    async function ask({ x, mean = "0", query = "survival" }) {
      await openApp("distribution");
      await page.locator("#sci-distribution-query").selectOption(query);
      await page.locator("#sci-distribution-mean").fill(mean);
      await page.locator("#sci-distribution-x").fill(x.join(lang === "ar" ? "؛" : ";"));
      await press("exe");
      await page.locator(".distribution-answer").waitFor();
      await saved();
    }
    // Every multiple of this system has the answer x = 1, y = 2 and the title A x = b.
    async function solve(scale) {
      await openApp("equation");
      await page.locator("#sci-equation-action").selectOption("linear");
      for (const [name, value] of Object.entries({ A00: 1, A01: 0, A10: 0, A11: 1, b00: 1, b10: 2 }))
        await page.locator("#sci-equation-" + name).fill(String(scale * value));
      await press("exe");
      await saved();
    }
    let total = 0, backup;
    try {
      for (const [why, first, second, added] of names) {
        const tag = lang + " " + why;
        await ask(first);
        await count(page, total += 1, tag + ", first");
        await ask(second);
        if (added === 2) await count(page, total += 1, tag + ", second");
        // A different last row shows that a dropped repeat was not just late.
        await ask({ x: [3 + total] });
        await count(page, total += 1, tag + ", next");
        const [, last] = entries(await exportFile(page, "exportJsonBtn"));
        assert.equal(last.inputs.fields.x, (added === 2 ? second : first).x.join(lang === "ar" ? "؛" : ";"), tag);
        assert.equal(last.inputs.fields.query, second.query ?? "survival", tag);
        assert.equal(last.ref.traceLines.length, 2, tag);
        assert(last.ref.traceLines[1].startsWith(last.result) && last.result.length <= 512, tag);
      }
      await solve(1);
      await count(page, total += 1, lang + " system");
      await solve(2);
      await count(page, total += 1, lang + " doubled system");
      await solve(2);
      await ask({ x: [3 + total] });
      await count(page, total += 1, lang + " repeated system");
      const systems = entries(await exportFile(page, "exportJsonBtn")).filter(entry => entry.inputs.workbench === "equation");
      assert.deepEqual(systems.map(entry => entry.inputs.fields.A00), ["2", "1"], lang + " saved systems");
      assert.equal(systems[0].result, systems[1].result, lang + " same answer");
      backup = await exportFile(page, "exportJsonBtn");
      // The saved rows are still there after a reload.
      await page.goto(url);
      await ready(page);
      await page.evaluate(watchOutput);
      await count(page, total, lang + " reload");
      const kept = text => entries(text).map(entry => JSON.stringify(entry)).sort();
      assert.deepEqual(kept(await exportFile(page, "exportJsonBtn")), kept(backup), lang + " reload");
      // Undo brings back one row, then all of them.
      await page.evaluate(() => document.querySelectorAll("#historyList .hcard-del-btn")[1].click());
      await count(page, total - 1, lang + " delete");
      await page.evaluate(() => document.getElementById("undoToastBtn").click());
      await count(page, total, lang + " undo");
      await page.evaluate(() => { document.getElementById("clearHistoryBtn").click(); document.getElementById("confirmClearHistoryBtn").click(); });
      await count(page, 0, lang + " clear");
      await page.evaluate(() => document.getElementById("undoToastBtn").click());
      await count(page, total, lang + " undo clear");
      assert.deepEqual(kept(await exportFile(page, "exportJsonBtn")), kept(backup), lang + " undo");
    } finally { await page.close(); }
    const next = await open();
    try {
      await importFile(next, backup);
      await count(next, total, lang + " import");
      assert.deepEqual(entries(await exportFile(next, "exportJsonBtn")).map(entry => entry.id), entries(backup).map(entry => entry.id));
      assert.deepEqual(errors, []);
    } finally { await next.close(); }
  }
}

// Each tool that writes History: first request, another with the same text and answer, then that one again.
// A tool whose saved text holds every input can only have the repeat.
export async function verifyRepeatsInEveryTool(browser, server) {
  const page = await browser.newPage({ viewport: { width: 1366, height: 844 } });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  const press = id => page.evaluate(id => document.querySelector('[data-key-id="' + id + '"]').click(), id);
  const click = selector => page.evaluate(selector => document.querySelector(selector).click(), selector);
  const set = (selector, value) => page.evaluate(([selector, value]) => {
    const input = document.querySelector(selector);
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }, [selector, value]);
  const pause = ms => new Promise(done => setTimeout(done, ms));
  const rows = async () => {
    await pause(700);
    return JSON.parse(await exportFile(page, "exportJsonBtn")).parts.history.entries.sort((a, b) => b.timestampMs - a.timestampMs);
  };
  const scientific = (app, prefix, first = {}) => async fields => {
    await press("home");
    await click("#sciHomeGrid [data-app=" + app + "]");
    await pause(300);
    if (!await page.evaluate(() => document.querySelector(".lcd-content :is(input, select)")?.getClientRects().length)) await press("prev");
    await pause(200);
    for (const [name, value] of Object.entries({ ...first, ...fields })) {
      if (name === "action") { await set("#sci-" + app + "-action", value); await pause(200); continue; }
      await set(prefix === "field" ? '.lcd-content [data-field="' + name + '"]' : "#sci-" + app + "-" + name, value);
    }
    await press("exe");
  };
  const business = async change => {
    await change?.();
    await set("#bizStart", "2026-03-02");
    await set("#bizEnd", "2026-03-16");
    await pause(200);
    await click("#calcBizBtn");
  };
  const holiday = async day => {
    // The other holiday goes, so the count stays the same.
    await page.evaluate(() => document.querySelectorAll("#customHolidayList button").forEach(button => button.click()));
    await set("#customHolidayName", "Day");
    await set("#customHolidayDate", day);
    await click("#addCustomHolidayBtn");
    await pause(200);
  };
  const view = async name => {
    await page.goto(server.url + "/?view=" + name + "&lang=en");
    await ready(page);
    await page.evaluate(watchOutput);
  };
  const cases = [
    ["Inequality", "scientific", scientific("inequality", "field"), { coefficients: "1,0,-1" }, { coefficients: "2,0,-2" }],
    ["Sequence", "scientific", scientific("recursion", "field"), { rhs: "a(n+1)+a(n)" }, { rhs: "a(n)+a(n+1)" }],
    ["Sequence, view only", "scientific", scientific("recursion", "field"), { rhs: "a(n+1)+2*a(n)", plotX: "a" }, { rhs: "a(n+1)+2*a(n)", plotX: "b", exportColumn: "b" }, 1],
    ["Financial", "scientific", scientific("financial", "field"), { days: "730", rate: "5" }, { days: "365", rate: "10" }],
    ["Solver", "scientific", scientific("equation", "id", { action: "solver" }), { equation: "A*X=0", target: "X", bindings: "A=1" }, { equation: "A*X=0", target: "X", bindings: "A=2" }],
    ["Matrix", "scientific", scientific("matrix", "id", { action: "det" }), { A00: "1", A01: "0", A10: "0", A11: "2" }, { A00: "2", A01: "0", A10: "0", A11: "1" }],
    ["Date, weekend", "date", business, () => click('[data-weekend="satSun"]'), () => click('[data-weekend="friSat"]')],
    ["Date, holiday", "date", business, () => holiday("2026-03-04"), () => holiday("2026-03-05")],
    ["Percentage", "percent", async people => { await set("#tipBill", "90"); await set("#tipPercent", "10"); await set("#tipPeople", people); await click("#calcTipBtn"); }, "3", "3", 1],
    ["Units", "units", async value => { await set("#unitsValueInput", value); await page.locator("#unitsValueInput").press("Enter"); }, "12", "12", 1],
    ["Standard", "standard", async digit => { for (const key of ["clear", digit, "add", digit, "equals"]) await click('[data-std-key="' + key + '"]'); }, "4", "4", 1],
    ["Programmer", "programmer", async digit => { for (const key of ["clear", digit, "and", digit, "equals"]) await click('[data-prog-key="' + key + '"]'); }, "6", "6", 1],
  ];
  // The Date tool also has its own short window against repeats, for the button and for the timer.
  const dates = async (name, first, second, save, start = "2026-04-06", results = 1) => {
    for (const change of [first, second]) {
      await change();
      await save();
    }
    await save();
    await pause(2500);
    const list = (await rows()).filter(entry => entry.expression.startsWith(start));
    report.push(name + " " + list.length);
    if (list.length !== 2 || new Set(list.map(entry => entry.result)).size !== results) wrong.push(report.at(-1));
    await page.evaluate(() => { document.getElementById("clearHistoryBtn").click(); document.getElementById("confirmClearHistoryBtn").click(); });
    await pause(400);
  };
  const calendars = {
    weekend: [() => click('[data-weekend="satSun"]'), () => click('[data-weekend="friSat"]')],
    holiday: [() => holiday("2026-04-08"), () => holiday("2026-04-09")],
  };
  const report = [], wrong = [];
  try {
    let current;
    for (const [name, where, run, first, second, added = 2] of cases) {
      if (current !== where) await view(current = where);
      const before = await rows();
      await run(first);
      const one = await rows();
      await run(second);
      const two = await rows();
      await run(second);
      const three = await rows();
      const counts = [one, two, three].map(list => list.length - before.length);
      report.push(name + " " + counts.join("-"));
      if (added === 2) assert.deepEqual([two[0].expression, two[0].result], [one[0].expression, one[0].result], name + " same text and answer");
      if (counts.join() !== [1, added, added].join()) wrong.push(report.at(-1));
    }
    await view("date");
    const enter = async () => { await set("#bizStart", "2026-04-06"); await set("#bizEnd", "2026-04-20"); };
    for (const [name, pair] of Object.entries(calendars)) {
      await dates("Date, " + name + ", button at once", ...pair, async () => { await enter(); await pause(150); await click("#calcBizBtn"); await pause(150); });
      await dates("Date, " + name + ", timer", ...pair, async () => { await enter(); await pause(2000); });
    }
    // From a review on Windows: with the end on 11 January both weekends leave 5 days. On the 9th it is 5, then 4.
    for (const [end, results] of [["2027-01-11", 1], ["2027-01-09", 2]]) {
      const fill = async () => { await set("#bizStart", "2027-01-04"); await set("#bizEnd", end); };
      for (const gap of [150, 1000, 2600]) {
        await dates("Date to " + end + ", button, " + gap + " ms", ...calendars.weekend,
          async () => { await fill(); await pause(120); await click("#calcBizBtn"); await pause(gap); }, "2027-01-04", results);
      }
      // Two presses exactly one second apart, with the first row already saved.
      await calendars.weekend[0]();
      await fill();
      await pause(400);
      const apart = await page.evaluate(async () => {
        const wait = ms => new Promise(done => setTimeout(done, ms));
        const count = () => document.querySelectorAll("#historyList .history-item").length;
        const first = performance.now();
        document.getElementById("calcBizBtn").click();
        await wait(500);
        const kept = count();
        document.querySelector('[data-weekend="friSat"]').click();
        await wait(first + 1000 - performance.now());
        const gap = performance.now() - first;
        document.getElementById("calcBizBtn").click();
        return [kept, Math.round(gap)];
      });
      await pause(1200);
      const pressed = (await rows()).filter(entry => entry.expression.startsWith("2027-01-04"));
      report.push("Date to " + end + ", presses " + apart[1] + " ms apart " + apart[0] + "-" + pressed.length);
      if (apart[0] !== 1 || pressed.length !== 2 || new Set(pressed.map(entry => entry.result)).size !== results) wrong.push(report.at(-1));
      await page.evaluate(() => { document.getElementById("clearHistoryBtn").click(); document.getElementById("confirmClearHistoryBtn").click(); });
      await pause(400);
      for (const gap of [1100, 3200]) {
        await dates("Date to " + end + ", timer, " + gap + " ms", ...calendars.weekend,
          async () => { await fill(); await pause(gap); }, "2027-01-04", results);
      }
    }
    // Quick typing within one request is still one row: the timer starts again with every change.
    for (const end of ["2027-02-05", "2027-02-10", "2027-02-12"]) {
      await set("#bizStart", "2027-02-01");
      await set("#bizEnd", end);
      await pause(150);
    }
    await pause(2500);
    const typed = (await rows()).filter(entry => entry.expression.startsWith("2027-02-01"));
    report.push("Date, quick typing " + typed.length);
    if (typed.length !== 1 || !typed[0].expression.endsWith("2027-02-12")) wrong.push(report.at(-1));
    assert.deepEqual(wrong, [], report.join("; "));
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
  return report;
}
