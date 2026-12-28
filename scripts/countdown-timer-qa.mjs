import assert from "node:assert/strict";
import { ready, watchOutput, exportFile } from "./distribution-history-qa.mjs";
import { delayDateReplies } from "./date-delay.mjs";

// Countdown saves a finished edit after 800 ms, while its clock asks the engine again every second.
// An abandoned edit must leave no row. A clock tick must neither lose nor repeat a finished one.
export async function verifyCountdownTimer(browser, server) {
  const page = await browser.newPage({ viewport: { width: 1366, height: 844 } });
  const pause = ms => new Promise(done => setTimeout(done, ms));
  const wrong = [], report = [];
  const AUG = "2027-08-12", SEP = "2027-09-29";
  try {
    await page.addInitScript(delayDateReplies);
    await page.goto(server.url + "/?view=date&lang=en");
    await ready(page);
    await page.evaluate(watchOutput);
    // Timing happens inside the page, so a slow test connection cannot move an action to another tick.
    await page.evaluate(() => {
      const wait = ms => new Promise(done => setTimeout(done, ms));
      const click = id => document.getElementById(id).click();
      const type = (id, value) => {
        const input = document.getElementById(id);
        input.value = value;
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.dispatchEvent(new Event("change", { bubbles: true }));
      };
      const asked = () => dateDelay.log.filter(job => job.op === "date.countdown");
      // Resolves in the turn in which the clock asks the engine again.
      const tick = async () => {
        const seen = asked().length;
        while (asked().length === seen) await wait(4);
      };
      const hold = ms => { dateDelay.op = "date.countdown"; dateDelay.ms = ms; };
      window.cd = { wait, click, type, tick, hold, asked };
    });
    const saved = async () => JSON.parse(await exportFile(page, "exportJsonBtn")).parts.history.entries
      .filter(entry => entry.tool === "date" && entry.calculator === "countdown").reverse()
      .map(entry => entry.savedBy + " " + (entry.inputs.startDate ? entry.inputs.startDate + " > " : "") + entry.inputs.targetDate);
    const check = async (name, rows, steps, crossed = false) => {
      await page.evaluate(() => {
        dateDelay.op = "";
        if (document.getElementById("cdStartCustomBtn").classList.contains("active")) cd.click("cdStartNowBtn");
        cd.click("resetCdBtn");
        cd.click("clearHistoryBtn");
        cd.click("confirmClearHistoryBtn");
      });
      await pause(2600);
      const mark = await page.evaluate(() => { window.cdAction = 0; return dateDelay.log.length; });
      await page.evaluate(steps, [AUG, SEP]);
      await pause(2600);
      const list = await saved();
      report.push(name + ": " + (list.join(", ") || "no row") + " | expected " + (rows.join(", ") || "no row"));
      if (JSON.stringify(list) !== JSON.stringify(rows)) wrong.push(report.at(-1));
      // The case proves nothing unless the clock really asked again before the answer to the action came.
      if (crossed) assert.ok(await page.evaluate(mark => {
        const jobs = dateDelay.log.slice(mark).filter(job => job.op === "date.countdown");
        const action = jobs.find(job => job.start >= window.cdAction && job.wait);
        return action && jobs.some(job => job !== action && job.start > action.start + 50 && job.start < action.sent);
      }, mark), name + ": no clock tick while the answer was on its way");
    };

    await check("target cleared after 135 ms", [], async ([aug]) => { cd.type("cdTarget", aug); await cd.wait(135); cd.type("cdTarget", ""); });
    await check("Reset after 135 ms", [], async ([aug]) => { cd.type("cdTarget", aug); await cd.wait(135); cd.click("resetCdBtn"); });
    await check("cleared, then the same target again", ["auto " + AUG], async ([aug]) => {
      cd.type("cdTarget", aug); await cd.wait(135); cd.type("cdTarget", ""); await cd.wait(135); cd.type("cdTarget", aug);
    });
    await check("left alone while the clock ticks", ["auto " + AUG], async ([aug]) => { cd.type("cdTarget", aug); await cd.wait(2200); });
    await check("own start chosen after 141 ms, its date blanked", [], async ([aug]) => {
      cd.type("cdTarget", aug); await cd.wait(141); cd.click("cdStartCustomBtn"); await cd.wait(30); cd.type("cdStartDate", "");
    });
    await check("own start blanked, then a date", ["auto 2027-01-04 > " + AUG], async ([aug]) => {
      cd.type("cdTarget", aug); await cd.wait(141); cd.click("cdStartCustomBtn"); await cd.wait(30); cd.type("cdStartDate", "");
      await cd.wait(135); cd.type("cdStartDate", "2027-01-04");
    });

    // August is saved. The next action comes 703 ms after a tick and its answer 505 ms later, after the next tick.
    const both = ["auto " + AUG, "auto " + SEP], pressed = ["auto " + AUG, "manual " + AUG];
    await check("edit, a tick before its answer", both, async ([aug, sep]) => {
      cd.type("cdTarget", aug); await cd.wait(1500); await cd.tick(); cd.hold(505); await cd.wait(703);
      window.cdAction = Date.now(); cd.type("cdTarget", sep);
    }, true);
    await check("Calculate, a tick before its answer", pressed, async ([aug]) => {
      cd.type("cdTarget", aug); await cd.wait(1500); await cd.tick(); cd.hold(505); await cd.wait(703);
      window.cdAction = Date.now(); cd.click("calcCdBtn");
    }, true);
    await check("edit, two ticks before its answer", both, async ([aug, sep]) => {
      cd.type("cdTarget", aug); await cd.wait(1500); await cd.tick(); cd.hold(1705); await cd.wait(703);
      window.cdAction = Date.now(); cd.type("cdTarget", sep); await cd.wait(1800);
    }, true);
    await check("edit early in the second, slow answer", both, async ([aug, sep]) => {
      cd.type("cdTarget", aug); await cd.wait(1500); await cd.tick(); cd.hold(505); await cd.wait(98); cd.type("cdTarget", sep);
    });
    await check("edit late in the second, quick answer", both, async ([aug, sep]) => {
      cd.type("cdTarget", aug); await cd.wait(1500); await cd.tick(); await cd.wait(703); cd.type("cdTarget", sep);
    });
    await check("Calculate late in the second, quick answer", pressed, async ([aug]) => {
      cd.type("cdTarget", aug); await cd.wait(1500); await cd.tick(); await cd.wait(703); cd.click("calcCdBtn");
    });
    await check("Calculate while the edit still waits", ["manual " + AUG], async ([aug]) => {
      cd.type("cdTarget", aug); await cd.wait(500); cd.hold(505); cd.click("calcCdBtn"); await cd.wait(505);
    });
    // An abandoned edit stays abandoned when its answer comes late.
    await check("cleared before the answer", [], async ([aug]) => { cd.hold(505); cd.type("cdTarget", aug); await cd.wait(135); cd.type("cdTarget", ""); await cd.wait(505); });
    await check("Reset before the answer", [], async ([aug]) => { cd.hold(505); cd.type("cdTarget", aug); await cd.wait(135); cd.click("resetCdBtn"); await cd.wait(505); });
    await check("a second target before the first answer", ["auto " + SEP], async ([aug, sep]) => {
      cd.hold(505); cd.type("cdTarget", aug); await cd.wait(135); cd.type("cdTarget", sep); await cd.wait(505);
    });
    await check("a second target while the first waits, slow answer", ["auto " + SEP], async ([aug, sep]) => {
      cd.type("cdTarget", aug); await cd.wait(500); cd.hold(505); cd.type("cdTarget", sep); await cd.wait(505);
    });
    await check("weekend changed before the answer", ["auto " + AUG], async ([aug]) => {
      cd.hold(505); cd.type("cdTarget", aug); await cd.wait(135); document.querySelector('[data-weekend="friSat"]').click(); await cd.wait(505);
    });
    await page.evaluate(() => document.querySelector('[data-weekend="satSun"]').click());

    // A saved countdown with a name asks before it changes.
    for (const [answer, rows] of [["cdConfirmUpdateBtn", both], ["cdConfirmNewBtn", both], ["cdConfirmCancelBtn", ["auto " + AUG]]]) {
      await check("named countdown, " + answer + ", a tick before the answer", rows, new Function("return async ([aug, sep]) => {" +
        'cd.type("cdLabel", "Trip"); cd.type("cdTarget", aug); await cd.wait(1700); await cd.tick(); cd.type("cdTarget", sep); await cd.wait(300);' +
        "if (document.getElementById('confirmCountdownModal').classList.contains('hidden')) throw Error('no question');" +
        'cd.hold(505); await cd.wait(400); window.cdAction = Date.now(); cd.click("' + answer + '"); await cd.wait(700); }')(), answer !== "cdConfirmCancelBtn");
      await page.evaluate(async () => {
        dateDelay.op = "";
        for (let i = 0; i < 4 && !document.getElementById("cdForgetBtn").disabled; i++) { cd.click("cdForgetBtn"); await cd.wait(150); cd.click("cdConfirmDeleteBtn"); await cd.wait(300); }
      });
    }

    // Only the answer to the edit is slow. The clock has moved on when it comes and must not step back.
    await check("only the edit's answer is slow", both, async ([aug, sep]) => {
      cd.type("cdTarget", aug); await cd.wait(1500); await cd.tick(); await cd.wait(703);
      window.cdShown = [];
      const clock = ["Days", "Hours", "Minutes", "Seconds"].map(name => document.getElementById("cdSeg" + name));
      const watch = setInterval(() => cdShown.push(clock.map(node => Number(node.textContent.replace(/\D/g, "") || NaN))), 15);
      cd.hold([1500, 1500]); window.cdAction = Date.now(); cd.type("cdTarget", sep); await cd.wait(2500); clearInterval(watch);
    }, true);
    const shown = await page.evaluate(() => cdShown.map(([d, h, m, s]) => ((d * 24 + h) * 60 + m) * 60 + s));
    const newer = shown.slice(shown.findIndex(value => value > shown[0]));
    const back = newer.filter((value, index) => index && value > newer[index - 1]).length;
    report.push("clock steps back " + back + " times in " + newer.length + " looks");
    if (back || !newer.length) wrong.push(report.at(-1));
    assert.deepEqual(wrong, [], report.join("\n"));
  } finally { await page.close(); }
  return report;
}

