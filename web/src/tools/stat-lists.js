import { engineCall } from "../engine.js";
import { t } from "../i18n.js";
import { worksheetCommand } from "./worksheet.js";

// Each file has its own storage key. A linked sort, CSV import or worksheet
// edit commits exactly once. Retain the old file if storage refuses a write.
export function createStatLists(session, onManualWrite = () => {}) {
  const allIds = Array.from({ length: 26 }, (_, i) => String(i + 1));
  const empty = () => ({ name: "", values: [], colors: [] });
  const invalid = () => Error(t("sci.invalid"));
  const checked = (id, max) => {
    const n = Number(id);
    if (!Number.isInteger(n) || n < 1 || n > max) throw invalid();
    return n;
  };
  const validCell = (v) =>
    typeof v === "string" && v.length <= 192 && /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(v);
  const validList = (l) =>
    l &&
    typeof l.name === "string" &&
    [...l.name].length <= 8 &&
    !/[\u0000-\u001f\u007f]/.test(l.name) &&
    Array.isArray(l.values) &&
    l.values.length <= 999 &&
    l.values.every(validCell) &&
    Array.isArray(l.colors) &&
    l.colors.length === l.values.length &&
    l.colors.every((c) => Number.isInteger(c) && c >= 0 && c <= 3);
  let selected = checked(session.initial?.listFile ?? 1, 6);
  let initialLists = session.initial?.lists;
  let answer = initialLists?.Ans;
  function load(file) {
    const number = checked(file, 6);
    const raw = session.readListFile(number);
    let lists;
    if (raw === null) {
      lists = Array.from({ length: 26 }, empty);
      if (number === 1) {
        for (const [id, values] of Object.entries(initialLists ?? {})) {
          if (id !== "Ans") lists[checked(id, 26) - 1] = { name: "", values, colors: values.map(() => 0) };
        }
      }
    } else {
      const data = JSON.parse(raw);
      if (data?.version !== 1) throw invalid();
      lists = data.lists;
    }
    if (!Array.isArray(lists) || lists.length !== 26 || !lists.every(validList)) throw invalid();
    return { number, lists, raw };
  }
  function commit(file, lists, manualIds = []) {
    if (lists.length !== 26 || !lists.every(validList)) throw invalid();
    session.writeListFile(file.number, file.raw, JSON.stringify({ version: 1, lists }));
    // A failed write never changes correction history. An intentional
    // same-value write or Clear still owns this list from this point on.
    if (selected === file.number && manualIds.length) onManualWrite(manualIds.map(String));
    session.schedule();
  }
  function replaceValues(list, values, colors) {
    const normalized = values.map(String);
    return { ...list, values: normalized, colors: colors ?? normalized.map((_, i) => list.colors[i] ?? 0) };
  }
  const registers = (file = selected) =>
    Object.fromEntries([
      ...load(file).lists.map((l, i) => [i + 1, l.values.slice()]),
      ...(answer ? [["Ans", answer.slice()]] : []),
    ]);
  async function transform(action, req) {
    const result = await engineCall("stats.lists", { action, ...req });
    if (result.ok !== "true") throw invalid();
    return result.result;
  }
  return {
    active: () => selected,
    restoreSession(saved) {
      selected = checked(saved.listFile ?? 1, 6);
      initialLists = saved.lists;
      answer = initialLists?.Ans;
    },
    select(file) {
      const next = checked(file, 6);
      if (next === selected) return;
      selected = next;
      // List Ans spans the six files. Numbered lists do not.
      onManualWrite(allIds);
      session.schedule();
    },
    registers,
    answer: () => answer,
    sessionLists: () => ({
      ...(session.readListFile(1) === null ? initialLists : {}),
      ...(answer ? { Ans: answer } : {}),
    }),
    read(file, id) {
      return structuredClone(load(file).lists[checked(id, 26) - 1]);
    },
    write(file, id, patch) {
      const current = load(file),
        index = checked(id, 26) - 1,
        original = current.lists[index];
      current.lists[index] = {
        ...replaceValues(original, patch.values ?? original.values, patch.colors),
        name: patch.name ?? original.name,
      };
      commit(current, current.lists, patch.values === undefined ? [] : [id]);
    },
    async sort(file, key, dependents, descending) {
      const current = load(file);
      const result = await transform("sort", {
        lists: current.lists,
        ids: [key, ...dependents].map(Number),
        descending,
      });
      commit(current, result.lists, [key, ...dependents]);
    },
    async importCsv(file, csv, firstList = null) {
      const current = load(file);
      const result = await transform("import", { csv });
      if (firstList == null) commit(current, result.lists, allIds);
      else {
        const index = checked(firstList, 26) - 1;
        if (index + result.columns > 26) throw invalid();
        current.lists.splice(index, result.columns, ...result.lists.slice(0, result.columns));
        commit(current, current.lists, allIds.slice(index, index + result.columns));
      }
    },
    async exportCsv(file, format = "comma") {
      return (await transform("export", { lists: load(file).lists, format })).csv;
    },
    async fill(file, id, formula, angleUnit = "deg") {
      const current = load(file),
        index = checked(id, 26) - 1;
      const result = await worksheetCommand(formula, { lists: registers(file), seed: 1, angleUnit });
      if (!Array.isArray(result?.values) || result.destination) throw invalid();
      current.lists[index] = replaceValues(current.lists[index], result.values);
      commit(current, current.lists, [id]);
    },
    beginWorksheet({ fromCalculate = false } = {}) {
      const current = load(selected);
      return {
        lists: registers(selected),
        apply(changes) {
          const ids = Object.keys(changes).filter((id) => id !== "Ans");
          for (const id of ids) {
            const i = checked(id, 26) - 1;
            current.lists[i] = replaceValues(current.lists[i], changes[id]);
          }
          if (ids.length) commit(current, current.lists, fromCalculate ? [] : ids);
          if (changes.Ans) {
            answer = changes.Ans.map(String);
            if (!fromCalculate) onManualWrite(["Ans"]);
          }
        },
      };
    },
  };
}
