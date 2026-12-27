#!/usr/bin/env node
/* Exact answers through Ans, letters, lists, FORMAT, corrections, errors, a reload and History.
 * Usage: node scripts/exact-answers-qa.mjs [case names]   (PCT_BROWSER=chromium, firefox or webkit)
 * Another driver can call verifyExactAnswers(open), where open() gives a fresh profile with
 * evaluate(source), reload() and close(). Every expected value is worked out by hand. */
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";

const cases = {};

export function controls(page) {
  const run = (fn, ...args) => page.evaluate("(" + fn + ")(..." + JSON.stringify(args) + ")");
  async function until(what, fn, ...args) {
    const end = Date.now() + 15000;
    for (;;) {
      const got = await run(fn, ...args);
      if (got) return got;
      if (Date.now() > end) throw Error("Timed out: " + what + " " + JSON.stringify(await state()));
      await new Promise(r => setTimeout(r, 30));
    }
  }
  const state = () => run(() => {
    const id = name => document.getElementById(name), shown = e => e && e.getClientRects().length > 0;
    const d = JSON.parse(localStorage.getItem("pcalc:instrument:main") || "null")?.document;
    return { input: id("sciExprInput").value, rows: d?.worksheet?.length ?? 0, saved: d?.calculator.expression,
      answer: shown(id("sciExactDisplay")) ? id("sciExactDisplay").getAttribute("aria-label") : id("sciDisplay").textContent,
      exact: Boolean(shown(id("sciExactDisplay"))), error: shown(id("sciError")) ? id("sciError").textContent : "" };
  });
  const keys = (...ids) => run(ids => { for (const id of ids)
    document.querySelector('[data-key-id="' + CSS.escape(id) + '"]').click(); }, ids);
  const type = text => run(text => { const e = document.getElementById("sciExprInput");
    e.focus(); e.value = text; e.setSelectionRange(text.length, text.length);
    e.dispatchEvent(new InputEvent("input", { bubbles: true, data: text, inputType: "insertText" })); }, text);
  // A completed line is one more saved row. Wait for the save, not for a time.
  async function settled(count) {
    await until("line " + count, count => {
      const d = JSON.parse(localStorage.getItem("pcalc:instrument:main") || "null")?.document;
      return d?.worksheet?.length === count && d.calculator.evaluated &&
        d.calculator.expression === document.getElementById("sciExprInput").value;
    }, count);
    return (await state()).answer;
  }
  async function line(text) {
    const { rows } = await state();
    await keys("ac");
    await type(text);
    await keys("exe");
    return settled(rows + 1);
  }
  // Change the text of a recalled line. The number of lines stays the same.
  async function revise(text) {
    const { rows } = await state();
    await type(text);
    await keys("exe");
    await until("revised line", text => JSON.parse(localStorage.getItem("pcalc:instrument:main"))
      .document.worksheet.some(row => row.source === text), text);
    return settled(rows);
  }
  // Up visits each answer and formula. Left edits the highlighted
  // formula at its right edge. EXE follows the replay to its final answer.
  async function reviseFirst(text) {
    const { worksheet } = await document_();
    await keys(...Array(worksheet.length * 2).fill("up"));
    await until("the first formula", () => Boolean(document.querySelector(
      '[data-lcd-row="1"] [data-lcd-line="source"][data-lcd-selected]')));
    await keys("left");
    await until("the first line", source => {
      const input = document.getElementById("sciExprInput");
      return input.value === source && input.selectionStart === source.length && input.selectionEnd === source.length;
    }, worksheet[0].source);
    return revise(text);
  }
  async function press(ids, lines = 1) {
    const { rows } = await state();
    await keys(...ids.split(" "));
    return settled(rows + lines);
  }
  async function menu(...labels) {
    for (const label of labels)
      await until("menu " + label, label => {
        const hit = [...document.querySelectorAll("#sciLcdMenu button")].find(b => b.textContent.includes(label));
        hit?.click();
        return Boolean(hit);
      }, label);
  }
  const document_ = () => run(() => JSON.parse(localStorage.getItem("pcalc:instrument:main")).document);
  // Replace the saved document as an older version, a newer one or an edited file would.
  async function reopen(change = d => d) {
    await run(() => window.dispatchEvent(new Event("pagehide")));
    const next = change(await document_());
    await page.reload(next);
  }
  async function format(label) { await keys("shift", "format"); await menu(label); return (await state()).answer; }
  // Each [formula, answer] pair is one line typed after AC.
  async function lines(...steps) {
    for (const [text, want] of steps) assert.equal(await line(text), want, text);
  }
  // A line whose answer must be shown as a decimal, never as a fraction or root.
  async function decimal(text, start) {
    const answer = await line(text);
    assert.equal((await state()).exact, false, text + " shows " + answer);
    assert.ok(answer.startsWith(start), text + " shows " + answer);
  }
  // Decimal input and long fractions start in decimal form. FORMAT must
  // reveal the actual engine ratio, not a guess from the displayed digits.
  async function decimalFirst(text, shown, ratio) {
    assert.equal(await line(text), shown, text);
    assert.equal((await state()).exact, false, text);
    const before = await document_();
    assert.equal(before.worksheet.at(-1).exact, ratio);
    assert.equal(before.exacts.Ans, ratio);
    await keys("format");
    assert.equal((await state()).answer, ratio, text + " FORMAT");
    assert.deepEqual((await document_()).worksheet, before.worksheet);
  }
  return { run, until, state, keys, type, line, lines, decimal, decimalFirst, revise, reviseFirst, press, menu, reopen, format, document: document_ };
}

