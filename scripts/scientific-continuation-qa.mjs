import assert from "node:assert/strict";
import { startStaticServer } from "./serve-web.mjs";

const saved = 'JSON.parse(localStorage.getItem("pcalc:instrument:main"))?.document';
const snapshot = '(() => { const d = ' + saved + ';' + [
  'const c = d?.calculator ?? {};',
  'const latest = document.getElementById("sciLatestAns");',
  'const visible = el => {',
  '  if (!el?.checkVisibility({opacityProperty:true,visibilityProperty:true})) return false;',
  '  const b = el.getBoundingClientRect();',
  '  return b.width > 0 && b.height > 0 && b.bottom > 0 && b.right > 0 && b.top < innerHeight && b.left < innerWidth;',
  '};',
  'return {',
  '  source: sciExprInput.value, saved: c.expression, cursor: [c.start, c.end],',
  '  evaluated: c.evaluated, value: c.canonical, ans: c.ans,',
  '  shown: sciDisplay.hidden ? sciExactDisplay.getAttribute("aria-label") : sciDisplay.textContent,',
  '  latest: visible(latest) ? latest.innerText : null,',
  '  error: visible(sciError) ? sciError.innerText : "",',
  '  rows: d?.worksheet?.map(r => [r.source, r.prior, r.value]) ?? []',
  '};',
  '})()'
].join("\n");
const first = ["2+3", "0", "5"];
const cases = [];
const test = (name, run) => cases.push({ name, run });
const start = ["ac", "2", "plus", "3", "exe"];
const multiply = ["times", "4", "exe"];
function checkResult(state, rows, current = rows.at(-1)) {
  assert.deepEqual(state.rows, rows, "Committed worksheet");
  assert.deepEqual([state.source, state.saved, state.shown, state.value, state.evaluated, state.ans, state.error],
    [current[0], current[0], current[2], current[2], true, rows.at(-1)[2], ""], "LCD and saved calculator");
}
function checkTimes(state, edit = false) {
  checkResult(state, [first, edit ? ["2+3*4", "5", "14"] : ["Ans*4", "5", "20"]]);
}
function controls(page, url) {
  const read = () => page.evaluate(snapshot);
  // One CDP call performs each group of clicks synchronously. Even a fast
  // engine cannot settle the first EXE before the remaining clicks.
  const tap = (...ids) => page.evaluate(JSON.stringify(ids) + '.forEach(id => document.querySelector("[data-key-id="+CSS.escape(id)+"]").click())');
  async function load() {
    assert.deepEqual(page.getErrors(), []);
    await page.goto(url);
    await page.waitFor('document.documentElement.dataset.engineReady === "true"', 45000);
  }
  // Fence on durable state, not a sleep or a previously visible answer.
  // Include unexpected results in the snapshot so failures show the actual math.
  async function committed(predicate) {
    await page.waitFor("((d) => d?.calculator && d.calculator.expression === sciExprInput.value && (" +
      predicate + "))(" + saved + ")", 15000);
    return read();
  }
  const result = count => committed("d.worksheet.length >= " + count + " && d.calculator.evaluated");
  async function five() {
    await tap(...start);
    checkResult(await result(1), [first]);
  }
  async function ctrl(key) {
    await page.evaluate("sciExprInput.focus()");
    for (const type of ["keyDown", "keyUp"]) {
      await page.send("Input.dispatchKeyEvent", {
        type, key, modifiers: 2, code: "Key" + key.toUpperCase(), windowsVirtualKeyCode: key.toUpperCase().charCodeAt(0),
      });
    }
  }
  return { page, tap, load, read, committed, result, five, ctrl };
}

