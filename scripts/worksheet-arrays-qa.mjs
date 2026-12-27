// Run against the calculator, its actual worker, and a fresh local session.
// For a narrow check call any exported function with a Playwright browser
// and startStaticServer()'s result. Each page has an isolated storage area.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { functionExamples } from "../Documentation/manual-source/examples.mjs";
import { SCIENTIFIC_CATALOG } from "../web/src/tools/catalog-history.js";

async function worksheetPage(browser, server, lang) {
  const page = await browser.newPage({viewport:{width:412,height:895},isMobile:true,hasTouch:true,reducedMotion:"reduce"});
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  const open = async () => {
    await page.goto(server.url + "/?view=scientific&lang=" + lang);
    await page.waitForSelector("html[data-engine-ready=true]");
    await page.waitForSelector("#sciExprInput");
    assert.equal(await page.locator("html").getAttribute("lang"), lang);
  };
  await open();
  const read = () => page.evaluate(() => JSON.parse(localStorage.getItem("pcalc:instrument:main"))?.document);
  const key = id => page.evaluate(id => document.querySelector('[data-key-id="' + id + '"]').click(), id);
  const go = async id => {
    await key("home");
    await page.evaluate(id => document.querySelector('#sciHomeGrid [data-app="' + id + '"]').click(), id);
  };
  const set = (selector, value) => page.evaluate(([selector, value]) => {
    const f = document.querySelector(selector);
    f.value = value;
    f.dispatchEvent(new Event(f.tagName === "SELECT" ? "change" : "input", {bubbles:true}));
  }, [selector, value]);
  const submit = async (source, expected, correction = -1) => {
    const before = await read();
    await page.locator("#sciExprInput").fill(source);
    await key("exe");
    await page.waitForFunction(([source, correction, count, expected]) => {
      const doc = JSON.parse(localStorage.getItem("pcalc:instrument:main"))?.document;
      const row = doc?.worksheet?.at(correction);
      return document.querySelector("#sciExprInput").getAttribute("aria-invalid") === "true" ||
        row?.source === source && (correction !== -1 || doc.worksheet.length > count ||
          (count === 30 && (row.special || row.value) === expected));
    }, [source, correction, before?.worksheet?.length ?? 0, expected]);
    const failure = await page.locator("#sciExprInput").getAttribute("aria-invalid");
    const doc = await read();
    if (expected === null) {
      assert.equal(failure, "true", source + " must fail");
      assert.deepEqual(doc.worksheet, before.worksheet, source + " changed worksheet rows");
      assert.deepEqual(doc.forms.matrix?.bank, before.forms.matrix?.bank, source + " changed registers");
      assert.equal(doc.calculator.ans, before.calculator.ans, source + " changed Ans");
      return;
    }
    assert.notEqual(failure, "true", source + " " + await page.locator("#sciError").textContent());
    const row = doc.worksheet.at(correction);
    assert.equal(row.special || row.value, expected, source);
    return doc;
  };
  const recall = async index => {
    await key("next");
    await page.evaluate(index => document.querySelector('#sciLcdViewport [data-history-index="' + index + '"]').click(), index);
    await page.waitForSelector("#sciExprInput");
  };
  const close = async () => {
    await page.close();
    assert.deepEqual(errors, []);
  };
  return { page, open, read, key, go, set, submit, recall, close };
}