cases.keys = async ({ press, keys }) => {
  for (const [first, then, want] of [
    ["1 divide 3 exe", "times 3 exe", "1"], ["5 divide 3 0 exe", "divide 4 exe", "1/24"],
    ["1 divide 3 exe", "plus 1 exe", "4/3"], ["shift minus 1 divide 3 exe", "times 3 exe", "-1"],
    ["shift minus 5 divide 3 0 exe", "divide 4 exe", "-1/24"], ["shift minus 1 divide 3 exe", "plus 1 exe", "2/3"],
    // The unshifted subtraction key continues from Ans even after AC.
    ["1 divide 3 exe", "ac minus 1 exe", "-2/3"]]) {
    await keys("ac");
    await press(first);
    assert.equal(await press(then), want, first + " " + then);
  }
};
cases.quickKeys = async ({ press }) => {
  assert.equal(await press("1 divide 3 exe times 3 exe", 2), "1");
};
cases.letters = ({ lines }) => lines(
  ["1/3→A", "1/3"], ["A*3", "1"], ["-1/3→B", "-1/3"], ["B*3", "-1"], ["A+B", "0"], ["2/21→C", "2/21"],
  ["(A-C)*21", "5"], ["8^A", "2"], ["(-8)^A", "-2"]);
cases.rootsAndPi = ({ lines }) => lines(
  ["π", "pi"], ["Ans/2", "pi/2"], ["-π", "-pi"], ["Ans/2", "-pi/2"], ["√3", "sqrt(3)"], ["Ans*2", "2*sqrt(3)"],
  ["-√3", "-sqrt(3)"], ["Ans*2", "-2*sqrt(3)"], ["Ans^2", "12"]);
