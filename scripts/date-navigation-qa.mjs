import assert from "node:assert/strict";
import { withDatePage } from "./date-delivery.mjs";

export async function verifyCalendarNavigation(browser, server) {
  await withDatePage(browser, server, async (page, delivery) => {
    await page.locator('#dctModeStrip [data-dct-mode="info"]').click();
    const chosen = "2024-01-31";
    const cell = date => page.locator('#infoCalGrid [data-date="' + date + '"]');
    const focused = date => page.waitForFunction(value =>
      document.activeElement?.matches("#infoCalGrid button") && document.activeElement.dataset.date === value, date);
    await page.fill("#infoDate", chosen);
    // Commit WebKit's pending native change before choosing which later reply to delay.
    await page.locator("#infoDate").blur();
    await cell(chosen).waitFor();

    // Recalculating a selection redraws the grid. A month key pressed before that reply arrives
    // must keep its destination, and a second press starts from the new day in leap-year February.
    await delivery.hold("date_info");
    await page.locator("#infoDate").dispatchEvent("change");
    await delivery.waiting();
    await cell(chosen).focus();
    await page.keyboard.press("PageDown");
    await focused("2024-02-29");
    await page.keyboard.press("PageDown");
    await focused("2024-03-29");
    const before = await cell("2024-03-29").elementHandle();
    await delivery.release();
    await page.waitForFunction(button => !button.isConnected, before);
    assert.equal(await page.evaluate(() => document.activeElement?.dataset.date), "2024-03-29");
    assert.equal(await page.inputValue("#infoDate"), chosen);

    // Change the month again after the redraw. A key should never reclaim focus from another control.
    await delivery.hold("add_subtract");
    await page.keyboard.press("PageUp");
    await delivery.waiting();
    await page.focus("#calcInfoBtn");
    await delivery.release();
    assert.equal(await page.evaluate(() => document.activeElement.id), "calcInfoBtn");
    assert.equal(await page.locator('#infoCalGrid [tabindex="0"]').count(), 1);
    assert.equal(await page.locator('#infoCalGrid [tabindex="0"]').getAttribute("data-date"), "2024-03-29");
    await page.click("#calcInfoBtn");
    await cell(chosen).waitFor();
    assert.equal(await page.inputValue("#infoDate"), chosen);
  });
}
