// Exercise the built calculator through the keyboard and the on-screen deck.
// Decimal34 requests carry strings. The 3D graph receives binary64 numbers.
import assert from "node:assert/strict";
import { preferLastApp } from "./instrument-start-qa.mjs";

const decimalComma = new Set(["de", "it", "es", "pt-BR", "tr", "fr", "ru"]);
const dotGroup = new Set(["de", "it", "es", "pt-BR", "tr"]);
const languages = [...decimalComma, "en", "ar", "ja", "zh-Hans", "ko"];

async function decimalPage(browser, server, lang) {
  const page = await browser.newPage({ viewport: { width: 1330, height: 930 } });
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  await page.addInitScript(() => {
    window.decimalRequests = [];
    const send = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (message, ...args) {
      if (message?.op && typeof message.req === "string")
        window.decimalRequests.push({ op: message.op, body: message.req });
      return send.call(this, message, ...args);
    };
  });
  await page.goto(server.url + "/?view=scientific&lang=" + lang);
  await page.waitForSelector("html[data-engine-ready=true]");
  assert.equal(await page.locator("html").getAttribute("lang"), lang);
  const lcd = page.locator("#sciLcdViewport");
  const field = selector => lcd.locator(selector);
  const key = async id => page.locator('[data-key-id="' + id + '"]').click();
  const open = async app => {
    await key("home");
    await page.locator('#sciHomeGrid [data-app="' + app + '"]').click();
  };
  const request = async (op, action) => {
    await page.evaluate(() => { window.decimalRequests.length = 0; });
    await action();
    await page.waitForFunction(op => window.decimalRequests.some(r => r.op === op) ||
      document.querySelector("#sciLcdViewport [role=alert]:not(:empty)"), op);
    const raw = await page.evaluate(op => window.decimalRequests.find(r => r.op === op)?.body, op);
    assert(raw, lang + " missing " + op + " " + await lcd.innerText());
    return JSON.parse(raw);
  };
  return { page, field, key, open, request, errors };
}

export async function verifyDecimalDeck(browser, server) {
  const failures = [];
  for (const lang of languages) {
    const { page, field, key, open, request, errors } = await decimalPage(browser, server, lang);
    try {
      const rows = {};
      const local = decimalComma.has(lang) ? "4,125" : "4.125";
      async function enter(app, selector, op, read, setup, submit = () => key("exe")) {
        await open(app);
        await setup?.();
        const input = field(selector);
        await input.fill("");
        for (const digit of ["4", "decimal", "1", "2", "5"]) await key(digit);
        const displayed = await input.inputValue();
        const sent = read(await request(op, submit));
        rows[app] = { displayed, sent };
        if (displayed !== (app === "calculate" ? "4.125" : local) ||
            sent !== (app === "graph3d" ? 4.125 : "4.125"))
          failures.push({ lang, app, displayed, sent });
      }
      await enter("calculate", "#sciExprInput", "calc.scientific.document", r => r.root.value);
      await enter("equation", "#sci-equation-a", "calc.equation", r => r.coefficients[0],
        () => field("#sci-equation-example").click(), () => key("ok"));
      await enter("inequality", '[data-field="a2"]', "calc.inequality.solve", r => r.coefficients[0],
        async () => {
          await field('[data-field="a1"]').fill("0");
          await field('[data-field="a0"]').fill("-1");
        }, () => key("ok"));
      await enter("recursion", '[data-field="seeds"]', "calc.recurrence.table", r => r.rules[0].seeds[0],
        () => field('[data-field="rhs"]').fill("a(n)+1"));
      await enter("financial", '[data-finance-field="pv"]', "financial.calculate", r => r.pv);
      await enter("graph3d", '[data-g3-field="radius"]', "graph3d.scene", r => r.objects[0].radius,
        () => field('[data-g3-field="kind"]').selectOption("sphere"),
        () => field('[data-g3-action="draw"]').click());
      console.log("decimal keys", lang, JSON.stringify(rows));
      assert.deepEqual(errors, []);
    } finally {
      await page.close();
    }
  }
  assert.deepEqual(failures, []);
}

