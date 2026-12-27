import { preferLastApp } from "./instrument-start-qa.mjs";
import assert from "node:assert/strict";
import { startStaticServer } from "./serve-web.mjs";

const saved = 'JSON.parse(localStorage.getItem("pcalc:instrument:main"))?.document';
const history = '[...historyList.querySelectorAll(".history-result")].map(el => el.textContent.trim())';
const snapshot = '(() => { const d = ' + saved + ';' + [
  'const c = d?.calculator ?? {};',
  'const latest = document.getElementById("sciLatestAns");',
  'const visible = el => {',
  '  if (!el?.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;',
  '  const b = el.getBoundingClientRect();',
  '  return b.width > 0 && b.height > 0 && b.left < innerWidth && b.right > 0 && b.top < innerHeight && b.bottom > 0;',
  '};',
  'return {',
  '  source: sciExprInput.value, saved: c.expression, value: c.canonical, evaluated: c.evaluated, ans: c.ans,',
  '  shown: sciDisplay.hidden ? sciExactDisplay.getAttribute("aria-label") : sciDisplay.textContent,',
  '  latest: visible(latest) ? latest.innerText : "", error: visible(sciError) ? sciError.innerText : "",',
  '  menu: document.querySelector("#sciLcdMenu")?.closest("[role=menu]")?.getAttribute("aria-label") || "",',
  '  symbols: d?.symbols, rows: d?.worksheet?.map(r => [r.source, r.prior, r.value]),',
  '  history: ' + history + ',',
  '};',
  '})()',
].join("\n");

function controls(page, url) {
  const read = () => page.evaluate(snapshot);
  const tap = (...ids) => page.evaluate(JSON.stringify(ids) + '.forEach(id => document.querySelector("[data-key-id="+CSS.escape(id)+"]").click())');
  async function load() {
    assert.deepEqual(page.getErrors(), []);
    await page.goto(url);
    await page.waitFor('document.documentElement.dataset.engineReady === "true"', 45000);
    await tap("home");
    await page.evaluate("sciHomeGrid.querySelector('[data-app=calculate]').click()");
    return read();
  }
  async function input(text) {
    await page.evaluate("sciExprInput.focus(); sciExprInput.select()");
    await page.send("Input.insertText", { text });
    assert.equal(await page.evaluate("sciExprInput.value"), text);
  }
  async function committed(condition) {
    await page.waitFor("((d) => d?.calculator && d.calculator.expression === sciExprInput.value && (" +
      condition + "))(" + saved + ")", 15000);
    return read();
  }
  async function draft(text) {
    const s = await read();
    assert.deepEqual([s.source, s.menu], [text, ""], "Expected an inline draft without a menu");
    return committed("!d.calculator.evaluated");
  }
  async function submit(source, count, failure = false) {
    await tap("exe");
    // Return actual parser errors, including the unsupported-arrow baseline.
    const s = await committed('!sciError.classList.contains("hidden") || ' +
      '(d.calculator.evaluated && d.worksheet.length >= ' + count + ')');
    assert.equal(s.source, source);
    if (failure) {
      assert(s.error.trim(), "Expected the rejected edit to show an error");
      return s;
    }
    assert.equal(s.error, "", "Unexpected error on " + source + " — " + s.error);
    assert.equal(s.rows.length, count, "Wrong row count after " + source);
    return s;
  }
  async function append(source, count) {
    await tap("ac");
    await input(source);
    return submit(source, count);
  }
  async function recall(index, source) {
    await tap("next");
    await page.evaluate("sciLcdViewport.querySelector('[data-history-index=\"" + index + "\"]').click()");
    assert.equal(await page.evaluate("sciExprInput.value"), source);
  }
  async function storeT(value) {
    await tap("variable");
    await page.evaluate('[...sciLcdMenu.querySelectorAll("button")].find(b => /^T\\s/.test(b.getAttribute("aria-label"))).click()');
    await page.evaluate('[...sciLcdMenu.querySelectorAll("button")].find(b => b.getAttribute("aria-label") === "T ← Ans").click()');
    return committed("d.symbols.T === " + JSON.stringify(value));
  }
  return { page, read, tap, load, input, committed, draft, submit, append, recall, storeT };
}