export async function verifyWorksheetReductions(browser, server, lang = "en") {
  const { page, open, submit, close } = await worksheetPage(browser, server, lang);
  try {
    await submit("{1,2,3}→List 1", "{1, 2, 3}");
    await submit("20→List 1[2]", "20");
    await submit("Sum(List 1)", "24");
    await submit("Mean(List 1)", "8");
    await submit("Dim(List 1)", "3");
    await submit("Median(List 1)", "3");
    await submit("Prod(List 1)", "60");
    await submit("Min(List 1)", "1");
    await submit("Max(List 1)", "20");
    await submit("StdDev(List 1)", "10.44030650891055017975775402254805");
    await submit("Median({36,16,58,46,56},{75,89,98,72,67})", "46");
    await submit("StdDev({10,20,30,40},{3,5,4,1})", "9.268086959962983506355451032401306");
    await submit("Min(List 1,{2,1,5})", "{1, 1, 3}");
    await submit("Max(List 1,List Ans)", "{1, 20, 3}");
    await submit("Sum(List Ans)→R", "24");
    await submit("R+Mean(List 1)", "32");
    const before = await submit("Sum({1e9999,1,-1e9999})", "1");
    assert.equal(before.worksheet.at(-1).exactness, "exact");
    const approx = await submit("Mean({1,0,0})", "0.3333333333333333333333333333333333");
    assert.equal(approx.worksheet.at(-1).exactness, "approximate");
    await open();
    await submit("R+Prod(List 1)", "84");
    for (const bad of ["Min(List 1,{0})","StdDev({2})","Median({1,2},{0,0})","StdDev({1,2},{1,-1})",
      "Sum(List 26)","Mean({1e-9999,0})","Prod({1e9999,10})","Sum({1},{2})"]) await submit(bad, null);
    await submit("Sum(List 1)+R", "48");
    await page.waitForFunction(() => document.querySelectorAll("#historyList .history-item").length >= 20);
  } finally { await close(); }
}

export async function verifyWorksheetArrays(browser, server, lang = "en") {
  const { page, open, read, key, go, set, submit, close } = await worksheetPage(browser, server, lang);
  const setAngle = async choice => {
    await key("settings"); await key("2"); await key(choice);
    // Current firmware returns to the Settings list. Earlier builds
    // already returned to the input and must not receive a stray BACK.
    if (await page.locator("#sciLcdMenu button").first().isVisible()) await key("back");
    await page.waitForFunction(() => {
      const input = document.querySelector("#sciExprInput");
      return input && !input.closest("[inert]");
    }, null, { timeout: 5000 });
  };
  try {
    await submit("8+1", "9");
    await submit("[[1,3][2,4]]→Mat A", "[[1, 3][2, 4]]");
    await submit("[[2,0],[0,3]]→Mat B", "[[2, 0][0, 3]]");
    const product = await submit("Mat A×Mat B", "[[2, 9][4, 12]]");
    assert.equal(product.calculator.ans, "9", "Array result must not replace the scalar Ans");
    assert.deepEqual(product.forms.matrix.bank.mat.Ans, [["2","9"],["4","12"]]);
    await submit("Det(Mat A)", "-2");
    await submit("Trn(Mat A)", "[[1, 2][3, 4]]");
    await submit("Dim(Mat A)", "{2, 2}");
    await submit("[1,1]→Vct A", "[1, 1]");
    await submit("[-1,1]→Vct B", "[-1, 1]");
    await submit("Vct A+Vct B", "[0, 2]");
    await submit("DotP(Vct A,Vct B)", "0");
    await submit("CrossP(Vct A,Vct B)", "[0, 0, 2]");
    await submit("Angle(Vct A,Vct B)", "90");
    await submit("Norm([3,4])", "5");
    await submit("UnitV([3,4])", "[0.6, 0.8]");
    await submit("Dim(Vct Ans)", "{1, 2}");
    await submit("7→Mat A[1,2]", "7");
    await submit("-2→Vct A[2]", "-2");
    await open();
    await submit("Mat A[1,2]", "7");
    await submit("Vct A[2]", "-2");
    await submit("Mat A*Mat B", "[[2, 21][4, 12]]");
    await submit("Vct A+Vct B", "[0, -1]");
    assert.equal((await read()).forms.matrix.bank.mat.A[0][1], "7");
    for (const bad of ["Mat Z","Mat A+Vct A","Mat A*[[2,3]]","Vct A+[1]","Det([[1,2]])",
      "Mat A[0,1]","7→Vct A[3]","8→Mat A[1]","[1,2]→Mat A","[[1,2][3]]→Mat A","Angle([0,0],[1,1])",
      "UnitV([0])","[1,2]→Vct Ans","["+"1,".repeat(16)+"1]→Vct B"]) await submit(bad, null);
    await go("matrix");
    await set("#sci-matrix-register", "A");
    await page.evaluate(() => document.querySelector('[data-matrix-bank="recall"]').click());
    await page.waitForFunction(() => document.querySelector("#sci-matrix-A01").value === "7");
    await set("#sci-matrix-A01", "3");
    await page.evaluate(() => document.querySelector('[data-matrix-bank="store"]').click());
    await page.waitForFunction(() => JSON.parse(localStorage.getItem("pcalc:instrument:main")).document.forms.matrix.bank.mat.A[0][1] === "3");
    await go("calculate");
    await submit("Det(Mat A)+1", "-1");
    await setAngle("2");
    await submit("Angle([1,1],[-1,1])", "1.570796326794896619231321691639751");
    await setAngle("3");
    await submit("Angle([1,0],[0,1])", "100");
  } finally { await close(); }
}

