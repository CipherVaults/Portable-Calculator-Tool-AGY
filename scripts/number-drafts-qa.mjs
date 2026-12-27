import { preferLastApp } from "./instrument-start-qa.mjs";
// Compare the requests produced by the built UI. Numeric values are
// strings for decimal34 and numbers for floating-point operations.
import assert from "node:assert/strict";
import { formatLocaleScalarInput } from "../web/src/locale-number.js";

const numberLanguages = ["de", "ja", "zh-Hans", "ko", "ar", "en", "fr", "ru", "es", "it", "pt-BR", "tr"];

async function verifyDraftPair(page, origin, from, to) {
  const key = id => page.evaluate(id => document.querySelector('[data-key-id="' + id + '"]').click(), id);
  const load = async lang => {
    await page.goto(origin + "/?view=scientific&scale=150&lang=" + lang);
    await page.waitForSelector("html[data-engine-ready=true]");
  };
  const switchTo = async target => {
    await page.evaluate(code => {
      const selector = document.getElementById("settingsLangSelect");
      selector.value = code;
      selector.dispatchEvent(new Event("change", { bubbles: true }));
    }, target);
    await page.waitForFunction(code => document.documentElement.lang === code, target);
  };
  const open = async app => {
    await key("home");
    await page.locator("#sciHomeGrid [data-app=" + app + "]").tap();
  };
  const stored = (app, id, value) => page.waitForFunction(([app, id, value, language]) => {
    const form = JSON.parse(localStorage.getItem("pcalc:instrument:main"))?.document?.forms?.[app];
    return form?.fields[id] === value && form?.numberLocales?.[id] === language;
  }, [app, id, value, from]);
  const calc = async operation => {
    await page.evaluate(() => { window.numberRequests.length = 0; });
    await key(["calc.equation", "calc.matrix"].includes(operation) ? "ok" : "exe");
    await page.waitForFunction(op => window.numberRequests.some(c => c.op === op) ||
      document.querySelector("#sciLcdViewport [role=alert]:not(:empty)"), operation);
    const request = await page.evaluate(op => window.numberRequests.find(c => c.op === op), operation);
    assert(request, from + " → " + to + " " + operation + " " + await page.locator("#sciLcdViewport").innerText());
    return request.args;
  };
  const control = name => page.locator("#sciLcdViewport " + name);
  const focus = field => field.evaluate(el => { el.focus(); el.setSelectionRange(1, 2); });
  const retained = async field => assert.deepEqual(await field.evaluate(el =>
    [el === document.activeElement, el.selectionStart, el.selectionEnd]), [true, 1, 2]);
  const value = { ja: "１．２３４", "zh-Hans": "１．２３４", ko: "１．２３４", ar: "١٫٢٣٤" }[from] ??
    formatLocaleScalarInput("1.234", from);
  await load(from);
  await preferLastApp(page);
  await open("equation");
  await control("#sci-equation-example").tap();
  const coefficient = control("#sci-equation-a");
  await coefficient.fill(value);
  await focus(coefficient);
  await switchTo(to);
  await retained(coefficient);
  assert.deepEqual((await calc("calc.equation")).coefficients, ["1.234", "-3", "2"]);
  await page.waitForSelector('[data-lcd-app="equation"][data-lcd-tab="result"]');

  await switchTo(from);
  await open("matrix");
  await control("#sci-matrix-example").tap();
  const cell = control("#sci-matrix-A00");
  await cell.fill(value);
  await control("#sci-matrix-matrixMode").selectOption("complex");
  await control("#sci-matrix-A01").fill(value + "-" + value + "i");
  await focus(cell);
  await switchTo(to);
  await retained(cell);
  const matrix = await calc("calc.matrix");
  assert.deepEqual(matrix.aComplex[0], [["1.234", "0"], ["1.234", "-1.234"]]);
  await page.waitForSelector('[data-lcd-app="matrix"][data-lcd-tab="result"]');

  await switchTo(from);
  await open("financial");
  const finance = name => control('[data-finance-field="' + name + '"]');
  const deposit = finance("pv");
  if (["ja", "zh-Hans", "ko"].includes(from)) {
    const cdp = await page.context().newCDPSession(page);
    const candidate = "－" + value;
    const compose = text => cdp.send("Input.imeSetComposition", {
      text, selectionStart: text.length, selectionEnd: text.length,
    });
    await deposit.fill("");
    await compose(candidate);
    await cdp.send("Input.insertText", { text: candidate });
    await stored("financial", "pv", candidate);
    await deposit.fill("");
    await compose(candidate);
    await switchTo(to);
    assert.equal(await deposit.inputValue(), candidate);
    assert(await deposit.evaluate(e => e === document.activeElement));
    await cdp.send("Input.insertText", { text: candidate });
    await page.waitForFunction(() =>
      document.querySelector('#sciLcdViewport [data-finance-field="pv"]').value === "-1,234");
    await cdp.detach();
  } else {
    await deposit.fill("-" + value);
    await focus(deposit);
    await switchTo(to);
    await retained(deposit);
  }
  assert.equal((await calc("financial.calculate")).pv, "-1.234");
  await page.waitForSelector('[data-lcd-app="financial"][data-lcd-tab="result"]');
  if (from !== "de") return;
  await key("prev");
  await switchTo(from);
  await finance("mode").selectOption("cash");
  const flows = "-1,234;2,345;3,456";
  await finance("flows").fill(flows);
  await stored("financial", "flows", flows);
  await load(to);
  assert.deepEqual((await calc("financial.calculate")).flows, ["-1.234", "2.345", "3.456"]);
  await page.waitForSelector('[data-lcd-app="financial"][data-lcd-tab="result"]');
  await switchTo(from);
  // Deliver the stored result after the user has returned to the editor.
  // A slower device must not jump back to the answer mid-selection.
  await page.evaluate(() => { window.holdNextEquation = true; });
  await open("equation");
  await page.waitForFunction(() => Boolean(window.releaseEquation));
  await key("prev");
  await coefficient.waitFor();
  await focus(coefficient);
  await page.evaluate(() => window.releaseEquation());
  const route = await page.locator("#card-scientific").getAttribute("data-lcd-tab");
  assert.equal(route, "coefficients", "A restored result moved the editor to " + route);
  await retained(coefficient);
  await key("next");
  await page.waitForSelector('[data-lcd-app="equation"][data-lcd-tab="result"]');
  await key("prev");
  await control("#sci-equation-action").selectOption("solver");
  const bindings = "H=1,234;T=2;G=9,8";
  await control("#sci-equation-bindings").fill(bindings);
  await stored("equation", "bindings", bindings);
  await load(to);
  const solved = await calc("calc.worksheet");
  assert.equal(solved.equation, "H = V*T - 0.5*G*T^2");
  assert.deepEqual(solved.bindings, { H: "1.234", T: "2", G: "9.8" });
  await page.waitForSelector('[data-lcd-app="equation"][data-lcd-tab="result"]');
  await switchTo(from);
  await open("recursion");
  await control('[data-field="seeds"]').fill("1,234; 2,345");
  await switchTo(to);
  assert.deepEqual((await calc("calc.recurrence.table")).rules[0].seeds, ["1.234", "2.345"]);
  await page.waitForSelector('[data-lcd-app="recursion"][data-lcd-tab="table"]');
  await switchTo(from);
  await open("inequality");
  await control('[data-field="model"]').selectOption("polynomial");
  await control('[data-field="coefficients"]').fill("1,234; 0; -1,234");
  await switchTo(to);
  assert.deepEqual((await calc("calc.inequality.solve")).coefficients, ["1.234", "0", "-1.234"]);
}