function checkScalar(s, rows, symbols, selected = rows.length - 1) {
  const [source, , value] = rows[selected];
  assert.deepEqual(s.rows, rows, "Worksheet sources, previous Ans and recalculated results");
  assert.deepEqual(s.symbols, symbols);
  assert.deepEqual([s.source, s.saved, s.shown, s.value, s.evaluated, s.ans, s.error],
    [source, source, value, value, true, rows.at(-1)[2], ""], "Selected answer and current Ans");
}
function checkUnchanged(before, after) {
  for (const key of ["symbols", "rows", "ans", "history"]) {
    assert.deepEqual(after[key], before[key], "Unexpected change in " + key);
  }
}
const cases = [];
const test = (name, run) => cases.push({ name, run });
const initial = ["120", "0", "120"];
const arrowT = ["shift", "var-x", "alpha", "divide"];

test("keypad stores the entered 1 in T, independently of Ans 120", async ({ tap, committed, draft, submit, load, append }) => {
  await tap("ac", "1", "2", "0", "exe");
  const first = await committed('d.calculator.evaluated && ' + history + '.includes("120")');
  checkScalar(first, [initial], {});
  await tap("1", ...arrowT);
  checkUnchanged(first, await draft("1→T"));
  const rows = [initial, ["1→T", "120", "1"]];
  checkScalar(await submit("1→T", 2), rows, { T: "1" });
  checkScalar(await load(), rows, { T: "1" });
  checkScalar(await append("T*3", 3), [...rows, ["T*3", "1", "3"]], { T: "1" });
});

test("AC before EXE preserves an existing T and the original history", async ({ tap, append, storeT, draft, committed, load }) => {
  await append("120", 1);
  await committed(history + '.includes("120")');
  const stored = await storeT("120");
  await tap("ac", "1", ...arrowT);
  checkUnchanged(stored, await draft("1→T"));
  await tap("ac");
  checkUnchanged(stored, await committed('d.calculator.expression === ""'));
  await load();
  checkUnchanged(stored, await committed(history + '.includes("120")'));
});

test("dependent correction and a later write to A survive reload", async ({ append, recall, input, submit, load }) => {
  const rows = [["2→A", "0", "2"], ["A*3", "2", "6"], ["Ans+1", "6", "7"]];
  for (const [i, [source]] of rows.entries()) checkScalar(await append(source, i + 1), rows.slice(0, i + 1), { A: "2" });
  await recall(2, "2→A");
  await input("5→A");
  const corrected = [["5→A", "0", "5"], ["A*3", "5", "15"], ["Ans+1", "15", "16"]];
  const result = await submit("5→A", 3);
  checkScalar(result, corrected, { A: "5" }, 0);
  assert.match(result.latest, /\b16\b/, "The visible latest Ans must differ from the selected result 5");
  checkScalar(await append("7→A", 4), [...corrected, ["7→A", "16", "7"]], { A: "7" });
  const reassigned = [...corrected, ["7→A", "16", "7"], ["A*4", "7", "28"]];
  checkScalar(await append("A*4", 5), reassigned, { A: "7" });
  checkScalar(await load(), reassigned, { A: "7" });
  await recall(4, "5→A");
  await input("3→A");
  const final = [["3→A", "0", "3"], ["A*3", "3", "9"], ["Ans+1", "9", "10"],
    ["7→A", "10", "7"], ["A*4", "7", "28"]];
  const after = await submit("3→A", 5);
  checkScalar(after, final, { A: "7" }, 0);
  assert.match(after.latest, /\b28\b/);
  checkScalar(await load(), final, { A: "7" }, 0);
});

