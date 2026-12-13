import { verifyInstrumentRegistration } from "./instrument-geometry-qa.mjs";
import { verifyInstrumentGraph } from "./instrument-graph-qa.mjs";
import { verifyNaturalEditor } from "./natural-editor-qa.mjs";
import assert from "node:assert/strict";

// Page expression listing HOME tiles whose icon or label spills outside the tile (an empty list passes).
export const HOME_TILE_OVERFLOW = `[...document.querySelectorAll("#sciHomeGrid [data-app]")].filter((tile) => {
  const box = tile.getBoundingClientRect();
  const range = document.createRange();
  range.selectNodeContents(tile);
  const content = range.getBoundingClientRect();
  return content.top < box.top - 0.5 || content.bottom > box.bottom + 0.5 ||
    content.left < box.left - 0.5 || content.right > box.right + 0.5;
}).map((tile) => tile.dataset.app)`;

// Keep the submission and recall in one event turn. The order is reproducible
// regardless of whether the engine is a Web Worker or a native invocation.
export async function verifyWorksheetRecall(page) {
  const saved = 'JSON.parse(localStorage.getItem("pcalc:instrument:main"))?.document';
  const result = `(() => {
    const doc = ${saved};
    const display = sciDisplay.hidden ? sciExactDisplay.getAttribute("aria-label") : sciDisplay.textContent;
    return [sciExprInput.value, display, doc.calculator.expression, doc.calculator.canonical,
      doc.calculator.ans, doc.worksheet.slice(-2).map(r => [r.source, r.value])];
  })()`;
  const type = source => page.evaluate(`(() => {
    sciExprInput.value = ${JSON.stringify(source)};
    sciExprInput.dispatchEvent(new Event("input", {bubbles:true}));
  })()`);
  const press = id => `document.querySelector('[data-key-id="${id}"]').click()`;
  const waitForRow = source => page.waitFor(
    `(${saved})?.worksheet?.at(-1)?.source === ${JSON.stringify(source)}`,
  );
  await page.evaluate(press("ac"));
  await type("2+3");
  await page.evaluate(press("exe"));
  await waitForRow("2+3");
  await type("7+8");
  await page.evaluate(`(() => {
    ${press("exe")};
    ${press("next")};
    sciLcdViewport.querySelector('[data-history-index="0"]').click();
  })()`);
  await waitForRow("7+8");
  assert.deepEqual(await page.evaluate(result),
    ["2+3", "5", "2+3", "5", "15", [["2+3","5"], ["7+8","15"]]],
    "A delayed answer cannot take over a recalled formula or overwrite its row");
  await type("2+4");
  await page.evaluate(press("exe"));
  await page.waitFor(`(${saved})?.worksheet?.at(-2)?.source === "2+4"`);
  assert.deepEqual(await page.evaluate(result),
    ["2+4", "6", "2+4", "6", "15", [["2+4","6"], ["7+8","15"]]],
    "The correction stays on the recalled row, even after the other answer lands");
  assert.equal(await page.evaluate(`(${saved}).worksheet.at(-1).prior`), "6");
  await page.evaluate(press("ac"));
}