export async function verifyNumberDrafts(browser, server) {
  for (const from of numberLanguages) {
    const to = ["en", "ja", "zh-Hans", "ko", "ar"].includes(from) ? "de" : "ja";
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    try {
      await page.addInitScript(() => {
        window.numberRequests = [];
        const send = Worker.prototype.postMessage;
        Worker.prototype.postMessage = function(message, ...args) {
          if (message?.op && typeof message.req === "string")
            window.numberRequests.push({ op: message.op, args: JSON.parse(message.req) });
          if (window.holdNextEquation && message?.op === "calc.equation") {
            window.holdNextEquation = false;
            window.releaseEquation = () => new Promise(resolve => {
              const done = ev => {
                if (ev.data?.id !== message.id) return;
                this.removeEventListener("message", done);
                requestAnimationFrame(() => resolve());
              };
              this.addEventListener("message", done);
              send.call(this, message, ...args);
            });
            return;
          }
          return send.call(this, message, ...args);
        };
      });
      await verifyDraftPair(page, server.url, from, to);
      assert.deepEqual(errors, []);
    } finally {
      await page.close();
    }
  }
  console.log("Number drafts OK. Twelve languages, decimal coefficients, complex cells, deposits, saved flows, delayed result restoration, solver variables, recurrence and inequalities.");
}
