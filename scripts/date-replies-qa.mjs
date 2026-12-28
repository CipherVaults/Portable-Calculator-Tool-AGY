import assert from "node:assert/strict";
import { ready, watchOutput, exportFile } from "./distribution-history-qa.mjs";
import { delayDateReplies } from "./date-delay.mjs";

// What the form holds when Calculate is pressed, one later change of a secondary and of a primary
// field, and the answer to each form.
const CARDS = {
  between: { op: "date.days_between", press: "calcBetweenBtn", reset: "resetBetweenBtn", copy: "copyBetweenBtn", steps: "copyStepsBetweenBtn", out: "betweenResult",
    first: { betweenStart: "2027-08-01", betweenEnd: "2027-08-12" }, other: { betweenIncludeEnd: true }, date: { betweenEnd: "2027-08-15" },
    answers: [/^11 days/, /^12 days/, /^14 days/] },
  add: { op: "date.add_subtract", press: "calcAddBtn", reset: "resetAddBtn", copy: "copyAddBtn", steps: "copyStepsAddBtn", out: "addResult",
    first: { addDays: "5", addStart: "2027-08-12" }, other: { addDays: "9" }, date: { addStart: "2027-08-20" },
    answers: [/^2027-08-17$/, /^2027-08-21$/, /^2027-08-25$/], shows: [/August 17, 2027$/, /August 21, 2027$/, /August 25, 2027$/] },
  business: { op: "date.business_days", press: "calcBizBtn", reset: "resetBizBtn", copy: "copyBizBtn", steps: "copyStepsBizBtn", out: "bizResult",
    first: { bizStart: "2027-01-04", bizEnd: "2027-01-12" }, other: { bizIncludeEnd: true }, date: { bizEnd: "2027-01-14" },
    answers: [/^6 business days/, /^7 business days/, /^8 business days/] },
  age: { op: "date.age", press: "calcAgeBtn", reset: "resetAgeBtn", copy: "copyAgeBtn", steps: "copyStepsAgeBtn", out: "ageResult",
    first: { ageBirth: "1991-02-08", ageAsOf: "2027-02-10" }, other: { ageAsOf: "2027-02-15" }, date: { ageBirth: "1991-02-01" },
    answers: [/^36 years, 2 days/, /^36 years, 7 days/, /^36 years, 9 days/] },
  info: { op: "date.date_info", press: "calcInfoBtn", reset: "resetInfoBtn", copy: "copyInfoBtn", steps: "copyStepsInfoBtn", out: "infoResult",
    first: { infoDate: "2027-08-12" }, other: null, date: { infoDate: "2027-08-15" },
    answers: [/^Thursday/, null, /^Sunday/] },
  countdown: { op: "date.countdown", press: "calcCdBtn", reset: "resetCdBtn", copy: "copyCdBtn", steps: "copyStepsCdBtn", out: "cdResult",
    first: { cdTarget: "2027-08-12", cdStartDate: "2027-08-01" }, other: { cdTime: "06:00" }, date: { cdTarget: "2027-08-15" },
    answers: [/^11 days/, /^11 days,? 0?6/, /^14 days/] },
};
const HOLD = 430;