// Playwright's stock NumpadDecimal can generate Delete when Num Lock is
// off. Set the Num Lock-on text explicitly in Chromium. Other engines use
// a cancelable DOM event and browser text insertion for the default action.
async function numericKey(page, input, key) {
  await input.focus();
  if (page.context().browser()?.browserType().name() === "chromium") {
    const cdp = await page.context().newCDPSession(page);
    try {
      for (const type of ["keyDown", "keyUp"])
        await cdp.send("Input.dispatchKeyEvent", { type, key, code: "NumpadDecimal",
          text: type === "keyDown" ? key : "", windowsVirtualKeyCode: 110, isKeypad: true });
    } finally { await cdp.detach(); }
  } else {
    const insert = await input.evaluate((el, key) => el.dispatchEvent(new KeyboardEvent("keydown",
      { bubbles: true, cancelable: true, key, code: "NumpadDecimal", location: 3 })), key);
    if (insert) await page.keyboard.insertText(key);
  }
}

// Model the browser's paste event and default text edit without touching
// the system clipboard. Use the selection, not a direct value assignment.
async function pasteNumber(input, text) {
  await input.evaluate((el, value) => {
    const data = new DataTransfer();
    data.setData("text/plain", value);
    const options = { bubbles: true, cancelable: true, inputType: "insertFromPaste", data: value };
    if (!el.dispatchEvent(new ClipboardEvent("paste", { ...options, clipboardData: data }))) return;
    if (!el.dispatchEvent(new InputEvent("beforeinput", options))) return;
    el.setRangeText(value, el.selectionStart, el.selectionEnd, "end");
    el.dispatchEvent(new InputEvent("input", { ...options, cancelable: false }));
  }, text);
}

export async function verifyDecimalKeyboard(browser, server) {
  for (const lang of languages) {
    const { page, field, key, open, request, errors } = await decimalPage(browser, server, lang);
    try {
      await open("financial");
      const pv = field('[data-finance-field="pv"]');
      const local = decimalComma.has(lang) ? "4,125" : "4.125";
      const grouped = dotGroup.has(lang) ? "4.125,75" : decimalComma.has(lang) ? "4 125,75" : "4,125.75";
      const ambiguous = dotGroup.has(lang) ? "4125" : "4.125";
      const sent = [];
      const check = async (display, canonical) => {
        assert.equal(await pv.inputValue(), display, lang);
        const result = await request("financial.calculate", () => key("exe"));
        assert.equal(result.pv, canonical, lang + " " + display);
        sent.push(result.pv);
        await page.locator('[data-lcd-app="financial"][data-lcd-tab="result"]').waitFor();
        await key("prev");
      };
      for (const point of [".", ","]) {
        await pv.fill("4X125");
        await pv.evaluate(el => el.setSelectionRange(1, 2, "backward"));
        await numericKey(page, pv, point);
        assert.deepEqual(await pv.evaluate(el => [el.selectionStart, el.selectionEnd]), [2, 2]);
        await check(local, "4.125");
      }
      await pv.fill("");
      await pv.pressSequentially("4.125");
      await check("4.125", ambiguous);
      await pv.fill("");
      await pv.pressSequentially(local);
      await check(local, "4.125");
      for (const [text, value] of [["4.125", ambiguous], [grouped, "4125.75"],
        ["−٤٫١٢٥", "-4.125"], ["４．１２５", ambiguous], ["۴.۱۲۵", ambiguous]]) {
        await pv.fill("");
        await pasteNumber(pv, text);
        await check(text, value);
      }
      await open("calculate");
      const expr = field("#sciExprInput");
      await expr.fill("4");
      await numericKey(page, expr, ",");
      await expr.pressSequentially("125");
      assert.equal(await expr.inputValue(), "4.125");
      await expr.fill("log(10");
      await expr.press(",");
      assert.equal(await expr.inputValue(), "log(10,", "Keep function commas");
      await open("stat");
      const cell = field('[data-stat-field="value"]');
      const saved = [];
      for (const method of ["mixed", "keypad", "paste", "formula"]) {
        await cell.fill("");
        if (method === "paste") await pasteNumber(cell, "4.125");
        else if (method === "keypad") {
          await cell.press("4");
          await numericKey(page, cell, ".");
          await cell.pressSequentially("125");
        } else {
          for (const button of ["4", "decimal", "1"]) await key(button);
          await cell.pressSequentially("25");
          if (method === "formula")
            for (const button of ["plus", "1", "decimal", "5"]) await key(button);
        }
        await key("exe");
        saved.push(method === "paste" ? ambiguous : method === "formula" ? "5.625" : "4.125");
        await page.waitForFunction(n =>
          JSON.parse(localStorage.getItem("pcalc:instrument:main:lists:1"))?.lists[0].values.length === n, saved.length);
        assert.deepEqual(await page.evaluate(() =>
          JSON.parse(localStorage.getItem("pcalc:instrument:main:lists:1")).lists[0].values), saved, lang + " " + method);
      }
      console.log("keyboard and paste", lang, JSON.stringify({ sent, saved }));
      assert.deepEqual(errors, []);
    } finally {
      await page.close();
    }
  }
}

