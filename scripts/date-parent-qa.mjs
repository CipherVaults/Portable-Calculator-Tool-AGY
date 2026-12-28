import assert from "node:assert/strict";
import { ready, watchOutput, exportFile } from "./distribution-history-qa.mjs";
import { delayDateReplies } from "./date-delay.mjs";

const CARDS = {
  add: { op: "date.add_subtract", press: "calcAddBtn", reset: "resetAddBtn", out: "addResult", edit: "addDays", key: "days",
    rows: [{ addStart: "2027-08-12", addDays: "5" }, { addStart: "2027-06-01", addDays: "3" }], form: { addStart: "2027-09-01", addDays: "20" } },
  age: { op: "date.age", press: "calcAgeBtn", reset: "resetAgeBtn", out: "ageResult", edit: "ageAsOf", key: "asOfDate",
    rows: [{ ageBirth: "1991-02-08", ageAsOf: "2027-02-10" }, { ageBirth: "1980-06-01", ageAsOf: "2027-03-01" }], form: { ageBirth: "2001-01-01", ageAsOf: "2027-05-05" },
    later: ["2027-08-07", "2027-08-09"] },
  countdown: { op: "date.countdown", press: "calcCdBtn", reset: "resetCdBtn", out: "cdResult", edit: "cdTarget", key: "targetDate",
    rows: [{ cdStartDate: "2027-01-01", cdTarget: "2027-02-10" }, { cdStartDate: "2027-01-01", cdTarget: "2027-03-01" }], form: { cdStartDate: "2027-01-01", cdTarget: "2027-05-05" },
    later: ["2027-08-07", "2027-08-09"] },
};