for (const mode of ["answer", "edit"]) {
  const chooseMode = async page => {
    if (mode === "edit") {
      await page.evaluate("settingsBtn.click()");
      await page.waitFor('!settingsModal.classList.contains("hidden")');
      await page.evaluate('document.querySelector("[data-settings-target=scientific]").click()');
      await page.evaluate('sciAfterResult.value="edit"; sciAfterResult.dispatchEvent(new Event("change",{bubbles:true}))');
      await page.waitFor('!sciAfterResult.disabled && !afterResultEdit.hidden');
      await page.evaluate("closeSettingsBtn.click()");
    }
    assert.equal(await page.evaluate("sciAfterResult.value"), mode);
  };
  test("same-turn 7 EXE AC +1 EXE keeps the pending answer in " + mode, async ({ page, tap, result }) => {
    await chooseMode(page);
    await tap("7", "exe", "ac", "plus", "1", "exe");
    checkResult(await result(2), [["7", "0", "7"], ["Ans+1", "7", "8"]]);
  });
  test("same-turn 2+3 EXE ×4 EXE in " + mode, async ({ page, tap, result }) => {
    await chooseMode(page);
    await tap(...start, ...multiply);
    checkTimes(await result(2), mode === "edit");
    await page.evaluate("shortcutsBtn.click()");
    await page.waitFor('!shortcutsModal.classList.contains("hidden")');
    const hint = await page.evaluate('sciContinuationHelp.hidden ? "" : sciContinuationHelp.innerText');
    assert.match(hint, mode === "edit" ? /2 \+ 3 × 4 = 14/ : /5 × 4 = 20/);
    await page.evaluate("closeShortcutsBtn.click()");
    checkTimes(await result(2), mode === "edit");
  });
}
for (const moved of [false, true]) {
  test("reload " + (moved ? "after deliberate Left then Right" : "with an untouched answer"),
    async ({ five, tap, committed, load, read, result }) => {
      await five();
      if (moved) {
        await tap("left");
        await committed("d.calculator.start === 2 && d.calculator.end === 2");
        await tap("right");
        await committed("d.calculator.start === 3 && d.calculator.end === 3");
      }
      await load();
      checkResult(await read(), [first]);
      await tap(...multiply);
      checkTimes(await result(2), moved);
    });
}
for (const redo of [false, true]) {
  test(redo ? "redo restores fresh digit 7" : "undo restores answer and ×4 gives 20",
    async ({ tap, five, committed, ctrl, result }) => {
      await five();
      await tap("7");
      const digit = await committed('d.calculator.expression === "7"');
      assert.deepEqual([digit.evaluated, digit.ans, digit.rows], [false, "5", [first]]);
      await ctrl("z");
      const undone = await committed('d.calculator.expression === "2+3"');
      if (redo) {
        await ctrl("y");
        const redone = await committed('d.calculator.expression === "7"');
        assert.deepEqual([redone.source, redone.evaluated, redone.ans, redone.rows], ["7", false, "5", [first]]);
      } else {
        await tap(...multiply);
        const after = await result(2);
        checkTimes(after);
        checkResult(undone, [first]);
      }
    });
}
test("failed predecessor cannot borrow Ans=9 for ×4", async ({ tap, result, committed }) => {
  await tap("ac", "9", "exe");
  const seed = [["9", "0", "9"]];
  checkResult(await result(1), seed);
  await tap("ac", "2", "plus", "exe", ...multiply);
  const state = await committed('d.calculator.expression !== "9" && (d.worksheet.length > 1 || !sciError.classList.contains("hidden"))');
  assert.deepEqual([state.rows, state.ans, state.evaluated], [seed, "9", false]);
  assert(state.error.trim(), "Expected a visible error for the invalid dependency");
});
test("same-turn fresh 7 survives preceding EXE", async ({ tap, committed }) => {
  await tap(...start, "7");
  const state = await committed("d.worksheet.length >= 1");
  assert.deepEqual([state.source, state.saved, state.evaluated, state.ans, state.rows],
    ["7", "7", false, "5", [first]]);
});
test("correction shows row 5 and latest Ans 16 independently", async ({ tap, page, result, committed }) => {
  await tap("ac", "2", "exe");
  checkResult(await result(1), [["2", "0", "2"]]);
  await tap("times", "3", "exe");
  checkResult(await result(2), [["2", "0", "2"], ["Ans*3", "2", "6"]]);
  await tap("plus", "1", "exe");
  checkResult(await result(3), [["2", "0", "2"], ["Ans*3", "2", "6"], ["Ans+1", "6", "7"]]);
  await tap("next");
  await page.evaluate("sciLcdViewport.querySelector('[data-history-index=\"2\"]').click()");
  assert.equal(await page.evaluate("sciExprInput.value"), "2");
  await page.evaluate("sciExprInput.focus(); sciExprInput.select()");
  await page.send("Input.insertText", { text: "5" });
  await tap("exe");
  const state = await committed('d.calculator.evaluated && d.calculator.expression === "5"');
  const rows = [["5", "0", "5"], ["Ans*3", "5", "15"], ["Ans+1", "15", "16"]];
  checkResult(state, rows, rows[0]);
  assert.match(state.latest ?? "", /\b16\b/, "Expected a visible #sciLatestAns with 16");
});