cases.typedDecimals = async ({ lines, decimalFirst }) => {
  await decimalFirst("0.3333333333", "0.3333333333", "3333333333/10000000000");
  await decimalFirst("Ans*3", "0.9999999999", "9999999999/10000000000");
  await lines(["1/3", "1/3"]);
  await decimalFirst("Ans+0.5", "0.8333333333", "5/6");
  await decimalFirst("0.1→A", "0.1", "1/10");
  await lines(["1/3→B", "1/3"]);
  await decimalFirst("A+B", "0.4333333333", "13/30");
};
cases.decimalReplay = async ({ lines, decimalFirst, reviseFirst, reopen, document, state }) => {
  await decimalFirst("0.5→A", "0.5", "1/2");
  await decimalFirst("A/3", "0.1666666667", "1/6");
  await reopen();
  await decimalFirst("Ans+1/6", "0.3333333333", "1/3");
  const before = (await document()).worksheet.map(r => [r.value, r.exact]);
  assert.equal(await reviseFirst("1/2→A"), "1/3");
  assert.deepEqual((await document()).worksheet.map(r => [r.value, r.exact]), before);
  await reopen();
  assert.equal((await state()).answer, "1/3");
  await lines(["A/3", "1/6"]);
  assert.equal(await reviseFirst("0.5→A"), "0.1666666667");
  assert.equal((await document()).exacts.Ans, "1/6");
};
cases.decimalMemory = async ({ lines, decimalFirst, keys, menu, reopen }) => {
  await decimalFirst("0.5", "0.5", "1/2");
  await keys("variable");
  await menu("B   ", "B ← Ans");
  await reopen();
  await decimalFirst("B/3", "0.1666666667", "1/6");
  await lines(["1/2→B", "1/2"], ["B/3", "1/6"]);
};
cases.rounded = async ({ decimal, keys, until }) => {
  await decimal("ln(2)", "0.693147");
  await decimal("Ans*2", "1.386294");
  await decimal("ln(2)→A", "0.693147");
  await decimal("A/3+1/3", "0.564382");
  // FORMAT must not offer a fraction for a rounded answer.
  await keys("shift", "format");
  const items = await until("FORMAT menu", () =>
    [...document.querySelectorAll("#sciLcdMenu button")].map(b => b.textContent).join("|"));
  assert.ok(items.includes("Decimal") && !/fraction|exact|mixed/i.test(items), items);
};
cases.angles = async ({ lines, decimal, reopen }) => {
  await lines(["90/3", "30"], ["sin(Ans)", "1/2"], ["asin(Ans)", "30"]);
  await reopen(d => { d.options.angleUnit = "rad"; return d; });
  await lines(["π/6", "pi/6"], ["sin(Ans)", "1/2"], ["asin(Ans)", "pi/6"], ["Ans→A", "pi/6"], ["cos(2A)", "1/2"]);
  // An answer is a number. It keeps no memory of the unit it was found in.
  await reopen(d => { d.options.angleUnit = "deg"; return d; });
  await decimal("sin(A)", "9.138395397176");
};
cases.format = async ({ line, lines, press, format, keys, state }) => {
  await line("7/3");
  assert.equal(await format("Mixed"), "2 1/3");
  // FORMAT converts this result. Settings > Number Format > Fraction
  // Result is the persistent choice for subsequent calculations.
  assert.equal(await press("plus 1 exe"), "10/3");
  await keys("settings", "3", "5", "2", "back");
  assert.equal((await state()).answer, "3 1/3");
  await line("7/3");
  assert.equal(await press("plus 1 exe"), "3 1/3");
  await keys("settings", "3", "5", "1", "back");
  await format("Decimal");
  assert.match(await line("1/3"), /^0\.3333333333/);
  assert.equal(await press("times 3 exe"), "1");
  await line("1/3→A");
  await keys("format");
  assert.equal((await state()).answer, "1/3");
  await lines(["A*3", "1"]);
};
// Every form that FORMAT offers, chosen after the answer and also before the first line.
const FORMATS = [
  // menu entry, 5/30 then /4, 1/3 then +1
  ["Exact", "1/24", "4/3"],
  ["Decimal", "0.04166666666666666666666666666666667", "1.333333333333333333333333333333333"],
  ["Improper", "1/24", "4/3"],
  ["Mixed", "1/24", "1 1/3"],
  ["Engineering", "41.66666666666666666666666666666667 × 10^-3", "1.333333333333333333333333333333333"],
  ["Degrees", "0° 2′ 30″", "1° 20′ 0″"],
];
function formats({ keys, press, menu, until }) {
  const shows = (name, want) => until(name + " to show " + want, want => {
    const pretty = document.getElementById("sciExactDisplay");
    const text = pretty.getClientRects().length ? pretty.getAttribute("aria-label") : document.getElementById("sciDisplay").textContent;
    // The LCD may leave out a zero exponent in Engineering form.
    return text.replace(/ × 10\^0$/, "") === want;
  }, want);
  const choose = async name => { await keys("shift", "format"); await menu(name); };
  const twelfth = async () => { await keys("ac"); await press("5 divide 3 0 exe"); await press("divide 4 exe"); };
  const third = async () => { await keys("ac"); await press("1 divide 3 exe"); await press("plus 1 exe"); };
  return { shows, choose, twelfth, third };
}
cases.formatAfter = async page => {
  const { keys, until } = page, { shows, choose, twelfth, third } = formats(page);
  for (const [index, chain] of [twelfth, third].entries()) {
    await chain();
    await keys("shift", "format");
    const offered = await until("FORMAT menu", () => [...document.querySelectorAll("#sciLcdMenu button")].map(b => b.textContent));
    assert.deepEqual(offered, ["Exact", "Decimal", "Improper fraction", "Mixed fraction",
      "Engineering", "Degrees, minutes, seconds", "Reverse ENG"]);
    await keys("back");
    for (const row of FORMATS) { await choose(row[0]); await shows(row[0], row[index + 1]); }
    // A reverse step moves the current decimal point three places left.
    // The next calculation starts at its own natural engineering exponent.
    await choose("Reverse ENG");
    await shows("Reverse ENG", index === 0 ? "0.04166666666666666666666666666666667"
      : "0.001333333333333333333333333333333333 × 10^3");
  }
};
cases.fractionReopen = async ({ lines, format, reopen, keys, state, press }) => {
  await keys("settings", "3", "5", "2", "back");
  await lines(["4/3", "1 1/3"]);
  assert.equal(await format("Improper"), "4/3");
  await reopen();
  assert.equal((await state()).answer, "1 1/3");
  assert.equal(await press("plus 1 exe"), "2 1/3");
  await keys("settings", "3", "5", "1", "back");
  await reopen();
  await lines(["4/3", "4/3"]);
};
cases.formatBefore = async page => {
  const { shows, choose, twelfth, third } = formats(page);
  await page.lines(["1/2", "1/2"]);
  for (const row of FORMATS) {
    await choose(row[0]);
    await twelfth();
    await shows(row[0], row[1]);
    await third();
    await shows(row[0], row[0] === "Mixed" ? "4/3" : row[2]);
  }
  await choose("Reverse ENG");
  await twelfth();
  await shows("Engineering", "41.66666666666666666666666666666667 × 10^-3");
  await third();
  await shows("Engineering", "1.333333333333333333333333333333333");
  await choose("Exact");
  await shows("Exact", "4/3");
};
cases.replaceLetter = async ({ lines, decimal, keys, menu }) => {
  await lines(["1/3→A", "1/3"], ["A*3", "1"]);
  await decimal("ln(2)→A", "0.693147");
  await decimal("A*3", "2.079441");
  await lines(["2/7→A", "2/7"], ["A*7", "2"], ["1/3", "1/3"]);
  await keys("variable");
  await menu("B   ", "B ← Ans");
  await lines(["B*3", "1"]);
};
cases.reload = async ({ lines, reopen }) => {
  await lines(["1/7→A", "1/7"], ["√2→B", "sqrt(2)"], ["1/3", "1/3"]);
  await reopen();
  await lines(["Ans*3", "1"], ["A*7", "1"], ["B^2", "2"]);
};
cases.olderSave = async ({ lines, decimal, reopen, state }) => {
  await lines(["1/3→A", "1/3"], ["1/3", "1/3"]);
  // The form that every version before this change wrote.
  await reopen(d => { delete d.exacts; for (const row of d.worksheet) delete row.exacts; return d; });
  assert.equal((await state()).answer, "1/3");
  await decimal("Ans/2", "0.1666666");
  await decimal("A/2", "0.1666666");
  await lines(["1/3→A", "1/3"], ["A*3", "1"]);
};
cases.damagedSave = async ({ lines, decimal, reopen }) => {
  for (const damage of ["1/4", "9".repeat(5000), "1/3)+(1", "2/6", 7, null, { n: 1 }]) {
    await lines(["1/3→A", "1/3"], ["1/3", "1/3"]);
    await reopen(d => { d.exacts = { Ans: damage, A: damage, B: "1/3", "<b>": "1/3" }; return d; });
    await decimal("Ans/2", "0.1666666");
    await decimal("A/2", "0.1666666");
  }
  await reopen(d => { d.exacts = "1/3"; for (const row of d.worksheet) row.exacts = [1]; return d; });
  await lines(["1/3", "1/3"], ["Ans*3", "1"]);
};
cases.error = async ({ lines, type, keys, until }) => {
  await lines(["1/3→A", "1/3"]);
  for (const bad of ["Ans/0", "Ans*", "tan(90)"]) {
    await keys("ac");
    await type(bad);
    await keys("exe");
    await until("message for " + bad, () => document.getElementById("sciError").getClientRects().length > 0);
  }
  await lines(["Ans*3", "1"], ["A*3", "1"]);
};
cases.lists = async ({ lines, line }) => {
  await lines(["1/3", "1/3"], ["{-8,27}^Ans", "{-2, 3}"]);
  // The list result leaves the scalar answer, 1/3, in Ans.
  await lines(["Ans*3", "1"], ["1/3→A", "1/3"]);
  await line("{3,6}*A");
  await lines(["A*3", "1"]);
};
cases.correction = async ({ lines, reviseFirst, document }) => {
  await lines(["1/3→A", "1/3"], ["A*3", "1"], ["Ans+1/7", "8/7"]);
  assert.equal(await reviseFirst("2/7→A"), "1");
  const rows = (await document()).worksheet.map(r => [r.source, r.exact]);
  assert.deepEqual(rows, [["2/7→A", "2/7"], ["A*3", "6/7"], ["Ans+1/7", "1"]]);
  await lines(["Ans+A", "9/7"]);
};
cases.history = async ({ lines, decimal, until }) => {
  await lines(["1/3→A", "1/3"], ["2/7", "2/7"]);
  await decimal("ln(2)→A", "0.693147");
  // Open the saved 2/7 again. A was still one third at that moment.
  await until("History", () => {
    const card = [...document.querySelectorAll("#historySection .hcard, #historySection [data-entry-id], #historySection li")]
      .find(e => e.textContent.includes("2/7") && !e.textContent.includes("ln"));
    const button = card?.querySelector(".hcard-replay-btn");
    button?.click();
    return Boolean(button);
  });
  await until("the restored line", () => document.getElementById("sciExprInput").value === "2/7");
  await lines(["Ans*7", "2"], ["A*3", "1"]);
};
cases.complex = async ({ lines, line, state, reopen }) => {
  await lines(["1", "1"]);
  await reopen(d => { d.options.complexMode = "rect"; return d; });
  await lines(["1/3→A", "1/3"], ["Ans*3", "1"]);
  // The engine proves complex answers too. A rounded one still shows no fraction.
  await lines(["A*i", "(1/3)i"], ["Ans*3", "i"]);
  const shown = await line("ln(2)*i");
  assert.ok(/^0\.693.*i$/.test(shown) && !(await state()).exact, shown);
  await lines(["A*3", "1"]);
};
cases.longFractions = async ({ lines, decimal, decimalFirst }) => {
  const top = "170141183460469231731687303715884105727";
  await decimalFirst(top + "/3", "5.671372782 × 10^37", top + "/3");
  await lines(["Ans*3", top]);
  await decimal("Ans+1", "1.70141183");
};