export async function verifyScientificUi(page) {
  const click = (selector) =>
    page.evaluate("document.querySelector(" + JSON.stringify(selector) + ").click()");
  const key = (id) => click('[data-key-id="' + id + '"]');
  const open = async (app) => {
    await key("home");
    await click('[data-app="' + app + '"]');
  };
  const set = (selector, value, event = null) =>
    page.evaluate(
      "(()=>{const f=document.querySelector(" +
        JSON.stringify(selector) +
        ");f.value=" +
        JSON.stringify(value) +
        ';f.dispatchEvent(new Event(' + JSON.stringify(event) + ' ?? (f.tagName==="SELECT"?"change":"input"),{bubbles:true}));})()',
    );

  const waitText = (text) =>
    page.waitFor(
      'document.querySelector("#sciLcdViewport").innerText.includes(' + JSON.stringify(text) + ")",
    );
  await click("#tabScientificBtn");
  await verifyInstrumentRegistration(page);
  await key("home");
  assert.equal(await page.evaluate('document.querySelectorAll("#sciHomeGrid [data-app]").length'), 17);
  assert.equal(await page.evaluate('sciHomeGrid.querySelectorAll("[data-app=graph3d]").length'), 1);
  assert.equal(
    await page.evaluate(
      'document.querySelectorAll("#sciHomeGrid svg path,#sciHomeGrid svg polyline,#sciHomeGrid svg rect").length>11',
    ),
    true,
  );
  assert.ok(await page.evaluate(`(() => {
    const home = sciHomeGrid.parentElement.getBoundingClientRect();
    const viewport = sciLcdViewport.getBoundingClientRect();
    return Math.abs(home.width - viewport.width) < 1 && Math.abs(home.height - viewport.height) < 1;
  })()`), "HOME should cover the full LCD content area");
  assert.deepEqual(await page.evaluate(HOME_TILE_OVERFLOW), [], "HOME icons and labels must stay inside their tiles");
  const centres = await page.evaluate(
    '[...document.querySelectorAll(".instrument-cap")].map(b=>[b.getBoundingClientRect().x,b.getBoundingClientRect().y])',
  );
  assert.equal(centres.length, 50);
  assert.equal(await page.evaluate('sciHomeGrid.querySelector("[data-app=equation]").dataset.option'), "A");
  await key("var-x");
  await page.waitFor('document.querySelector("#card-scientific").dataset.lcdApp === "equation"');
  await key("home");
  await key("3");
  await page.waitFor('document.querySelector("#card-scientific").dataset.lcdApp === "distribution"');
  await key("prev");
  assert.equal(await page.evaluate("sciLcdSoftbar.firstElementChild.disabled"), true);
  await key("next");
  await page.waitFor('document.querySelector("#card-scientific").dataset.lcdTab === "result"');
  await key("next");
  assert.equal(await page.evaluate("sciLcdSoftbar.lastElementChild.disabled"), true);
  await open("calculate");
  await verifyWorksheetRecall(page);
  assert.deepEqual(
    await page.evaluate('[sciLcdStatus.firstElementChild.textContent, sciLcdStatus.querySelector("svg") !== null]'),
    ["Deg", false],
    "Lead with the actual angle unit without a simulated battery",
  );
  await set("#sciExprInput", "1/3+sqrt(2)");
  await key("exe");
  await page.waitFor(
    'sciDisplay.textContent.startsWith("1.747546895706428") && sciNatural.querySelector(".book-fraction") && sciNatural.querySelector(".book-radicand")',
  );
  for (const id of ["catalog", "tools", "variable", "format", "settings"]) {
    if(id==="format") await key("shift");
    await key(id);
    assert.ok(await page.evaluate('sciLcdViewport.contains(document.querySelector(".lcd-overlay"))'));
    if (id === "catalog") {
      await key("ok");
      await key("back");
      assert.ok(await page.evaluate('!!document.querySelector("#sciLcdMenu")'));
    }
    await key("back");
    assert.equal(await page.evaluate("sciExprInput.value"), "1/3+sqrt(2)");
  }
  await key("settings");
  assert.equal(await page.evaluate("sciLcdMenu.querySelector('[data-option=\"5\"]').textContent"), "Show option numbers ✓");
  await key("5");
  assert.equal(await page.evaluate("sciLcdMenu.querySelectorAll('[data-option]').length"), 0);
  await key("5");
  await key("2");
  assert.equal(await page.evaluate("sciLcdMenu.querySelector('[data-option=\"2\"]').textContent"), "RAD");
  await page.evaluate('document.activeElement.dispatchEvent(new KeyboardEvent("keydown", {key:"2", bubbles:true, cancelable:true}))');
  await page.waitFor('!document.querySelector("#sciLcdMenu") && sciLcdStatus.textContent.includes("Rad")');
  await key("variable");
  await key("var-x");
  await page.waitFor('sciLcdViewport.querySelector(".lcd-overlay header")?.textContent.startsWith("J ")');
  await key("back");
  await page.evaluate('document.activeElement.dispatchEvent(new KeyboardEvent("keydown",{key:"l",bubbles:true,cancelable:true}))');
  await key("2");
  await page.waitFor('sciLcdViewport.querySelector(".lcd-overlay header")?.textContent.startsWith("V ")');
  await key("back");
  await key("back");
  await key("back");
  assert.deepEqual(
    await page.evaluate(
      '[...document.querySelectorAll(".instrument-cap")].map(b=>[b.getBoundingClientRect().x,b.getBoundingClientRect().y])',
    ),
    centres,
  );
  await set("#sciExprInput", "17/3");
  await key("exe");
  await page.waitFor('sciDisplay.textContent.startsWith("5.666")');
  await key("shift");
  await key("format");
  await page.evaluate(
    '[...document.querySelectorAll("#sciLcdMenu button")].find(b=>b.textContent.includes("Mixed")).click()',
  );
  await page.waitFor('sciExactDisplay.getAttribute("aria-label")==="5 2/3"');
  await open("sheet");
  await page.waitFor('document.querySelector(\'[data-address="C3"]\')?.textContent==="12"');
  await click('[data-address="A3"]');
  await set('[data-field="source"]', "7");
  await key("exe");
  await page.waitFor('document.querySelector(\'[data-address="C3"]\')?.textContent==="21"');
  await open("recursion");
  await key("exe");
  await waitText("12");
  await open("inequality");
  await key("exe");
  await waitText("−1".replace("−", "-"));
  await open("equation");
  await key("exe");
  await waitText("= 2");
  await key("prev");
  await set("#sci-equation-action", "solver");
  await set("#sci-equation-equation", "TEMP=DELTA_T+1");
  await set("#sci-equation-target", "TEMP");
  await set("#sci-equation-bindings", "DELTA_T=7");
  await key("exe");
  await waitText("TEMP = 8");
  await open("matrix");
  await set("#sci-matrix-action", "rref");
  await key("exe");
  await page.waitFor('document.querySelectorAll("#sciLcdViewport .book-matrix-row").length===2');
  await key("prev");
  await set("#sci-matrix-action", "scale");
  await set("#sci-matrix-size", "1");
  await set("#sci-matrix-matrixMode", "complex");
  await set("#sci-matrix-A00", "1+i");
  await set("#sci-matrix-scalar", "i");
  await key("exe");
  await page.waitFor('/[-−]1\\s*\\+\\s*i/.test(document.querySelector("#sciLcdViewport .book-matrix-row")?.textContent)');
  await open("stat");
  for (const tab of ["lists", "models", "chart", "tests", "intervals", "parameters"]) {
    await page.waitFor('document.querySelector("#card-scientific").dataset.lcdTab === ' + JSON.stringify(tab));
    if (tab !== "parameters") await key("next");
  }
  await key("exe");
  await waitText("1.4142");
  await open("distribution");
  await key("exe");
  await waitText("0.84134");
  await open("probsim");
  // With this seed the first pair overflows the signed sum and the second fits.
  for (const [field, value] of Object.entries({
    kind: "integer", trials: "1", seed: "39", draws: "2", min: "1073741822", max: "1073741825",
  })) await set('#sciLcdViewport [data-prob-field="' + field + '"]', value);
  await click('#sciLcdViewport [data-prob-action="restart"]');
  await page.waitFor('document.querySelector(\'#sciLcdViewport [data-prob-progress="1"]\')');
  await key("prev");
  await click('#sciLcdViewport [data-prob-action="continue"]');
  await page.waitFor('document.querySelector(\'#sciLcdViewport [data-prob-progress="2"]\')');
  const preview = await page.evaluate('document.querySelector("#sciLcdViewport .prob-export output").textContent');
  assert.match(preview, /x1 → .*1 · x2 → .*2$/);
  assert.ok(!preview.includes("Σ"));

  await open("graph3d");
  const pane = "#sciWbSolverPane ";
  await set(pane + '[data-g3-field="z"]', "sin(x)+cos(y)");
  await click(pane + '[data-g3-action="draw"]');
  await page.waitFor('document.querySelector("#sciWbSolverPane .g3-window summary")');
  await click(pane + ".g3-window summary");
  for (const [field, value] of Object.entries({ zRange: "-3; 1", uResolution: "8", vResolution: "12" })) {
    await set(pane + '[data-g3-field="' + field + '"]', value, "change");
  }
  await click(pane + '[data-g3-tab="slice"]');
  await page.waitFor('document.querySelector(\'#sciWbSolverPane [data-g3-result="resolution"]\')?.textContent === "8 × 12"');
  assert.equal(await page.evaluate('document.querySelector(\'#sciWbSolverPane [data-g3-result="sampleExtent"]\').textContent'),
    "X (-5, 5) · Y (-5, 5) · Z (-3, 1)");
  assert.deepEqual(await page.evaluate(`(() => {
    const slider = document.querySelector('#sciWbSolverPane [data-g3-field="slider"]');
    return [slider.min, slider.max, slider.step];
  })()`), ["-3", "1", "0.02"]);
  await open("calculate");
  await key("tools");
  await page.evaluate(
    '[...document.querySelectorAll("#sciLcdMenu button")].find(b=>b.textContent==="Base-N").click()',
  );
  await key("exe");
  await waitText("2A");
  await open("graph");
  await key("next");
  await page.waitFor('!!document.querySelector("#sciLcdViewport .ig-table")');
  await key("prev");
  await page.waitFor('!!document.querySelector("#sciLcdViewport canvas")');
  for (const app of ["dynamic", "projected", "conic"]) {
    await open(app);
    await key("exe");
    await page.waitFor(
      'document.querySelector("#sciLcdViewport canvas")?.dataset.instrumentGraph===' + JSON.stringify(app),
    );
  }
  await open("calculate");
  await verifyInstrumentGraph(page);
  await verifyNaturalEditor(page);
  console.log(
    "scientific-ui OK: seventeen HOME apps, five fixed-deck overlays, nested BACK, exact/mixed calculation, sheet recalc, recurrence, inequality, RREF, statistics, probability, Base-N and plots.",
  );
}