export async function verifyWorksheetArrayReplay(browser, server, lang = "en") {
  const { page, open, submit, recall, close } = await worksheetPage(browser, server, lang);
  try {
    await submit("[[1,3][2,4]]→Mat A", "[[1, 3][2, 4]]");
    await submit("Det(Mat A)→R", "-2");
    await submit("10/R", "-5");
    await open();
    await recall(2); // Newest row first.
    assert.equal(await page.locator("#sciExprInput").inputValue(), "[[1,3][2,4]]→Mat A");
    await submit("[[1,3][2,6]]→Mat A", null);
    const corrected = await submit("[[1,3][2,5]]→Mat A", "[[1, 3][2, 5]]", 0);
    assert.deepEqual(corrected.worksheet.map(row => row.special || row.value), ["[[1, 3][2, 5]]", "-1", "-10"]);
    assert.deepEqual(corrected.forms.matrix.bank.mat.A, [["1","3"],["2","5"]]);
    assert.equal(corrected.symbols.R, "-1");
    await page.waitForFunction(() => document.querySelectorAll("#historyList .history-item").length === 4);
  } finally { await close(); }
}

export async function verifyWorksheetMemories(browser, server, lang = "en") {
  const { page, open, read, submit, recall, go, set, close } = await worksheetPage(browser, server, lang);
  try {
    await submit("{1,2,3}→List 1", "{1, 2, 3}");
    await submit("Sum(List 1)→R", "6");
    await submit("10→List 1[1]", "10");
    await submit("Sum(List 1)", "15");
    await open();
    await recall(2);
    const changed = await submit("Mean(List 1)→R", "2", 1);
    assert.equal(changed.symbols.R, "2");
    assert.equal(changed.worksheet.at(-1).value, "15");
    assert.deepEqual(changed.worksheet[1].readLists["1"], ["1","2","3"]);
    await submit("[[1,3][2,4]]→Mat A", "[[1, 3][2, 4]]");
    await submit("Det(Mat A)", "-2");
    await go("matrix");
    await set("#sci-matrix-register","A");
    await page.evaluate(() => document.querySelector('[data-matrix-bank="recall"]').click());
    await page.waitForFunction(() => document.querySelector("#sci-matrix-A01").value === "3");
    await set("#sci-matrix-A01", "5");
    await page.evaluate(() => document.querySelector('[data-matrix-bank="store"]').click());
    await page.waitForFunction(() => JSON.parse(localStorage.getItem("pcalc:instrument:main")).document.forms.matrix.bank.mat.A[0][1] === "5");
    await go("calculate");
    await submit("Mat A[1,2]", "5");
    await open();
    await recall(1);
    // The old determinant was evaluated with 3. The editor now contains 5.
    const saved = await submit("Det(Mat A)+1", "-1", -2);
    assert.equal(saved.worksheet.at(-1).value, "5");
    assert.equal(saved.forms.matrix.bank.mat.A[0][1], "5");
    await recall(2);
    const revised = await submit("[[1,2][2,4]]→Mat A", "[[1, 2][2, 4]]", -3);
    assert.equal(revised.worksheet.at(-2).value, "1");
    assert.equal(revised.worksheet.at(-1).value, "5", "Manual register store was lost on correction");
    assert.equal(revised.forms.matrix.bank.mat.A[0][1], "5");
    await open();
    assert.equal((await read()).forms.matrix.bank.mat.A[0][1], "5");
    await submit("Det(Mat A)", "-6");
  } finally { await close(); }
}

