import { preferLastApp } from "./instrument-start-qa.mjs";
import assert from "node:assert/strict";
import { startStaticServer } from "./serve-web.mjs";

// The variable key follows the active function type (guide pp. 78 and 93).
// Lower-case t distinguishes the parameter from the coefficient T in AGY.
export async function verifyGraphVariables(browser, {dir} = {}) {
  const saved = 'JSON.parse(localStorage.getItem("pcalc:instrument:main"))?.document';
  for (const app of ["graph", "projected", "dynamic"]) {
    const server = await startStaticServer({ dir });
    const page = await browser.newPage();
    const tap = async (...ids) => {
      for (const id of ids) await page.evaluate('document.querySelector("[data-key-id=' + id + ']").click()');
    };
    const input = name => 'sciLcdViewport.querySelector("[data-graph-field=' + name + ']")';
    const value = name => page.evaluate(input(name) + '.value');
    const select = async name => {
      await page.evaluate('((f) => {' +
        'const d=f.closest("details"); if(d)d.open=true;' +
        'f.focus(); f.select()' +
      '})(' + input(name) + ')');
    };
    const choose = async (name, choice) => {
      await page.evaluate('((f) => {' +
        'const d=f.closest("details"); if(d)d.open=true;' +
        'f.focus(); f.value=' + JSON.stringify(choice) + ';' +
        'f.dispatchEvent(new Event("change",{bubbles:true}))' +
      '})(' + input(name) + ')');
      assert.equal(await value(name), choice);
    };
    const check = async (name, expected) => {
      await select(name);
      await tap("var-x");
      assert.equal(await value(name), expected, app + " " + name);
      const accessible = await page.evaluate(input(name) + '.getAttribute("aria-label")');
      assert.ok(accessible?.endsWith("(" + expected + ")"), accessible);
    };
    try {
      await page.setViewport({width:1280,height:800});
      await page.goto(server.url + "/index.html?view=scientific&lang=en");
      await page.send("Page.bringToFront");
      await page.waitFor('document.documentElement.dataset.engineReady==="true" && document.hasFocus()',45000);
      await preferLastApp(page);
      await tap("home");
      await page.evaluate("sciHomeGrid.querySelector('[data-app=" + app + "]').click()");
      for (let i=0; i<4 && !(await page.evaluate("!!" + input("y0"))); i++) await tap("prev");
      await page.waitFor("!!" + input("y0"));
      if (app === "dynamic")
        await verifySharedEdits({ page, tap, input, choose, value, saved });
      if (app === "projected") {
        await check("x0", "t");
        await check("y0", "t");
        await choose("plotType", "polar");
        await check("y0", "θ");
        assert.equal(await value("x0"), "t");
      } else {
        if (app === "graph") {
          await check("y0","x");
          for (const axis of ["x","y"]) for (const op of [">", "<", ">=", "<=", "="]) {
            await choose("relation0", axis + op);
            await check("y0", axis === "x" ? "y" : "x");
          }
        }
        await choose("type0","polar");
        await check("y0","θ");
        await choose("type1","parametric");
        await check("y1","t");
        await check("x1","t");
        if (app === "graph") {
          await page.evaluate(input("x1") + '.closest("details").open=false');
          await tap("var-x");
          assert.equal(await value("x1"), "t");
          assert.equal(await value("y1"), "tt");
          await select("y0");
          await tap("alpha", "var-x");
          assert.equal(await value("y0"), "A");
          await select("y0");
          await page.send("Input.insertText",{text:"x"});
          assert.equal(await value("y0"), "x");
          await check("y0","θ");
          await check("y1","t");
          await tap("exe");
          await page.waitFor('!!sciLcdViewport.querySelector(".ig-window[data-review]")');
          await tap("exe");
          // At input 0.5 the two dependent coordinates must be θ sin θ and t.
          await page.waitFor('((doc)=>doc?.graph?.sharedFunctions?.[0]?.expression==="θ" && ' +
            'doc?.graph?.sharedFunctions?.[1]?.xExpression==="t" && ' +
            'doc?.variableData?.FResult?.[3]?.[2]==="0.5")(' + saved + ')');
          const y = await page.evaluate('(' + saved + ').variableData.FResult[3][1]');
          assert(Math.abs(Number(y) - 0.5*Math.sin(0.5)) < 1e-12, y);
          await page.goto(await page.evaluate("location.href"));
          await page.waitFor('document.documentElement.dataset.engineReady==="true"',45000);
          await page.waitFor('!!sciLcdViewport.querySelector("canvas.ig-canvas")');
          await tap("prev");
          assert.equal(await value("x1"), "t");
          assert.equal(await value("y1"), "t");
          assert.equal(await value("y0"), "θ");
        }
      }
      assert.deepEqual(page.getErrors(),[]);
      console.log("Graph variable entry passed",app);
    } finally {
      await page.close();
      await server.close();
    }
  }
}

