import { preferLastApp } from "./instrument-start-qa.mjs";
import assert from "node:assert/strict";
import { startStaticServer } from "./serve-web.mjs";
import { HOME_TILE_OVERFLOW } from "./scientific-ui-qa.mjs";

export const SHIPPING_LOCALES = ["en","ar","de","es","fr","it","pt-BR","ru","tr","zh-Hans","ja","ko"];

async function phoneDirectory(page, url, ready) {
  await page.setViewport({ width: 360, height: 800, mobile: true });
  for (const [i, lang] of SHIPPING_LOCALES.entries()) {
    const theme = ["terminal", "daylight", "retro"][i % 3];
    await page.goto(url + "/index.html?view=scientific&scale=150&lang=" + lang + "&theme=" + theme);
    await page.waitFor(ready, 45000);
    await page.evaluate("document.fonts.ready");
    assert.equal(await page.evaluate("document.documentElement.lang"), lang);
    assert.equal(await page.evaluate('document.querySelector("#card-scientific").dataset.lcdApp'), "calculate");
    assert.equal(await page.evaluate('!!document.getElementById("sciHomeGrid")'), false);
    await page.evaluate("sciHomeBtn.click()");
    assert.equal(await page.evaluate("sciHomeGrid.querySelectorAll('[data-app]').length"), 19, lang);
    assert.deepEqual(await page.evaluate(HOME_TILE_OVERFLOW), [], "LCD tile overflow in " + lang);
    await page.evaluate('sciHomeGrid.querySelector("[data-app=settings]").click()');
    const fit = await page.evaluate('(() => {' +
      'const bounds = n => n.getBoundingClientRect(), menu = document.getElementById("sciLcdMenu");' +
      'const first = menu.querySelector("[data-setting=start]");' +
      'const nodes = [...menu.querySelectorAll("button,.lcd-setting-value"),sciLcdStatus.querySelector("strong")];' +
      'return { shortcut: first.dataset.option, hasValue: !!first.querySelector(".lcd-setting-value")?.textContent,' +
      'width: bounds(menu).width > bounds(sciLcdViewport).width*.92,' +
      'titleRight: bounds(sciLcdStatus).right - bounds(nodes.at(-1)).right < 13,' +
      'clipped: nodes.some(n => n.scrollWidth > n.clientWidth+2 || n.scrollHeight > n.clientHeight+2) }; })()');
    assert.deepEqual(fit, {shortcut:"0",hasValue:true,width:true,titleRight:true,clipped:false}, lang);
    await page.evaluate('sciLcdMenu.querySelector("[data-setting=start]").click()');
    assert.equal(await page.evaluate('sciLcdMenu.querySelector("[aria-pressed=true]").dataset.option'), "1", lang);
    await page.evaluate('sciLcdSoftbar.querySelectorAll("button")[2].click()');
    await page.waitFor('document.activeElement.dataset.app === "settings"');
    await page.evaluate("phoneCompanionBtn.click()");
    await page.waitFor('sciRightWorkbench.getAttribute("aria-modal") === "true"');
    const directory = await page.evaluate('(() => {' +
      'const pane = sciRightWorkbench, r = pane.getBoundingClientRect();' +
      'const rows = [...pane.querySelectorAll("[data-launch-app]")];' +
      'return {covered: r.top === 0 && Math.abs(r.bottom-innerHeight) <= 1 && ' +
      'pane.contains(document.elementFromPoint(innerWidth/2,innerHeight-2)), count:rows.length,' +
      'clipped: [pane,sciWbSolverPane,...rows].some(e=>e.scrollWidth > e.clientWidth+1),' +
      'untranslated: rows.some(b=>b.textContent.includes("home."))};})()');
    assert.deepEqual(directory, {covered:true,count:19,clipped:false,untranslated:false}, lang);
    await page.evaluate("phoneInstrumentBtn.click()");
    await page.waitFor('!sciRightWorkbench.hasAttribute("aria-modal") && !history.state?.companion');
  }
}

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
    await page.waitFor('sciExprInput.getClientRects().length && !document.querySelector(".lcd-overlay")');
    await idle();
    assert.equal(await page.evaluate(envelope), null, "Opening Calculate created a document");
    await page.evaluate("sciHomeBtn.click()");
    await page.waitFor('document.getElementById("sciHomeGrid")?.getClientRects().length > 0');
    await idle();
    const order = await page.evaluate('[...sciHomeGrid.querySelectorAll("[data-app]")].map(b=>[b.dataset.app,b.dataset.option,b.getAttribute("aria-current")])');
    assert.equal(order.length, 19);
    assert.deepEqual(order.slice(-3).map(row => row[0]), ["geometry", "settings", "base"]);
    assert.deepEqual(order.slice(0, 12).map(row=>row[0]), ["calculate","equation","distribution","stat",
      "graph","inequality","recursion","conic","graph3d","dynamic","sheet","database"]);
    assert.equal(order.map(row=>row[1]).join(""), "123456789ABCDEFGHIJ");
    assert.deepEqual(order.filter(row=>row[2]==="true").map(row=>row[0]), ["calculate"]);
    assert.equal(await page.evaluate('sciWbGraphPane.hidden'), true, "A graph was drawn before selection");
    assert.equal(await page.evaluate(envelope), null, "Opening HOME alone created a document");
    assert.deepEqual(await page.evaluate('[...sciWbSolverPane.querySelectorAll("[data-launch-app]")].map(b=>b.dataset.launchApp)'),
      order.map(row => row[0]), "Directory and LCD must launch the same apps in the same order");
    const cursor = await page.evaluate('(() => {' +
      'const y = scrollY; const node = sciHomeGrid.firstElementChild;' +
      'for(let i = 0; i < 4; i++) document.querySelector("[data-key-id=down]").click();' +
      'const button = sciHomeGrid.querySelector("[aria-current=true]");' +
      'const rect = button.getBoundingClientRect(), lcd = sciHomeGrid.getBoundingClientRect();' +
      'return [scrollY-y, node.isConnected, button.dataset.app, rect.top >= lcd.top-1 && rect.bottom <= lcd.bottom+1,' +
      'sciWbSolverPane.querySelector("[aria-current=true]").dataset.launchApp];})()');
    assert.deepEqual(cursor, [0,true,"geometry",true,"geometry"], "Move inside HOME without scrolling the application");
    await page.evaluate(`document.querySelector('[data-key-id="5"]').click()`);
    await page.waitFor(table);
    await idle();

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
    await preferLastApp(page);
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
    // A separate origin checks a real first use on a phone. The companion
    // must return to the deck, and an example must leave EXE to the learner.
    const fresh = await startStaticServer({ dir });
    try {
      await phoneDirectory(page, fresh.url, ready);
      await page.setViewport({width:390,height:844,mobile:true});
      await page.goto(fresh.url + "/index.html?view=scientific&lang=ja&theme=retro");
      await page.waitFor(ready,45000);
      await page.evaluate("sciHomeBtn.click()");
      assert.equal(await page.evaluate('sciHomeGrid.querySelector("[aria-current=true]").dataset.app'), "calculate");
      await page.evaluate('phoneCompanionBtn.click()');
      assert.ok(await page.evaluate('(() => {' +
        'const panel = sciRightWorkbench.getBoundingClientRect();' +
        'return panel.top === 0 && Math.abs(panel.bottom - innerHeight) <= 1 && ' +
        'sciRightWorkbench.contains(document.elementFromPoint(innerWidth/2,innerHeight-2));})()'),
        "The open directory must cover the inactive phone navigation in Retro");
      await page.evaluate('document.querySelector("[data-launch-app=calculate]").click()');
      await page.waitFor('!history.state?.companion && document.activeElement.id==="sciExprInput"');
      await page.evaluate('phoneCompanionBtn.click(); document.querySelector(".sci-examples button").click()');
      await page.waitFor('!history.state?.companion && document.activeElement.id==="sciExprInput"');
      assert.equal(await page.evaluate("sciExprInput.value"), "1/3+1/6");
      await idle();
      assert.equal(await page.evaluate("(" + doc + ").worksheet.length"), 0);
      await page.evaluate('document.querySelector("[data-key-id=exe]").click()');
      await page.waitFor('(' + doc + ')?.calculator?.ans === "0.5"');
      assert.equal(await page.evaluate('getComputedStyle(document.querySelector(".instrument-phone-nav")).position'), "static");
    } finally {
      await fresh.close();
    }
    assert.deepEqual(page.getErrors(), []);
    console.log("Scientific startup OK. Calculate, then HOME in all 12 locales at 150%, shortcuts, explicit sample, immediate save on switch, unchanged worksheet and graph on reload.");
  } finally {
    await page.close();
    await server.close();
  }
}