// An answer can come after the form has changed. Each one has to stay with its own question.
export async function verifyDateReplies(browser, server, { only = Object.keys(CARDS), viewport = { width: 1366, height: 844 } } = {}) {
  const page = await browser.newPage({ viewport });
  const pause = ms => new Promise(done => setTimeout(done, ms));
  const wrong = [], report = [];
  try {
    await page.addInitScript(delayDateReplies);
    await page.goto(server.url + "/?view=date&lang=en");
    await ready(page);
    await page.evaluate(watchOutput);
    await page.evaluate(() => {
      const byId = id => document.getElementById(id);
      const wait = ms => new Promise(done => setTimeout(done, ms));
      const fill = fields => {
        for (const [id, value] of Object.entries(fields)) {
          const input = byId(id);
          if (id === "cdStartDate" && value && !byId("cdStartCustomBtn").classList.contains("active")) byId("cdStartCustomBtn").click();
          if (typeof value === "boolean") { if (input.checked !== value) input.click(); continue; }
          input.value = value;
          input.dispatchEvent(new Event("input", { bubbles: true }));
          input.dispatchEvent(new Event("change", { bubbles: true }));
        }
      };
      const answered = async op => {
        while (dateDelay.log.some(job => job.op === op && !job.sent)) await wait(5);
        await wait(40);
      };
      const hold = (op, ms) => { dateDelay.op = op; dateDelay.ms = ms; };
      window.dr = {
        byId, wait, fill, answered, hold, click: id => byId(id).click(),
        // Type the first form and let its answer come. Its own save is still waiting then.
        start: async card => {
          fill(card.first);
          await answered(card.op);
          // Countdown asks a second question before it shows its answer.
          for (let i = 0; i < 400 && !byId(card.out).querySelector(".result-value"); i++) await wait(5);
        },
        saved: async () => { while (!Number(byId("historySection").dataset.totalEntries)) await wait(20); await wait(60); },
      };
    });
    const rowsOf = async calc => JSON.parse(await exportFile(page, "exportJsonBtn")).parts.history.entries
      .filter(entry => entry.tool === "date" && (!calc || entry.calculator === calc)).reverse();
    const clear = async () => {
      await page.evaluate(ids => {
        dateDelay.op = "";
        for (const id of ids) dr.click(id);
        dr.click("clearHistoryBtn");
        dr.click("confirmClearHistoryBtn");
      }, Object.values(CARDS).map(card => card.reset));
      await pause(1700);
      await page.evaluate(() => { document.getElementById("historySection").dataset.totalEntries = "0"; window.copied.length = 0; });
    };
    // want: saved rows, oldest first, as [who saved it, which answer]. show: the answer on screen, or null for none.
    const check = async (calc, name, want, show, steps, extra) => {
      const card = CARDS[calc], shows = card.shows || card.answers;
      await clear();
      const before = report.length;
      await page.evaluate(calc => document.querySelector('#dctModeStrip [data-dct-mode="' + calc + '"]').click(), calc);
      const read = () => page.evaluate(out => {
        const text = document.getElementById(out).querySelector(".result-value")?.textContent || "";
        return text === "—" ? "" : text;
      }, card.out);
      const seen = await page.evaluate(steps, [calc, { ...card, answers: null, shows: null }, HOLD]);
      await page.evaluate(() => { dateDelay.op = ""; });
      await pause(1900);
      const rows = await rowsOf(calc);
      const list = rows.map(row => row.savedBy + " " + row.result);
      const shown = await read();
      report.push(calc + ", " + name + ": " + (list.join(" + ") || "no row") + " | shown " + (shown || "nothing"));
      let good = rows.length === want.length && want.every(([by, answer], index) => rows[index].savedBy === by && card.answers[answer].test(rows[index].result));
      good &&= show === null ? !shown : shows[show].test(shown);
      // Open each row again. The saved inputs have to give the saved answer.
      for (const row of rows) {
        await page.evaluate(id => document.querySelector('[data-entry-id="' + id + '"] .hcard-replay-btn').click(), row.id);
        await pause(250);
        const again = await read();
        const answer = card.answers.findIndex(text => text?.test(row.result));
        if (answer < 0 || !shows[answer].test(again)) { good = false; report[before] += " | " + row.result + " opens as " + again; }
      }
      if (extra) { const bad = extra(seen, rows); if (bad) { good = false; report[before] += " | " + bad; } }
      if (!good) wrong.push(report.at(-1));
    };

    for (const calc of only) {
      const card = CARDS[calc];
      const M = 0, S = 1, D = 2;
      await check(calc, "press, quick answer", [["manual", M]], M, async ([, card]) => { await dr.start(card); dr.click(card.press); });
      await check(calc, "press, slow answer", [["manual", M]], M, async ([, card, ms]) => { await dr.start(card); dr.hold(card.op, ms); dr.click(card.press); await dr.answered(card.op); });
      await check(calc, "press after 500 ms, answer after the edit's timer", [["manual", M]], M, async ([, card]) => {
        await dr.start(card); await dr.wait(500); dr.hold(card.op, 900); dr.click(card.press); await dr.answered(card.op);
      });
      if (card.other) await check(calc, "press, then another option", [["manual", M], ["auto", S]], S, async ([, card, ms]) => {
        await dr.start(card); dr.hold(card.op, ms); dr.click(card.press); await dr.wait(60); dr.fill(card.other); await dr.answered(card.op);
      });
      await check(calc, "press, then another date", [["manual", M], ["auto", D]], D, async ([, card, ms]) => {
        await dr.start(card); dr.hold(card.op, ms); dr.click(card.press); await dr.wait(60); dr.fill(card.date); await dr.answered(card.op);
      });
      await check(calc, "press, then date cleared", [["manual", M]], null, async ([, card, ms]) => {
        await dr.start(card); dr.hold(card.op, ms); dr.click(card.press); await dr.wait(60); dr.fill({ [Object.keys(card.date)[0]]: "" }); await dr.answered(card.op);
      });
      await check(calc, "press, then Reset", [["manual", M]], null, async ([, card, ms]) => {
        await dr.start(card); dr.hold(card.op, ms); dr.click(card.press); await dr.wait(60); dr.click(card.reset); await dr.answered(card.op);
      });
      await check(calc, "press, then another card", [["manual", M]], M, async ([calc, card, ms]) => {
        await dr.start(card); dr.hold(card.op, ms); dr.click(card.press); await dr.wait(60);
        document.querySelector('#dctModeStrip [data-dct-mode="' + (calc === "age" ? "add" : "age") + '"]').click(); await dr.answered(card.op);
        document.querySelector('#dctModeStrip [data-dct-mode="' + calc + '"]').click();
      });
      await check(calc, "press, then Clear History", [], M, async ([, card, ms]) => {
        await dr.start(card); dr.hold(card.op, ms); dr.click(card.press); await dr.wait(60); dr.click("clearHistoryBtn"); dr.click("confirmClearHistoryBtn"); await dr.answered(card.op);
      });
      await check(calc, "edit, then date cleared", [], null, async ([, card, ms]) => {
        dr.hold(card.op, ms); dr.fill(card.first); await dr.wait(60); dr.fill({ [Object.keys(card.date)[0]]: "" }); await dr.answered(card.op);
      });
      await check(calc, "edit, then Reset", [], null, async ([, card, ms]) => {
        dr.hold(card.op, ms); dr.fill(card.first); await dr.wait(60); dr.click(card.reset); await dr.answered(card.op);
      });
      // The first press gets its answer last. Both rows stay, in the order of the presses.
      await check(calc, "two presses, first answer last", [["manual", M], ["manual", D]], D, async ([, card]) => {
        await dr.start(card); dr.hold(card.op, [700]); dr.click(card.press); await dr.wait(40);
        dr.fill(card.date); await dr.wait(150); dr.click(card.press); await dr.answered(card.op);
      });
      await check(calc, "Copy while the answer is on its way", [["manual", D]], D, async ([, card, ms]) => {
        await dr.start(card); dr.hold(card.op, ms); dr.fill(card.date); await dr.wait(60);
        const early = [dr.byId(card.copy).disabled, dr.byId(card.steps).disabled];
        dr.click(card.copy); dr.click(card.steps);
        const old = window.copied.length;
        await dr.answered(card.op); dr.hold("", 0);
        const late = [dr.byId(card.copy).disabled, dr.byId(card.steps).disabled];
        dr.click(card.copy); await dr.wait(50);
        return { early, old, late, text: window.copied[0] || "" };
      }, seen => seen.early.every(Boolean) && !seen.old && !seen.late.some(Boolean) && seen.text.length > 0 ? "" : "copy " + JSON.stringify(seen));
      await check(calc, "Copy, then another date", [["manual", M], ["auto", D]], D, async ([, card, ms]) => {
        await dr.start(card); dr.hold(card.op, ms); dr.click(card.copy); await dr.wait(60); dr.fill(card.date); await dr.answered(card.op);
        return window.copied.length;
      }, count => count === 1 ? "" : "copied " + count + " times");
    }

    if (only.includes("business")) {
      // The same count with two weekends: Jan 9 and 10 or Jan 8 and 9 are off.
      await clear();
      await page.evaluate(async ms => {
        document.querySelector('#dctModeStrip [data-dct-mode="business"]').click();
        dr.fill({ bizStart: "2027-01-04", bizEnd: "2027-01-11" }); await dr.answered("date.business_days");
        dr.hold("date.business_days", ms); dr.click("calcBizBtn"); await dr.wait(60);
        document.querySelector('[data-weekend="friSat"]').click(); await dr.wait(200); dr.click("calcBizBtn"); await dr.answered("date.business_days");
      }, HOLD);
      await pause(1900);
      const rows = (await rowsOf("business")).map(row => row.savedBy + " " + Number.parseInt(row.result, 10) + " " + row.ref.calendarSummary.slice(0, 7));
      await page.evaluate(() => document.querySelector('[data-weekend="satSun"]').click());
      report.push("business, the weekend changes between two presses: " + rows.join(" + "));
      if (JSON.stringify(rows) !== JSON.stringify(["manual 5 Sat/Sun", "manual 5 Fri/Sat"])) wrong.push(report.at(-1));
    }
    if (only.includes("add") && only.includes("age")) {
      await clear();
      await page.evaluate(async ([add, age, ms]) => {
        await dr.start(add); dr.hold(add.op, ms); dr.click(add.press); await dr.wait(40);
        document.querySelector('#dctModeStrip [data-dct-mode="age"]').click(); dr.fill(age.first); await dr.answered(add.op);
      }, [{ ...CARDS.add, answers: null, shows: null }, { ...CARDS.age, answers: null }, HOLD]);
      await pause(1900);
      const rows = (await rowsOf()).map(row => row.savedBy + " " + row.calculator).sort();
      report.push("press in Add, edit in Age: " + rows.join(" + "));
      if (JSON.stringify(rows) !== JSON.stringify(["auto age", "manual add"])) wrong.push(report.at(-1));
    }
    assert.deepEqual(wrong, [], wrong.length + " of " + report.length + " wrong\n" + report.join("\n"));
  } finally { await page.close(); }
  return report;
}