export async function verifyWorksheetEdges(browser, server, lang = "en") {
  const { page, submit, open, close } = await worksheetPage(browser, server, lang);
  try {
    const values = Array.from({length:16}, (_,i) => String(i + 1));
    await submit("[" + values.join(",") + "]→Vct Z", "[" + values.join(", ") + "]");
    await submit("Vct Z[16]", "16");
    await submit("Vct Z[16.00000000000000000001]", null);
    await submit("DotP([1e9999,1,-1e9999],[1,1,1])", "1");
    await submit("DotP([1e-9999,1e-9999],[1,-1])", "0");
    await submit("DotP([1e-9999],[0.1])", null);
    await submit("[9e9999]+[9e9999]", null);
    const identity = values.map((_,i) => values.map((_,j) => i === j ? "1" : "0"));
    await submit("[" + identity.map(row => "[" + row.join(",") + "]").join("") + "]→Mat Z",
      "[" + identity.map(row => "[" + row.join(", ") + "]").join("") + "]");
    await open();
    await submit("Dim(Mat Z)", "{16, 16}");
    await submit("Mat Z[16,16]", "1");
    await submit("Mat Z[16,17]", null);
    await submit("Mat Z^33", null);
    await submit("Sum(Seq(x,x,1,999,1))", "499500");
    await submit("Dim(Seq(x,x,1,999,1))", "999");
    await submit("Sum(Seq(x,x,1,1000,1))", null);
    await submit("Median({4,5},{4294967295,0})", "4");
    await submit("StdDev({4,5},{4294967295,1})", null);
    await submit("Median({4,5},{1,1.000000000000000000001})", null);
    assert.equal(await page.locator("#sciExprInput").getAttribute("aria-invalid"), "true");
  } finally { await close(); }
}

export async function verifyWorksheetLocale(browser, server, lang = "en") {
  const { page, submit, close } = await worksheetPage(browser, server, lang);
  try {
    await submit("{1,2,3}→List 1", "{1, 2, 3}");
    await submit("Sum(List 1)", "6");
    await submit("[[1,3][2,4]]→Mat A", "[[1, 3][2, 4]]");
    await submit("Det(Mat A)", "-2");
    await submit("[1,2]+[3,4]", "[4, 6]");
    const messages = JSON.parse(readFileSync(new URL("../web/i18n/" + lang + ".json", import.meta.url), "utf8"));
    for (const [source, label] of [
      ["Det([[1,2]])", "arraySquare"],
      ["[1]+[2,3]", "arraySame"],
      ["[[1,2]]*[[3,4]]", "arrayMultiply"],
      ["[[0]]^-1", "arraySingular"],
      ["UnitV([0,0])", "vectorDirection"],
      ["StdDev({2})", "sampleSize"],
      ["Median({2},{0})", "frequencyTotal"],
      ["CrossP([1],[2])", "crossLength"],
      ["Median({1,2},{1})", "listMatch"],
    ]) {
      await submit(source, null);
      assert.equal((await page.locator("#sciError").textContent()).trim(), messages["sci." + label], source);
    }
    const width = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    assert(width <= 1, lang + " page overflow by " + width + " px");
  } finally { await close(); }
}

export async function verifyWorksheetBundle(browser, server, lang = "en") {
  await verifyWorksheetReductions(browser, server, lang);
  await verifyWorksheetArrays(browser, server, lang);
  await verifyWorksheetArrayReplay(browser, server, lang);
  await verifyWorksheetMemories(browser, server, lang);
  await verifyWorksheetEdges(browser, server, lang);
}

