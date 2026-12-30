import assert from "node:assert/strict";

// Set an empty weekend through Settings and check the two Date operations that depend on it.
// A fresh isolated profile keeps the real settings store. Reload to exercise persistence.
export async function verifyCalendarWeekend(browser, server) {
  const page = await browser.newPage({ viewport: { width: 1366, height: 844 } });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  const ready = () => page.locator("html[data-engine-ready=true]").waitFor({ state: "attached" });
  const mode = name => page.locator('#dctModeStrip [data-dct-mode="' + name + '"]').click();
  const preset = name => page.locator('[data-weekend="' + name + '"]');
  const noWeekend = async () => {
    await page.locator('[data-weekend="custom"][aria-pressed="true"]').waitFor();
    assert.equal(await page.locator("#weekendCustomFieldset input:checked").count(), 0);
    assert.equal(await page.locator("#weekendNote").innerText(), "7 working days per week.");
  };
  try {
    await page.goto(server.url + "/?view=date&lang=en");
    await ready();
    await mode("business");
    await page.fill("#bizStart", "2026-12-14");
    await page.fill("#bizEnd", "2026-12-21");
    const answer = text => page.locator("#bizResult .result-value").filter({ hasText: text }).waitFor();
    await answer(/^5 business days/);
    await page.click("#bizCalendarEditBtn");
    await preset("friOnly").click();
    await page.locator('[data-weekend="friOnly"][aria-pressed="true"]').waitFor();
    await preset("custom").click();
    await page.locator("label[for=weekendDay5]").click();
    await noWeekend();
    await page.click("#closeSettingsXBtn");
    await answer(/^7 business days/);
    await page.locator("#bizCalGrid [data-date]").first().waitFor();
    await page.locator("#bizCal .weekend").first().waitFor({ state: "detached" });
    assert.equal(await page.locator("#bizCalendarSummaryText").innerText(), "No holidays");
    await page.reload();
    await ready();
    await page.click("#settingsBtn");
    await noWeekend();
    await page.click("#closeSettingsXBtn");
    await mode("add");
    await page.fill("#addStart", "2026-12-18");
    await page.fill("#addDays", "1");
    await page.click("label[for=addBusiness]");
    const result = page.locator("#addResult .result-value");
    await result.filter({ hasText: /December 19, 2026/ }).waitFor();
    await page.click("#addCalendarEditBtn");
    await preset("satSun").click();
    await page.locator('[data-weekend="satSun"][aria-pressed="true"]').waitFor();
    await page.click("#closeSettingsXBtn");
    await result.filter({ hasText: /December 21, 2026/ }).waitFor();
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
}
