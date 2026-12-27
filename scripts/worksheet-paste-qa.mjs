// A committed input method or clipboard edit can contain several characters.
// Model paste locally, without reading or changing the system clipboard.
import assert from "node:assert/strict";
import { SHIPPING_LOCALES } from "./scientific-startup-qa.mjs";

async function paste(input, text) {
  return input.evaluate((field, value) => {
    const data = new DataTransfer();
    data.setData("text/plain", value);
    const edit = { bubbles: true, cancelable: true, inputType: "insertFromPaste", data: value };
    if (!field.dispatchEvent(new ClipboardEvent("paste", { ...edit, clipboardData: data }))) return "handled";
    if (!field.dispatchEvent(new InputEvent("beforeinput", edit))) return "handled";
    field.setRangeText(value, field.selectionStart, field.selectionEnd, "end");
    field.dispatchEvent(new InputEvent("input", { ...edit, cancelable: false }));
    return "default";
  }, text);
}

export async function verifyWorksheetPaste(browser, server) {
  const page = await browser.newPage({ viewport: { width: 1320, height: 900 }, reducedMotion: "reduce" });
  page.setDefaultTimeout(9000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  const input = page.locator("#sciExprInput");
  const sheet = page.locator("#sciWorksheet");
  const notice = page.locator("#sciEntryNotice");
  const key = name => page.locator('[data-key-id="' + name + '"]').click();
  const committed = () => page.evaluate(() => JSON.parse(localStorage.getItem("pcalc:instrument:main")).document);
  let n = 0;
  const submit = async (source, value) => {
    await key("exe");
    await page.waitForFunction(count => {
      const doc = JSON.parse(localStorage.getItem("pcalc:instrument:main"))?.document;
      return doc?.worksheet.length === count && doc.calculator.evaluated;
    }, ++n);
    const state = await committed();
    const row = state.worksheet.at(-1);
    assert.deepEqual([row.source, row.value, state.calculator.ans], [source, value, value]);
    return state;
  };
  const start = async () => {
    await input.fill("2+3");
    const state = await submit("2+3", "5");
    await input.focus();
    assert.equal(await sheet.getAttribute("data-lcd-settled"), "");
    return state;
  };
  try {
    await page.goto(server.url + "/?view=scientific&lang=en");
    await page.waitForSelector("html[data-engine-ready=true]");
    for (const method of ["commit", "paste"]) {
      for (const [raw, shown, source, result] of [
        ["17", "17", "17", "17"], ["١٧", "١٧", "17", "17"],
        ["-3", "-3", "-3", "-3"], ["*2", "Ans*2", "Ans*2", "10"],
        ["＊２", "Ans*２", "Ans*2", "10"],
      ]) {
        await start();
        if (method === "commit") await page.keyboard.insertText(raw);
        else assert.equal(await paste(input, raw), "handled");
        assert.equal(await input.inputValue(), shown, method + " " + raw);
        await submit(source, result);
      }
    }
    const before = await start();
    for (const text of ["4\n125", "1+2\r\n3+4", "4\u2028125", "7".repeat(4097), "*" + "7".repeat(4095)]) {
      assert.equal(await paste(input, text), "handled");
      assert.equal(await input.inputValue(), "2+3");
      assert.equal(await notice.isVisible(), true);
      assert.equal(await notice.getAttribute("role"), "alert");
      assert.equal(await sheet.getAttribute("data-lcd-settled"), "");
      assert.deepEqual((await committed()).worksheet, before.worksheet);
    }
    await paste(input, "\n23\r\n");
    assert.equal(await input.inputValue(), "23");
    assert.equal(await notice.isVisible(), false);
    await input.press("Control+z");
    assert.equal(await input.inputValue(), "2+3");
    assert.equal(await sheet.getAttribute("data-lcd-settled"), "");
    await input.press("Control+y");
    assert.equal(await input.inputValue(), "23");
    await input.fill("");
    await paste(input, "4\n125");
    assert.equal(await input.inputValue(), "");
    await input.fill("2+3");
    await input.evaluate(e => e.setSelectionRange(2, 3, "backward"));
    await paste(input, "4\r\n125");
    assert.deepEqual(await input.evaluate(e => [e.value, e.selectionStart, e.selectionEnd]), ["2+3", 2, 3]);
    await paste(input, "23");
    await submit("2+23", "25");
    await start();
    await input.evaluate(e => {
      for (const type of ["compositionstart", "compositionend"])
        e.dispatchEvent(new CompositionEvent(type, { data: "", bubbles: true }));
    });
    await input.pressSequentially("17");
    await submit("17", "17");
    // A deliberate return to the formula keeps the old insertion point.
    await start();
    await input.press("ArrowLeft");
    await input.press("End");
    await paste(input, "17");
    await submit("2+317", "319");
    await page.evaluate(() => {
      const select = document.getElementById("sciAfterResult");
      select.value = "edit";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await input.fill("2+3");
    await submit("2+3", "5");
    await input.focus();
    await page.keyboard.insertText("*2");
    await submit("2+3*2", "8");
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
}

export async function verifyWorksheetPasteNotice(browser, server) {
  const page = await browser.newPage({ viewport: { width: 360, height: 740 }, reducedMotion: "reduce" });
  try {
    await page.goto(server.url + "/?view=scientific&lang=en&scale=150");
    await page.waitForSelector("html[data-engine-ready=true]");
    const input = page.locator("#sciExprInput");
    for (const lang of SHIPPING_LOCALES) {
      await page.evaluate(value => {
        const select = document.getElementById("settingsLangSelect");
        select.value = value;
        select.dispatchEvent(new Event("change", { bubbles: true }));
      }, lang);
      await page.waitForFunction(l => document.documentElement.lang === l, lang);
      await input.fill("4");
      await paste(input, "1\n25");
      const box = await page.locator("#sciEntryNotice").evaluate(el => {
        const b = el.getBoundingClientRect(), v = el.closest(".lcd-content").getBoundingClientRect();
        return [el.textContent, b.height > 0 && b.top >= v.top - 1 && b.bottom <= v.bottom + 1,
          el.scrollWidth <= el.clientWidth + 1];
      });
      assert.doesNotMatch(box[0], /\{\{|\bsci\.|undefined/);
      assert.deepEqual(box.slice(1), [true, true], lang + " " + box[0]);
      assert.equal(await input.inputValue(), "4");
      await input.fill("");
    }
  } finally { await page.close(); }
}

// Hold one real worker request until the second entry and EXE are in flight.
// A committed word may arrive before its predecessor becomes the latest Ans.
export async function verifyWorksheetPastePending(browser, server) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" });
  page.setDefaultTimeout(9000);
  const input = page.locator("#sciExprInput");
  const submit = () => page.locator('[data-key-id="exe"]').evaluate(e => e.click());
  let rows = 0;
  try {
    await page.addInitScript(() => {
      const send = Worker.prototype.postMessage;
      Worker.prototype.postMessage = function (message, ...rest) {
        if (window.holdNext && message?.op === "calc.scientific.document") {
          window.holdNext = false;
          window.releaseHeld = () => {
            window.releaseHeld = null;
            send.call(this, message, ...rest);
          };
          return;
        }
        return send.call(this, message, ...rest);
      };
    });
    await page.goto(server.url + "/?view=scientific&lang=ja");
    await page.waitForSelector("html[data-engine-ready=true]");
    async function holdFormula() {
      await input.fill("2+3");
      await page.evaluate(() => { window.holdNext = true; });
      await submit();
      await page.waitForFunction(() => Boolean(window.releaseHeld));
      await input.focus();
    }
    async function checkRows(source, value) {
      rows += 2;
      await page.waitForFunction(count =>
        JSON.parse(localStorage.getItem("pcalc:instrument:main"))?.document.worksheet.length === count, rows);
      const pair = await page.evaluate(() => JSON.parse(localStorage.getItem("pcalc:instrument:main"))
        .document.worksheet.slice(-2).map(row => [row.source, row.value]));
      assert.deepEqual(pair, [["2+3", "5"], [source, value]]);
    }
    for (const [method, raw, source, value] of [
      ["commit", "17", "17", "17"], ["commit", "*2", "Ans*2", "10"],
      ["paste", "-3", "-3", "-3"], ["paste", "*2", "Ans*2", "10"],
    ]) {
      await holdFormula();
      if (method === "commit") await page.keyboard.insertText(raw);
      else assert.equal(await paste(input, raw), "handled");
      await submit();
      await page.evaluate(() => window.releaseHeld());
      await checkRows(source, value);
    }
    if (browser.browserType().name() === "chromium") {
      const cdp = await page.context().newCDPSession(page);
      const compose = text => cdp.send("Input.imeSetComposition", {
        text, selectionStart: text.length, selectionEnd: text.length,
      });
      await holdFormula();
      await compose("1");
      await compose("1a");
      await page.evaluate(() => window.releaseHeld());
      await page.waitForFunction(() => document.getElementById("sciDisplay").textContent.trim() === "5");
      await cdp.send("Input.insertText", { text: "17" });
      await page.waitForFunction(() => document.getElementById("sciExprInput").value === "17");
      await submit();
      await checkRows("17", "17");
      await input.focus();
      await compose("12");
      await compose("");
      assert.equal(await input.inputValue(), "17");
      await input.pressSequentially("8");
      assert.equal(await input.inputValue(), "8");
      await compose("4");
      await cdp.send("Input.insertText", { text: "4\n125" });
      await page.locator("#sciEntryNotice").waitFor();
      assert.equal(await input.inputValue(), "8");
    }
  } finally { await page.close(); }
}
