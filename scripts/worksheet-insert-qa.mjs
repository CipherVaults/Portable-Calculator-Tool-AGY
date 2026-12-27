import assert from "node:assert/strict";
import { I18N_CATALOGS } from "../web/src/i18n-catalogs.js";
import { SHIPPING_LOCALES } from "./scientific-startup-qa.mjs";

async function worksheet(browser, server, check) {
  const page = await browser.newPage({
    viewport: { width: 360, height: 740 }, hasTouch: true, reducedMotion: "reduce",
  });
  page.setDefaultTimeout(9000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  const input = page.locator("#sciExprInput");
  const sheet = page.locator("#sciWorksheet");
  const menu = page.locator("#sciLcdMenu");
  const notice = page.locator("#sciEntryNotice");
  const button = lang => menu.getByRole("button", { name: I18N_CATALOGS[lang]["sci.insertExactResult"], exact: true });
  const caret = () => input.evaluate(e => [e.value, e.selectionStart, e.selectionEnd]);
  const state = () => page.evaluate(() => JSON.parse(localStorage.getItem("pcalc:instrument:main"))?.document);
  const tap = async (...keys) => {
    for (const key of keys) await page.locator('[data-key-id="' + key + '"]').tap();
  };
  const draft = async (text, start, end = start) => {
    await input.fill(text);
    await input.evaluate((e, [a, b]) => e.setSelectionRange(a, b, "backward"), [start, end]);
  };
  const submit = async source => {
    const length = (await state())?.worksheet.length ?? 0;
    if (source !== undefined) await input.fill(source);
    await tap("exe");
    await page.waitForFunction(n => {
      const doc = JSON.parse(localStorage.getItem("pcalc:instrument:main"))?.document;
      return doc?.worksheet.length === n + 1 && doc.calculator.evaluated;
    }, length);
    const row = (await state()).worksheet.at(-1);
    return [row.source, row.value, row.exact];
  };
  const highlight = async () => {
    await tap("up", "up", "up");
    const line = sheet.locator("[data-lcd-selected]");
    assert.equal(await line.getAttribute("data-lcd-line"), "answer");
    assert.equal(Number(await line.evaluate(e => e.closest("[data-lcd-row]").dataset.lcdRow)),
      (await state()).worksheet.length - 1);
  };
  const expectValue = async value => {
    await page.waitForFunction(v => document.getElementById("sciExprInput").value === v, value);
    assert.equal(await input.evaluate(e => e === document.activeElement), true);
  };
  const insert = async () => {
    await highlight();
    await tap("tools");
    await button("en").tap();
  };
  try {
    await page.addInitScript(() => {
      window.externalWrites = [];
      Object.defineProperty(navigator, "clipboard", {
        value: { async writeText(text) { window.externalWrites.push(text); } },
      });
    });
    await page.goto(server.url + "/?view=scientific&lang=en&scale=150");
    await page.waitForSelector("html[data-engine-ready=true]");
    await check({ page, input, sheet, menu, button, notice, caret, state, tap, draft, submit, highlight, insert, expectValue });
    assert.deepEqual(await page.evaluate(() => window.externalWrites), []);
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
}

export async function verifyWorksheetInsert(browser, server) {
  await worksheet(browser, server, async ({
    page, input, menu, button, caret, state, tap, draft, submit, highlight, insert, expectValue,
  }) => {
    await submit("7*8");
    await submit("9");
    await draft("2+*3", 2);
    const before = await state();
    await highlight();
    await tap("ok");
    assert.deepEqual(await caret(), ["2+*3", 2, 2]);
    await tap("shift", "decimal");
    assert.deepEqual(await caret(), ["2+56*3", 4, 4]);
    await input.press("Control+z");
    assert.deepEqual(await caret(), ["2+*3", 2, 2]);
    await highlight();
    await tap("tools");
    const shortcut = await button("en").getAttribute("data-option");
    assert.match(shortcut, /^[0-9]$/);
    await tap(shortcut);
    await expectValue("2+(56)*3");
    assert.deepEqual(await caret(), ["2+(56)*3", 6, 6]);
    assert.deepEqual((await state()).worksheet, before.worksheet);
    assert.equal((await state()).calculator.ans, "9");
    await input.press("Control+z");
    assert.deepEqual(await caret(), ["2+*3", 2, 2]);
    await input.press("Control+y");
    assert.deepEqual(await submit(), ["2+(56)*3", "170", "170"]);
    await tap("times", "2");
    assert.deepEqual(await submit(), ["Ans*2", "340", "340"]);

    for (const [source, text, start, end, expected, exact] of [
      ["1/3", "*3", 0, 0, "(1/3)*3", "1"],
      ["1-4", "2+^2", 2, 2, "2+(-3)^2", "11"],
      ["sqrt(2)", "^2", 0, 0, "(sqrt(2))^2", "2"],
      ["pi", "2+7*3", 2, 3, "2+(pi)*3", "2+3*pi"],
      ["1/3", "6/", 2, 2, "6/(1/3)", "18"],
      ["1/3", "2(9)", 1, 1, "2*(1/3)*(9)", "6"],
    ]) {
      await submit(source);
      await submit("9");
      await draft(text, start, end);
      await insert();
      await expectValue(expected);
      const result = await submit();
      assert.deepEqual([result[0], result[2]], [expected, exact]);
    }
    await submit("1/3→A");
    await submit("A*2");
    await submit("9→A");
    await draft("6/", 2);
    await insert();
    await expectValue("6/(2/3)");
    assert.deepEqual(await submit(), ["6/(2/3)", "9", "9"]);
    assert.equal((await state()).symbols.A, "9");
    await tap("shift", "decimal");
    assert.equal(await input.inputValue(), "56", "Inserting must not replace the clipboard");

    await submit("sin(1)");
    await submit("8");
    await draft("2+", 2);
    await highlight();
    await tap("tools");
    await menu.waitFor();
    assert.equal(await button("en").count(), 0, "No exact insertion for an approximate answer");
    await tap("back", "up", "tools");
    await menu.waitFor();
    assert.equal(await button("en").count(), 0, "No insertion from a formula line");
    await tap("back", "ok");
    assert.equal(await input.inputValue(), "sin(1)");
    assert.equal(await page.locator("#sciEntryNotice").isVisible(), false);
  });
}

export async function verifyWorksheetInsertGuards(browser, server) {
  await worksheet(browser, server, async ({ page, input, menu, notice, caret, state, tap, draft, submit, insert }) => {
    await submit("1/3");
    await submit("9");
    for (const [text, start] of [["23", 1], ["1.25", 2], ["1e-3", 3], ["Ans", 1], ["sin(1)", 3]]) {
      await draft(text, start);
      await insert();
      await notice.waitFor();
      assert.equal(await notice.textContent(), I18N_CATALOGS.en["sci.insertPosition"]);
      assert.deepEqual(await caret(), [text, start, start]);
    }
    await draft("1".repeat(4096), 4096);
    await insert();
    await notice.waitFor();
    assert.equal(await input.inputValue(), "1".repeat(4096));

    // Pause only the literal round trip, after the stored claim passed.
    // Resolve it after a new edit or deletion. Neither permits an insertion.
    await page.evaluate(() => {
      const send = Worker.prototype.postMessage;
      Worker.prototype.postMessage = function (message, ...rest) {
        if (message?.op !== "calc.scientific.document" || --window.untilHold !== 0)
          return send.call(this, message, ...rest);
        window.releaseOperand = () => new Promise(resolve => {
          window.releaseOperand = null;
          const arrived = event => {
            if (event.data.id !== message.id) return;
            this.removeEventListener("message", arrived);
            requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)));
          };
          this.addEventListener("message", arrived);
          send.call(this, message, ...rest);
        });
      };
    });
    for (const [action, text] of [["type", "2+*3"], ["move", "3+*4"], ["focus", "4+*5"], ["delete", "5+*6"]]) {
      await draft(text, 2);
      await page.evaluate(() => { window.untilHold = 2; });
      await insert();
      await page.waitForFunction(() => Boolean(window.releaseOperand));
      if (action === "type") await input.fill("777");
      if (action === "move") await input.evaluate(e => e.setSelectionRange(0, 0));
      if (action === "focus") await page.locator('[data-key-id="5"]').focus();
      if (action === "delete") {
        await tap("tools");
        await menu.getByRole("button", { name: "Delete row 1", exact: true }).tap();
      }
      const before = await caret();
      await page.evaluate(() => window.releaseOperand());
      assert.deepEqual(await caret(), before, action);
      if (action === "focus") assert.equal(await page.evaluate(() => document.activeElement.dataset.keyId), "5");
      assert.equal(await notice.isVisible(), false);
    }
    await page.waitForFunction(() =>
      JSON.parse(localStorage.getItem("pcalc:instrument:main")).document.worksheet.length === 1);
    assert.equal((await state()).worksheet[0].source, "9");
  });

  await worksheet(browser, server, async ({ page, notice, caret, draft, state, submit, insert }) => {
    const [, value] = await submit("1/3");
    await submit("9");
    // Modify a saved proof only in this disposable browser profile. An older
    // answer that fails either verification must leave its neighbors intact.
    await page.addInitScript(() => {
      const patch = sessionStorage.getItem("claim");
      if (!patch) return;
      const key = "pcalc:instrument:main";
      const record = JSON.parse(localStorage.getItem(key));
      Object.assign(record.document.worksheet[0], JSON.parse(patch));
      localStorage.setItem(key, JSON.stringify(record));
    });
    for (const [decimal, exact] of [[value, "1/2"], [value, "A"], [value.slice(0, -1) + "4", "1/3"]]) {
      await page.evaluate(change => sessionStorage.setItem("claim", JSON.stringify(change)), { value: decimal, exact });
      await page.reload();
      await page.waitForSelector("html[data-engine-ready=true]");
      const old = (await state()).worksheet[0];
      assert.deepEqual([old.value, old.exact], [decimal, exact]);
      await draft("2+*3", 2);
      await insert();
      await notice.waitFor();
      assert.equal(await notice.textContent(), I18N_CATALOGS.en["sci.insertUnverified"]);
      assert.deepEqual(await caret(), ["2+*3", 2, 2]);
      assert.equal((await state()).calculator.ans, "9");
    }
  });
}