test("a downstream division by zero rolls back every row and binding", async ({ append, committed, recall, input, submit, tap, load }) => {
  await append("2→A", 1);
  await append("10/A", 2);
  await append("Ans+1", 3);
  const old = await committed(history + ".length === 3");
  checkScalar(old, [["2→A", "0", "2"], ["10/A", "2", "5"], ["Ans+1", "5", "6"]], { A: "2" });
  await recall(2, "2→A");
  await input("0→A");
  checkUnchanged(old, await submit("0→A", 3, true));
  await tap("ac");
  await committed('d.calculator.expression === ""');
  await load();
  checkUnchanged(old, await committed(history + ".length >= 3"));
  checkScalar(await append("A+1", 4), [...old.rows, ["A+1", "6", "3"]], { A: "2" });
});

test("malformed or failed expressions cannot assign", async ({ append, committed, storeT, tap, input, submit }) => {
  await append("120", 1);
  await committed(history + '.includes("120")');
  const prior = await storeT("120");
  for (const text of ["1→", "1→TT", "1/0→T"]) {
    await tap("ac");
    await input(text);
    checkUnchanged(prior, await submit(text, 1, true));
  }
});

test("manual VARIABLE writes, List 26 and unit arrows retain their meanings", async ({ append, storeT, recall, input, submit, load }) => {
  await append("120", 1);
  await storeT("120");
  await append("T*3", 2);
  const list = "{2,5,9}→List 26", units = "1[km]→[m]";
  const assigned = await append(list, 3);
  assert.deepEqual([assigned.rows.at(-1), assigned.ans], [[list, "360", "360"], "360"]);
  const converted = await append(units, 4);
  assert.deepEqual([converted.rows.at(-1), converted.symbols], [[units, "360", "1000"], { T: "120" }]);
  await load();
  await storeT("1000");
  await append("T+4", 5);
  const item = await append("List 26[2]", 6);
  assert.deepEqual(item.rows.map(row => row[2]), ["120", "360", "360", "1000", "1004", "5"]);
  await recall(4, "T*3");
  await input("T*4");
  const rows = [initial, ["T*4", "120", "480"], [list, "480", "480"], [units, "480", "1000"],
    ["T+4", "1000", "1004"], ["List 26[2]", "1004", "5"]];
  checkScalar(await submit("T*4", 6), rows, { T: "1000" }, 1);
  checkScalar(await load(), rows, { T: "1000" }, 1);
});

test("manual same-value storage and clearing interrupt earlier assignments", async ({ append, storeT, tap, page, load, recall, input, submit, committed }) => {
  await append("5→T", 1);
  await storeT("5");
  await committed('d.worksheetWrites?.[0] === "T"');
  await append("T*2", 2);
  await load();
  await recall(1, "5→T");
  await input("4→T");
  checkScalar(await submit("4→T", 2), [["4→T", "0", "4"], ["T*2", "4", "10"]], { T: "5" }, 0);
  await tap("variable");
  await page.evaluate('[...sciLcdMenu.children].find(b => /^T\\s/.test(b.getAttribute("aria-label"))).click()');
  await page.evaluate('sciLcdMenu.querySelectorAll("button")[2].click()');
  await committed('!("T" in d.symbols)');
  await load();
  await recall(1, "4→T");
  await input("3→T");
  checkScalar(await submit("3→T", 2), [["3→T", "0", "3"], ["T*2", "3", "10"]], {}, 0);
});

test("retargeting and removing an assignment restore the previous value or absence", async ({ append, recall, input, submit, load }) => {
  await append("2->A", 1);
  await append("A+3→A", 2);
  await load();
  await recall(0, "A+3→A");
  await input("A+4→B");
  checkScalar(await submit("A+4→B", 2), [["2->A", "0", "2"], ["A+4→B", "2", "6"]], { A: "2", B: "6" });
  await recall(0, "A+4→B");
  await input("A+7");
  const rows = [["2->A", "0", "2"], ["A+7", "2", "9"]];
  checkScalar(await submit("A+7", 2), rows, { A: "2" });
  checkScalar(await load(), rows, { A: "2" });
});

test("rapid assignment and result continuation use the new Ans", async ({ tap, committed }) => {
  await tap("ac", "2", "plus", "3", ...arrowT, "exe", "times", "4", "exe");
  checkScalar(await committed("d.calculator.evaluated && d.worksheet.length === 2"),
    [["2+3→T", "0", "5"], ["Ans*4", "5", "20"]], { T: "5" });
});