// The business-days line, its calendar and Copy belong together, also while the weekend changes.
export async function verifyCountdownBusinessDays(browser, server) {
  const page = await browser.newPage({ viewport: { width: 1366, height: 844 } });
  const wrong = [], report = [];
  try {
    await page.addInitScript(delayDateReplies);
    await page.goto(server.url + "/?view=date&lang=en");
    await ready(page);
    await page.evaluate(watchOutput);
    // Monday January 4 to Saturday January 9: 5 working days, or 4 with Friday and Saturday off.
    // English copies its own text without this line. German copies the line that is shown.
    for (const lang of ["en", "de"]) for (const op of ["", "date.countdown", "date.business_days"]) for (const busy of [false, true]) {
      const seen = await page.evaluate(async ([lang, op, busy]) => {
        const byId = id => document.getElementById(id);
        const wait = ms => new Promise(done => setTimeout(done, ms));
        const type = (id, value) => {
          byId(id).value = value;
          byId(id).dispatchEvent(new Event("input", { bubbles: true }));
          byId(id).dispatchEvent(new Event("change", { bubbles: true }));
        };
        const calendar = () => byId("bizCalendarSummaryText").textContent;
        const weekend = async name => {
          const before = calendar();
          document.querySelector('[data-weekend="' + name + '"]').click();
          for (let i = 0; i < 500 && calendar() === before; i++) await wait(1);
          return calendar();
        };
        dateDelay.op = "";
        if (document.documentElement.lang !== lang) {
          byId("settingsLangSelect").value = lang;
          byId("settingsLangSelect").dispatchEvent(new Event("change", { bubbles: true }));
          while (document.documentElement.lang !== lang) await wait(5);
          await wait(200);
        }
        const other = await weekend("friSat"), usual = await weekend("satSun");
        if (!byId("cdStartCustomBtn").classList.contains("active")) byId("cdStartCustomBtn").click();
        type("cdStartDate", "2027-01-04");
        type("cdTarget", "2027-01-16");
        await wait(1500);
        const line = text => {
          const found = text.match(/: (\d+) \((.*?)\)/);
          return !found ? "" : found[1] + (found[2].startsWith(usual.slice(0, 7)) ? " usual" : found[2].startsWith(other.slice(0, 7)) ? " other" : " " + found[2]);
        };
        const lines = new Set(), copies = new Set();
        dateDelay.op = op;
        dateDelay.ms = 430;
        if (!busy) { dateDelay.op = ""; type("cdTarget", "2027-01-09"); await wait(300); dateDelay.op = op; }
        else { type("cdTarget", "2027-01-09"); await wait(60); }
        await weekend("friSat");
        for (const end = Date.now() + 1500; Date.now() < end; await wait(5)) {
          if (byId("cdTarget").value === "2027-01-09" && !byId("cdResult").textContent.match(/\b12\b/)) lines.add(line(byId("cdResult").textContent));
          if (byId("copyCdBtn").disabled || copies.size > 2) continue;
          window.copied.length = 0;
          byId("copyCdBtn").click();
          copies.add(line(window.copied[0] || ""));
        }
        return { lines: [...lines], copies: [...copies] };
      }, [lang, op, busy]);
      report.push(lang + ", " + (op || "no wait") + (busy ? ", weekend changed before the first answer" : "") + ": shown " + seen.lines.join(", ") + " | copied after the change " + seen.copies.join(", "));
      const good = seen.lines.every(text => ["5 usual", "4 other"].includes(text)) && seen.lines.at(-1) === "4 other" &&
        seen.copies.join() === (lang === "en" ? "" : "4 other");
      if (!good) wrong.push(report.at(-1));
    }
    await page.evaluate(() => document.querySelector('[data-weekend="satSun"]').click());
    // A press whose form changes before its answer is saved with everything that an ordinary one has.
    const rows = [];
    for (const late of [false, true]) {
      await page.evaluate(async late => {
        const byId = id => document.getElementById(id);
        const wait = ms => new Promise(done => setTimeout(done, ms));
        byId("resetCdBtn").click();
        byId("clearHistoryBtn").click();
        byId("confirmClearHistoryBtn").click();
        await wait(1700);
        const type = (id, value) => {
          byId(id).value = value;
          byId(id).dispatchEvent(new Event("input", { bubbles: true }));
          byId(id).dispatchEvent(new Event("change", { bubbles: true }));
        };
        byId("cdStartCustomBtn").click();
        type("cdStartDate", "2027-01-04");
        type("cdTarget", "2027-01-09");
        await wait(300);
        dateDelay.op = late ? "date.countdown" : "";
        dateDelay.ms = 430;
        byId("calcCdBtn").click();
        await wait(60);
        if (late) type("cdTarget", "2027-01-20");
        await wait(1500);
        dateDelay.op = "";
      }, late);
      const { id, timestampMs, ...row } = JSON.parse(await exportFile(page, "exportJsonBtn")).parts.history.entries.find(entry => entry.savedBy === "manual");
      rows.push(row);
    }
    report.push("late row: " + JSON.stringify(rows[1]));
    if (JSON.stringify(rows[0]) !== JSON.stringify(rows[1])) wrong.push("the late row differs: " + JSON.stringify(rows));
    assert.deepEqual(wrong, [], report.join("\n"));
  } finally { await page.close(); }
  return report;
}
