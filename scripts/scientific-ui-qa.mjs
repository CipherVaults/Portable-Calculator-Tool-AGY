import { verifyInstrumentRegistration } from "./instrument-geometry-qa.mjs";
import { verifyInstrumentGraph } from "./instrument-graph-qa.mjs";
import { verifyNaturalEditor } from "./natural-editor-qa.mjs";
import assert from "node:assert/strict";

export async function verifyScientificUi(page) {
  const click = (selector) =>
    page.evaluate("document.querySelector(" + JSON.stringify(selector) + ").click()");
  const key = (id) => click('[data-key-id="' + id + '"]');
  const open = async (app) => {
    await key("home");
    await click('[data-app="' + app + '"]');
  };
  const set = (selector, value) =>
    page.evaluate(
      "(()=>{const f=document.querySelector(" +
        JSON.stringify(selector) +
        ");f.value=" +
        JSON.stringify(value) +
        ';f.dispatchEvent(new Event(f.tagName==="SELECT"?"change":"input",{bubbles:true}));})()',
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
  await open("matrix");
  await set("#sci-matrix-action", "rref");
  await key("exe");
  await page.waitFor('document.querySelectorAll("#sciLcdViewport .book-matrix-row").length===2');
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
