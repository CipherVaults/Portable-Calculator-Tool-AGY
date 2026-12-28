import assert from "node:assert/strict";
import { ready, watchOutput, exportFile } from "./distribution-history-qa.mjs";

// The row that the timer saves has to be the answer on screen, with the calendar on screen.
export async function verifyDateTimers(browser, server) {
  const page = await browser.newPage({ viewport: { width: 1366, height: 844 } });
  const pause = ms => new Promise(done => setTimeout(done, ms));
  const wrong = [], report = [];
  try {
    await page.goto(server.url + "/?view=date&lang=en");
    await ready(page);
    await page.evaluate(watchOutput);
    await page.evaluate(() => {
      const set = (id, value) => {
        const input = document.getElementById(id);
        input.value = value;
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.dispatchEvent(new Event("change", { bubbles: true }));
      };
      window.dateCase = {
        weekend: name => document.querySelector('[data-weekend="' + name + '"]').click(),
        empty: id => set(id, ""),
        business: end => { set("bizStart", "2027-01-04"); set("bizEnd", end); },
        add: days => {
          const box = document.getElementById("addBusiness");
          if (!box.checked) box.click();
          set("addStart", "2027-01-04");
          set("addDays", days);
        },
      };
    });
    const restart = async () => {
      await page.evaluate(() => {
        dateCase.weekend("satSun");
        for (const id of ["bizStart", "bizEnd", "addStart", "addDays"]) document.getElementById(id).value = "";
        document.getElementById("clearHistoryBtn").click();
        document.getElementById("confirmClearHistoryBtn").click();
      });
      await pause(2600);
    };
    const saved = async () => JSON.parse(await exportFile(page, "exportJsonBtn")).parts.history.entries.filter(entry => entry.tool === "date");
    const cases = {
      "weekend right before the dates": async enter => { await page.evaluate(([run, value]) => { dateCase.weekend("friSat"); dateCase[run](value); }, enter); },
      "weekend after the dates, 0 ms": async enter => { await page.evaluate(([run, value]) => { dateCase[run](value); dateCase.weekend("friSat"); }, enter); },
      "weekend after the dates, 400 ms": async enter => {
        await page.evaluate(([run, value]) => { dateCase[run](value); }, enter);
        await pause(400);
        await page.evaluate(() => dateCase.weekend("friSat"));
      },
      "same weekend again, 400 ms": async enter => {
        await page.evaluate(([run, value]) => { dateCase[run](value); }, enter);
        await pause(400);
        await page.evaluate(() => dateCase.weekend("satSun"));
      },
    };
    // Nothing is left on screen, so nothing may be saved.
    const cleared = {
      "end date cleared, 0 ms": async () => { await page.evaluate(() => { dateCase.business("2027-01-09"); dateCase.empty("bizEnd"); }); },
      "end date cleared, 400 ms": async () => { await page.evaluate(() => dateCase.business("2027-01-09")); await pause(400); await page.evaluate(() => dateCase.empty("bizEnd")); },
      "Reset, 0 ms": async () => { await page.evaluate(() => { dateCase.business("2027-01-09"); document.getElementById("resetBizBtn").click(); }); },
      "Reset, 400 ms": async () => { await page.evaluate(() => dateCase.business("2027-01-09")); await pause(400); await page.evaluate(() => document.getElementById("resetBizBtn").click()); },
      "Add start cleared, 400 ms": async () => { await page.evaluate(() => dateCase.add("4")); await pause(400); await page.evaluate(() => dateCase.empty("addStart")); },
    };
    for (const [name, change] of Object.entries(cleared)) {
      await restart();
      await change();
      await pause(3000);
      const kept = await saved();
      report.push(name + ": " + kept.length + " rows");
      if (kept.length) wrong.push(report.at(-1));
    }
    // A row that the timer already saved stays when the weekend changes later.
    await restart();
    await page.evaluate(() => dateCase.business("2027-01-09"));
    await pause(2500);
    const [first] = await saved();
    await page.evaluate(() => dateCase.weekend("friSat"));
    await pause(2500);
    const later = await saved();
    report.push("weekend after the row was saved: " + later.length + " row");
    if (!first || later.length !== 1 || JSON.stringify(later[0]) !== JSON.stringify(first)) wrong.push(report.at(-1));
    for (const [run, value] of [["business", "2027-01-09"], ["add", "4"]]) for (const [name, change] of Object.entries(cases)) {
      await restart();
      await change([run, value]);
      await pause(3000);
      const shown = await page.evaluate(run => ({
        result: document.getElementById(run === "add" ? "addResult" : "bizResult").textContent,
        calendar: document.getElementById("bizCalendarSummaryText").textContent,
      }), run);
      const rows = (await saved())
        .filter(entry => entry.calculator === run).map(entry => ({ result: entry.result, calendar: entry.ref.calendarSummary }));
      const same = row => row.calendar === shown.calendar && (run === "add" ? shown.result.includes(row.result)
        : Number.parseInt(shown.result.match(/\d+/)[0], 10) === Number.parseInt(row.result, 10));
      report.push(run + ", " + name + ": " + rows.map(row => row.result + " (" + row.calendar.slice(0, 7) + ")").join(" + "));
      if (rows.length !== 1 || !rows.every(same)) wrong.push(report.at(-1) + " | shown " + shown.calendar.slice(0, 7));
    }
    assert.deepEqual(wrong, [], report.join("\n"));
  } finally { await page.close(); }
  return report;
}