export async function verifyDecimalHints(browser, server) {
  for (const lang of languages) {
    const { page, field, key, open, request, errors } = await decimalPage(browser, server, lang);
    const hint = page.locator("#decimal-reading");
    const receive = async (control, text, expected) => {
      await control.fill("");
      await pasteNumber(control, text);
      assert.equal(await control.inputValue(), text);
      if (expected) {
        await hint.filter({ hasText: expected }).waitFor({ timeout: 3000 });
        assert.equal(await hint.count(), 1);
        assert.equal(await hint.getAttribute("role"), "status");
        assert.equal(await hint.getAttribute("aria-atomic"), "true");
        assert((await control.getAttribute("aria-describedby"))?.split(/\s+/).includes("decimal-reading"));
        assert(await hint.evaluate(note => {
          const lcd = note.closest(".lcd-content")?.getBoundingClientRect();
          const rect = note.getBoundingClientRect();
          return note.scrollWidth <= note.clientWidth + 1 &&
            (!lcd || (rect.top >= lcd.top - 1 && rect.bottom <= lcd.bottom + 1));
        }), lang + " clipped reading for " + text);
      } else {
        assert.equal(await hint.count(), 0, lang + " unexpected hint for " + text);
      }
    };
    try {
      await open("financial");
      const pv = field('[data-finance-field="pv"]');
      const grouped = dotGroup.has(lang);
      await receive(pv, "4.125", grouped ? "4125" : null);
      if (grouped) {
        assert((await hint.innerText()).includes("4,125"));
        for (const raw of ["4.125,5", "4.125.000", "4.1250", "4.125e0", "٤٫١٢٥", "1.2.3"])
          await receive(pv, raw, null);
        await receive(pv, "−４．１２５", "-4125");
        await receive(pv, "٤.١٢٥", "4125");
        await receive(pv, "4.125", "4125");
      }
      const finance = await request("financial.calculate", () => key("exe"));
      assert.equal(finance.pv, grouped ? "4125" : "4.125", lang);
      await page.locator('[data-lcd-app="financial"][data-lcd-tab="result"]').waitFor();
      await key("prev");
      await pv.focus();
      if (grouped) {
        await hint.filter({ hasText: "4125" }).waitFor({ timeout: 3000 });
        await page.evaluate(() => {
          const select = document.getElementById("settingsLangSelect");
          select.value = "en";
          select.dispatchEvent(new Event("change", { bubbles: true }));
        });
        await page.waitForFunction(() => document.documentElement.lang === "en");
        assert.equal(await pv.inputValue(), "4125");
        assert.equal(await hint.count(), 0);
        await page.evaluate(lang => {
          const select = document.getElementById("settingsLangSelect");
          select.value = lang;
          select.dispatchEvent(new Event("change", { bubbles: true }));
        }, lang);
        await page.waitForFunction(lang => document.documentElement.lang === lang, lang);
      }
      await open("calculate");
      await receive(field("#sciExprInput"), "4.125", null);
      if (lang === "de") {
        await page.setViewportSize({ width: 390, height: 844 });
        await open("equation");
        const coeff = field("#sci-equation-a");
        const before = await coeff.getAttribute("aria-describedby");
        await receive(coeff, "4.125", "4125");
        assert((await coeff.getAttribute("aria-describedby")).includes(before));
        await receive(coeff, "4,125", null);
        assert.equal(await coeff.getAttribute("aria-describedby"), before);
        await open("matrix");
        await receive(field("#sci-matrix-A00"), "4.125", "4125");
        await open("recursion");
        const seeds = field('[data-field="seeds"]');
        await receive(seeds, "2; −4.125; 5.003", "[2]");
        const note = await hint.innerText();
        for (const expected of ["-4125", "-4,125", "[3]", "5003", "5,003"]) assert(note.includes(expected), note);
        await receive(seeds, "2; −4,125", null);
        await open("stat");
        const data = field('[data-stat-field="value"]');
        await receive(data, "4.125", "4125");
        await data.fill("");
        for (const button of ["4", "decimal", "1", "2", "5"]) await key(button);
        assert.equal(await hint.count(), 0, "A point entered with the keypad is unambiguous");
        await open("graph3d");
        await field('[data-g3-field="kind"]').selectOption("sphere");
        await receive(field('[data-g3-field="radius"]'), "4.125", "4125");
        await page.goto(server.url + "/?view=units&lang=de");
        await page.waitForSelector("html[data-engine-ready=true]");
        const units = page.locator("#unitsValueInput");
        await receive(units, "4.125", "4125");
        await page.locator("#card-units [data-unit-quick]").first().evaluate(button => button.click());
        assert.equal(await hint.count(), 0, "A preset replaced this number");
        await receive(units, "4,125", null);
        await page.goto(server.url + "/?view=percent&lang=de");
        await page.waitForSelector("html[data-engine-ready=true]");
        const percent = page.locator("#changeOrig");
        await receive(percent, "4.125", "4125");
        await receive(percent, "4,125", null);
      }
      console.log("grouped input", lang, JSON.stringify({ hint: grouped, pv: finance.pv }));
      assert.deepEqual(errors, []);
    } finally { await page.close(); }
  }
}

