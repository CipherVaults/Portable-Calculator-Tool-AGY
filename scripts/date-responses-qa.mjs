import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { withDatePage } from "./date-delivery.mjs";

// Keep these interactions on the real worker, saved history and display. Holding one
// specific answer makes the failure reproducible without slowing the whole browser.
export async function verifyDateResponses(browser, server) {
  await withDatePage(browser, server, async (page, delivery) => {
    const mode = name => page.locator('#dctModeStrip [data-dct-mode="' + name + '"]').click();
    const fill = (id, value) => page.locator("#" + id).evaluate((element, text) => {
      element.value = text;
      element.dispatchEvent(new Event("input", { bubbles: true }));
      element.dispatchEvent(new Event("change", { bubbles: true }));
    }, value);
    const press = id => page.locator("#" + id).evaluate(button => button.click());
    const displayed = (id, text) => page.locator("#" + id + " .result-value").filter({ hasText: text }).waitFor();
    const rows = page.locator("#historyList [data-entry-id]");
    const saved = async count => {
      await page.waitForFunction(n => document.querySelectorAll("#historyList [data-entry-id]").length >= n, count);
      return rows.locator(".history-result").allTextContents();
    };
    const reopen = async index => rows.nth(index).locator(".hcard-replay-btn").evaluate(button => button.click());

    // Two explicit calculations return in reverse order. The display, History order and
    // the question that reopens for each result must all agree.
    await mode("between");
    await fill("betweenStart", "2027-08-01");
    await fill("betweenEnd", "2027-08-12");
    await displayed("betweenResult", /^11 days/);
    await delivery.hold("days_between");
    await press("calcBetweenBtn");
    await delivery.waiting();
    await press("betweenIncludeEnd");
    await press("calcBetweenBtn");
    await displayed("betweenResult", /^12 days/);
    await delivery.release();
    assert.deepEqual(await saved(2), ["12 days", "11 days"]);
    await displayed("betweenResult", /^12 days/);
    await reopen(1);
    await displayed("betweenResult", /^11 days/);
    assert.equal(await page.isChecked("#betweenIncludeEnd"), false);

    const history = async () => {
      const pending = page.waitForEvent("download");
      await press("exportJsonBtn");
      const file = await pending;
      return JSON.parse(await readFile(await file.path(), "utf8")).parts.history.entries;
    };

    // An earlier press must keep its own parent if a different row is opened mid-flight.
    await fill("betweenEnd", "2027-08-15");
    await displayed("betweenResult", /^14 days/);
    await delivery.hold("days_between");
    await press("calcBetweenBtn");
    await delivery.waiting();
    const parentId = await rows.nth(1).getAttribute("data-entry-id");
    await reopen(0);
    await displayed("betweenResult", /^12 days/);
    await delivery.release();
    assert.deepEqual(await saved(3), ["14 days", "12 days", "11 days"]);
    const old = (await history()).find(row => row.result === "14 days");
    assert.equal(old.parentId, parentId);
    assert.equal(old.inputs.includeEndDay, false);
    assert.equal(await page.isChecked("#betweenIncludeEnd"), true);

    // A new input makes the old answer unavailable for copying until its own answer arrives.
    await delivery.hold("days_between");
    await page.locator("#betweenEnd").evaluate(input => {
      input.value = "2027-08-21";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await delivery.waiting();
    for (const id of ["copyBetweenBtn", "copyStepsBetweenBtn"]) assert.equal(await page.isDisabled("#" + id), true);
    await delivery.release();
    await displayed("betweenResult", /^21 days/);
    for (const id of ["copyBetweenBtn", "copyStepsBetweenBtn"]) assert.equal(await page.isEnabled("#" + id), true);

    // An old answer cannot fill a form that has since been reset or reinsert a cleared row.
    await delivery.hold("days_between");
    await press("calcBetweenBtn");
    await delivery.waiting();
    await press("resetBetweenBtn");
    await press("clearHistoryBtn");
    await press("confirmClearHistoryBtn");
    await rows.first().waitFor({ state: "detached" });
    await delivery.release();
    await mode("business");
    await fill("bizStart", "2027-01-04");
    await fill("bizEnd", "2027-01-09");
    await displayed("bizResult", /^5 business days/);
    await press("bizCalendarEditBtn");
    await page.locator('[data-weekend="friSat"]').click();
    await page.locator('[data-weekend="friSat"][aria-pressed="true"]').waitFor();
    await page.click("#closeSettingsXBtn");
    await displayed("bizResult", /^4 business days/);
    assert.deepEqual(await saved(1), ["4 business days"]);
    assert.equal(await page.inputValue("#betweenStart"), "");
    assert.doesNotMatch(await page.locator("#betweenResult").textContent(), /21 days/);

    // The same two dates and total do not make two different working weeks duplicates.
    await fill("bizEnd", "2027-01-11");
    await displayed("bizResult", /^5 business days/);
    await delivery.hold("business_days");
    await press("calcBizBtn");
    await delivery.waiting();
    await page.locator('[data-weekend="satSun"]').evaluate(button => button.click());
    await page.waitForFunction(() => document.getElementById("bizCalendarSummaryText").textContent.startsWith("Sat/Sun"));
    await press("calcBizBtn");
    await delivery.release();
    assert.deepEqual(await saved(3), ["5 business days", "5 business days", "4 business days"]);
    const weeks = (await history()).filter(row => row.result === "5 business days");
    assert.deepEqual(weeks.map(row => row.ref.calendarSummary.slice(0, 7)).sort(), ["Fri/Sat", "Sat/Sun"]);

    // A clear can also occur after Date has answered but before History accepts the entry.
    // Wait for another explicit press on the same form to prove the earlier queue settled.
    await mode("between");
    await fill("betweenStart", "2027-08-01");
    await fill("betweenEnd", "2027-08-12");
    await displayed("betweenResult", /^11 days/);
    await delivery.hold("history.validate_entry");
    await press("calcBetweenBtn");
    await delivery.waiting();
    await press("clearHistoryBtn");
    await press("confirmClearHistoryBtn");
    await rows.first().waitFor({ state: "detached" });
    await delivery.release();
    await press("betweenIncludeEnd");
    await press("calcBetweenBtn");
    await rows.locator(".history-result").filter({ hasText: "12 days" }).waitFor({ state: "attached" });
    assert.deepEqual(await saved(1), ["12 days"]);
  });
}