export async function verifyWorksheetInsertLocales(browser, server) {
  await worksheet(browser, server, async ({ page, menu, button, notice, caret, tap, draft, submit, highlight }) => {
    await tap("settings");
    for (const [id, index] of [["display", 0], ["size", 0], ["size", 2]])
      await menu.locator('[data-setting="' + id + '"]').nth(index).evaluate(e => e.click());
    await tap("back", "back", "back");
    assert.equal(await page.locator("#sciLcd").getAttribute("data-lcd-size"), "130");
    await submit("1/3");
    await submit("9");
    for (const lang of SHIPPING_LOCALES) {
      await page.evaluate(value => {
        const select = document.getElementById("settingsLangSelect");
        select.value = value;
        select.dispatchEvent(new Event("change", { bubbles: true }));
      }, lang);
      await page.waitForFunction(l => document.documentElement.lang === l, lang);
      await draft("23", 1);
      await highlight();
      await tap("tools");
      const action = button(lang);
      await action.scrollIntoViewIfNeeded();
      const visible = el => el.evaluate(e => {
        const b = e.getBoundingClientRect(), frame = document.getElementById("sciLcdViewport").getBoundingClientRect();
        return b.height > 0 && b.top >= frame.top - 1 && b.bottom <= frame.bottom + 1 &&
          b.left >= frame.left - 1 && b.right <= frame.right + 1 && e.scrollWidth <= e.clientWidth + 1 &&
          e.scrollHeight <= e.clientHeight + 1;
      });
      assert.equal(await visible(action), true, lang + " command");
      await action.tap();
      await notice.waitFor();
      assert.equal(await notice.textContent(), I18N_CATALOGS[lang]["sci.insertPosition"]);
      assert.equal(await visible(notice), true, lang + " warning");
      assert.deepEqual(await caret(), ["23", 1, 1]);
      assert.equal(await notice.getAttribute("role"), "alert");
    }
  });
}