export async function verifyWorksheetCatalog(browser, server, lang = "en") {
  const { page, open, key, submit, close } = await worksheetPage(browser, server, lang);
  const field = page.locator("#sciExprInput");
  const choose = name => page.evaluate(name => {
    const choices = [...document.querySelectorAll("#sciLcdMenu button")];
    const button = choices.find(b => b.getAttribute("aria-label") === name || b.textContent.trim().startsWith(name+"   "));
    if (!button) throw Error("No choice " + name + " in " + choices.map(b => b.textContent).join(", "));
    button.click();
  },name);
  try {
    await submit("[[1,3][2,4]]→Mat A","[[1, 3][2, 4]]");
    await key("ac");
    await key("catalog"); await key("7"); await choose("Det(Mat A)");
    assert.equal(await field.inputValue(), "Det(Mat A)");
    await key("exe");
    await page.waitForFunction(() => document.querySelector("#sciDisplay").textContent.replace("−","-") === "-2");
    await key("ac");
    await key("variable"); await choose("U   — …"); await choose("Mat A–Z"); await choose("Mat A");
    assert.equal(await field.inputValue(), "Mat A");
    await key("ac");
    await submit("{1,2,3}→List 1", "{1, 2, 3}");
    await key("ac");
    await key("catalog"); await key("9"); await choose("Sum(List 1)");
    assert.equal(await field.inputValue(), "Sum(List 1)");
    await key("exe");
    await page.waitForFunction(() => document.querySelector("#sciDisplay").textContent === "6");
    assert.equal(await page.locator("#sciNatural math").textContent(), "Sum(List 1)");
    await page.waitForFunction(() => JSON.parse(localStorage.getItem("pcalc:instrument:main")).document.catalogHistory?.length === 2);
    await open();
    await key("ac");
    await key("catalog"); await key("0"); await choose("Det(Mat A)");
    assert.equal(await field.inputValue(), "Det(Mat A)");
    assert.equal(await page.locator("#sciNatural math").textContent(), "Det(Mat A)");
  } finally { await close(); }
}

export async function verifyWorksheetExamples(browser, server, lang = "en") {
  const { submit, close } = await worksheetPage(browser, server, lang);
  const tokens = SCIENTIFIC_CATALOG.flatMap(([k, list]) =>
    k === "sci.matrix" ? list.slice(3) : k === "lcd.variableData" ? list.slice(12) : []);
  try {
    assert.equal(tokens.length, 24);
    for (const token of tokens) {
      const [source, fixed] = functionExamples[token];
      const actual = source.replaceAll("−","-");
      const expected = token === "StdDev(List 1,List 2)" ? "9.268086959962983506355451032401306"
        : fixed.replaceAll("−","-").replace("°","");
      await submit(actual, expected);
    }
  } finally { await close(); }
}

async function worksheetListEditor(browser, server, lang) {
  const ui = await worksheetPage(browser, server, lang);
  const { page, go } = ui;
  const values = (file = 1, list = 1) => page.evaluate(([number, id]) =>
    JSON.parse(localStorage.getItem("pcalc:instrument:main:lists:" + number))?.lists[id - 1].values ?? [], [file, list]);
  const edit = async (value, file) => {
    await go("stat");
    const lcd = page.locator("#sciLcdViewport .stat-lcd");
    if (file) await lcd.locator('[data-stat-field="file"]').selectOption(String(file));
    await lcd.locator('[data-stat-cell="1,1"]').evaluate(el => el.click());
    if (value !== null) await lcd.locator('[data-stat-field="value"]').fill(value);
    const command = value === null ? "delete" : "saveCell";
    await lcd.locator('[data-stat-action="' + command + '"]').evaluate(el => el.click());
    assert.deepEqual(await values(file), value === null ? [] : [value]);
    await go("calculate");
  };
  return { ...ui, values, edit };
}

export async function verifyWorksheetListOverrides(browser, server, lang = "en") {
  const { submit, edit, open, recall, values, close } = await worksheetListEditor(browser, server, lang);
  try {
    await submit("{1}→List 1", "{1}");
    await submit("Sum(List 1)", "1");
    await edit("7");
    await submit("Sum(List 1)", "7");
    await open();
    await recall(2);
    const changed = await submit("{3}→List 1", "{3}", 0);
    assert.deepEqual(changed.worksheet.map(row => row.special || row.value), ["{3}", "3", "7"]);
    assert.deepEqual(await values(), ["7"]);
    await submit("Sum(List 1)", "7");
    await submit("{8}→List 1", "{8}");
    await submit("Sum(List 1)", "8");
    await open();
    await recall(5);
    const again = await submit("{4}→List 1", "{4}", 0);
    assert.deepEqual(again.worksheet.map(row => row.special || row.value), ["{4}", "4", "7", "7", "{8}", "8"]);
    assert.deepEqual(await values(), ["8"]);
    // A second manual store is intentional even when its value is the same.
    await edit("8");
    await open();
    await recall(1);
    await submit("{9}→List 1", "{9}", 4);
    assert.deepEqual(await values(), ["8"]);
  } finally { await close(); }
}

