#!/usr/bin/env node
// Why an import was refused, as the running app shows it in all 12 languages. Made-up data only.
// Requires target/web and target/web-single (build-wasm.mjs, then build-web.mjs).
//
//   node scripts/import-reasons-qa.mjs [web|single] [language ...]
//
// For every file of import-reasons-cases.mjs, in every language:
//   1. The line is exactly the translated one, in both places that show it, and marked as an error.
//   2. Nothing out of the file, the engine or the browser is in it, and nothing in it runs.
//   3. The line fits its box on a phone.
//   4. Saved data is the same as before.
// The same holds for a file that can no longer be read, an engine that does not answer and a write
// that fails with a text of its own. A good file can be imported afterwards.
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { launchCdpBrowser } from "./browser-boot.mjs";
import { startStaticServer } from "./serve-web.mjs";
import { MARK, REFUSED, REFUSED_BY_ENGINE, bundle, expectedText, row } from "./import-reasons-cases.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const LANGUAGES = ["en", "ar", "es", "fr", "de", "pt-BR", "it", "ru", "tr", "zh-Hans", "ja", "ko"];

const PAGE = `
window.__errors = [];
addEventListener("error", (e) => window.__errors.push(String(e.message)));
addEventListener("unhandledrejection", (e) => window.__errors.push(String(e.reason?.message || e.reason)));
window.__q = {
  async run(text, unreadable) {
    const status = document.getElementById("historyImportStatus");
    status.textContent = "";
    const file = new File([text], "backup.json", { type: "application/json" });
    if (unreadable) file.text = () => Promise.reject(new Error(${JSON.stringify(MARK)}));
    const input = document.getElementById("importFileInput");
    Object.defineProperty(input, "files", { configurable: true, value: [file] });
    input.dispatchEvent(new Event("change", { bubbles: true }));
    for (const end = Date.now() + 20000; !status.textContent && Date.now() < end;) await new Promise((done) => setTimeout(done, 5));
    const other = document.getElementById("settingsImportStatus");
    // A narrow copy that is surely visible: the words must wrap in it.
    const copy = status.cloneNode(true);
    copy.removeAttribute("id");
    copy.style.width = "240px";
    document.body.append(copy);
    const wide = copy.clientWidth ? copy.scrollWidth - copy.clientWidth : 999;
    copy.remove();
    return { text: status.textContent, other: other ? other.textContent : null, error: status.classList.contains("is-error"),
      tags: status.childElementCount, wide, leak: window.__leak ?? null };
  },
  async dump() {
    const open = indexedDB.open("portable-calculator-tool-v1");
    const db = await new Promise((done, fail) => { open.onsuccess = () => done(open.result); open.onerror = () => fail(open.error); });
    const out = { local: Object.fromEntries(Object.entries(localStorage).sort()) };
    for (const name of [...db.objectStoreNames].sort()) {
      const store = db.transaction(name).objectStore(name);
      const all = (request) => new Promise((done, fail) => { request.onsuccess = () => done(request.result); request.onerror = () => fail(request.error); });
      out[name] = [await all(store.getAllKeys()), await all(store.getAll())];
    }
    db.close();
    return JSON.stringify(out);
  },
};`;

// Without what an import that started notes for its own undo.
const userData = (dump) => {
  const { backups, docs, local, ...rest } = JSON.parse(dump);
  delete local["pcalc:v1:importDone"];
  return JSON.stringify([rest, local, docs[1].filter((doc, i) => !/^import_/.test(docs[0][i]))]);
};