export async function verifyDecimalGraph(browser, server) {
  const { page, field, key, open, request, errors } = await decimalPage(browser, server, "de");
  const menu = name => page.locator("#sciLcdMenu").getByRole("button", { name, exact: true }).click();
  const plot = () => field(".ig-canvas:not([aria-busy])").waitFor();
  const input = name => field('[data-graph-field="' + name + '"]');
  const hint = page.locator("#decimal-reading");
  try {
    await open("graph");
    await plot();
    await key("prev");
    await input("y0").fill("x");
    await input("y1").fill("");
    await key("exe");
    await field(".ig-window[data-review]").waitFor();
    await input("xMax").fill("4.125");
    await hint.filter({ hasText: "4125" }).waitFor();
    await input("xMax").fill("4");
    await numericKey(page, input("xMax"), ".");
    await input("xMax").pressSequentially("125");
    assert.equal(await input("xMax").inputValue(), "4,125");
    assert.equal(await hint.count(), 0);
    await key("exe");
    await plot();
    for (const method of ["deck", "paste", "keyboard"]) {
      await key("tools");
      await menu("G-Solv");
      await menu("Y-Cal");
      const x = input("input");
      await x.fill("");
      if (method === "paste") await pasteNumber(x, "1.625");
      else if (method === "keyboard") {
        await x.press("1");
        await numericKey(page, x, ".");
        await x.pressSequentially("625");
      } else {
        for (const digit of ["1", "decimal", "6", "2", "5"]) await key(digit);
      }
      const ambiguous = method === "paste";
      if (ambiguous) await hint.filter({ hasText: "1625" }).waitFor();
      else assert.equal(await hint.count(), 0);
      assert.equal(await x.inputValue(), ambiguous ? "1.625" : "1,625");
      const solve = await request("graph.solve", () => key("exe"));
      assert.equal(solve.action, "yCal");
      assert.equal(solve.input, ambiguous ? 1625 : 1.625);
      assert.equal(solve.window.xMax, 4.125);
      await plot();
      console.log("Y-Cal", method, JSON.stringify({ x: solve.input, xMax: solve.window.xMax }));
    }
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
}

export async function verifyGroupedDraft(browser, server) {
  const { page, field, key, open, request, errors } = await decimalPage(browser, server, "de");
  try {
    await preferLastApp(page);
    await open("financial");
    const pv = field('[data-finance-field="pv"]');
    await pv.fill("4.125");
    await page.locator("#decimal-reading").filter({ hasText: "4125" }).waitFor();
    await page.waitForFunction(() => {
      const saved = JSON.parse(localStorage.getItem("pcalc:instrument:main"))?.document.forms?.financial;
      return saved?.numberLocales?.pv === "de" && saved?.fields?.pv === "4.125";
    });
    await page.goto(server.url + "/?view=scientific&lang=en");
    await page.waitForSelector("html[data-engine-ready=true]");
    assert.equal(await pv.inputValue(), "4125");
    assert.equal(await page.locator("#decimal-reading").count(), 0);
    assert.equal((await request("financial.calculate", () => key("exe"))).pv, "4125");
    assert.deepEqual(errors, []);
    console.log("Saved German 4.125 reopened as English 4125 with equal request");
  } finally { await page.close(); }
}