test("Undo during a second EXE never substitutes a later Ans for the visible result", async ({ five, tap, page, result }) => {
  await five();
  await tap("7");
  await page.evaluate(`(() => {
    document.querySelector("[data-key-id=exe]").click();
    sciExprInput.focus();
    sciExprInput.dispatchEvent(new KeyboardEvent("keydown", {key:"z",ctrlKey:true,bubbles:true,cancelable:true}));
  })()`);
  const rows = [first, ["7", "5", "7"]];
  checkResult(await result(2), rows, first);
  await tap(...multiply);
  checkResult(await result(3), [...rows, ["2+3*4", "7", "14"]]);
});
test("Delete applies to the new operand while waiting for the answer", async ({ tap, result }) => {
  await tap(...start, "times", "4", "delete", "5", "exe");
  checkResult(await result(2), [first, ["Ans*5", "5", "25"]]);
});
test("cursor edits the pending operand without altering the previous row", async ({ tap, result }) => {
  await tap(...start, "times", "4", "left", "2", "exe");
  checkResult(await result(2), [first, ["Ans*24", "5", "120"]]);
});
test("rapid input following a correction appends instead of replacing that row", async ({ tap, page, result }) => {
  await tap("ac", "2", "exe");
  await result(1);
  await tap("times", "3", "exe");
  await result(2);
  await tap("next");
  await page.evaluate("sciLcdViewport.querySelector('[data-history-index=\"1\"]').click()");
  await page.evaluate("sciExprInput.focus(); sciExprInput.select()");
  await page.send("Input.insertText", { text: "5" });
  await tap("exe", ...multiply);
  checkResult(await result(3), [["5", "0", "5"], ["Ans*3", "5", "15"], ["5*4", "15", "20"]]);
});
test("navigation cancels queued input without changing the submitted row", async ({ tap, page, read }) => {
  await tap(...start, ...multiply, "next");
  // The expression input is unmounted on the history tab.
  await page.waitFor("(" + saved + ")?.worksheet?.length >= 1");
  await tap("prev");
  const state = await read();
  assert.deepEqual([state.source, state.saved, state.rows, state.ans], ["2+3", "2+3", [first], "5"]);
});

test("ordinary and mixed fraction keys keep one operand through division, signs and powers", async ({ tap, result, read, load }) => {
  const mixed = ["shift", "fraction", "2", "right", "1", "down", "4"];
  const value = "((2)+(1)/(4))";
  let count = 0;
  for (const [keys, formula, exact] of [
    [["2", "fraction", "3", "right", "plus", "shift", "fraction", "1", "right", "1", "down", "2"],
      "((2)/(3))+((1)+(1)/(2))", "13/6"],
    [["6", "divide", "2", "fraction", "3"], "6/((2)/(3))", "9"],
    [["1", "fraction", "2", "right", "square"], "((1)/(2))^2", "1/4"],
    [["minus", ...mixed], "Ans-" + value, "-2"],
    [["shift", "minus", ...mixed], "-" + value, "-9/4"],
    [["shift", "fraction", "shift", "minus", "2", "right", "1", "down", "4"], "-" + value, "-9/4"],
    [["3", "times", ...mixed], "3*" + value, "27/4"],
    [["6", "divide", ...mixed], "6/" + value, "8/3"],
    [[...mixed, "right", "square"], value + "^2", "81/16"],
    [[...mixed, "right", "times", "3"], value + "*3", "27/4"],
    [["fraction", ...mixed, "right", "down", "8"], "((" + value + ")/(8))", "9/32"],
  ]) {
    await tap("ac", ...keys);
    assert.equal((await read()).source, formula, keys.join(" "));
    await tap("exe");
    const state = await result(++count);
    assert.deepEqual([state.source, state.saved, state.rows.at(-1)[0], state.shown, state.error],
      [formula, formula, formula, exact, ""], keys.join(" "));
  }
  const before = await read();
  await load();
  const after = await read();
  assert.deepEqual([after.source, after.value, after.rows], [before.source, before.value, before.rows]);
});