export async function verifyImportReasons(page, url, languages = LANGUAGES, report = () => {}) {
  // The browser of browser-boot.mjs has send(), other drivers have addInitScript().
  await (page.addInitScript ? page.addInitScript(PAGE) : page.send("Page.addScriptToEvaluateOnNewDocument", { source: PAGE }));
  let wrong = 0;
  for (const language of languages) {
    const catalog = JSON.parse(readFileSync(join(ROOT, "web", "i18n", language + ".json"), "utf8"));
    const problems = [];
    await page.goto(`${url}?lang=${encodeURIComponent(language)}&x=${Math.random()}`);
    await page.waitFor(`document.documentElement.dataset.engineReady === "true"`, 30000);
    const run = (text, unreadable = false) => page.evaluate(`window.__q.run(${JSON.stringify(text)}, ${unreadable})`);
    const saved = JSON.stringify(bundle({ history: { schemaVersion: 1, entries: [row("kept")] } }));
    const good = await run(saved);
    if (good.error || !good.text) problems.push("the first import failed: " + good.text);
    const before = await page.evaluate(`window.__q.dump()`);
    const look = (name, got, want) => {
      const plain = got.text.replace(/[\u2066-\u2069]/g, "");
      if (plain !== want) problems.push(`${name}: ${plain}\n           wanted: ${want}`);
      if (got.other !== null && got.other !== got.text) problems.push(name + ": Settings shows something else");
      if (!got.error) problems.push(name + ": not marked as an error");
      if (got.text.includes("7731") || got.tags || got.leak) problems.push(name + ": shows or runs content of the file");
      if (got.wide > 1) problems.push(`${name}: ${got.wide} px too wide`);
    };
    let count = 0;
    for (const [name, { text, reason, part, item }] of Object.entries({ ...REFUSED, ...REFUSED_BY_ENGINE })) {
      look(name, await run(text), expectedText(catalog, reason, part, item));
      count += 1;
    }
    look("unreadable file", await run("{}", true), expectedText(catalog, "reasonUnchecked"));
    if (await page.evaluate(`window.__q.dump()`) !== before) problems.push("a refused file changed something");
    // The write of the import fails with a text of its own.
    await page.evaluate(`(() => { const real = IDBObjectStore.prototype.put; window.__put = real;
      IDBObjectStore.prototype.put = function (value, ...rest) { if (this.name === "history_entries") throw new Error(${JSON.stringify(MARK)}); return real.call(this, value, ...rest); }; })()`);
    const failed = await run(saved.replace('"kept"', '"lost"'));
    await page.evaluate(`(() => { IDBObjectStore.prototype.put = window.__put; })()`);
    if (!failed.error || failed.text.includes("7731") || !Object.values(catalog).some((text) => text === failed.text || failed.text.replace(/[\u2066-\u2069]/g, "") === catalog["import.errorFailed"].replace("{{reason}}", text))) {
      problems.push("failed write: " + failed.text);
    }
    const after = await page.evaluate(`window.__q.dump()`);
    if (userData(after) !== userData(before)) problems.push("the failed write changed saved data");
    const again = await run(saved);
    if (again.error || !again.text) problems.push("a good file is refused afterwards: " + again.text);
    const errors = await page.evaluate(`window.__errors`);
    if (errors.length) problems.push("uncaught: " + errors[0]);
    wrong += problems.length > 0;
    report(language, count + 2, problems);
  }
  return wrong;
}

async function main() {
  const [kind = "web", ...languages] = process.argv.slice(2);
  const server = await startStaticServer({ dir: join(ROOT, "target", kind === "single" ? "web-single" : "web"), port: 0 });
  const browser = await launchCdpBrowser();
  try {
    const page = await browser.newPage();
    const wrong = await verifyImportReasons(page, server.url + (kind === "single" ? "/portable-calculator-tool.html" : "/index.html"), languages.length ? languages : undefined,
      (language, count, problems) => console.log(`${problems.length ? "FAIL" : "ok  "} ${language}: ${count} refused files${problems.map((text) => "\n       " + text).join("")}`));
    console.log(`import-reasons-qa ${wrong ? "FAIL" : "OK"} (${kind})`);
    if (wrong) process.exitCode = 1;
  } finally {
    await browser.close();
    await server.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => { console.error(err.message); process.exit(1); });
}