test("edit preference keeps arithmetic before the destination", async ({ page, tap, committed }) => {
  await page.evaluate("settingsBtn.click()");
  await page.waitFor('!settingsModal.classList.contains("hidden")');
  await page.evaluate('document.querySelector("[data-settings-target=scientific]").click()');
  await page.evaluate('sciAfterResult.value="edit"; sciAfterResult.dispatchEvent(new Event("change",{bubbles:true}))');
  await page.waitFor('!sciAfterResult.disabled && !afterResultEdit.hidden');
  await page.evaluate("closeSettingsBtn.click()");
  await tap("ac", "2", "plus", "3", ...arrowT, "exe", "times", "4", "exe");
  const after = await committed('!sciError.classList.contains("hidden") || d.worksheet.length === 2');
  checkScalar(after, [["2+3→T", "0", "5"], ["2+3*4→T", "5", "14"]], { T: "14" });
});

test("legacy rows without write history cannot silently replace a later manual T", async ({
  page, append, committed, load, storeT, recall, input, submit,
}) => {
  await append("5", 1);
  await storeT("5");
  await append("5", 2);
  await storeT("5");
  await append("T*2", 3);
  const before = await committed(history + ".length === 3");
  // Recreate the v1 document produced before worksheetWrites existed.
  // Leave Calculate before changing the fixture so no delayed save can race it.
  await page.goto(await page.evaluate('location.origin + "/manual/index.html"'));
  await page.evaluate('(() => {' +
    'const key = "pcalc:instrument:main"; const saved = JSON.parse(localStorage.getItem(key));' +
    'if (saved.version !== 1 || saved.document.worksheetWrites[1] !== "T") throw Error("Missing test write");' +
    'delete saved.document.worksheetWrites; localStorage.setItem(key, JSON.stringify(saved));' +
    '})()');
  await load();
  await committed(history + ".length === 3");
  await recall(1, "5");
  await input("4→T");
  checkUnchanged(before, await submit("4→T", 3, true));
  // Non-writing corrections and new rows still work in the old worksheet.
  await input("6");
  const rows = [["5", "0", "5"], ["6", "5", "6"], ["T*2", "6", "10"]];
  checkScalar(await submit("6", 3), rows, { T: "5" }, 1);
  checkScalar(await append("7→T", 4), [...rows, ["7→T", "10", "7"]], { T: "7" });
});

test("a correction draft keeps its visible row and dependencies after reload", async ({
  page, append, recall, input, committed, submit, tap,
}) => {
  await append("2→A", 1);
  await append("A*3", 2);
  await recall(1, "2→A");
  await input("5→A");
  await committed('d.calculator.expression === "5→A"');
  await page.goto(await page.evaluate("location.href"));
  await page.waitFor('document.documentElement.dataset.engineReady === "true"', 45000);
  assert.equal(await page.evaluate("sciExprInput.value"), "5→A");
  const title = () => page.evaluate('sciLcdStatus.querySelector("strong").textContent');
  assert.equal(await title(), "Editing row 1");
  const rows = [["5→A", "0", "5"], ["A*3", "5", "15"]];
  checkScalar(await submit("5→A", 2), rows, { A: "5" }, 0);
  assert.equal(await title(), "Calculate");
  await recall(1, "5→A");
  await tap("ac");
  assert.equal(await title(), "Calculate");
  await input("8");
  checkScalar(await submit("8", 3), [...rows, ["8", "15", "8"]], { A: "5" });
});

