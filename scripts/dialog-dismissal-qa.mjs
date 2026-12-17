import assert from "node:assert/strict";

// Releasing inside a different descendant can deliver a trusted click to
// the common ancestor. Never treat a drag as a request to close the dialog.
export async function verifyDialogDismissal(browser, server) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 870 }, reducedMotion: "reduce", hasTouch: true });
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  const el = id => page.locator("#" + id);
  const click = id => el(id).click();
  async function drag(modal, from) {
    const dialog = el(modal);
    await dialog.waitFor();
    const box = from ? await el(from).boundingBox() : await dialog.locator(".modal-card").first().boundingBox();
    const x = from ? box.x + 12 : box.x + 6;
    const y = from ? box.y + box.height / 2 : box.y + 68;
    assert.equal(await page.evaluate(y => document.elementFromPoint(4, y).id, y), modal, "outside " + modal);
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(4, y, { steps: 4 });
    await page.mouse.up();
    assert.equal(await dialog.isVisible(), true, modal + " card to backdrop drag");
    await page.mouse.down();
    await page.mouse.move(4, y + 37, { steps: 3 });
    await page.mouse.up();
    assert.equal(await dialog.isVisible(), true, modal + " backdrop drag");
    return y;
  }
  async function dismiss(id, y, touch = false) {
    if (touch) await page.touchscreen.tap(4, y);
    else await page.mouse.click(4, y);
    await el(id).waitFor({ state: "hidden" });
  }
  try {
    await page.goto(server.url + "/?view=standard");
    await page.waitForSelector("html[data-engine-ready=true]");
    await click("settingsBtn");
    await page.locator("[data-settings-target=scientific]").click();
    assert.equal(await el("keySoundEnabled").isChecked(), true);
    await el("testKeySound").scrollIntoViewIfNeeded();
    const y = await drag("settingsModal", "testKeySound");
    assert.equal(await el("keySoundEnabled").isChecked(), true);
    await dismiss("settingsModal", y);
    assert.equal(await page.evaluate(() => document.activeElement.id), "settingsBtn");
    for (const [button, id] of [["shortcutsBtn", "shortcutsModal"], ["paletteBtn", "paletteModal"], ["aboutBtn", "aboutModal"]]) {
      await click(button);
      await dismiss(id, await drag(id), true);
    }
    await click("tabDateBtn");
    await el("cdLabel").fill("Night class");
    await el("cdTarget").fill("2032-04-18");
    await page.waitForFunction(() => !document.getElementById("cdNoteBtn").disabled);
    await click("cdNoteBtn");
    const text = "The second measurement was 5.25 cm";
    await el("noteBodyInput").fill(text);
    const noteY = await drag("noteModal", "noteBodyInput");
    assert.equal(await el("noteBodyInput").inputValue(), text);
    await el("noteBodyInput").fill("");
    await dismiss("noteModal", noteY);
    await el("cdTarget").fill("2032-04-21");
    await dismiss("confirmCountdownModal", await drag("confirmCountdownModal"));
    await page.waitForFunction(() => document.getElementById("cdTarget").value === "2032-04-18");
    await click("settingsBtn");
    await page.keyboard.press("Escape");
    assert.equal(await el("settingsModal").isVisible(), false);
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
  console.log("Dialogs OK. Six drags, intentional mouse and touch dismissals, note editing, date rollback, Escape and focus.");
}
