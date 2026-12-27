// Enter matrices on the actual instrument. Observe worker traffic without
// replacing any request, reply, calculation or register contents.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { preferLastApp } from "./instrument-start-qa.mjs";

const two = "0.6666666666666666666666666666666667";
const minus = "-0.3333333333333333333333333333333333";
const decimals = [[two, minus], [minus, two]];
const fractions = [["2/3", "-1/3"], ["-1/3", "2/3"]];
const original = [["2", "1"], ["1", "2"]];
const asLatin = text => text.replace(/[٠-٩]/g, c => c.charCodeAt(0) - 1632).replaceAll("−", "-");

async function check(browser, server, run, lang = "en", phone = false) {
  const page = await browser.newPage({
    viewport: phone ? { width: 360, height: 740 } : { width: 1366, height: 900 },
    hasTouch: phone, isMobile: phone && browser.browserType().name() !== "firefox", reducedMotion: "reduce",
  });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  page.setDefaultTimeout(7500);
  try {
    await page.addInitScript(() => {
      window.inverseCalls = [];
      Object.defineProperty(navigator, "clipboard", { configurable: true,
        value: { writeText: async text => { window.copiedInverse = text; } } });
      const send = Worker.prototype.postMessage;
      Worker.prototype.postMessage = function (message, ...rest) {
        if (message.op === "calc.matrix") window.inverseCalls.push(JSON.parse(message.req));
        return send.call(this, message, ...rest);
      };
    });
    const key = async (...names) => {
      for (const name of names) {
        const button = page.locator('[data-key-id="' + name + '"]');
        if (phone) await button.tap();
        else await button.click();
      }
    };
    const lcd = page.locator("#sciLcdViewport");
    const field = id => lcd.locator("#sci-matrix-" + id);
    const answer = lcd.locator(".matrix-answer");
    const primary = answer.locator(":scope > .matrix-scroll").first();
    const cells = async () => primary.locator(".book-matrix-row").evaluateAll(rows =>
      rows.map(row => Array.from(row.children, cell => cell.textContent))).then(rows =>
      rows.map(row => row.map(asLatin)));
    const calls = () => page.evaluate(() => window.inverseCalls);
    const bank = async () => {
      await page.waitForSelector("html[data-session-state=saved]", { state: "attached" });
      return page.evaluate(() => JSON.parse(localStorage.getItem("pcalc:instrument:main")).document.forms.matrix.bank);
    };
    const language = JSON.parse(readFileSync(new URL("../web/i18n/" + lang + ".json", import.meta.url), "utf8"));
    const open = async () => {
      await key("home", "comma");
      await field("action").waitFor();
      // From the first coefficient move toward Operation, then choose A⁻¹.
      for (let i = 0; i < 6 && !await field("action").evaluate(n => n === document.activeElement); i++)
        await key("up");
      assert.ok(await field("action").evaluate(n => n === document.activeElement), "Operation must be reachable");
      await key("ok", "6");
      assert.equal(await field("action").inputValue(), "inverse");
    };
    const enter = async (rows, first = false) => {
      if (!first) await key("prev");
      await field("A00").click();
      for (const value of rows.flat()) {
        await key("ac");
        if (/^\d+$/.test(value)) await key(...value);
        else await page.keyboard.insertText(value);
        await key("exe");
      }
    };
    await page.goto(server.url + "/?view=scientific&lang=" + lang + "&scale=" + (phone ? "150" : "100") +
      "&digits=" + (lang === "ar" ? "arabic-indic" : "latin"));
    await page.waitForSelector("html[data-engine-ready=true]", { state: "attached" });
    await run({ page, lcd, field, key, answer, primary, open, enter, cells, calls, bank, language });
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}

export async function verifyInverseKeys(browser, server) {
  for (const [lang, phone] of [["en", false], ["de", true], ["ar", true], ["ja", true]]) {
    await check(browser, server, async ({ page, key, open, field, cells, answer, primary, calls, bank, language }) => {
      await open();
      assert.equal(await field("size").inputValue(), "2");
      assert.equal(await field("matrixMode").inputValue(), "real");
      await key("2", "exe", "1", "exe", "1", "exe", "2", "exe");
      await answer.waitFor();
      assert.deepEqual(await cells(), fractions, lang);
      const drawn = await primary.locator("[role=math]").first().getAttribute("aria-label");
      await key("shift", "exp10");
      await page.waitForFunction(() => window.copiedInverse);
      const copy = await page.evaluate(() => window.copiedInverse);
      assert.equal(copy.split("\n")[0], drawn, lang + " keeps every matrix fraction in one line");
      assert.deepEqual(await cells(), fractions, lang);
      assert.deepEqual(await calls(), [{ action: "inverse", a: original }]);
      assert.ok(await primary.evaluate(n => n.scrollWidth <= n.clientWidth + 1), "Fractions should fit");
      assert.equal(await answer.locator(".matrix-decimal summary").textContent(), language["sci.formatDecimal"]);
      assert.deepEqual((await bank()).mat.Ans, decimals);
      await key("format");
      assert.equal(await answer.locator(".matrix-exact summary").textContent(), language["sci.exactValues"]);
      const shown = await cells();
      assert.match(shown[0][0], /^0[.,٫]666/);
      assert.match(shown[1][0], /^-0[.,٫]333/);
      await key("format");
      assert.deepEqual(await cells(), fractions);
      assert.equal((await calls()).length, 1, "Display changes must not solve the matrix again");
      assert.deepEqual((await bank()).mat.Ans, decimals);
    }, lang, phone);
  }
}

export async function verifyInverseSettings(browser, server) {
  await check(browser, server, async ({ page, key, open, enter, cells, calls, answer, bank }) => {
    const menu = page.locator("#sciLcdMenu");
    await key("settings", "3", "5", "2", "back");
    await open();
    await enter([["1", "2"], ["2", "7"]], true);
    await answer.waitFor();
    assert.deepEqual(await cells(), [["2 1/3", "-2/3"], ["-2/3", "1/3"]]);
    const initial = await bank();
    await key("shift", "format");
    assert.deepEqual(await menu.locator("button").allTextContents(),
      ["Exact", "Decimal", "Improper fraction", "Mixed fraction"]);
    await key("3");
    assert.equal((await cells())[0][0], "7/3");
    await key("settings", "7", "2", "back");
    await key("format");
    assert.deepEqual(await menu.locator("button").allTextContents(),
      ["Exact", "Decimal", "Improper fraction", "Mixed fraction"]);
    await key("4");
    await key("settings", "7", "1", "back");
    assert.equal((await cells())[0][0], "2 1/3");
    await key("settings", "3", "2", "3", "back");
    assert.equal((await cells())[0][0], "2.33");
    await key("format");
    assert.equal((await cells())[0][0], "2 1/3");
    await key("format");
    assert.equal((await cells())[0][0], "2.33");
    assert.equal((await calls()).length, 1);
    assert.deepEqual(await bank(), initial);
    await key("settings", "3", "1", "1", "back");
    assert.equal((await cells())[0][0], "2 1/3");
    await key("shift", "format", "2");
    assert.ok((await cells())[0][0].startsWith("2.333"));
    await enter(original);
    await answer.waitFor();
    assert.deepEqual(await cells(), fractions, "A temporary decimal choice ends with the answer");
    assert.equal((await calls()).length, 2);
  });
}

export async function verifyInverseLimits(browser, server) {
  await check(browser, server, async ({ page, key, open, field, lcd, answer, cells, calls, bank }) => {
    await open();
    const submit = async rows => {
      for (const [i, v] of rows.flat().entries())
        await field(["A00", "A01", "A10", "A11"][i]).fill(v);
      await key("exe");
    };
    for (const source of ["√2", "1/3", "π", "sqrt(4)", "2/1", "3.00000000000000000000000000000000001"]) {
      await submit([[source, "0"], ["0", "3"]]);
      await answer.waitFor();
      assert.equal(await answer.locator(".matrix-exact,.matrix-decimal").count(), 0, source);
      assert.ok((await cells())[1][1].startsWith("0.333"), source);
      if (source === "1/3") {
        const before = await calls();
        await key("format", "shift", "format");
        assert.equal(await page.locator("#sciLcdMenu").isVisible(), false);
        assert.equal(await answer.locator(".matrix-exact,.matrix-decimal").count(), 0);
        assert.deepEqual(await calls(), before);
      }
      await key("prev");
    }
    await submit([["123456789", "0"], ["0", "3"]]);
    await answer.waitFor();
    assert.equal(await answer.locator(".matrix-decimal").count(), 0);
    await answer.locator(".matrix-exact summary").click();
    assert.equal(await answer.locator(".matrix-exact td").first().textContent(), "1/123456789");
    await key("format");
    assert.equal((await cells())[0][0], "1/123456789");
    await key("prev");
    await submit([["1", "1"], ["1", "1"]]);
    await lcd.locator(".field-error:not(:empty)").waitFor();
    assert.equal(await answer.count(), 0);
    const previous = await bank(), n = (await calls()).length;
    await submit([["1/0", "0"], ["0", "1"]]);
    await lcd.locator(".field-error:not(:empty)").waitFor();
    assert.equal((await calls()).length, n);
    assert.equal(await answer.count(), 0);
    assert.deepEqual(await bank(), previous);
  });
}

export async function verifyInverseDecimals(browser, server) {
  for (const [lang, typed] of [["en", "-1.25"], ["de", "−1,25"], ["ar", "−١٫٢٥"], ["ja", "－１．２５"]]) {
    await check(browser, server, async ({ key, field, open, answer, cells, bank, calls }) => {
      await open();
      for (const [id, value] of Object.entries({ A00: typed, A01: "0", A10: "0", A11: "2" }))
        await field(id).fill(value);
      await key("exe");
      await answer.waitFor();
      assert.equal(await answer.locator(".matrix-decimal,.matrix-exact").count(), 0);
      assert.deepEqual(await cells(), [["-0.8", "0"], ["0", "0.5"]]);
      assert.deepEqual(await calls(), [{ action: "inverse", a: [["-1.25", "0"], ["0", "2"]] }]);
      await key("format");
      assert.deepEqual(await cells(), [["-4/5", "0"], ["0", "1/2"]]);
      await key("format");
      assert.deepEqual(await cells(), [["-0.8", "0"], ["0", "0.5"]]);
      assert.equal((await calls()).length, 1);
      assert.deepEqual((await bank()).mat.Ans, [["-0.8", "0"], ["0", "0.5"]]);
    }, lang);
  }
}

export async function verifyInverseRecall(browser, server) {
  await check(browser, server, async ({ page, open, field, key, answer, calls, cells, bank }) => {
    const history = () => page.evaluate(async () => {
      const { loadHistoryEntries } = await import("./src/main.js");
      return (await loadHistoryEntries()).entries.map(row => row.instrumentState);
    });
    await preferLastApp(page);
    await open();
    await field("size").selectOption("3");
    await field("A00").click();
    const source = [["2", "0", "0"], ["0", "3", "0"], ["0", "0", "4"]];
    for (const value of source.flat()) await key(value, "exe");
    await answer.waitFor();
    const proof = [["1/2", "0", "0"], ["0", "1/3", "0"], ["0", "0", "1/4"]];
    assert.deepEqual(await cells(), proof);
    const initial = await bank();
    assert.deepEqual(initial.mat.Ans, [["0.5", "0", "0"], ["0", minus.slice(1), "0"], ["0", "0", "0.25"]]);
    await page.waitForFunction(() => document.querySelectorAll("#historyList .history-item").length === 1);
    const recorded = await history();
    assert.equal(recorded.length, 1);
    assert.ok(recorded[0].result.includes(minus.slice(1)));
    assert.ok(recorded[0].result.includes("Exact values · [1/2, 0, 0] [0, 1/3, 0] [0, 0, 1/4]"));
    await key("format");
    assert.equal((await cells())[0][0], "0.5");
    assert.deepEqual(await history(), recorded);
    assert.deepEqual(await calls(), [{ action: "inverse", a: source }]);
    await page.reload();
    await page.waitForSelector("html[data-engine-ready=true]", { state: "attached" });
    await answer.waitFor();
    assert.deepEqual(await cells(), proof);
    assert.deepEqual(await bank(), initial);
    assert.deepEqual(await history(), recorded);
    await key("prev");
    await field("A00").fill("√2");
    await field("A22").click();
    await key("exe");
    await answer.waitFor();
    assert.equal(await answer.locator(".matrix-exact,.matrix-decimal").count(), 0);
    assert.ok((await cells())[0][0].startsWith("0.7071"));
    await page.waitForFunction(() => document.querySelectorAll("#historyList .history-item").length === 2);
    const next = await history();
    assert.ok(!next[0].result.includes("Exact values"));
    assert.deepEqual(next[1], recorded[0]);
  });
}

export async function verifyInversePreferences(browser, server) {
  await check(browser, server, async ({ key, open, enter, answer, cells, bank, calls }) => {
    await open();
    await enter([["1", "2"], ["2", "7"]], true);
    await answer.waitFor();
    assert.equal((await cells())[0][0], "7/3");
    const initial = await bank();
    // The standing fraction preference belongs to Calculate. Changing it
    // while the Matrix screen is away should update the saved presentation.
    await key("home", "1", "settings", "3", "5", "2", "back", "home", "comma");
    await answer.waitFor();
    assert.equal((await cells())[0][0], "2 1/3");
    await key("home", "1", "settings", "3", "5", "1", "back", "home", "comma");
    await answer.waitFor();
    assert.equal((await cells())[0][0], "7/3");
    assert.equal((await calls()).length, 1);
    assert.deepEqual(await bank(), initial);
  });
}