// A row that comes from a reopened row names it as its parent. A press or an edit that still waits
// when another row is opened belongs to what was open before.
export async function verifyDateParents(browser, server, only = Object.keys(CARDS)) {
  const page = await browser.newPage({ viewport: { width: 1366, height: 844 } });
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
      window.dp = {
        wait, click: id => byId(id).click(),
        fill: fields => {
          if (fields.cdStartDate && !byId("cdStartCustomBtn").classList.contains("active")) byId("cdStartCustomBtn").click();
          for (const [id, value] of Object.entries(fields)) {
            byId(id).value = value;
            byId(id).dispatchEvent(new Event("input", { bubbles: true }));
            byId(id).dispatchEvent(new Event("change", { bubbles: true }));
          }
        },
        open: id => document.querySelector('[data-entry-id="' + id + '"] .hcard-replay-btn').click(),
        settled: async op => { while (dateDelay.log.some(job => job.op === op && !job.sent)) await wait(5); await wait(300); },
      };
    });
    const rows = async calc => JSON.parse(await exportFile(page, "exportJsonBtn")).parts.history.entries
      .filter(entry => entry.tool === "date" && entry.calculator === calc).reverse();
    for (const calc of only) {
      const card = CARDS[calc], [first, second] = card.later || ["7", "9"];
      // want: [saved by, value of the edited field, parent row 0 or 1, or null], oldest first
      const check = async (name, want, steps) => {
        await page.evaluate(reset => { dateDelay.op = ""; dp.click(reset); dp.click("clearHistoryBtn"); dp.click("confirmClearHistoryBtn"); }, card.reset);
        await pause(1700);
        await page.evaluate(calc => document.querySelector('#dctModeStrip [data-dct-mode="' + calc + '"]').click(), calc);
        for (const fields of card.rows) {
          await page.evaluate(async ([fields, card]) => { dp.fill(fields); await dp.settled(card.op); dp.click(card.press); await dp.settled(card.op); }, [fields, card]);
        }
        const old = await rows(calc);
        assert.equal(old.length, 2, calc + ", " + name + ": two rows to begin with");
        const ids = old.map(row => row.id);
        await page.evaluate(steps, [card, ids, [first, second]]);
        await page.evaluate(() => { dateDelay.op = ""; });
        await pause(1500);
        const added = (await rows(calc)).slice(2);
        const got = added.map(row => [row.savedBy, row.inputs[card.key], row.parentId ? ids.indexOf(row.parentId) : null]);
        report.push(calc + ", " + name + ": " + JSON.stringify(got) + " expected " + JSON.stringify(want));
        let good = JSON.stringify(got) === JSON.stringify(want);
        for (const row of added) {
          await page.evaluate(id => dp.open(id), row.id);
          await pause(250);
          const [value, shown] = await page.evaluate(([edit, out]) => [document.getElementById(edit).value, document.getElementById(out).textContent], [card.edit, card.out]);
          const answer = calc === "add" ? new Date(row.result + "T00:00Z").toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" }) : row.result;
          if (value !== row.inputs[card.key] || !shown.includes(answer)) { good = false; report.push("  opened again: " + value + " " + shown.slice(0, 60)); }
        }
        if (!good) wrong.push(report.at(-1));
      };
      const form = card.form[card.edit];
      await check("row opened, edited, pressed", [["manual", first, 0]], async ([card, ids, [a]]) => {
        dp.open(ids[0]); await dp.settled(card.op); dp.fill({ [card.edit]: a }); await dp.settled(card.op); dp.click(card.press); await dp.settled(card.op);
      });
      await check("row opened, edited", [["auto", first, 0]], async ([card, ids, [a]]) => {
        dp.open(ids[0]); await dp.settled(card.op); dp.fill({ [card.edit]: a }); await dp.settled(card.op);
      });
      await check("press waits, a row is opened, then edited", [["manual", form, null], ["manual", first, 0]], async ([card, ids, [a]]) => {
        dp.fill(card.form); await dp.settled(card.op); dateDelay.op = card.op; dateDelay.ms = 430;
        dp.click(card.press); await dp.wait(60); dp.open(ids[0]); await dp.settled(card.op); dateDelay.op = "";
        dp.fill({ [card.edit]: a }); await dp.settled(card.op); dp.click(card.press); await dp.settled(card.op);
      });
      await check("press from one row waits, another is opened, then edited", [["manual", first, 0], ["manual", second, 1]], async ([card, ids, [a, b]]) => {
        dp.open(ids[0]); await dp.settled(card.op); dp.fill({ [card.edit]: a }); await dp.settled(card.op); dateDelay.op = card.op; dateDelay.ms = 430;
        dp.click(card.press); await dp.wait(60); dp.open(ids[1]); await dp.settled(card.op); dateDelay.op = "";
        dp.fill({ [card.edit]: b }); await dp.settled(card.op); dp.click(card.press); await dp.settled(card.op);
      });
      await check("two presses from one row, both wait", [["manual", first, 0], ["manual", second, null]], async ([card, ids, [a, b]]) => {
        dp.open(ids[0]); await dp.settled(card.op); dp.fill({ [card.edit]: a }); await dp.settled(card.op); dateDelay.op = card.op; dateDelay.ms = 430;
        dp.click(card.press); await dp.wait(40); dp.fill({ [card.edit]: b }); dp.click(card.press); await dp.settled(card.op);
      });
      await check("press from a row waits, the link is cancelled", [["manual", first, null]], async ([card, ids, [a]]) => {
        dp.open(ids[0]); await dp.settled(card.op); dp.fill({ [card.edit]: a }); await dp.settled(card.op); dateDelay.op = card.op; dateDelay.ms = 430;
        dp.click(card.press); await dp.wait(60); document.getElementById(card.reset).closest(".calc-section").querySelector(".card-lineage-banner .link-btn").click(); await dp.settled(card.op);
      });
      await check("edit waits for its timer, a row is opened, then edited", [["auto", form, null], ["manual", first, 0]], async ([card, ids, [a]]) => {
        dp.fill(card.form); await dp.settled(card.op); dp.open(ids[0]); await dp.wait(1000);
        dp.fill({ [card.edit]: a }); await dp.settled(card.op); dp.click(card.press); await dp.settled(card.op);
      });
    }
    assert.deepEqual(wrong, [], wrong.length + " wrong\n" + report.join("\n"));
  } finally { await page.close(); }
  return report;
}