export async function verifyWorksheetListClear(browser, server, lang = "en") {
  const { submit, edit, open, recall, values, close } = await worksheetListEditor(browser, server, lang);
  try {
    await submit("{1}→List 1", "{1}");
    await edit(null);
    await open();
    await recall(0);
    await submit("{2}→List 1", "{2}", 0);
    assert.deepEqual(await values(), []);
    await submit("Sum(List 1)", null);
    await submit("{5}→List 1", "{5}");
    await submit("Sum(List 1)", "5");
    await open();
    assert.deepEqual(await values(), ["5"]);
  } finally { await close(); }
}

export async function verifyWorksheetListFiles(browser, server, lang = "en") {
  const { submit, edit, open, recall, values, close } = await worksheetListEditor(browser, server, lang);
  try {
    await submit("{1}→List 1", "{1}");
    await submit("{2}→List 2", "{2}");
    await edit("7", 2);
    await submit("Sum(List 1)", "7");
    await open();
    await recall(2);
    const changed = await submit("{4}→List 1", "{4}", 0);
    assert.equal(changed.worksheet.at(-1).value, "7");
    assert.deepEqual(await values(2, 1), ["7"]);
    assert.deepEqual(await values(2, 2), []);
    assert.deepEqual(await values(1, 1), ["1"]);
    assert.deepEqual(await values(1, 2), ["2"]);
  } finally { await close(); }
}

export async function verifyWorksheetChains(browser, server, lang = "en") {
  const { page, submit, key, read, open, close } = await worksheetPage(browser, server, lang);
  const chain = async (memory, expected) => {
    await key("times");
    await key("2");
    const source = memory + " Ans*2";
    assert.equal(await page.locator("#sciExprInput").inputValue(), source);
    await key("exe");
    await page.waitForFunction(source => {
      const doc = JSON.parse(localStorage.getItem("pcalc:instrument:main"))?.document;
      return doc.worksheet.at(-1).source === source;
    }, source);
    const saved = await read();
    assert.equal(saved.worksheet.at(-1).special, expected);
    assert.equal(saved.calculator.ans, "17", memory + " chain replaced the scalar answer");
  };
  try {
    await submit("12+5", "17");
    await submit("[[1,2][3,4]]", "[[1, 2][3, 4]]");
    await open();
    await chain("Mat", "[[2, 4][6, 8]]");
    await submit("[5,8]", "[5, 8]");
    await chain("Vct", "[10, 16]");
    await submit("{1,3}", "{1, 3}");
    await chain("List", "{2, 6}");
    await open();
    await submit("Vct Ans[2]+Mat Ans[1,1]+List Ans[1]+Ans", "45");
  } finally { await close(); }
}

export async function verifyWorksheetRetarget(browser, server, lang = "en") {
  const { submit, edit, open, recall, values, close } = await worksheetListEditor(browser, server, lang);
  try {
    await edit("7");
    await submit("{1}→List 1", "{1}");
    await submit("Sum(List 1)", "1");
    await recall(1);
    const redirected = await submit("{2}→List 2", "{2}", 0);
    assert.equal(redirected.worksheet.at(-1).value, "7");
    assert.deepEqual(await values(), ["7"]);
    assert.deepEqual(await values(1,2), ["2"]);
    await submit("[[2]]→Mat A", "[[2]]");
    await submit("[[3]]→Mat A", "[[3]]");
    await submit("Det(Mat A)", "3");
    await open();
    await recall(1);
    const changed = await submit("[[4]]→Mat B", "[[4]]", -2);
    assert.deepEqual(changed.forms.matrix.bank.mat.A, [["2"]]);
    assert.deepEqual(changed.forms.matrix.bank.mat.B, [["4"]]);
    assert.equal(changed.worksheet.at(-1).value, "2");
    await open();
    await submit("Det(Mat A)+Det(Mat B)+Sum(List 1)+Sum(List 2)", "15");
  } finally { await close(); }
}