test("mixed number boxes work by pointer, keyboard and Undo inside an open call", async ({ page, tap, ctrl, read }) => {
  const range = () => page.evaluate("[sciExprInput.selectionStart,sciExprInput.selectionEnd]");
  const slot = name => page.evaluate("sciNatural.querySelector('[data-math-slot=" + name + "]').click()");
  await tap("ac", "shift", "fraction");
  assert.deepEqual(await range(), [2, 3]);
  await page.send("Input.insertText", { text: "-" });
  assert.equal((await read()).source, "-((□)+(□)/(□))");
  await ctrl("z");
  assert.equal((await read()).source, "((□)+(□)/(□))");
  await ctrl("y");
  assert.deepEqual(await range(), [3, 4]);
  await tap("2", "right", "1", "down", "4");
  await slot("whole");
  await tap("8", "right", "3", "down", "5");
  assert.equal((await read()).source, "-((8)+(3)/(5))");
  await slot("whole");
  await tap("delete", "delete");
  assert.equal((await read()).source, "-((3)/(5))");
  await tap("ac", "shift", "minus", "2");
  await page.evaluate("sciExprInput.select()");
  await tap("shift", "fraction", "1", "down", "4");
  assert.equal((await read()).source, "-((2)+(1)/(4))");
  await tap("ac", "sin", "shift", "fraction", "2", "right", "1", "down", "4");
  assert.equal((await read()).source, "sin(((2)+(1)/(4))");
  await tap("close");
  assert.equal((await read()).source, "sin(((2)+(1)/(4)))");
});

test("OK opens Copy or Cut on a selection without submitting the worksheet", async ({ tap, page, committed }) => {
  const selection = () => page.evaluate("[sciExprInput.value, sciExprInput.selectionStart, sciExprInput.selectionEnd, sciExprInput.selectionDirection]");
  const actions = () => page.evaluate('[...document.querySelectorAll("#sciLcdMenu button")].map(b => b.textContent.trim())');
  await tap("ac", "1", "2", "3", "shift", "0", "left", "ok");
  const items = await actions();
  assert.equal(items.length, 2);
  assert.match(items[0], /Copy selection/);
  assert.match(items[1], /Cut/);
  await tap("back");
  assert.deepEqual(await selection(), ["123", 2, 3, "backward"]);
  assert(await page.evaluate("document.activeElement === sciExprInput"));
  await tap("shift", "0", "ok");
  assert.deepEqual(await selection(), ["123", 2, 3, "backward"]);
  await tap("ac", "shift", "decimal");
  assert.equal((await selection())[0], "3");
  await tap("ac", "1", "2", "3", "shift", "0", "left", "left", "ok", "down", "ok");
  assert.equal((await selection())[0], "1");
  await tap("shift", "decimal");
  assert.equal((await selection())[0], "123");
  const state = await committed('d.calculator.expression === "123"');
  assert.deepEqual([state.rows, state.evaluated], [[], false]);
});

