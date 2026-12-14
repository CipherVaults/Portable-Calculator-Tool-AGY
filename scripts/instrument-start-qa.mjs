import assert from "node:assert/strict";

// Tests which deliberately reopen a graph or form must opt in like a user.
// Works with the raw CDP runner and the touch/keyboard browser runner.
export async function preferLastApp(page) {
  await page.evaluate(`(() => {
    document.querySelector('[data-key-id="settings"]').click();
    document.querySelector('#sciLcdMenu [data-setting="start"]').click();
    document.querySelectorAll('#sciLcdMenu [data-setting="start"]')[2].click();
  })()`);
  const chosen = 'document.querySelectorAll("#sciLcdMenu [data-setting=start]")[2]?.getAttribute("aria-pressed")==="true"';
  if (page.waitForFunction) await page.waitForFunction(() =>
    document.querySelectorAll("#sciLcdMenu [data-setting=start]")[2]?.getAttribute("aria-pressed") === "true");
  else await page.waitFor(chosen);
  await page.evaluate('document.querySelector("#sciLcdSoftbar button:nth-child(3)").click()');
}

const app = "#card-scientific";
const open = "[data-key-id=home]";
const slot = "#sciHomeGrid [data-app=settings]";
const start = "#sciLcdMenu [data-setting=start]";
const pressed = selector => selector + '[aria-pressed="true"]';

// All changes go through the same production controls as the main app.
export async function verifyOpeningScreen(browser, server) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  const visit = async () => {
    const tab = await context.newPage();
    tab.on("pageerror", e => errors.push(e.message));
    await tab.goto(server.url + "/?view=scientific&lang=en");
    await tab.locator("html[data-engine-ready=true]").waitFor();
    return tab;
  };
  try {
    const page = await visit(), peer = await visit();
    await page.bringToFront();
    const hit = id => page.locator("[data-key-id='" + id + "']").click();
    const choose = async (id, value) => {
      await hit(id);
      await page.locator(pressed(start + '[data-option="' + id + '"]')).waitFor();
      await peer.waitForFunction(v => document.querySelector("#sciStartScreen").value === v, value);
    };
    const cycle = async () => {
      await hit("shift");
      await hit("ac");
      await page.locator(app + "[data-lcd-power=off]").waitFor();
      await hit("on");
    };
    const reload = async () => {
      await page.reload();
      await page.locator("html[data-engine-ready=true]").waitFor();
    };
    const sheet = async () => {
      assert.equal(await page.locator(app).getAttribute("data-lcd-app"), "calculate");
      assert.equal(await page.locator(app).getAttribute("data-lcd-tab"), "worksheet");
      assert.equal(await page.locator(".lcd-overlay").count(), 0);
    };
    const input = page.locator("#sciExprInput");
    await sheet();
    await page.keyboard.press("6");
    await hit("times");
    await hit("7");
    await hit("exe");
    await page.waitForFunction(() => document.getElementById("sciDisplay").textContent === "42");
    const formula = await input.inputValue();
    await hit("home");
    assert.equal(await page.locator(slot).getAttribute("data-option"), "I");
    await hit("cos"); // I is printed above cos. ALPHA is unnecessary in a menu.
    await page.locator(".lcd-settings-page").waitFor();
    assert.equal(await page.locator(start).getAttribute("data-option"), "0");
    await hit("0");
    assert.equal(await page.locator(pressed(start)).getAttribute("data-option"), "1");
    await choose("2", "home");
    await page.locator("#sciLcdSoftbar button").nth(2).click();
    await page.locator(slot + ":focus").waitFor();
    await hit("back");
    assert.equal(await input.inputValue(), formula);
    await cycle();
    await page.locator(slot).waitFor();
    await reload();
    await page.locator(slot).waitFor();
    await page.keyboard.press("i");
    await page.locator(start).click();
    await choose("3", "resume");
    await hit("back");
    await hit("back");
    await page.locator(slot + ":focus").waitFor();
    await hit("5");
    await hit("prev");
    const draft = page.locator('[data-graph-field="y0"]');
    await draft.fill("x^2+");
    await cycle();
    assert.equal(await draft.inputValue(), "x^2+");
    await reload();
    assert.equal(await draft.inputValue(), "x^2+");
    await page.locator("#sciWbTab-app").click();
    await page.locator("[data-launch-app=settings]").click();
    await page.locator("#sciWbSettings [data-setting=start]").click();
    await page.locator("#sciWbSettings [data-setting=start]").first().click();
    await page.waitForFunction(() => document.querySelector("#sciStartScreen").value === "calculate");
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await page.locator("[data-launch-app=settings]:focus").waitFor();
    await hit("back");
    assert.equal(await draft.inputValue(), "x^2+");
    const raw = () => page.evaluate(() => localStorage.getItem("pcalc:instrument:main"));
    await page.waitForFunction(() => JSON.parse(localStorage.getItem("pcalc:instrument:main")).document.app === "graph");
    const before = await raw();
    await reload();
    await sheet();
    assert.equal(await input.inputValue(), formula);
    assert.equal(await raw(), before, "opening Calculate rewrote the previous app");
    await page.locator(open).click();
    await hit("5");
    assert.equal(await draft.inputValue(), "x^2+");
    await cycle();
    await sheet();
    assert.equal(await input.inputValue(), formula);
    assert.deepEqual(errors, []);
    console.log("Opening screen OK. Calculate, HOME and Last app, power cycles, keyboard, both directories, second window and saved drafts.");
  } finally { await context.close(); }
}
