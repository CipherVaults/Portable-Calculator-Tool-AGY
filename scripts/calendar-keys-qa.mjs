import assert from "node:assert/strict";
import { ready, watchOutput } from "./distribution-history-qa.mjs";
import { delayDateReplies } from "./date-delay.mjs";

// Leaving a date field asks for the same date once more, and that answer draws the calendar again.
// A key pressed in the calendar meanwhile must still move the day.
export async function verifyCalendarKeys(browser, server, { viewport = { width: 1366, height: 844 }, query = "&lang=en", ...device } = {}) {
  const page = await browser.newPage({ viewport, ...device });
  const pause = ms => new Promise(done => setTimeout(done, ms));
  const wrong = [], report = [];
  try {
    await page.addInitScript(delayDateReplies);
    await page.goto(server.url + "/?view=date" + query);
    await ready(page);
    await page.evaluate(watchOutput);
    await page.evaluate(() => {
      const byId = id => document.getElementById(id);
      const wait = ms => new Promise(done => setTimeout(done, ms));
      document.querySelector('#dctModeStrip [data-dct-mode="info"]').click();
      const field = byId("infoDate"), grid = byId("infoCalGrid");
      const day = date => grid.querySelector('[data-date="' + date + '"]');
      const send = type => field.dispatchEvent(new Event(type, { bubbles: true }));
      window.ck = {
        wait, day, field, grid,
        type: value => { field.focus(); field.value = value; send("input"); },
        // Leaving the field sends its change event, as a browser does.
        enter: date => { send("change"); day(date).focus(); },
        key: key => document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })),
        hold: (op, ms) => { dateDelay.op = op; dateDelay.ms = ms; },
        start: async value => {
          dateDelay.op = "";
          ck.type("2020-06-15");
          await wait(250);
          ck.type(value);
          for (let i = 0; i < 400 && !grid.querySelector('.selected[data-date="' + value + '"]'); i++) await wait(5);
          await wait(100);
        },
        state: () => ({
          focus: grid.contains(document.activeElement) ? document.activeElement.dataset.date : document.activeElement?.id || "",
          stops: grid.querySelectorAll('[tabindex="0"]').length, stop: grid.querySelector('[tabindex="0"]')?.dataset.date,
          month: grid.children[15].dataset.date.slice(0, 7), field: field.value, selected: grid.querySelector(".selected")?.dataset.date || "",
        }),
      };
    });
    const check = async (name, from, want, steps, held) => {
      await page.evaluate(from => ck.start(from), from);
      await page.evaluate(steps, held);
      await pause(1500);
      await page.evaluate(() => { dateDelay.op = ""; });
      const got = await page.evaluate(() => ck.state());
      const good = Object.entries(want).every(([key, value]) => got[key] === value) && got.stops === 1;
      report.push(name + ": " + JSON.stringify(got) + (good ? "" : " expected " + JSON.stringify(want)));
      if (!good) wrong.push(report.at(-1));
    };
    const JAN = "2024-01-31";
    const slow = [["", 0], ["date.month_grid", 300], ["date.date_info", 300], ["date.add_subtract", 300], ["date.date_info", 60], ["date.month_grid", [300, 0]]];
    for (const held of slow) {
      const name = held[0] ? held[0] + " " + JSON.stringify(held[1]) + " ms late" : "nothing late";
      const at = date => ({ focus: date, stop: date, month: date.slice(0, 7), field: JAN });
      await check(name + ", Page Down", JAN, at("2024-02-29"), async held => { ck.hold(...held); ck.enter("2024-01-31"); ck.key("PageDown"); }, held);
      await check(name + ", Page Down twice", JAN, at("2024-03-29"), async held => { ck.hold(...held); ck.enter("2024-01-31"); ck.key("PageDown"); ck.key("PageDown"); }, held);
      await check(name + ", Page Down, then Page Up", JAN, at("2024-01-29"), async held => { ck.hold(...held); ck.enter("2024-01-31"); ck.key("PageDown"); await ck.wait(40); ck.key("PageUp"); }, held);
      await check(name + ", Right over the month's end", JAN, at("2024-02-01"), async held => { ck.hold(...held); ck.enter("2024-01-31"); ck.key("ArrowRight"); }, held);
      await check(name + ", Left inside the month", JAN, at("2024-01-30"), async held => { ck.hold(...held); ck.enter("2024-01-31"); ck.key("ArrowLeft"); }, held);
      // Focus that has left the calendar is not taken back.
      await check(name + ", Page Down, then away", JAN, { focus: "calcInfoBtn", field: JAN }, async held => {
        ck.hold(...held); ck.enter("2024-01-31"); ck.key("PageDown"); await ck.wait(20); document.getElementById("calcInfoBtn").focus();
      }, held);
      await check(name + ", Page Down, then another date typed", JAN, { focus: "infoDate", month: "2023-05", field: "2023-05-10", selected: "2023-05-10" }, async held => {
        ck.hold(...held); ck.enter("2024-01-31"); ck.key("PageDown"); await ck.wait(20); ck.type("2023-05-10");
      }, held);
    }
    // These worked before and stay.
    await check("a day of the next month picked", JAN, { month: "2024-02", field: "2024-02-02", selected: "2024-02-02" }, async () => { ck.enter("2024-01-31"); await ck.wait(300); ck.day("2024-02-02").click(); });
    await check("the picked day again, from the next month", JAN, { month: "2024-01", field: JAN, selected: JAN }, async () => {
      ck.enter("2024-01-31"); await ck.wait(300); ck.key("PageDown"); await ck.wait(300); ck.day("2024-01-31").focus(); ck.day("2024-01-31").click();
    });
    await check("Calculate brings the date's month back", JAN, { month: "2024-01", field: JAN, selected: JAN }, async () => {
      for (let i = 0; i < 2; i++) { document.getElementById("infoCalNextBtn").click(); await ck.wait(200); }
      document.getElementById("calcInfoBtn").focus(); document.getElementById("calcInfoBtn").click();
    });
    assert.deepEqual(wrong, [], wrong.length + " of " + report.length + " wrong\n" + report.join("\n"));
  } finally { await page.close(); }
  return report;
}
