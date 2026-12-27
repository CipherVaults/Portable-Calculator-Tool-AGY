// Files that an import must refuse, and the line that has to be shown. Made-up data only.
// Used by import-reasons.test.mjs and import-reasons-qa.mjs.

// Stands for private content of a file. It must never be shown.
export const MARK = "PRIVATE-7731 <img src=x onerror=window.__leak=1>";

const NAMES = {
  settings: "action.settings", countdowns: "nav.countdown", history: "nav.history", notes: "note.modalTitle",
  memory: "rail.memoryStatus", lists: "lab.lists", figures: "geo.app", session: "tool.scientific",
};

export const bundle = (parts = {}, extra = {}) => ({
  bundleFormat: "portable-calculator-bundle", bundleVersion: 2, schemaVersion: 1, appVersion: "3.0.0", counts: {},
  parts: { settings: null, countdowns: null, history: null, notes: null, ...parts }, ...extra,
});
const project = (extra) => bundle({ project: { projectVersion: 1, ...extra } });
export const row = (id) => ({ id, tool: "percent", calculator: "change", expression: "1", result: "1.00%", timestampMs: 1766000000000,
  pinned: false, mark: null, savedBy: "manual", surface: "main", parentId: null, ref: { traceLines: ["x"] }, inputs: { originalValue: "1", newValue: "2" } });
const list = { name: MARK, values: [], colors: [] };

const cases = {
  "cut off": ['{"bundleFormat":"portable-calculator-bundle","x":"' + MARK, "reasonDamaged"],
  "empty": ["", "reasonDamaged"],
  "plain text": [MARK, "reasonDamaged"],
  "no parts": [{ ...bundle(), parts: null }, "reasonDamaged"],
  "a list": [[MARK], "reasonNotBackup"],
  "another file": [{ [MARK]: MARK }, "reasonNotBackup"],
  "another format": [{ ...bundle(), bundleFormat: MARK }, "reasonNotBackup"],
  "newer bundle": [{ ...bundle(), bundleVersion: 7731 }, "reasonNewer"],
  "newer schema": [{ ...bundle(), schemaVersion: 7731 }, "reasonNewer"],
  "no version": [{ ...bundle(), bundleVersion: MARK }, "reasonVersion"],
  "newer settings": [bundle({ settings: { schemaVersion: 7731 } }), "reasonNewer"],
  "settings": [bundle({ settings: MARK }), "reasonPart", "settings"],
  "newer countdowns": [bundle({ countdowns: { schemaVersion: 7731, items: [] } }), "reasonNewer"],
  "countdowns": [bundle({ countdowns: { schemaVersion: 1, items: MARK } }), "reasonPart", "countdowns"],
  "newer history": [bundle({ history: { schemaVersion: 7731, entries: [] } }), "reasonNewer"],
  "history": [bundle({ history: { schemaVersion: 1, entries: MARK } }), "reasonPart", "history"],
  "second entry": [bundle({ history: { schemaVersion: 1, entries: [row("a"), MARK] } }), "reasonItem", "history", 2],
  "notes": [bundle({ notes: MARK }), "reasonPart", "notes"],
  "first note": [bundle({ notes: [MARK] }), "reasonItem", "notes", 1],
  "newer note": [bundle({ notes: [{ schemaVersion: 7731, id: "a" }] }), "reasonNewer"],
  "note title of two lines": [bundle({ notes: [{ schemaVersion: 1, id: "a", headline: "x\n" + MARK, body: "" }] }), "reasonItem", "notes", 1],
  "long note title": [bundle({ notes: [{ schemaVersion: 1, id: "a", headline: MARK.repeat(4), body: "" }] }), "reasonItem", "notes", 1],
  "project": [bundle({ project: MARK }), "reasonDamaged"],
  "newer project": [project({ projectVersion: 7731 }), "reasonNewer"],
  "memory": [project({ memoryBank: MARK }), "reasonPart", "memory"],
  "memory slot": [project({ memoryBank: { slots: [{ value: "1" }, { value: "1" }, { value: 1, display: MARK }] } }), "reasonItem", "memory", 3],
  "lists": [project({ statListFiles: MARK }), "reasonPart", "lists"],
  "list number": [project({ statListFiles: { [MARK]: {} } }), "reasonPart", "lists"],
  "list file": [project({ statListFiles: { 4: MARK } }), "reasonItem", "lists", 4],
  "short list file": [project({ statListFiles: { 5: { version: 1, lists: [MARK] } } }), "reasonItem", "lists", 5],
  "list name": [project({ statListFiles: { 6: { version: 1, lists: Array(26).fill(list) } } }), "reasonItem", "lists", 6],
  "newer list file": [project({ statListFiles: { 1: { version: 7731 } } }), "reasonNewer"],
  "figures": [project({ geometryFigures: MARK }), "reasonPart", "figures"],
  "figure name": [project({ geometryFigures: { [MARK.repeat(2)]: {} } }), "reasonPart", "figures"],
  "figure": [project({ geometryFigures: { [MARK]: 1 } }), "reasonPart", "figures"],
  "figure content": [project({ geometryFigures: { [MARK]: { version: 1 } } }), "reasonPart", "figures"],
  "newer figure": [project({ geometryFigures: { [MARK]: { version: 7731 } } }), "reasonNewer"],
  "too many figures": [project({ geometryFigures: Object.fromEntries(Array.from({ length: 201 }, (_, i) => [MARK.slice(0, 20) + i, {}])) }), "reasonPart", "figures"],
  "session": [project({ scientificSession: { app: MARK } }), "reasonPart", "session"],
};

// These pass the first look and are refused by the engine. Its own words repeat the names of unknown fields.
const engineCases = {
  "settings with an unknown field": [bundle({ settings: { schemaVersion: 2, [MARK]: MARK } }), "reasonPart", "settings"],
  "countdown with an unknown field": [bundle({ countdowns: { schemaVersion: 1, items: [{ id: "a", [MARK]: MARK }] } }), "reasonPart", "countdowns"],
  "third entry with an unknown field": [bundle({ history: { schemaVersion: 1, entries: [row("a"), row("b"), { ...row("c"), [MARK]: MARK }] } }), "reasonItem", "history", 3],
  "note with an unknown field": [bundle({ notes: [{ schemaVersion: 1, id: "a", headline: "", body: "", updatedAtMs: 1, [MARK]: MARK }] }), "reasonItem", "notes", 1],
};

const listed = (all) => Object.fromEntries(Object.entries(all).map(([name, [file, reason, part, item]]) =>
  [name, { text: typeof file === "string" ? file : JSON.stringify(file), reason, part, item }]));
export const REFUSED = listed(cases);
export const REFUSED_BY_ENGINE = listed(engineCases);

/** The line as the catalog of one language has it. */
export function expectedText(catalog, reason, part, item) {
  const text = catalog["import." + reason].replace("{{part}}", part ? catalog[NAMES[part]] : "").replace("{{item}}", String(item));
  return catalog["import.errorFailed"].replace("{{reason}}", text) + " " + catalog["import.nothingChanged"];
}