export async function verifyWorksheetRange(browser, server, lang = "en") {
  const { page, submit, open, close } = await worksheetPage(browser, server, lang);
  try {
    await submit("[1,2]→Vct A", "[1, 2]");
    // Syntactically valid, but outside Decimal34's representable range.
    await page.goto(server.url + "/manual/index.html");
    await page.evaluate(() => {
      const doc = JSON.parse(localStorage.getItem("pcalc:instrument:main"));
      doc.document.forms.matrix.bank.vct.A[0] = "1e10000";
      localStorage.setItem("pcalc:instrument:main", JSON.stringify(doc));
    });
    await open();
    const messages = JSON.parse(readFileSync(new URL("../web/i18n/" + lang + ".json", import.meta.url), "utf8"));
    for (const source of ["Vct A[1]", "Vct A", "Vct A+[1,2]", "Sum({1e10000})", "[1e-10000]"]) {
      await submit(source, null);
      assert.equal((await page.locator("#sciError").textContent()).trim(), messages["error.invalidNumber"] + " · Decimal34");
    }
  } finally { await close(); }
}

export async function verifyWorksheetListLegacy(browser, server, lang = "en") {
  const { page, submit, edit, open, recall, values, close } = await worksheetListEditor(browser, server, lang);
  try {
    await submit("{1}→List 1", "{1}");
    await edit("7");
    await submit("Sum(List 1)", "7");
    await page.goto(server.url + "/manual/index.html");
    await page.evaluate(() => {
      const key = "pcalc:instrument:main";
      const doc = JSON.parse(localStorage.getItem(key));
      for (const row of doc.document.worksheet) delete row.manualLists;
      localStorage.setItem(key, JSON.stringify(doc));
    });
    await open();
    await recall(1);
    await submit("{9}→List 1", null);
    const messages = JSON.parse(readFileSync(new URL("../web/i18n/" + lang + ".json", import.meta.url), "utf8"));
    assert.equal((await page.locator("#sciError").textContent()).trim(), messages["sci.replayConflict"]);
    assert.deepEqual(await values(), ["7"]);
    await open();
    await recall(0);
    await submit("Mean(List 1)", "7", 1);
    await submit("{4}→List 1", "{4}");
    assert.deepEqual(await values(), ["4"]);
  } finally { await close(); }
}

export async function verifyWorksheetSameValue(browser, server, lang = "en") {
  const { page, submit, open, edit, values, recall, go, set, close } = await worksheetListEditor(browser, server, lang);
  try {
    await submit("{7}→List 1", "{7}");
    await submit("[[1,3][2,4]]→Mat A", "[[1, 3][2, 4]]");
    await submit("[5,6]→Vct A", "[5, 6]");
    await submit("Sum(List 1)+Det(Mat A)+Vct A[2]", "11");
    await edit("7");
    await go("matrix");
    for (const [kind, field, value] of [["mat","A01","3"],["vct","u01","6"]]) {
      if (kind === "vct") await set("#sci-matrix-action", "norm");
      await set("#sci-matrix-register", "A");
      await page.evaluate(() => document.querySelector('[data-matrix-bank="recall"]').click());
      await page.waitForFunction(([field, value]) =>
        document.querySelector("#sci-matrix-" + field)?.value === value, [field,value]);
      await page.evaluate(() => document.querySelector('[data-matrix-bank="store"]').click());
      await page.waitForFunction(name => {
        const doc = JSON.parse(localStorage.getItem("pcalc:instrument:main")).document;
        return doc.worksheet.at(-1).manualArrays?.includes(name);
      }, kind + ".A");
    }
    await go("calculate");
    await submit("Sum(List 1)+Det(Mat A)+Vct A[2]", "11");
    await open();
    await recall(4);
    await submit("{8}→List 1", "{8}", 0);
    await recall(3);
    await submit("[[1,2][2,4]]→Mat A", "[[1, 2][2, 4]]", 1);
    await recall(2);
    const corrected = await submit("[5,8]→Vct A", "[5, 8]", 2);
    assert.deepEqual(corrected.worksheet.slice(-2).map(row => row.value), ["16","11"]);
    assert.deepEqual(await values(), ["7"]);
    assert.deepEqual(corrected.forms.matrix.bank.mat.A, [["1","3"],["2","4"]]);
    assert.deepEqual(corrected.forms.matrix.bank.vct.A, ["5","6"]);
    await open();
    await submit("Sum(List 1)+Det(Mat A)+Vct A[2]", "11");
  } finally { await close(); }
}
