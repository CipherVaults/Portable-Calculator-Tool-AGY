import { preferLastApp } from "./instrument-start-qa.mjs";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { startStaticServer } from "./serve-web.mjs";

// An isolated origin keeps reload, legacy Mini import and future-version checks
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
    await preferLastApp(main);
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
    // A prior Calculate autosave can still be current until the first sheet save settles.
    await main.waitFor(
      "(" + saved + ')?.forms.sheet?.fields.source==="99+" && (' + saved + ').calculator.expression==="47+"',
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
    // Seed a previously saved Mini beside a distinct active session and a newer, unreadable slot.
    const legacyKey = "pcalc:instrument:mini-49";
    const futureKey = "pcalc:instrument:mini-50";
    const legacy = await main.evaluate('JSON.parse(localStorage.getItem("pcalc:instrument:main"))');
    legacy.document.calculator.expression = "8/3";
    const list = { version: 1, lists: Array.from({ length: 26 }, (_, i) =>
      i === 0 ? { name: "Sample", values: ["19"], colors: [1] } : { name: "", values: [], colors: [] }) };
    const source = { [legacyKey]: JSON.stringify(legacy), [legacyKey + ":lists:2"]: JSON.stringify(list) };
    const fixtures = { ...source, [futureKey]: '{"version":17,"revision":5,"document":{"unknown":true}}' };
    await main.evaluate(`for (const [key, value] of Object.entries(${JSON.stringify(fixtures)})) localStorage.setItem(key, value)`);
    assert.deepEqual(main.getErrors(), []);
    await main.goto(server.url + "/index.html?mini=1&slot=49&hist=1&view=standard&lang=en");
    const action = '#miniLaunchStatus ~ section.settings-status button';
    await main.waitFor(`document.querySelector(${JSON.stringify(action)})`);
    assert.equal(await main.evaluate(`document.querySelectorAll(${JSON.stringify(action)}).length`), 1);
    assert.match(await main.evaluate(`document.querySelector(${JSON.stringify(action)}).textContent`), /mini-49$/);
    const preserved = () => main.evaluate('JSON.parse(localStorage.getItem("pcalc:preserved-mini:localStorage"))');
    const originals = () => main.evaluate(`Object.fromEntries(Object.keys(${JSON.stringify(fixtures)}).map(key => [key, localStorage.getItem(key)]))`);
    const backups = () => main.evaluate('Object.keys(localStorage).filter(k => k.startsWith("pcalc:before-mini-import:")).map(k => JSON.parse(localStorage.getItem(k)))');
    assert.deepEqual(await preserved(), fixtures);
    assert.deepEqual(await originals(), fixtures);
    assert.equal(await main.evaluate("(" + saved + ").calculator.expression"), "47+");
    await main.evaluate('window.confirm = () => { window.cancelledMiniImport = true; return false; }');
    await click(main, action);
    await main.waitFor("window.cancelledMiniImport === true");
    assert.deepEqual(await backups(), []);
    assert.equal(await main.evaluate("(" + saved + ").calculator.expression"), "47+");
    assert.deepEqual(await originals(), fixtures);
    const activeBeforeImport = await main.evaluate('localStorage.getItem("pcalc:instrument:main")');
    await main.evaluate('window.confirm = () => true');
    await main.loadDuring(() => main.evaluate(
      `setTimeout(() => document.querySelector(${JSON.stringify(action)}).click(), 0)`,
    ));
    assert.equal(await main.evaluate('performance.getEntriesByType("navigation")[0]?.type'), "reload");
    await main.waitFor('document.documentElement?.dataset.engineReady === "true" && document.querySelector("#miniLaunchStatus")?.dataset.i18n === "platform.miniImported"');
    assert.equal(await main.evaluate("history.state?.importedMini"), false);
    assert.equal(await main.evaluate("(" + saved + ").calculator.expression"), "8/3");
    await open(main, "calculate");
    assert.equal(await main.evaluate("sciExprInput.value"), "8/3");
    assert.deepEqual(await main.evaluate('JSON.parse(localStorage.getItem("pcalc:instrument:main:lists:2"))'), list);
    const copies = await backups();
    assert.equal(copies.length, 1);
    assert.equal(copies[0].active["pcalc:instrument:main"], activeBeforeImport);
    assert.deepEqual(copies[0].source, source);
    assert.deepEqual(await originals(), fixtures);
    assert.deepEqual(await preserved(), fixtures);
    assert.deepEqual(main.getErrors(), []);
    const future = JSON.stringify({ version: 17, revision: 4, document: { newer: "preserved" } });
    await main.evaluate('localStorage.setItem("pcalc:instrument:main",' + JSON.stringify(future) + ")");
    await main.goto(reloadUrl);
    await main.waitFor('document.querySelector("[data-key-id=home]")');
    await open(main, "calculate");
    await input(main, "#sciExprInput", "3+4");
    await main.goto(reloadUrl);
    assert.equal(await main.evaluate('localStorage.getItem("pcalc:instrument:main")'), future);
    console.log(
      "instrument-session OK: reload retained sheet and graph drafts, committed cells and curves, Calculate source and caret. Mini import required confirmation, preserved source slots and the active backup, and restored its list file. Future schema preserved.",
    );
  } finally {
    for (const p of pages.reverse()) await p.close();
    await server.close();
  }
}