test("the LCD shows all digits and keeps the scale intact", async ({ page, tap, result }) => {
  await page.setViewport({ width: 390, height: 844 });
  let count = 0;
  for (const [formula, shown] of [
    ["2^256", "1.157920892373161954235709850086879 × 10^77"],
    ["1234567890123456789012345678901234/10^56", "1.234567890123456789012345678901234 × 10^-23"],
    ["-123456789012345678901234567890123/987654321012345678987654321",
      "-41152263004115226300411522630041/329218107004115226329218107"],
    ["1/2", "1/2"],
  ]) {
    await tap("ac");
    await page.evaluate("sciExprInput.focus()");
    await page.send("Input.insertText", { text: formula });
    await tap("exe");
    let value = await result(++count);
    if (formula.startsWith("-123456789")) {
      assert.equal(value.shown, "-124999.9989");
      assert.equal(await page.evaluate('sciDisplay.getAttribute("aria-label")'), "≈ -124999.9989");
      assert.equal(await page.evaluate("sciMoreDigits.hidden"), false);
      await page.evaluate("sciMoreDigits.click()");
      assert.equal(await page.evaluate("sciDisplay.textContent"), value.value);
      await tap("format");
      value = await result(count);
    }
    assert.deepEqual([value.saved, value.shown, value.error], [formula, shown, ""]);
    // The full string was already present when its last digits were off screen.
    const check = await page.evaluate('(' + (() => {
      const lcd = document.getElementById("sciLcdViewport");
      const bounds = lcd.getBoundingClientRect();
      const answer = document.getElementById(sciDisplay.hidden ? "sciExactDisplay" : "sciDisplay");
      const range = document.createRange();
      range.selectNodeContents(answer);
      const rects = Array.from(range.getClientRects()).filter(r => r.width && r.height);
      const scale = answer.querySelector(".lcd-scale");
      return [
        rects.length > 0 && rects.every(r => r.left >= bounds.left - 1 && r.right <= bounds.right + 1 &&
          r.top >= bounds.top - 1 && r.bottom <= bounds.bottom + 1),
        scale?.getClientRects().length || 0,
        lcd.querySelector(".lcd-content").scrollLeft,
      ];
    }).toString() + ')()');
    assert.deepEqual(check, [true, shown.includes("×") ? 1 : 0, 0], formula);
  }
});

test("only the preview pans to a distant fraction and resets on EXE", async ({ page, tap, result }) => {
  const lead = "1+".repeat(19);
  const source = lead + "((11)/(2))" + "+3".repeat(12);
  await tap("ac");
  await page.evaluate("sciExprInput.focus()");
  await page.send("Input.insertText", { text: source });
  await page.waitFor("sciNatural.hasAttribute('data-before') && sciNatural.tabIndex === 0");
  await page.evaluate("sciExprInput.setSelectionRange(" + (lead.length + 2) + "," + (lead.length + 4) + ")");
  await tap("down");
  await page.waitFor("sciNatural.querySelector('[data-math-slot=denominator].is-current')");
  await page.waitFor("sciNatural.hasAttribute('data-after') && sciNatural.hasAttribute('data-before')");
  assert.equal(await page.evaluate("(() => { const pane = sciNatural.getBoundingClientRect();" +
    "const box = sciNatural.querySelector('.is-current').getBoundingClientRect();" +
    "return box.left >= pane.left - 1 && box.right <= pane.right + 1; })()"), true);
  await tap("4", "exe");
  assert.equal((await result(1)).shown, "231/4");
  await page.waitFor("sciNatural.scrollLeft === 0 && !sciNatural.hasAttribute('data-before')");
  assert.equal(await page.evaluate("sciNatural.hasAttribute('data-after')"), true);
  await tap("ac");
  await page.waitFor("!sciNatural.hasAttribute('data-after') && !sciNatural.hasAttribute('tabindex')");
});

// Isolate each experiment on a different origin. Only a reload within the
// same experiment should inherit a previous preference or worksheet.
export async function verifyScientificContinuation(browser) {
  for (const { name, run } of cases) {
    const server = await startStaticServer();
    try {
      const page = await browser.newPage();
      try {
        const ctx = controls(page, server.url + "/index.html?view=scientific&lang=en");
        await page.setViewport({ width: 1280, height: 800 });
        await ctx.load();
        await ctx.tap("home");
        await page.evaluate("sciHomeGrid.querySelector('[data-app=calculate]').click()");
        assert.equal(await page.evaluate("sciAfterResult.value"), "answer");
        await run(ctx);
        assert.deepEqual(page.getErrors(), []);
      } finally {
        await page.close();
      }
    } catch (cause) {
      throw new Error("Scientific continuation failed in " + name + " — " + cause.message, { cause });
    } finally {
      await server.close();
    }
  }
  console.log("Scientific continuation OK (" + cases.length + " cases).");
}