// Runs in the page. A changed envelope makes the leaving page keep its hands off.
export function storeDocument(next) {
  const key = "pcalc:instrument:main", old = JSON.parse(localStorage.getItem(key));
  localStorage.setItem(key, JSON.stringify({ version: 1, revision: old.revision + 1, document: next }));
}

export const verifyExactAnswers = (open, names = []) => runCases("Exact answers", cases, open, names);

export async function runCases(title, cases, open, names = []) {
  const chosen = Object.keys(cases).filter(name => !names.length || names.includes(name));
  let failed = 0;
  for (const name of chosen) {
    const page = await open();
    try {
      await cases[name](controls(page));
      console.log("ok    " + name);
    } catch (error) {
      failed++;
      console.log("FAIL  " + name + ": " + error.message.split("\n").slice(0, 6).join(" ").slice(0, 400));
    } finally {
      await page.close();
    }
  }
  if (failed) throw Error(title + ": " + failed + " of " + chosen.length + " cases failed.");
  console.log(title + " OK (" + chosen.length + " cases).");
}

export async function inBrowser(verify) {
  const [{ startStaticServer }, playwright] = await Promise.all([import("./serve-web.mjs"), import("playwright-core")]);
  const server = await startStaticServer();
  const browser = await playwright[process.env.PCT_BROWSER || "chromium"].launch();
  const open = async () => {
    const context = await browser.newContext({ viewport: { width: 1400, height: 1000 } });
    const page = await context.newPage();
    const ready = () => page.locator('html[data-engine-ready="true"]').waitFor({ state: "attached" });
    await page.goto(server.url + "/?view=scientific&lang=en");
    await ready();
    return {
      evaluate: source => page.evaluate(source),
      async reload(next) {
        await page.evaluate(storeDocument, next);
        await page.reload();
        await ready();
      },
      close: () => context.close(),
    };
  };
  try {
    await verify(open);
  } finally {
    await browser.close();
    await server.close();
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  inBrowser(open => verifyExactAnswers(open, process.argv.slice(2))).catch(error => { console.error(error.message); process.exit(1); });
