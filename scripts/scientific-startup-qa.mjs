import assert from "node:assert/strict";
import { startStaticServer } from "./serve-web.mjs";

// A built-in sample can be calculated without creating a user document.
// Keep the origin isolated so an existing profile cannot mask the first write.
export async function verifyScientificStartup(browser, { dir } = {}) {
  const server = await startStaticServer({ dir });
  const page = await browser.newPage();
  const envelope = 'localStorage.getItem("pcalc:instrument:main")';
  const doc = 'JSON.parse(' + envelope + ')?.document';
  const ready = 'document.documentElement.dataset.engineReady==="true"';
  const table = 'document.querySelector(".ig-companion .ig-table-box")?.textContent.includes("0.375")';
  const settled = 'document.getElementById("card-scientific").dataset.sessionState==="saved"';
  const idle = async () => {
    // Observe past the normal save delay, including any pending initial draw.
    await page.evaluate("new Promise(resolve=>setTimeout(resolve,500))");
    await page.waitFor(settled);
  };
  try {
    await page.setViewport({width:1280,height:800});
    await page.goto(server.url + "/index.html?view=date&lang=en");
    await page.waitFor(ready,45000);
    await idle();
    assert.equal(await page.evaluate(envelope), null, "Date started a Scientific session");
    await page.evaluate("tabScientificBtn.click()");
    await page.waitFor(table);
    await idle();
    assert.equal(await page.evaluate(envelope), null, "Viewing the sample alone created a document");

    // Use the computed table, then leave before the deferred save runs.
    await page.evaluate('document.querySelector("[data-key-id=home]").click();' +
      'sciHomeGrid.querySelector("[data-app=calculate]").click(); sciExprInput.focus()');
    await page.send("Input.insertText", {text:"FResult[2,2]"});
    await page.evaluate('document.querySelector("[data-key-id=exe]").click(); tabDateBtn.click()');
    await page.waitFor('(' + doc + ')?.calculator?.ans === "0.375"');
    const saved = await page.evaluate(envelope);
    const { document: state } = JSON.parse(saved);
    assert.equal(state.variableData.FResult[1][1], "0.375");
    assert.equal(state.worksheet.length, 1);
    assert.equal(state.worksheet[0].source, "FResult[2,2]");

    await page.goto(server.url + "/index.html?view=standard&lang=en");
    await page.waitFor(ready,45000);
    await idle();
    assert.equal(await page.evaluate(envelope), saved, "Opening Standard rewrote a saved worksheet");
    await page.evaluate("tabScientificBtn.click()");
    assert.equal(await page.evaluate("sciExprInput.value"), "FResult[2,2]");
    // Return to a saved graph and force a save before the asynchronous draw
    // can publish its table. Check both the transition and the settled view.
    await page.evaluate('document.querySelector("[data-key-id=home]").click();' +
      'sciHomeGrid.querySelector("[data-app=graph]").click()');
    await page.waitFor(table);
    await idle();
    const graph = await page.evaluate(envelope);
    const restored = JSON.parse(graph).document;
    assert.equal(restored.app, "graph");
    assert.equal(restored.variableData.FResult[1][1], "0.375");
    await page.goto(server.url + "/index.html?view=date&lang=en");
    await page.waitFor(ready,45000);
    await idle();
    assert.equal(await page.evaluate(envelope), graph);
    const flushed = await page.evaluate('tabScientificBtn.click(); window.dispatchEvent(new Event("pagehide"));' + envelope);
    assert.equal(flushed, graph, "First draw discarded the saved table");
    await page.waitFor(table);
    await idle();
    assert.equal(await page.evaluate(envelope), graph, "First draw rewrote an unchanged graph");
    assert.deepEqual(page.getErrors(), []);
    console.log("Scientific startup OK. Temporary sample, immediate save on switch, unchanged worksheet and graph on reload.");
  } finally {
    await page.close();
    await server.close();
  }
}
