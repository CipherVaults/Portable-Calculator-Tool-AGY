import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { startStaticServer } from "./serve-web.mjs";

// An isolated origin keeps reload, slot allocation and future-version checks
// independent of the rest of the browser-boot suite.
export async function verifyInstrumentSession(browser) {
  const server = await startStaticServer({
    dir: fileURLToPath(new URL("../target/web/", import.meta.url)),
    port: 0,
  });
  const pages = [];
  const create = async (search) => {
    const page = await browser.newPage();
    pages.push(page);
    await page.goto(server.url + "/index.html?" + search);
    await page.waitFor('document.querySelector("[data-key-id=home]")');
    return page;
  };
  const click = (page, s) => page.evaluate("document.querySelector(" + JSON.stringify(s) + ").click()");
  const open = async (page, id) => {
    await click(page, "[data-key-id=home]");
    await click(page, '[data-app="' + id + '"]');
  };
  const input = (page, sel, v) =>
    page.evaluate(
      "(()=>{const f=document.querySelector(" +
        JSON.stringify(sel) +
        ");f.value=" +
        JSON.stringify(v) +
        ';f.dispatchEvent(new Event("input",{bubbles:true}));})()',
    );
  try {
    const main = await create("view=scientific&lang=en");
    await open(main, "calculate");
    await input(main, "#sciExprInput", "47+");
    await main.evaluate("sciExprInput.setSelectionRange(2,2)");
    await open(main, "sheet");
    await main.waitFor('document.querySelector(\'[data-address="C3"]\')?.textContent==="12"');
    await click(main, '[data-address="A3"]');
    await input(main, '[data-field="source"]', "7");
    await click(main, '[data-key-id="exe"]');
    await main.waitFor('document.querySelector(\'[data-address="C3"]\')?.textContent==="21"');
    await click(main, '[data-address="A3"]');
    await input(main, '[data-field="source"]', "99+");
    await click(main, '[data-key-id="catalog"]');
    const saved = 'JSON.parse(localStorage.getItem("pcalc:instrument:main"))?.document';
    await main.waitFor(
      "(" + saved + ')?.forms.sheet.fields.source==="99+" && (' + saved + ').calculator.expression==="47+"',
    );
    const reloadUrl = await main.evaluate("location.href");
    await main.goto(reloadUrl);
    await main.waitFor(
      'document.querySelector("#card-scientific")?.dataset.lcdApp==="sheet" && document.querySelector(\'[data-field="source"]\')?.value==="99+"',
    );
    assert.equal(await main.evaluate("!!document.querySelector('.lcd-overlay')"), false);
    assert.equal(
      await main.evaluate("(" + saved + ').forms.sheet.cells.find(c=>c.address==="A3").source'),
      "7",
    );
    await open(main, "calculate");
    assert.equal(await main.evaluate("sciExprInput.value"), "47+");
    assert.equal(await main.evaluate("sciExprInput.selectionStart"), 2);
    await open(main, "graph");
    if (await main.evaluate('document.querySelector("#card-scientific").dataset.lcdTab==="graph"'))
      await click(main, '[data-key-id="prev"]');
    await main.waitFor("document.querySelector('[data-graph-field=\"y0\"]')");
    await input(main, '[data-graph-field="y0"]', "x^2+");
    await main.goto(reloadUrl);
    await main.waitFor('document.querySelector(\'[data-graph-field="y0"]\')?.value==="x^2+"');
    assert.equal(
      await main.evaluate("(" + saved + ").graph.documents.graph.functions[0].expression"),
      "x^3-x",
    );
    const mini = await create("mini=1&slot=49&view=scientific&lang=en");
    assert.equal(await mini.evaluate('document.querySelector("#card-scientific").dataset.lcdApp'), "graph");
    await open(mini, "calculate");
    await input(mini, "#sciExprInput", "8/3");
    await mini.waitFor(
      'JSON.parse(localStorage.getItem("pcalc:instrument:mini-49"))?.document.calculator.expression==="8/3"',
    );
    assert.equal(await main.evaluate("(" + saved + ").calculator.expression"), "47+");
    const future = JSON.stringify({ version: 17, revision: 4, document: { newer: "preserved" } });
    await main.evaluate('localStorage.setItem("pcalc:instrument:main",' + JSON.stringify(future) + ")");
    await main.goto(reloadUrl);
    await main.waitFor('document.querySelector("[data-key-id=home]")');
    await open(main, "calculate");
    await input(main, "#sciExprInput", "3+4");
    await main.goto(reloadUrl);
    assert.equal(await main.evaluate('localStorage.getItem("pcalc:instrument:main")'), future);
    console.log(
      "instrument-session OK: reload retained sheet and graph drafts, committed cells and curves, Calculate source and caret, isolated Mini slot and preserved the future schema.",
    );
  } finally {
    for (const p of pages.reverse()) await p.close();
    await server.close();
  }
}