// Switching views must not turn a pending correction into a new assignment.
async function verifyCorrectionReturn({ page, append, recall, input, committed, submit, tap }, visit) {
  const title = () => page.evaluate('sciLcdStatus.querySelector("strong").textContent');
  const home = async app => {
    await tap("home");
    await page.evaluate('sciHomeGrid.querySelector("[data-app=' + app + ']").click()');
  };
  await append("2→A", 1);
  await append("A*3", 2);
  await recall(1, "2→A");
  await input("5→A");
  const before = await committed('d.calculator.expression === "5→A" && d.calculator.correction?.index === 0');
  assert.equal(await title(), "Editing row 1");
  await visit({ page, tap, home });
  assert.equal(await page.evaluate("sciExprInput.value"), "5→A");
  assert.equal(await title(), "Editing row 1");
  const after = await committed('d.app === "calculate" && d.tab === "worksheet" && d.calculator.correction?.index === 0');
  checkUnchanged(before, after);
  checkScalar(await submit("5→A", 2), [["5→A", "0", "5"], ["A*3", "5", "15"]], { A: "5" }, 0);
  assert.equal(await title(), "Calculate");
}

test("choosing Calculate again from HOME preserves the pending correction", ctx =>
  verifyCorrectionReturn(ctx, ({ home }) => home("calculate")));

test("AC in Equation clears its coefficient and leaves the worksheet correction intact", async ctx => {
  await ctx.page.setViewport({ width: 390, height: 844 });
  await verifyCorrectionReturn(ctx, async ({ page, tap, home }) => {
    await home("equation");
    const coefficient = 'document.getElementById("sci-equation-a")';
    assert.equal(await page.evaluate(coefficient + '.value'), "");
    await page.evaluate('document.getElementById("sci-equation-example").click()');
    assert.equal(await page.evaluate(coefficient + '.value'), "1");
    await page.evaluate(coefficient + '.focus()');
    await tap("ac");
    assert.equal(await page.evaluate(coefficient + '.value'), "");
    await home("calculate");
  });
});

test("reloading the History tab keeps a draft attached to its original row", ctx =>
  verifyCorrectionReturn(ctx, async ({ page, tap }) => {
    await preferLastApp(page);
    await tap("next");
    // The worksheet input is detached while History is visible.
    await page.waitFor('(' + saved + ')?.tab === "history"');
    await page.goto(await page.evaluate("location.href"));
    await page.waitFor('document.documentElement.dataset.engineReady === "true"', 45000);
    await page.waitFor('sciLcdViewport.querySelector("[data-history-index]")');
    await tap("prev");
  }));

test("an explicit History recalculation starts a new row after a pending correction", async ({
  page, append, recall, input, committed,
}) => {
  await append("2+1", 1);
  await append("7+1", 2);
  await recall(1, "2+1");
  await input("6+1");
  await committed('d.calculator.correction?.index === 0 && ' + history + '.includes("8")');
  await page.evaluate('(() => {' +
    'const prior = [...historyList.querySelectorAll(".history-item")].find(el => ' +
    'el.querySelector(".history-result").textContent.trim() === "8");' +
    'prior.querySelectorAll(".hcard-replay-btn")[1].click();' +
  '})()');
  const state = await committed('d.calculator.expression === "7+1" && d.calculator.evaluated && !d.calculator.correction');
  checkScalar(state, [["2+1", "0", "3"], ["7+1", "3", "8"], ["7+1", "8", "8"]], {});
});

test("cancel a selection before OK without overwriting the selected digits", async ({ page, tap, read }) => {
  await tap("1", "2", "3", "shift", "0", "left", "back");
  assert.deepEqual(await page.evaluate("[sciExprInput.selectionStart, sciExprInput.selectionEnd]"), [3, 3]);
  await tap("4");
  assert.equal((await read()).source, "1234");
  await tap("left", "left", "shift", "0", "right", "right", "back", "9");
  assert.equal((await read()).source, "12934");
});