// Graph and Dynamic Graph share plotted slots but keep independent edits.
// Use HOME while editing, as switching to the plot tab commits the form.
async function verifySharedEdits({ page, tap, input, choose, value, saved }) {
  const enter = async app => {
    await tap("home");
    await page.evaluate("sciHomeGrid.querySelector('[data-app=" + app + "]').click()");
    for (let i = 0; i < 4 && !(await page.evaluate("!!" + input("y0"))); i++) await tap("prev");
    await page.waitFor("!!" + input("y0"));
  };
  const compare = 'sciLcdViewport.querySelector(".ig-compare")';
  const versions = () => page.evaluate("Array.from(" + compare + ".querySelectorAll('summary bdi'), n => n.textContent)");
  const resolve = action => page.evaluate(compare + ".querySelector('[data-graph-resolve=" + action + "]').click()");
  const shared = "(" + saved + ")?.graph?.sharedFunctions";
  await enter("graph");
  await choose("y0", "x+4");
  await choose("relation0", "y>");
  await choose("y2", "2*x");
  await enter("dynamic");
  await tap("exe");
  await enter("graph");
  assert.equal(await value("y0"), "x+4");
  assert.equal(await value("y2"), "2*x");
  await enter("dynamic");
  await choose("y1", "A*x^2");
  await tap("exe");
  await enter("graph");
  assert.equal(await value("y0"), "x+4");
  assert.equal(await value("y1"), "A*x^2");
  assert.equal(await page.evaluate("!!" + compare), false);
  await enter("dynamic");
  await choose("y0", "A*x");
  await choose("color0", "5");
  await tap("exe");
  await enter("graph");
  assert.deepEqual(await versions(), ["A*x", "y>x+4"]);
  await tap("exe");
  assert.equal(await page.evaluate("document.activeElement === " + compare), true);
  await page.waitFor(shared + '?.[0]?.expression === "A*x" && (' + saved +
    ')?.graph?.documents?.graph?.drafts?.functions?.review0 === "yes"');
  await page.goto(await page.evaluate("location.href"));
  await page.waitFor('document.documentElement.dataset.engineReady==="true"',45000);
  await enter("graph");
  assert.deepEqual(await versions(), ["A*x", "y>x+4"]);
  await resolve("current");
  assert.equal(await value("y0"), "A*x");
  assert.equal(await value("relation0"), "y=");
  assert.equal(await value("color0"), "5");
  assert.equal(await value("y2"), "2*x");
  await choose("y0", "x+5");
  await enter("dynamic");
  await choose("y0", "A*x+1");
  await tap("exe");
  await enter("graph");
  assert.deepEqual(await versions(), ["A*x+1", "x+5"]);
  await resolve("edit");
  await page.waitFor(shared + '?.[0]?.expression === "A*x+1"');
  await tap("exe");
  await page.waitFor('!!sciLcdViewport.querySelector(".ig-window[data-review]")');
  await tap("exe");
  await page.waitFor(shared + '?.[0]?.expression === "x+5" && ' + shared + '?.[2]?.expression === "2*x"');
  await enter("dynamic");
  assert.equal(await value("y0"), "x+5");
  await choose("y0", "A*x+7");
  await enter("graph");
  await choose("y1", "x-7");
  await tap("exe");
  await page.waitFor('!!sciLcdViewport.querySelector(".ig-window[data-review]")');
  await tap("exe");
  await enter("dynamic");
  assert.equal(await value("y0"), "A*x+7");
  assert.equal(await value("y1"), "x-7");
  console.log("Shared graph drafts passed in both directions, with separate edits, reload and both conflict choices.");
}
