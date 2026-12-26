// Why an import was refused must be readable in every language, and must never repeat what is in
// the file or what the engine or the browser said about it. Made-up data only.
//
//   node --test scripts/import-reasons.test.mjs
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { ImportRefusal, importFailedText, importRefusedText } from "../web/src/import-reasons.js";
import { I18N_CATALOGS } from "../web/src/i18n-catalogs.js";
import { setDigitsMode, setLocale } from "../web/src/i18n.js";
import { MAX_BUNDLE_IMPORT_BYTES, validateImportBundle } from "../web/src/storage-core.js";
import { MARK, REFUSED, bundle, expectedText } from "./import-reasons-cases.mjs";

const LANGUAGES = Object.keys(I18N_CATALOGS);
const accept = async (op, doc) => ({ ok: "true", result: op.startsWith("history") ? doc : { doc } });
const refuse = (code) => async () => ({ ok: "false", error: { code, field: MARK, message: "Engine text " + MARK } });
const quiet = { persistLocal: false };

test("every way to refuse a file has its own reason in all 12 languages", async () => {
  assert.equal(LANGUAGES.length, 12);
  for (const [name, { text, reason, part, item }] of Object.entries(REFUSED)) {
    const result = await validateImportBundle(text, accept);
    assert.equal(result.ok, false, name);
    for (const language of LANGUAGES) {
      setLocale(language, quiet);
      const shown = importRefusedText(result);
      assert.equal(shown, expectedText(I18N_CATALOGS[language], reason, part, item), `${name}, ${language}`);
      assert(!shown.includes(MARK) && !shown.includes(result.message), `${name}, ${language}: ${shown}`);
      if (language !== "en") assert(!shown.includes(I18N_CATALOGS.en["import." + reason].split("{{")[0]), `${name}, ${language}: ${shown}`);
    }
  }
});

test("what the engine says about a part is not shown", async () => {
  const files = {
    settings: bundle({ settings: { schemaVersion: 1 } }),
    countdowns: bundle({ countdowns: { schemaVersion: 1, items: [] } }),
    history: bundle({ history: { schemaVersion: 1, entries: [{ id: MARK }] } }),
    notes: bundle({ notes: [{ schemaVersion: 1, id: MARK, headline: "", body: "" }] }),
  };
  for (const [part, file] of Object.entries(files)) for (const language of LANGUAGES) {
    setLocale(language, quiet);
    const catalog = I18N_CATALOGS[language];
    const item = part === "history" || part === "notes" ? 1 : undefined;
    const refused = await validateImportBundle(JSON.stringify(file), refuse("invalid_input"));
    assert.equal(importRefusedText(refused), expectedText(catalog, item ? "reasonItem" : "reasonPart", part, item));
    // The engine stopped or was busy. That says nothing about the file, so it is not called damaged.
    for (const code of ["engine_not_ready", "worker_error", "worker_crashed", "worker_restarted", "timeout", "queue_full", "cancelled"]) {
      const unchecked = await validateImportBundle(JSON.stringify(file), refuse(code));
      assert.equal(unchecked.ok, false);
      assert.equal(importRefusedText(unchecked), expectedText(catalog, "reasonUnchecked"), `${part}, ${code}, ${language}`);
    }
  }
});

test("a file over the size limit keeps its message", async () => {
  setLocale("de", quiet);
  const result = await validateImportBundle(" ".repeat(MAX_BUNDLE_IMPORT_BYTES + 1));
  assert.equal(importRefusedText(result), I18N_CATALOGS.de["import.errorTooLarge"]);
});

test("a reason that is not known gives a general one, without its text", () => {
  for (const language of LANGUAGES) {
    setLocale(language, quiet);
    const general = expectedText(I18N_CATALOGS[language], "reasonOther");
    for (const result of [undefined, null, {}, { code: "from_the_future", message: MARK }, { code: MARK, part: MARK, item: MARK }, { part: "__proto__" }, { part: "constructor" }]) {
      assert.equal(importRefusedText(result), general, language);
    }
    // A known part with something else than a number.
    assert.equal(importRefusedText({ part: "notes", item: MARK }), expectedText(I18N_CATALOGS[language], "reasonPart", "notes"));
  }
});

test("a failure while storing shows a translated reason only", () => {
  for (const language of LANGUAGES) {
    setLocale(language, quiet);
    const catalog = I18N_CATALOGS[language];
    const line = (reason) => catalog["import.errorFailed"].replace("{{reason}}", reason);
    for (const error of [undefined, null, new Error(), new Error(MARK), new ImportRefusal(), { message: MARK }, MARK]) {
      assert.equal(importFailedText(error), line(catalog["import.storageUnavailable"]), language);
    }
    assert.equal(importFailedText(new ImportRefusal(catalog["note.errorReadOnly"])), line(catalog["note.errorReadOnly"]));
  }
});

test("Arabic digits follow the setting", async () => {
  setLocale("ar", quiet);
  setDigitsMode("arabic-indic", quiet);
  try {
    assert.match(importRefusedText({ code: "invalid_note", part: "notes", item: 1205 }), /١٢٠٥/);
  } finally {
    setDigitsMode("latin", quiet);
  }
});

// The checks before a release refuse a missing text. This is what a reader would still see.
test("a missing text falls back to English, then to the general reason, and never to its key", async () => {
  const dir = mkdtempSync(join(tmpdir(), "pct-import-reasons-"));
  try {
    const without = async (name, languages) => {
      const copy = join(dir, name);
      const catalogs = structuredClone(I18N_CATALOGS);
      for (const language of languages) for (const key of ["import.reasonItem", "import.reasonDamaged"]) delete catalogs[language][key];
      cpSync(fileURLToPath(new URL("../web/src/", import.meta.url)), copy, { recursive: true });
      writeFileSync(join(copy, "package.json"), '{"type":"module"}');
      writeFileSync(join(copy, "i18n-catalogs.js"), `export const SUPPORTED_LOCALES = ${JSON.stringify(LANGUAGES)};\nexport const I18N_CATALOGS = ${JSON.stringify(catalogs)};\n`);
      const load = (file) => import(pathToFileURL(join(copy, file)).href);
      (await load("i18n.js")).setLocale("ja", quiet);
      return (await load("import-reasons.js")).importRefusedText;
    };
    const { ja, en } = I18N_CATALOGS;
    const line = (reason) => ja["import.errorFailed"].replace("{{reason}}", reason) + " " + ja["import.nothingChanged"];
    const item = { code: "invalid_note", part: "notes", item: 3 };
    const english = await without("one", ["ja"]);
    assert.equal(english({ code: "invalid_json" }), line(en["import.reasonDamaged"]));
    assert.equal(english(item), line(en["import.reasonItem"].replace("{{part}}", ja["note.modalTitle"]).replace("{{item}}", "3")));
    const general = await without("all", LANGUAGES);
    assert.equal(general({ code: "invalid_json" }), line(ja["import.reasonOther"]));
    assert.equal(general(item), line(ja["import.reasonOther"]));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the app shows no other text about a refused file", () => {
  const source = readFileSync(new URL("../web/src/main.js", import.meta.url), "utf8");
  const from = source.indexOf("async function importBundleFile(");
  const body = source.slice(from, source.indexOf('byId("exportJsonBtn")', from));
  assert(from > 0 && body.length > 1000);
  assert(!/\bmessage\b/.test(body), "importBundleFile uses a raw message");
});