test("modified keys do not edit a covered worksheet", async ({ page, tap, read }) => {
  await tap("4", "2", "shift", "0", "left", "left", "ok", "ok", "ac", "1", "2", "3");
  for (const menu of [["home"], ["settings"], ["catalog"], ["variable"], ["tools"], ["shift", "format"]]) {
    await tap(...menu);
    const title = await page.evaluate('document.querySelector(".lcd-overlay")?.dataset.menu');
    assert.ok(title, menu.join(" "));
    for (const input of [["shift", "decimal"], ["alpha", "decimal"], ["alpha", "exp10"],
      ["alpha", "format"], ["shift", "plus"], ["shift", "minus"]]) {
      await tap(...input);
      assert.equal((await read()).source, "123", title + " / " + input.join(" "));
      assert.equal(await page.evaluate('document.querySelector(".lcd-overlay")?.dataset.menu'), title);
    }
    await tap("back");
  }
  await tap("shift", "decimal");
  assert.equal((await read()).source, "12342");
});

test("copy the visible expression and answer once and paste only the formula", async ({ page, tap, read, submit }) => {
  // Keep all writes inside this disposable tab.
  await page.evaluate(`Object.defineProperty(navigator, "clipboard", { value: {
    writeText(text) {
      if (window.denyCopy) throw Error("copy unavailable");
      window.screenCopy = text;
      return Promise.resolve();
    }
  } })`);
  const copy = async () => {
    await page.evaluate("window.screenCopy = null");
    await tap("shift", "exp10");
    return page.evaluate("window.screenCopy");
  };
  const firstGroup = () => page.evaluate(
    'sciLcdMenu.querySelector(\'[aria-keyshortcuts="1"]\').getAttribute("aria-label")');
  await tap("catalog");
  const group = await firstGroup();
  assert.ok(group);
  await tap("back", "3", "1", "4", "1", "5", "9");
  assert.equal(await copy(), "314159");
  for (const id of ["home", "settings", "catalog"]) {
    await tap(id);
    const active = await copy();
    assert.ok(active?.length && !active.includes("314159"), id + " must not copy the covered formula");
    await tap("back");
    assert.equal((await read()).source, "314159");
  }
  await tap("ac", "sin", "3", "0", "close");
  const before = await submit("sin(30)", 1);
  assert.equal(await copy(), "sin(30)\n1/2");
  checkUnchanged(before, await read());
  await tap("ac", "shift", "decimal");
  assert.equal((await read()).source, "sin(30)");
  await tap("ac", "1", "divide", "0");
  const failure = await submit("1/0", 1, true);
  assert.equal(await copy(), "1/0\n" + failure.error);
  await page.evaluate("window.denyCopy = true");
  await tap("ac", "2", "plus", "3");
  assert.equal(await copy(), null);
  await tap("catalog");
  assert.equal(await firstGroup(), group, "Copy must not renumber the catalog");
  await page.evaluate('sciLcdMenu.querySelector(\'button[aria-label="Last screen text"]\').click()');
  assert.deepEqual(await page.evaluate("[sciScreenText.readOnly, sciScreenText.value, document.activeElement === sciScreenText]"),
    [true, "2+3", true]);
  await page.evaluate("sciLcdSoftbar.querySelectorAll('button')[2].click()");
  assert.equal(await page.evaluate("sciScreenText.value.slice(sciScreenText.selectionStart, sciScreenText.selectionEnd)"), "2+3");
  await tap("plus", "back", "back");
  assert.equal((await read()).source, "2+3");
  await tap("ac", "shift", "decimal");
  assert.equal((await read()).source, "2+3");
  await tap("shift", "0", "left", "ok", "ok", "ac", "shift", "decimal");
  assert.equal((await read()).source, "3");
});

export async function verifyScientificAssignment(browser) {
  const failures = [];
  for (const { name, run } of cases) {
    const server = await startStaticServer();
    try {
      const page = await browser.newPage();
      try {
        const ctx = controls(page, server.url + "/index.html?view=scientific&lang=en");
        await page.setViewport({ width: 1280, height: 800 });
        await ctx.load();
        await run(ctx);
        assert.deepEqual(page.getErrors(), []);
        console.log("PASS", name);
      } finally {
        await page.close();
      }
    } catch (cause) {
      failures.push(name + " — " + cause.message);
    } finally {
      await server.close();
    }
  }
  console.log("Scientific assignment " + (cases.length - failures.length) + "/" + cases.length + " passing.");
  if (failures.length) throw Error(failures.join("\n"));
}
