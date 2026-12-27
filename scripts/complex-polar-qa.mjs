#!/usr/bin/env node
/* Complex and polar numbers in Calculate: ∠ entry, the three Complex Modes, angle units,
 * conversion, Ans, letters, FORMAT, a correction, a reload, older saves and History.
 * Usage: node scripts/complex-polar-qa.mjs [case names]   (PCT_BROWSER=chromium, firefox or webkit)
 * It runs on the same driver as exact-answers-qa.mjs. Expected values are worked out by hand. */
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { controls, inBrowser, runCases } from "./exact-answers-qa.mjs";

const cases = {};
// Start from a saved document with these settings, as a returning user would.
async function start({ lines, reopen }, complexMode, angleUnit, more = {}) {
  await lines(["1", "1"]);
  await reopen(d => { Object.assign(d.options, { complexMode, angleUnit, ...more }); return d; });
}
const refused = async ({ keys, type, until }, source, words) => {
  await keys("ac");
  await type(source);
  await keys("exe");
  await until("message for " + source, words => {
    const e = document.getElementById("sciError");
    return e.getClientRects().length > 0 && new RegExp(words, "i").test(e.textContent);
  }, words);
};

cases.guide = async page => {
  const { press, keys, lines } = page;
  await start(page, "polar", "rad");
  await keys("ac");
  assert.equal(await press("2 shift 8 shift 7 exe"), "-2");
  await lines(["sqrt(-1)", "1∠(1/2)pi"], ["1+sqrt(3)i", "2∠(1/3)pi"], ["2∠(1/3)π", "2∠(1/3)pi"]);
};
cases.rectangular = async page => {
  await start(page, "rect", "rad");
  await page.lines(["sqrt(-1)", "i"], ["2∠π", "-2"], ["2∠(1/3)π", "1+sqrt(3)i"], ["1/2+i/3", "1/2+(1/3)i"], ["5", "5"],
    ["2ᴇ-3i", "(1/500)i"], ["1+2ᴇ-3i", "1+(1/500)i"]);
};
cases.real = async page => {
  await start(page, "real", "rad");
  await refused(page, "sqrt(-1)", "negative|square root");
  await page.lines(["2∠π", "-2"], ["1∠(π/2)", "i"], ["2∠(1/3)π", "1+sqrt(3)i"], ["1/3", "1/3"], ["Ans*3", "1"]);
  await refused(page, "sqrt(-1)", "negative|square root");
  await page.lines(["Ans+1", "2"]);
};
cases.degrees = async page => {
  await start(page, "polar", "deg");
  await page.lines(["sqrt(-1)", "1∠90"], ["2∠30", "2∠30"], ["2∠390", "2∠30"], ["-2∠30", "2∠-150"], ["2∠50", "2∠50"],
    ["2∠30+3∠60", "4.836559194862941379356558561∠48.0675372919750440234058242363"], ["1∠45*1∠45", "1∠90"],
    ["2∠30°", "2∠30"], ["4ᴇ3∠30", "4000∠30"]);
};
cases.gradians = async page => {
  await start(page, "polar", "grad");
  await page.lines(["sqrt(-1)", "1∠100"], ["2∠200", "-2"], ["2∠70", "2∠70"], ["1∠100/2", "(1/2)∠100"]);
};
cases.zeroAndAxis = async page => {
  await start(page, "polar", "deg");
  await page.lines(["0∠30", "0"], ["2∠30-2∠30", "0"], ["1∠50*1∠130", "-1"], ["-1-1E-50i", "1∠180"], ["-1+1E-50i", "1∠180"],
    ["3i-3i", "0"], ["5", "5"]);
};
cases.chain = async page => {
  await start(page, "polar", "deg");
  await page.lines(["2∠30", "2∠30"]);
  assert.equal(await page.press("times 2 exe"), "4∠30");
  await page.lines(["2∠50", "2∠50"]);
  assert.equal(await page.press("times 2 exe"), "4∠50");
  // √(−1), then squared: a real answer again, and exact for the next line.
  await page.lines(["sqrt(-1)", "1∠90"], ["Ans^2", "-1"], ["Ans/3", "-1/3"], ["Ans*3", "-1"]);
};
cases.letters = async page => {
  await start(page, "polar", "deg");
  await page.lines(["2∠30→A", "2∠30"], ["A*A", "4∠60"], ["abs(A)", "2"], ["Arg(A)", "30"], ["A*Conjg(A)", "4"], ["1/3→B", "1/3"],
    ["B*A", "(2/3)∠30"], ["B*3", "1"], ["A/A", "1"], ["2B∠30", "(2/3)∠30"]);
  await refused(page, "2∠A", "real number on each side");
  await page.lines(["B*3", "1"]);
};
cases.format = async page => {
  await start(page, "polar", "rad");
  await page.lines(["sqrt(-1)", "1∠(1/2)pi"]);
  assert.equal(await page.format("Decimal"), "1∠1.570796326794896619231321691639751");
  assert.equal(await page.format("Exact"), "1∠(1/2)pi");
  await page.reopen(d => { Object.assign(d.options, { numberFormat: "FIX", resultFormat: "decimal" }); d.options.displayPolicy.fixDigits = 2; return d; });
  await page.lines(["2∠1.23456", "2.00∠1.23"], ["3000000i", "3000000.00∠1.57"]);
  await page.reopen(d => { d.options.complexMode = "rect"; return d; });
  await page.lines(["1/3+i/3", "0.33+0.33i"], ["1/3-i", "0.33-1.00i"]);
};
cases.convert = async page => {
  await start(page, "real", "deg");
  await page.lines(["(1+i)▶r∠θ", "sqrt(2)∠45"], ["-2▶r∠θ", "2∠180"], ["3▶r∠θ→A", "3∠0"], ["A/9", "1/3"], ["0▶r∠θ", "0"]);
  await page.reopen(d => { d.options.complexMode = "polar"; return d; });
  await page.lines(["2∠60", "2∠60"], ["2∠60▶a+bi", "1+sqrt(3)i"], ["Ans*1", "2∠60"]);
};
cases.reload = async page => {
  await start(page, "polar", "rad");
  await page.lines(["1∠(1/3)π→A", "1∠(1/3)pi"], ["sqrt(-1)", "1∠(1/2)pi"]);
  const saved = await page.document();
  // Every saved number stays a+bi, so an older version can open it.
  assert.deepEqual([saved.calculator.ans, saved.calculator.canonical, saved.exacts.Ans], ["i", "i", "i"]);
  assert.match(saved.symbols.A, /^0\.5\+0\.866.*i$/);
  await page.reopen();
  await page.until("the polar answer", () => document.getElementById("sciExactDisplay").getAttribute("aria-label") === "1∠(1/2)pi");
  await page.lines(["Ans*A", "1∠(5/6)pi"], ["A^3", "-1"]);
};
cases.olderSave = async page => {
  await start(page, "polar", "deg");
  await page.lines(["1∠60→A", "1∠60"], ["sqrt(-1)", "1∠90"]);
  await page.reopen(d => { delete d.exacts; d.calculator.exact = null;
    for (const row of d.worksheet) { delete row.exacts; row.exact = null; row.display = row.value; } return d; });
  await page.until("the polar answer", () => document.getElementById("sciDisplay").textContent === "1∠90");
  await page.lines(["Ans*2", "2∠90"], ["A*2", "2∠60"]);
};
cases.error = async page => {
  await start(page, "polar", "deg");
  await page.lines(["2∠30", "2∠30"]);
  for (const [source, words] of [["2∠", "number"], ["∠30", "number"], ["2∠i", "real number on each side"], ["2∠3∠4", "real number on each side"], ["(2∠30", "parenthes"]])
    await refused(page, source, words);
  await page.lines(["Ans*2", "4∠30"]);
};
cases.correction = async page => {
  const { lines, keys, until, revise, document } = page;
  await start(page, "polar", "deg");
  await lines(["2∠30→A", "2∠30"], ["A*A", "4∠60"], ["Ans*1∠30", "4∠90"]);
  // The opening preferences seed one additional expression. Each Up now
  // visits a result or expression in the LCD itself. Edit the oldest of
  // these three formulas and let EXE replay both dependent lines.
  await keys(...Array(6).fill("up"));
  await until("the original polar line", () => Boolean(document.querySelector(
    '[data-lcd-row="2"] [data-lcd-line="source"][data-lcd-selected]')));
  await keys("left");
  await until("the first polar formula", () => document.getElementById("sciExprInput").value === "2∠30→A");
  assert.equal(await revise("3∠45→A"), "9∠120");
  assert.deepEqual((await document()).worksheet.map(r => [r.source, r.display]).slice(-3),
    [["3∠45→A", "3∠45"], ["A*A", "9∠90"], ["Ans*1∠30", "9∠120"]]);
  await lines(["Ans/9", "1∠120"]);
};
cases.history = async page => {
  await start(page, "polar", "deg");
  await page.lines(["2∠30", "2∠30"], ["7", "7"]);
  await page.until("History", () => {
    const card = [...document.querySelectorAll("#historySection .hcard, #historySection [data-entry-id], #historySection li")]
      .find(e => e.textContent.includes("2∠30"));
    const button = card?.querySelector(".hcard-replay-btn");
    button?.click();
    return Boolean(button);
  });
  await page.until("the restored line", () => document.getElementById("sciExactDisplay").getAttribute("aria-label") === "2∠30" &&
    document.getElementById("sciExprInput").value === "2∠30");
  await page.lines(["Ans*2", "4∠30"]);
};
// The three cases below need the joining lines in the menus, settings and key routing.
cases.settings = async page => {
  const { lines, keys, menu, until } = page;
  const shows = want => until("the answer " + want, want => {
    const pretty = document.getElementById("sciExactDisplay");
    return (pretty.getClientRects().length ? pretty.getAttribute("aria-label") : document.getElementById("sciDisplay").textContent) === want;
  }, want);
  const choose = async (...labels) => { await keys("settings"); await menu(...labels); };
  await start(page, "rect", "rad");
  await lines(["2∠(1/3)π", "1+sqrt(3)i"]);
  await choose("Complex", "r∠θ");
  await shows("2∠(1/3)pi");
  await choose("Angle", "DEG");
  await shows("2∠60");
  await choose("Angle", "GRAD");
  await shows("2∠(200/3)");
  await choose("Complex", "a+bi");
  await shows("1+sqrt(3)i");
  await lines(["Ans^2", "-2+2sqrt(3)i"]);
};
cases.catalog = async page => {
  await start(page, "real", "deg");
  await page.lines(["1+i", "1+i"]);
  await page.keys("catalog");
  await page.menu("Complex", "▶r∠θ");
  assert.equal((await page.state()).input, "Ans▶r∠θ");
  assert.equal(await page.press("exe"), "sqrt(2)∠45");
  assert.equal((await page.document()).catalogHistory, undefined);
};
cases.angleAfterAnswer = async page => {
  await start(page, "polar", "deg");
  await page.lines(["5", "5"]);
  assert.equal(await page.press("shift 8 3 0 exe"), "5∠30");
};

export const names = Object.keys(cases);
export const verifyComplexPolar = (open, chosen = []) => runCases("Complex and polar", cases, open, chosen);

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  inBrowser(open => verifyComplexPolar(open, process.argv.slice(2))).catch(error => { console.error(error.message); process.exit(1); });
}
