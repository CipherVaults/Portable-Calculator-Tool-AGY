import { bindDecimalInput, describeGroupedInput, insertNumpadDecimal, el, downloadTextFile, relabelControls, trackDraftComposition, updateDraftText } from "../dom.js";
import { engineCall } from "../engine.js";
import { t, localizeDigits, getCurrentLocale, getLocaleMeta, normalizeLocale } from "../i18n.js";
import { boundedDecimalInteger, parseLocalizedFiniteNumber, parseLocalizedNumber, splitLocalizedList,
  formatLocaleScalarInput, normalizeExpressionNumbers, translateNumberDraft } from "../locale-number.js";
import { extendedProbability, probabilityText } from "./distribution-data.js";
import { drawGuide, drawSignature, normalOrderTag, savedWorksheetSource } from "./worksheet.js";
import { interactionKey, statPlot } from "./stat-plot.js";
import { quartileCaption, quartilesOutdated, withQuartileMethod } from "./quartile-method.js";
import { statMessages, statNote } from "./scientific-errors.js";

const statModels = {
  linearAxB: "ax + b",
  linearABx: "a + bx",
  medMed: "Med–Med",
  quadratic: "ax² + bx + c",
  cubic: "ax³ + bx² + cx + d",
  quartic: "ax⁴ + bx³ + cx² + dx + e",
  logarithmic: "a + b ln x",
  exponentialE: "a exp(bx)",
  exponentialBase: "a · bˣ",
  power: "a · xᵇ",
  sinusoidal: "a sin(bx + c) + d",
  logistic: "c / (1 + a exp(−bx))",
};
const statKinds = {
  box: "box",
  histogram: "histogram",
  brokenLine: "broken",
  pie: "pie",
  bar: "bar",
  qq: "qq",
  density: "density",
};
const statTabs = {
  lists: "lab.lists",
  setup: "lab.setup",
  models: "lab.models",
  chart: "lab.graph",
  tests: "lab.tests",
  intervals: "lab.intervals",
  parameters: "lcd.parameters",
};
const statTestIds = [
  "z1",
  "z2",
  "propZ1",
  "propZ2",
  "t1",
  "t2",
  "regT",
  "chiGof",
  "chiInd",
  "f2",
  "anova1",
  "anova2",
];
const statCaption = (k) => t("lab." + k);
const statNo = (n) => localizeDigits(String(n));
const statNum = (raw, locale) => {
  const parsed = parseLocalizedFiniteNumber(raw, locale);
  if (!parsed.ok || parsed.empty) throw Error(t(parsed.messageKey || "error.invalidNumber"));
  return parsed.number;
};
function statTestTitle(id) {
  if (id === "regT") return statCaption("models") + " t";
  if (id === "chiGof" || id === "chiInd")
    return "χ² · " + statCaption(id === "chiGof" ? "gof" : "independence");
  if (id.startsWith("anova")) return "ANOVA · " + statCaption(id === "anova1" ? "oneWay" : "twoWay");
  return (
    statCaption(id.endsWith("1") ? "oneSample" : "twoSample") +
    " " +
    (id.startsWith("prop") ? statCaption("prop") + " Z" : id.charAt(0).replace("f", "F").replace("z", "Z"))
  );
}
// Only replace known engine messages. If a new limitation is introduced,
// show the actual message until its translation is available.
const statMethods = new Map([
  ["weighted_profile_frequency_search", "methodWave"],
  ["weighted_levenberg_marquardt", "methodLogistic"],
  ["weighted_median_median", "methodMedian"],
  ["centered_scaled_weighted_line", "methodWeightedLine"],
  ["centered_scaled_weighted_qr", "methodQR"],
]);
function statProcedure(outcome, title) {
  const method = outcome.methodMetadata?.procedure ?? outcome.method;
  if (statMethods.has(method)) return statCaption(statMethods.get(method));
  const names = {
    student_t: "Student", welch_t: "Welch", welch_anova: "Welch",
    wald: "Wald", wilson: "Wilson", clopper_pearson: "Clopper–Pearson", pearson_chi_squared: "Pearson",
  };
  return Object.hasOwn(names, method) ? title + " · " + names[method] : title;
}
function statSymbol(kind) {
  if (kind.startsWith("chi")) return "χ²";
  if (kind === "f2" || kind.startsWith("anova")) return "F";
  return /^(z|propZ)/.test(kind) ? "z" : "t";
}
function fitScale(model) {
  if (model.rSquaredScale === "original") return statCaption("originalFit");
  if (model.rSquaredScale === "transformed") return statCaption("transformedFit");
  return "";
}
function statSource(source) {
  const names = {
    factorA: "A", factorB: "B", interaction: "A × B",
    error: statCaption("error"), total: statCaption("total"),
    between: statCaption("effect"), within: statCaption("error"), a: "A", b: "B",
  };
  return Object.hasOwn(names, source) ? names[source] : source;
}
function diagnosticValues(outcome) {
  return Object.entries({
    errorEstimate: "ε", conditionEstimate: "κ", iterations: "k", residualRms: "RMS", evaluations: "N",
  }).filter(([key]) => outcome[key] != null);
}

const statSeq = (n) => Array.from({ length: n }, (_, i) => i + 1);
const statChoice = (values) => values.map((v) => [String(v), statNo(v)]);
const statDisplay = (n) =>
  n == null ? "—" : typeof n === "number" ? formatLocaleScalarInput(Number(n.toPrecision(15))) : String(n);
const statDecimalText = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i;
function statDigits(raw, locale) {
  const split = splitLocalizedList(raw, locale);
  if (!split.ok) throw Error(t(split.messageKey || "error.invalidNumber"));
  return split.values;
}
function statBatch(raw, locale) {
  const values = statDigits(raw, locale);
  if (values.length > 999 || !values.every((v) => v.length <= 192 && statDecimalText.test(v)))
    throw Error(t("error.invalidNumber"));
  return values;
}

export function createStatLab({ listBook, changed, changeTab, focusDeckField, saveFunction, publishVariable, angle, recordStatResult,
    refreshBar, formatSummary = String, quartiles = () => "standard", setQuartiles }) {
  const defaults = {
    setupStage: "menu",
    summaryKind: "summary",
    summaryX: "1",
    summaryFreq: "0",
    pairedX: "1",
    pairedY: "2",
    pairedFreq: "0",
    list: "1",
    row: "1",
    linked: "",
    formula: "Seq(x,x,1,10,1)",
    model: "linearAxB",
    x: "1",
    y: "2",
    freq: "0",
    forecast: "",
    functionSlot: "3",
    residualList: "3",
    test: "z1",
    interval: "z1",
    source: "list",
    alternative: "twoSided",
    nullMean: "0",
    nullProp: "0.5",
    sigma: "1",
    sigma2: "1",
    level: "0.95",
    pooled: "0",
    intervalMethod: "wald",
    welch: "0",
    n: "10",
    mean: "0",
    sd: "1",
    successes: "5",
    n2: "10",
    mean2: "0",
    sd2: "1",
    successes2: "5",
    sample: "1",
    sample2: "2",
    freq1: "0",
    freq2: "0",
    values: "3",
    df: "",
    table: "",
    contributionList: "4",
    slot: "1",
    start: "",
    width: "",
    outliers: "1",
    overlay: "0",
    extraBar: "0",
    extraBar2: "0",
    csvFormat: "comma",
    csvTarget: "file",
  };
  const s = { ...defaults };
  const charts = statSeq(3).map((n) => ({ kind: n === 1 ? "scatter" : "off", x: "1", y: "2", freq: "0" }));
  let tab = "lists",
    result = null,
    message = "",
    error = false,
    generation = 0,
    cursor = null,
    traceLayer = 0,
    selectedSeries = null,
    zoom = 1;
  let lcd = null,
    pane = null,
    selection = null,
    keypadField = null;
  const numericFields = [
    "row", "linked", "forecast", "nullMean", "nullProp", "sigma", "sigma2", "level",
    "n", "mean", "sd", "successes", "n2", "mean2", "sd2", "successes2", "df", "table", "start", "width",
  ];
  const locales = new Map(numericFields.map(key => [key, getCurrentLocale()]));
  const composing = new Map();
  const number = key => statNum(s[key], locales.get(key));
  // Every interval engine expects a probability, never a percentage.
  // Keep the typed draft intact so the user can correct its scale.
  function confidenceLevel() {
    const value = parseLocalizedFiniteNumber(s.level, locales.get("level"));
    return value.ok && value.number > 0 && value.number < 1 ? value.number : null;
  }
  const decimal = key => {
    const parsed = parseLocalizedNumber(s[key], locales.get(key));
    if (!parsed.ok || parsed.empty) throw Error(t(parsed.messageKey || "error.invalidNumber"));
    return parsed.canonical;
  };
  const count = (value, min, max = 100000) => {
    const n = boundedDecimalInteger(value, min, max);
    if (n === null && max === Number.MAX_SAFE_INTEGER && Number(value) <= max)
      throw Error(statCaption("wholeCount"));
    if (n === null) throw Error(t("sci.integerRange", { min: statNo(min), max: statNo(max) }));
    return n;
  };
  // Check the written digits before a near-integer can round to a valid
  // count. A list or table error should point to the item needing repair.
  const integers = (values, min, max, name, item = statCaption("row")) => values.map((v, index) => {
    try {
      return count(v, min, max);
    } catch (e) {
      throw Error(name + " · " + item + " " + statNo(index + 1) + " · " + e.message);
    }
  });
  const savedLocales = () => Object.fromEntries(numericFields.map(key => [key, locales.get(key)]));
  function refreshLocale() {
    const current = getCurrentLocale();
    for (const [key, from] of locales) {
      if (key === "row" || composing.has(key)) continue;
      const data = key === "batch" || key === "value" ? selection : s;
      if (!data) continue;
      const raw = data[key];
      if (key === "table") {
        // Each semicolon separates rows. A change of decimal punctuation
        // must preserve the number of observations in each row.
        const parts = raw.split(/([;；؛\n\r])/);
        let valid = true;
        const text = parts.map((row, i) => {
          if (i % 2) return row;
          const next = translateNumberDraft(row, from, current, true, 65535, ", ");
          if (next.locale !== current) valid = false;
          return next.raw;
        }).join("");
        if (!valid || text.length > 65535) continue;
        data[key] = text;
        locales.set(key, current);
      } else {
        const next = translateNumberDraft(raw, from, current, key === "batch" || key === "linked",
          key === "batch" ? 65535 : 4096);
        data[key] = next.raw;
        locales.set(key, next.locale);
      }
      if (raw !== data[key]) {
        for (const host of [lcd, pane]) {
          const field = host?.querySelector('[data-stat-field="' + key + '"]');
          if (field) updateDraftText(field, data[key]);
        }
      }
    }
  }
  const currentFile = () => listBook.active();
  let renderCache = null;
  const entry = (id = s.list) => {
    const key = Number(id);
    if (renderCache?.has(key)) return renderCache.get(key);
    const data = listBook.read(currentFile(), key);
    renderCache?.set(key, data);
    return data;
  };
  // Watch just the lists that contributed to this computation. Other files,
  // unrelated columns and manually entered summary data remain independent.
  function measurements() {
    const file = currentFile(), observations = new Map();
    const read = id => {
      if (!observations.has(id)) observations.set(id, entry(id).values);
      return observations.get(id);
    };
    const current = () => {
      if (observations.size && currentFile() !== file) return false;
      for (const [id, before] of observations) {
        const after = entry(id).values;
        if (after.length !== before.length || after.some((v, i) => v !== before[i])) return false;
      }
      return true;
    };
    // Stored decimals already use a point. A localized parser in German
    // would turn "1.234" into 1234.
    const vals = id => read(id).map(value => {
      if (!statDecimalText.test(value) || !Number.isFinite(Number(value))) throw Error(t("error.invalidNumber"));
      return Number(value);
    });
    const counts = (id, max) => integers(read(id), 0, max, t("bundle.list") + " " + statNo(id));
    const freq = (id, max = 1000000000) => Number(id) ? counts(id, max) : undefined;
    return { read, current, vals, counts, freq };
  }
  function discard() {
    generation++;
    result = null;
    selectedSeries = null;
    cursor = null;
    zoom = 1;
    traceLayer = 0;
    message = "";
    error = false;
  }
  function refresh() {
    if (lcd?.querySelector(".stat-lab")) draw(lcd, false);
    if (pane?.querySelector(".stat-lab")) draw(pane, true);
    if (tab === "setup") refreshBar?.();
    changed();
  }
  function change(fn) {
    discard();
    fn();
    refresh();
  }
  function guard(run) {
    return async () => {
      try {
        await run();
      } catch (e) {
        error = true;
        message = e.message;
        refresh();
      }
    };
  }
  function sameSelection(data) {
    return selection?.file === currentFile() && selection.list === s.list && selection.row === s.row &&
      selection.source === JSON.stringify(data);
  }
  function loadedCell(data = entry()) {
    // The list may have shrunk while this screen was closed.
    s.row = String(Math.min(Number(s.row), data.values.length + 1, 999));
    const index = Number(s.row) - 1;
    locales.set("value", getCurrentLocale());
    locales.set("batch", getCurrentLocale());
    selection = {
      file: currentFile(), list: s.list, row: s.row, source: JSON.stringify(data),
      edited: false,
      value: formatLocaleScalarInput(data.values[index] ?? ""),
      color: String(data.colors[index] ?? 0),
      name: data.name,
      batch: data.values.map(v => formatLocaleScalarInput(v)).join(getLocaleMeta().decimal === "," ? "; " : ", "),
      bulk: false,
    };
  }
  function selected(list, row) {
    s.list = String(list);
    s.row = String(Math.max(1, Math.min(999, row, entry().values.length + 1)));
    loadedCell();
  }
  function focusCell(failed = false) {
    const cell = lcd?.querySelector('.stat-lcd [data-stat-cell][aria-current="true"]');
    if (!cell) return;
    cell.focus({ preventScroll: true });
    // Keep the keypad in place. Bring only the new observation (or the
    // validation message) into view inside the calculator screen.
    if (failed) {
      lcd.scrollTop = 0;
      return;
    }
    const box = lcd.getBoundingClientRect(), rect = cell.getBoundingClientRect();
    if (rect.top < box.top) lcd.scrollTop += Math.floor(rect.top - box.top);
    else if (rect.bottom > box.bottom) lcd.scrollTop += Math.ceil(rect.bottom - box.bottom);
  }
  function writeList(id, patch, advance = false) {
    listBook.write(currentFile(), Number(id), patch);
    if (advance) s.row = String(Math.min(999, Number(s.row) + 1));
    loadedCell();
    discard();
    message = t("pct.saved");
    refresh();
    if (advance) focusCell();
  }
  async function saveCell(advance = false) {
    const d = entry(),
      index = Number(s.row) - 1,
      pending = selection,
      revision = generation;
    if (!sameSelection(d)) throw Error(t("modal.settings.saveError"));
    if (index > d.values.length) throw Error(t("error.invalidNumber"));
    const values = d.values.slice(),
      colors = d.colors.slice();
    const rawCell = String(selection.value ?? "").trim();
    if (!rawCell || rawCell.length > 4096) throw Error(t("error.invalidNumber"));
    const parsedScalar = parseLocalizedNumber(rawCell, locales.get("value"));
    let value;
    if (parsedScalar.ok && !parsedScalar.empty && statDecimalText.test(parsedScalar.canonical)) {
      value = parsedScalar.canonical;
    } else if (parsedScalar.code === "malformed_grouping") {
      throw Error(t(parsedScalar.messageKey));
    } else {
      const exprValue = normalizeExpressionNumbers(rawCell);
      const evaluated = await engineCall("calc.scientific.eval", { expression: exprValue, angleUnit: angle() });
      if (revision !== generation || pending !== selection) return;
      if (evaluated.ok !== "true" || !statDecimalText.test(evaluated.result.value))
        throw Error(t("sci.invalid"));
      if (!sameSelection(entry())) throw Error(t("modal.settings.saveError"));
      value = evaluated.result.value;
    }
    values[index] = value;
    colors[index] = Number(selection.color);
    writeList(s.list, { values, colors, name: selection.name }, advance);
  }
  function listButton(key, text, run, attrs = {}) {
    const b = el("button", { type: "button", text, dataset: { statAction: key }, attrs });
    b.addEventListener("click", guard(run));
    return b;
  }
  // A list cell also accepts formulas. Keep calculator points as literal
  // dots so a later operator or function can still use the formula grammar.
  function markCellDecimal(input) {
    keypadField = input;
    queueMicrotask(() => { keypadField = null; });
  }
  function field(
    key,
    caption,
    value,
    { options, edit, update = false, multi = false, placeholder, math = false } = {},
  ) {
    const control = el(options ? "select" : multi ? "textarea" : "input", {
      dataset: { statField: key },
      attrs: { "aria-label": caption, dir: math ? "ltr" : undefined, placeholder, autocomplete: "off" },
    });
    if (options) for (const [id, title] of options) control.append(el("option", { value: id, text: title }));
    control.value = String(value);
    if (!options) {
      control.spellcheck = false;
      control.maxLength = multi ? 65535 : 4096;
      if (locales.has(key)) {
        const options = { locale: () => locales.get(key), list: ["batch", "linked", "table"].includes(key) };
        if (key === "value") {
          describeGroupedInput(control, options);
          control.addEventListener("keydown", event => insertNumpadDecimal(event, markCellDecimal));
        } else bindDecimalInput(control, true, options);
        trackDraftComposition(control, composing, () => key, refreshLocale);
      }
    }
    control.addEventListener(options ? "change" : "input", event => {
      const input = control.value;
      if (locales.has(key) && !composing.has(key)) {
        // Once the decimal key has been pressed, finishing a number on
        // another keyboard must not turn the point into a thousands group.
        // Typing or pasting a new point begins a fresh local spelling.
        const retained = key === "value" && locales.get(key) === "en" && selection.value.includes(".") &&
          input.includes(".") && !/[.．]/.test(event.data ?? "") && event.inputType !== "insertFromPaste";
        locales.set(key, control === keypadField || retained ? "en" : getCurrentLocale());
      }
      if (edit) edit(input);
      else s[key] = input;
      if (update) {
        discard();
        refresh();
      } else {
        for (const host of [lcd, pane]) {
          const other = host?.querySelector(`[data-stat-field="${key}"]`);
          if (other && other !== control) other.value = input;
          if (key === "formula" && other) showOrder(other.parentElement, input);
        }
        // A message belongs to the previous input. Do not keep reporting a
        // rejected count (or "Saved") while the user edits its replacement.
        // Remove the obsolete output in place so the draft keeps its caret.
        if ((result || message) && !["functionSlot", "residualList", "contributionList", "traceLayer"].includes(key)) {
          discard();
          for (const host of [lcd, pane]) {
            host?.querySelectorAll(".stat-result, .stat-error, .stat-feedback").forEach(n => n.remove());
            const level = host?.querySelector('[data-stat-field="level"][aria-invalid]');
            level?.removeAttribute("aria-invalid");
            level?.removeAttribute("aria-describedby");
          }
        }
        generation++;
        changed();
      }
    });
    const label = el("label", { className: "stat-field" }, [el("span", { text: caption }), control]);
    if (key === "formula") showOrder(label, control.value);
    return label;
  }
  function showOrder(label, value) {
    const signature = drawSignature(value);
    let hint = label.querySelector(".sheet-draw-hint");
    if (!signature) return hint?.remove();
    if (!hint) {
      hint = el("small", { className: "sheet-draw-hint", attrs: { dir: "ltr" } });
      label.append(hint);
    }
    hint.textContent = localizeDigits(signature);
    hint.title = drawGuide(value, null, true);
  }
  const input = (k, title, opts = {}) => field(k, title, s[k], opts);
  function seriesOptions(optional = false) {
    const options = statSeq(26).map((i) => {
      const n = entry(i).name;
      return [String(i), t("bundle.list") + " " + statNo(i) + (n ? " · " + n : "")];
    });
    return optional ? [["0", t("g3.none")], ...options] : options;
  }
  const listField = (key, caption, optional = false) =>
    input(key, caption, { options: seriesOptions(optional), update: true });
  const yesNo = [
    ["0", "○"],
    ["1", "●"],
  ];
  function actions(...nodes) {
    return el("div", { className: "stat-actions" }, nodes);
  }
  function group(title, ...nodes) {
    return el("details", { className: "stat-tools" }, [el("summary", { text: title }), ...nodes]);
  }
  // Reveal just the part of the explanation below the LCD. A page-wide
  // scroll would pull the keypad out from under a finger on a phone.
  function revealNote(note) {
    const frame = note.closest(".lcd-content");
    if (!frame?.clientHeight || !note.open) return;
    const box = frame.getBoundingClientRect();
    const row = note.getBoundingClientRect();
    const needed = row.bottom - box.bottom;
    if (needed <= 0 || row.top <= box.top) return;
    // Leave whole answer rows above the note when there is space.
    const starts = Array.from(note.previousElementSibling.children,
      item => item.getBoundingClientRect().top - box.top);
    const offset = starts.find(top => top >= needed) ?? row.top - box.top;
    frame.scrollTop += Math.floor(offset);
  }
  function lesson(message) {
    const note = group(statCaption("explainP"), el("p", { text: statNote(message) }));
    note.classList.add("stat-lesson");
    let before, after;
    note.addEventListener("toggle", () => {
      const frame = note.closest(".lcd-content");
      if (!frame?.clientHeight) return;
      if (note.open) {
        before = frame.scrollTop;
        revealNote(note);
        after = frame.scrollTop;
      } else if (after === frame.scrollTop) {
        frame.scrollTop = before;
      }
    });
    return note;
  }
  function listPanel(companion) {
    const d = entry();
    // HOME can detach both views. Resume an unfinished cell only when the
    // same file, list, row and committed source are still present.
    if (!sameSelection(d)) loadedCell(d);
    const id = Number(s.list), row = Number(s.row);
    const columns = statSeq(companion ? 5 : 3).map(
      (i) => Math.min(27 - (companion ? 5 : 3), Math.max(1, id - 1)) + i - 1,
    );
    const table = el("table", { className: "stat-data" });
    const head = el("tr", {}, [el("th", { text: "№" })]);
    for (const col of columns) {
      const column = entry(col);
      head.append(
        el("th", { attrs: { scope: "col" } }, [
          listButton("column", t("bundle.list") + " " + statNo(col), () => change(() => selected(col, row)), {
            "aria-pressed": col === id,
          }),
          el("small", { text: column.name }),
        ]),
      );
    }
    table.append(el("thead", {}, [head]));
    const first = Math.floor((row - 1) / 8) * 8 + 1,
      body = el("tbody");
    const available = Math.max(1, ...columns.map((col) => entry(col).values.length + 1));
    for (let i = first; i <= Math.min(999, first + 7, available); i++) {
      const line = el("tr", {}, [el("th", { text: statNo(i), attrs: { scope: "row" } })]);
      for (const col of columns) {
        const column = entry(col),
          saved = column.values[i - 1];
        const b = listButton(
          "cell",
          saved === undefined ? "·" : formatLocaleScalarInput(saved),
          () => {
            change(() => selected(col, i));
            (companion ? pane : lcd)?.querySelector(`[data-stat-cell="${s.list},${s.row}"]`)?.focus();
          },
          {
            dir: "ltr",
            "aria-current": i === row && col === id,
            "aria-label": t("bundle.list") + " " + statNo(col) + ", " + statCaption("row") + " " + statNo(i),
          },
        );
        b.dataset.statCell = col + "," + i;
        b.dataset.statColor = String(column.colors[i - 1] ?? 0);
        line.append(el("td", {}, [b]));
      }
      body.append(line);
    }
    table.append(body);
    function editRow(direction) {
      if (direction === "delete" && row > d.values.length) return;
      const values = d.values.slice(),
        colors = d.colors.slice();
      values.splice(row - 1, direction === "delete" ? 1 : 0, ...(direction === "delete" ? [] : ["0"]));
      colors.splice(row - 1, direction === "delete" ? 1 : 0, ...(direction === "delete" ? [] : [0]));
      writeList(id, { values, colors });
    }
    // Keep the last valid selection while a row number is being typed.
    // A failed edit must never change which row Save or Delete targets.
    const selectedRow = field("row", statCaption("row"), statNo(row), {
      math: true,
      edit: () => {},
    });
    selectedRow.lastChild.addEventListener("change", guard(() => {
      const value = parseLocalizedNumber(selectedRow.lastChild.value, locales.get("row"));
      const next = count(value.canonical, 1, Math.min(999, d.values.length + 1));
      change(() => selected(id, next));
    }));
    const importer = el("input", {
      type: "file",
      dataset: { statField: "csv" },
      attrs: { accept: ".csv,text/csv", "aria-label": t("bundle.importCsv") },
    });
    importer.addEventListener(
      "change",
      guard(async () => {
        const file = importer.files[0];
        if (!file) return;
        if (file.size > 8 * 1024 * 1024) throw Error(t("import.errorTooLarge"));
        const fileId = currentFile(),
          target = s.csvTarget === "list" ? id : null;
        await listBook.importCsv(fileId, await file.text(), target);
        if (fileId === currentFile()) change(() => selected(id, 1));
      }),
    );
    async function sort(descending) {
      const siblings = integers(statBatch(s.linked, locales.get("linked")), 1, 26, statCaption("linked"));
      await listBook.sort(currentFile(), id, siblings, descending);
      change(loadedCell);
    }
    const bulk = field("batch", statCaption("values"), selection.batch, {
      multi: true,
      math: true,
      edit: (v) => {
        selection.batch = v;
        selection.bulk = true;
      },
    });
    return [
      el("div", { className: "stat-fields" }, [
        field("file", statCaption("file"), currentFile(), {
          options: statChoice(statSeq(6)),
          update: true,
          edit: (v) => {
            listBook.select(Number(v));
            selected(id, 1);
          },
        }),
        field("list", t("bundle.list"), id, {
          options: seriesOptions(),
          update: true,
          edit: (v) => selected(Number(v), 1),
        }),
      ]),
      table,
      el("div", { className: "stat-fields" }, [
        selectedRow,
        field("value", statCaption("value"), selection.value, {
          math: true,
          edit: (v) => {
            selection.value = v;
            selection.edited = true;
          },
        }),
        field("color", statCaption("color"), selection.color, {
          options: statChoice([0, 1, 2, 3]),
          edit: (v) => {
            selection.color = v;
          },
        }),
      ]),
      actions(
        listButton("saveCell", t("db.save"), saveCell),
        listButton("insert", t("lcd.insert"), () => editRow("insert")),
        listButton("delete", t("action.forget"), () => editRow("delete")),
      ),
      group(
        statCaption("values"),
        field("subname", statCaption("subname"), selection.name, {
          edit: (v) => {
            selection.name = v;
          },
        }),
        bulk,
        listButton("saveList", t("db.save"), () => {
          const patch = { name: selection.name };
          if (selection.bulk) {
            patch.values = statBatch(selection.batch, locales.get("batch"));
            patch.colors = patch.values.map((v, i) => (v === d.values[i] ? (d.colors[i] ?? 0) : 0));
          }
          writeList(id, patch);
        }),
      ),
      group(
        statCaption("fill"),
        input("formula", t("lcd.formula"), { math: true }),
        listButton("fill", statCaption("fill"), async () => {
          await listBook.fill(currentFile(), id, s.formula, angle());
          change(loadedCell);
        }),
      ),
      group(
        statCaption("linked"),
        input("linked", statCaption("linked"), { math: true, placeholder: "2, 3" }),
        actions(
          listButton("sortUp", statCaption("sortUp"), () => sort(false)),
          listButton("sortDown", statCaption("sortDown"), () => sort(true)),
        ),
      ),
      group(
        "CSV",
        input("csvTarget", statCaption("csvTarget"), {
          options: [
            ["file", statCaption("file")],
            ["list", t("bundle.list")],
          ],
        }),
        el("label", { className: "stat-field" }, [el("span", { text: t("bundle.importCsv") }), importer]),
        input("csvFormat", statCaption("csvFormat"), {
          options: [
            ["comma", "1.5, 2.5"],
            ["semicolon", "1.5; 2.5"],
            ["decimalComma", "1,5; 2,5"],
          ],
          math: true,
        }),
        listButton("export", t("action.exportCsv"), async () => {
          const f = currentFile();
          downloadTextFile(
            "PCT-" + f + ".csv",
            await listBook.exportCsv(f, s.csvFormat),
            "text/csv;charset=utf-8",
          );
        }),
      ),
    ];
  }
  // The first Next from the editor offers the procedures available for
  // the active list file. Retain both sets of column bindings separately:
  // a one-variable frequency column is often Y in the paired calculation.
  const setupTypes = ["summaryStats", "graph", "tests", "intervals"];
  let setupIndex = 0;
  function summaryFields() {
    return s.summaryKind === "paired"
      ? { x:"pairedX", y:"pairedY", freq:"pairedFreq" }
      : { x:"summaryX", freq:"summaryFreq" };
  }
  function summaryTitle() {
    return t(s.summaryKind === "paired" ? "lcd.paired" : "sci.summary");
  }
  function chooseSetup(index) {
    setupIndex = index;
    if (index !== 0) {
      changeTab(["", "chart", "tests", "intervals"][index]);
      return;
    }
    change(() => { s.setupStage = "summary"; });
    if (lcd) lcd.scrollTop = 0;
    lcd?.querySelector('[data-stat-field="summaryKind"]')?.focus({preventScroll:true});
  }
  function setupPanel() {
    if (result) return [];
    if (s.setupStage === "menu") {
      const choices = setupTypes.map((key, i) => {
        const button = listButton("choose-" + key, statNo(i + 1) + "  " + statCaption(key), () => chooseSetup(i));
        button.setAttribute("aria-current", String(i === setupIndex));
        return button;
      });
      return [el("div", { className:"stat-type" }, [
        el("strong", { text:statCaption("selectType") }), ...choices,
      ])];
    }
    const { x, y, freq } = summaryFields();
    const series = seriesOptions();
    const settings = [
      listButton("procedure", statCaption("summaryStats") + " ▾", () => {
        setupIndex = 0;
        change(() => { s.setupStage = "menu"; });
      }),
      field("summaryKind", t("sci.operation"), s.summaryKind, {
        options:[["summary", t("sci.summary")], ["paired", t("lcd.paired")], ...Object.entries(statModels)],
        edit: value => {
          if (Object.hasOwn(statModels, value)) {
            s.model = value;
            changeTab("models");
          }
          else {
            change(() => { s.summaryKind = value; });
            lcd?.querySelector('[data-stat-field="summaryKind"]')?.focus({preventScroll:true});
          }
        },
      }),
      field(x, "X · " + t("bundle.list"), s[x], { options:series }),
    ];
    if (y) settings.push(field(y, "Y · " + t("bundle.list"), s[y], { options:series }));
    settings.push(
      field(freq, statCaption("frequency"), s[freq], { options:[["0", statNo(1)], ...series] }),
      listButton("run", t("action.calculate"), calculate),
    );
    settings.push(field("summaryQuartiles", "Q₁ / Q₃", quartiles(), {
      edit: setQuartiles,
      options:[["standard", statCaption("quartileStandard")], ["onData", statCaption("quartileOnData")]],
    }));
    return [el("div", {className:"stat-setup"}, settings)];
  }

  async function summarize(data) {
    const fields = summaryFields();
    const x = s[fields.x], y = fields.y && s[fields.y], freq = s[fields.freq];
    const list = id => t("bundle.list") + " " + statNo(id);
    const columns = [x, y, freq === "0" ? null : freq].filter(Boolean);
    for (const id of columns) {
      const source = data.read(id);
      if (!source.length) throw Error(list(id) + " · " + t("sci.listEmpty"));
      if (source.length !== data.read(x).length) throw Error(list(id) + " · " + statCaption("sameLengths"));
    }
    const numeric = id => {
      const values = data.vals(id);
      if (values.some((n, i) => n === 0 && /[1-9]/.test(data.read(id)[i].split(/[eE]/)[0])))
        throw Error(t("sci.spreadLimit"));
      return values;
    };
    // The summary API accepts nonnegative weights, including fractional
    // frequencies. Regression and inference have their own count rules.
    const frequency = freq === "0" ? undefined : numeric(freq);
    if (frequency && (frequency.some(n => n < 0) || !frequency.some(n => n > 0)))
      throw Error(list(freq) + " · " + statCaption("invalidFrequency"));
    const run = async request => {
      const response = await engineCall("calc.stats", request);
      if (response.error?.code === "precision_loss") throw Error(t("sci.spreadLimit"));
      if (response.ok !== "true") throw Error(t("sci.invalid") + " · " + (response.error?.code ?? ""));
      return response.result;
    };
    const quartileMode = quartiles();
    const one = id => run({action:"summary", decimalValues:data.read(id), frequency, quartileMode});
    if (!y) return one(x);
    // The paired endpoint accepts doubles. Apply the same decimal range
    // checks first so close observations cannot silently merge on conversion.
    const request = {action:"paired", x:numeric(x), y:numeric(y), frequency, quartileMode};
    await one(x);
    await one(y);
    return run(request);
  }
  function summarySource() {
    const { x, y, freq } = summaryFields();
    const list = key => t("bundle.list") + " " + statNo(s[key]);
    return [
      statCaption("file") + " " + statNo(currentFile()), "X · " + list(x),
      ...(y ? ["Y · " + list(y)] : []),
      statCaption("frequency") + " · " + (s[freq] === "0" ? statNo(1) : list(freq)),
      "Q₁ / Q₃ · " + statCaption(quartiles() === "standard" ? "quartileStandard" : "quartileOnData"),
    ].join(" / ");
  }
  function summaryRows(outcome) {
    const x = outcome.x ?? outcome, y = outcome.y;
    const rows = [];
    function main(data, symbol) {
      const prefix = symbol === "x" ? "" : "y.";
      for (const [key, label] of [
        ["mean", symbol + "̄"], ["sum", "Σ" + symbol], ["sumSquares", "Σ" + symbol + "²"],
        ["populationStd", "σ" + symbol], ["sampleStd", "s" + symbol],
      ]) rows.push([prefix + key, label, data[key]]);
    }
    main(x, "x");
    rows.push(["n", "n", x.n]);
    if (y) {
      main(y, "y");
      rows.push(["sumXY", "Σxy", outcome.sumXY], ["min", "minX", x.min], ["max", "maxX", x.max],
        ["y.min", "minY", y.min], ["y.max", "maxY", y.max],
        ["correlation", "r", outcome.correlation], ["covariance", "Cov(x,y)", outcome.covariance],
        ["sampleCovariance", "s(x,y)", outcome.sampleCovariance],
        ["q1", "Q₁x", x.q1], ["median", "MedX", x.median], ["q3", "Q₃x", x.q3],
        ["y.q1", "Q₁y", y.q1], ["y.median", "MedY", y.median], ["y.q3", "Q₃y", y.q3]);
    } else {
      for (const [key, label] of [
        ["min", "minX"], ["q1", "Q₁"], ["median", "Med"], ["q3", "Q₃"], ["max", "maxX"],
        ["mode", "Mod"], ["modeCount", "Mod:n"], ["modeFrequency", "Mod:F"],
      ]) rows.push([key, label, x[key]]);
    }
    return rows;
  }
  function summaryNumber(value, full, key) {
    if (Array.isArray(value)) {
      const shown = full ? value : value.slice(0, 4);
      return (shown.map(v => summaryNumber(v, full)).join(" · ") || "—") + (shown.length < value.length ? " …" : "");
    }
    if (value == null) return "—";
    if (full || ["n", "modeCount", "modeFrequency"].includes(key)) return formatLocaleScalarInput(value);
    const formatted = formatSummary(value);
    const rounded = Number(formatted.replace(" × 10^", "e")) !== value;
    return (rounded ? "≈ " : "") + formatLocaleScalarInput(formatted);
  }
  function summaryPanel() {
    const outcome = result.summary;
    const rows = summaryRows(outcome);
    const title = summaryTitle();
    const body = el("section", {className:"stat-result stat-summary", attrs:{"aria-label":title}}, [
      el("strong", {text:title}),
    ]);
    const readings = full => rows.map(([key, label, value]) =>
      readout((full ? "full." : "") + key, label, summaryNumber(value, full, key)));
    body.append(...readings(false));
    if (rows.some(([key, , n]) => summaryNumber(n, false, key) !== summaryNumber(n, true, key)))
      body.append(group(t("percent.change.digits"), ...readings(true)));
    body.append(el("p", {text:summarySource()}), el("p", {text:t("sci.varianceDivisor")}));
    if (outcome.y) body.append(el("p", {text:statCaption("covarianceRule")}));
    const precision = precisionNote(outcome);
    if (precision) body.append(el("p", {text:precision}));
    body.append(listButton("edit-summary", statCaption("setup"), () => stepSummary(-1)));
    return body;
  }
  function stepSummary(delta) {
    if (tab !== "setup" || s.setupStage !== "summary") return false;
    if (delta > 0) {
      if (!result) calculate();
    } else if (result) {
      discard();
      refresh();
      if (lcd) lcd.scrollTop = 0;
    } else return false;
    return true;
  }
  function moveSetup(key) {
    if (result) {
      if (["down", "up", "page-down", "page-up"].includes(key)) {
        const distance = key.startsWith("page") ? lcd.clientHeight * .85
          : lcd.querySelector(".stat-reading")?.getBoundingClientRect().height || 16;
        lcd.scrollTop += key.endsWith("up") ? -distance : distance;
        return true;
      }
      if (key === "ok" || key === "exe") {
        const more = lcd.querySelector("details");
        if (more) {
          more.open = !more.open;
          lcd.scrollTop += more.getBoundingClientRect().top - lcd.getBoundingClientRect().top;
        }
        return true;
      }
      return false;
    }
    if (s.setupStage === "menu") {
      if (/^[1-4]$/.test(key)) chooseSetup(Number(key) - 1);
      else if (key === "ok" || key === "exe") chooseSetup(setupIndex);
      else if (key === "up" || key === "down") {
        setupIndex = (setupIndex + (key === "up" ? -1 : 1) + setupTypes.length) % setupTypes.length;
        for (const host of [lcd, pane]) {
          const choices = host?.querySelectorAll(".stat-type button");
          choices?.forEach((node, index) => node.setAttribute("aria-current", String(index === setupIndex)));
          if (host === lcd && choices?.[setupIndex]) {
            const node = choices[setupIndex];
            node.focus({preventScroll:true});
            const view = lcd.getBoundingClientRect(), box = node.getBoundingClientRect();
            lcd.scrollTop += Math.min(0, box.top - view.top) + Math.max(0, box.bottom - view.bottom);
          }
        }
      } else return false;
      return true;
    }
    if (key === "exe") {
      calculate();
      return true;
    }
    return false;
  }

  function modelPanel() {
    return [
      el("div", { className: "stat-fields" }, [
        input("model", statCaption("models"), { options: Object.entries(statModels), update: true }),
        listField("x", "X"),
        listField("y", "Y"),
        listField("freq", statCaption("frequency"), true),
        input("forecast", statCaption("predict"), { math: true }),
      ]),
    ];
  }
  function chartPanel() {
    const c = charts[Number(s.slot) - 1];
    const choose = (key, title, options) =>
      field("graph-" + key, title, c[key], {
        options,
        update: true,
        edit: (v) => {
          c[key] = v;
        },
      });
    const chartOptions = [
      ["off", statCaption("off")],
      ["scatter", "(x, y)"],
      ...Object.entries(statKinds).map(([k, label]) => [k, statCaption(label)]),
      ...Object.entries(statModels),
    ];
    const fields = [
      input("slot", statCaption("graph"), { options: statChoice(statSeq(3)), update: true }),
      choose("kind", t("graph.plotType"), chartOptions),
    ];
    if (c.kind !== "off") {
      fields.push(choose("x", "X", seriesOptions()));
      if (c.kind === "scatter" || Object.hasOwn(statModels, c.kind))
        fields.push(choose("y", "Y", seriesOptions()));
      if (!["bar", "qq", "pie"].includes(c.kind))
        fields.push(choose("freq", statCaption("frequency"), seriesOptions(true)));
      if (c.kind === "bar")
        fields.push(listField("extraBar", "Y₂", true), listField("extraBar2", "Y₃", true));
      if (c.kind === "box")
        fields.push(input("outliers", statCaption("outliers"), { options: yesNo, update: true }));
      if (["histogram", "brokenLine"].includes(c.kind))
        fields.push(
          input("start", statCaption("start"), { math: true }),
          input("width", statCaption("width"), { math: true }),
          input("overlay", statCaption("overlay"), { options: yesNo, update: true }),
        );
    }
    return [el("div", { className: "stat-fields" }, fields)];
  }
  function inferPanel() {
    const interval = tab === "intervals",
      selector = interval ? "interval" : "test",
      kind = s[selector];
    const fields = [
      input(selector, statCaption(tab), {
        options: (interval ? statTestIds.slice(0, 6) : statTestIds).map((id) => [id, statTestTitle(id)]),
        update: true,
      }),
    ];
    const oneOrTwo = /^(z|t|propZ)[12]$/.test(kind) || kind === "f2",
      two = kind.endsWith("2"),
      prop = kind.startsWith("prop");
    if (interval && kind === "propZ1")
      fields.push(input("intervalMethod", t("sci.method"), {
        options: [["wald","Wald"],["wilson","Wilson"],["clopperPearson","Clopper–Pearson"]], update:true,
      }));
    if (kind === "anova1") fields.push(input("welch","Welch",{options:yesNo,update:true}));
    if (oneOrTwo) {
      fields.push(
        input("source", statCaption("source"), {
          options: [
            ["list", statCaption("data")],
            ["summary", statCaption("summary")],
          ],
          update: true,
        }),
      );
      for (const suffix of two ? ["", "2"] : [""]) {
        const i = suffix || "1";
        if (s.source === "list")
          fields.push(
            listField("sample" + suffix, statCaption("sample") + " " + statNo(i)),
            listField("freq" + i, statCaption("frequency") + " " + statNo(i), true),
          );
        else {
          fields.push(input("n" + suffix, "n" + statNo(i), { math: true }));
          if (prop) fields.push(input("successes" + suffix, "x" + statNo(i), { math: true }));
          else {
            fields.push(input("mean" + suffix, "x̄" + statNo(i), { math: true }));
            if (!kind.startsWith("z")) fields.push(input("sd" + suffix, "s" + statNo(i), { math: true }));
          }
        }
        if (kind.startsWith("z")) fields.push(input("sigma" + suffix, "σ" + statNo(i), { math: true }));
      }
      if (kind === "t2")
        fields.push(input("pooled", statCaption("pooled"), { options: yesNo, update: true }));
    } else if (kind === "chiInd") {
      fields.push(
        input("table", statCaption("table"), { multi: true, math: true, placeholder: "12, 8; 7, 13" }),
      );
    } else {
      const labels =
        kind === "chiGof"
          ? [statCaption("observed"), statCaption("expected")]
          : kind.startsWith("anova")
            ? ["A", kind === "anova2" ? "B" : "Y"]
            : ["X", "Y"];
      fields.push(listField("sample", labels[0]), listField("sample2", labels[1]));
      if (kind === "anova2") fields.push(listField("values", "Y"));
      if (kind === "regT") fields.push(listField("freq1", statCaption("frequency"), true));
      if (kind === "chiGof") fields.push(input("df", "df", { math: true }));
    }
    if (interval) fields.push(input("level", statCaption("level"), {
      math: true, placeholder: formatLocaleScalarInput(0.95),
    }));
    else if (!kind.startsWith("chi") && !kind.startsWith("anova")) {
      fields.push(
        input("alternative", statCaption("alternative"), {
          options: [
            ["twoSided", "≠"],
            ["less", "<"],
            ["greater", ">"],
          ],
          update: true,
        }),
      );
      if (["z1", "z2", "t1", "t2", "propZ1"].includes(kind))
        fields.push(
          input(prop ? "nullProp" : "nullMean", prop ? "p₀" : two ? "μ₁ − μ₂" : "μ₀", { math: true }),
        );
    }
    return [el("div", { className: "stat-fields" }, fields)];
  }
  function inferenceRequest({ read, counts, vals, freq }) {
    const interval = tab === "intervals",
      kind = interval ? s.interval : s.test;
    const req = { kind };
    if (interval) {
      req.interval = true;
      req.level = confidenceLevel();
      if (req.level === null) throw Error(statCaption("level"));
    }
    if (interval && kind === "propZ1" && s.intervalMethod !== "wald") req.intervalMethod = s.intervalMethod;
    if (kind === "anova1" && s.welch === "1") req.welch = true;
    if (kind.startsWith("chi")) {
      if (kind === "chiInd")
        req.table = s.table
          .trim()
          .split(/[;；؛\n\r]+/)
          .map((row, i) => integers(statDigits(row, locales.get("table")), 0, Number.MAX_SAFE_INTEGER,
            statCaption("row") + " " + statNo(i + 1), t("sci.column")));
      else
        Object.assign(req, {
          observed: counts(s.sample, Number.MAX_SAFE_INTEGER),
          expected: vals(s.sample2),
          ...(s.df.trim() ? { df: count(decimal("df"), 1, Math.max(1, read(s.sample).length - 1)) } : {}),
        });
    } else if (kind.startsWith("anova")) {
      // Preserve both the responses and the factor IDs. Adjacent decimal
      // labels can round to the same binary64 value before grouping.
      const responses = read(kind === "anova1" ? s.sample2 : s.values);
      Object.assign(req, { factorA: read(s.sample), decimalValues: responses });
      if (kind === "anova2") req.factorB = read(s.sample2);
    } else {
      if (!interval) req.alternative = s.alternative;
      if (kind === "regT") Object.assign(req, { x: vals(s.sample), y: vals(s.sample2), freq: freq(s.freq1, 100000) });
      else {
        const proportion = kind.startsWith("prop");
        for (const suffix of kind.endsWith("2") ? ["", "2"] : [""]) {
          const n = key => number(key + suffix);
          let sample;
          if (s.source === "list") {
            const id = s["sample" + suffix], frequencies = s["freq" + (suffix || "1")];
            // Keep the original decimal digits through the hypothesis subtraction.
            // A repeated observation needs an exact integer frequency as well.
            sample = proportion ? { values: counts(id, 1) } : { decimalValues: read(id) };
            if (Number(frequencies)) sample.freq = counts(frequencies, 100000);
          } else {
            sample = { n: count(decimal("n" + suffix), 1) };
            if (proportion) sample.successes = count(decimal("successes" + suffix), 0);
            else {
              sample.decimalMean = decimal("mean" + suffix);
              if (!kind.startsWith("z")) sample.sd = n("sd");
            }
          }
          req["sample" + suffix] = sample;
          if (kind.startsWith("z")) req["sigma" + suffix] = n("sigma");
        }
        if (!interval && kind === "propZ1") req.null = number("nullProp");
        if (!interval && !proportion && kind !== "f2") req.decimalNull = decimal("nullMean");
        if (kind === "t2") req.pooled = s.pooled === "1";
      }
    }
    return req;
  }
  async function callStats(op, req) {
    const response = await engineCall("stats." + op, req);
    if (["factorA", "factorB"].includes(response.error?.field))
      throw Error(response.error.field.slice(-1) + " · " + statCaption("groupDigits"));
    if (response.error?.code === "precision_loss") throw Error(t("sci.spreadLimit"));
    if (response.error?.code === "invalid_number") throw Error(t("error.invalidNumber"));
    if (response.ok !== "true") throw Error(t("sci.invalid") + " · " + (response.error?.code ?? ""));
    return response.result;
  }
  async function chartLayer(c, index, { vals, freq }) {
    const x = vals(c.x),
      frequency = freq(c.freq);
    if (c.kind === "scatter" || Object.hasOwn(statModels, c.kind)) {
      const y = vals(c.y);
      if (
        !x.length ||
        x.length !== y.length ||
        (frequency && (frequency.length !== x.length || frequency.some((f) => f < 0)))
      )
        throw Error(t("sci.invalid"));
      const points = x.map((v, j) => [v, y[j]]).filter((_, j) => !frequency || frequency[j] > 0);
      if (!points.length) throw Error(statCaption("missing"));
      const fitted =
        c.kind === "scatter" ? null : await callStats("regression", { model: c.kind, x, y, frequency });
      return {
        kind: fitted ? "regression" : "scatter",
        points,
        curve: fitted?.curve,
        channel: index,
        caption: statModels[c.kind] ?? "(x, y)",
      };
    }
    // A box plot ranks and compares the digits as typed.
    const req = c.kind === "box" ? { kind: c.kind, decimalValues: entry(c.x).values } : { kind: c.kind, values: x };
    if (!["pie", "bar", "qq"].includes(c.kind)) req.frequency = frequency;
    if (c.kind === "box") req.outliers = s.outliers === "1";
    if (["histogram", "brokenLine"].includes(c.kind)) {
      if (s.start.trim()) req.start = number("start");
      if (s.width.trim()) req.width = number("width");
      req.overlay = s.overlay === "1";
    }
    if (c.kind === "bar") req.series = [s.extraBar, s.extraBar2].filter((id) => Number(id)).map(vals);
    return {
      kind: c.kind,
      ...(await callStats("chart", withQuartileMethod(req, quartiles()))),
      channel: index,
      caption: statCaption(statKinds[c.kind]),
    };
  }
  async function calculate(record = true, origin = lcd) {
    const task = ++generation;
    message = "";
    error = false;
    try {
      if (tab === "lists") {
        // EXE advances after a successful entry. The explicit Save button
        // updates a single cell without moving the selection.
        await saveCell(true);
        return;
      }
      const data = measurements();
      let next;
      if (tab === "setup") {
        if (s.setupStage === "menu") {
          chooseSetup(setupIndex);
          return;
        }
        next = { summary:await summarize(data) };
      } else if (tab === "chart") {
        const active = charts.map((c, i) => [c, i]).filter(([c]) => c.kind !== "off");
        if (!active.length || (active.length > 1 && active.some(([c]) => c.kind === "pie")))
          throw Error(t("sci.invalid"));
        next = { layers: await Promise.all(active.map(([c, i]) => chartLayer(c, i, data))) };
      } else if (tab === "models") {
        const x = data.vals(s.x),
          y = data.vals(s.y);
        const frequency = data.freq(s.freq);
        const model = await callStats("regression", {
          model: s.model,
          x,
          y,
          frequency,
          ...(s.forecast.trim() ? { forecastAt: number("forecast") } : {}),
        });
        next = {
          model,
          x,
          layers: [
            {
              kind: "regression",
              points: x.map((v, i) => [v, y[i]]).filter((_, i) => !frequency || frequency[i] > 0),
              curve: model.curve,
            },
          ],
        };
      } else {
        const request = inferenceRequest(data);
        const inference = await callStats("inference", request);
        next = { inference, level: request.level, layers: inference.plot ? [{ kind: "tails", ...inference.plot }] : [] };
      }
      if (task !== generation) return;
      if (!data.current()) {
        discard();
        message = t("sci.stale");
        refresh();
        return;
      }
      // Check the method before publishing to a register or saving to History.
      if (quartilesOutdated(next.summary ? [next.summary] : next.layers ?? [], quartiles())) return calculate(record, origin);
      if (record && next.summary) publishVariable("Xbar", (next.summary.x ?? next.summary).mean);
      if (next.model?.rSquared != null) publishVariable("R2", next.model.rSquared);
      selectedSeries = null;
      result = { ...next, current: data.current };
      cursor = null;
      traceLayer = 0;
      zoom = 1;
      refresh();
      if (lcd?.querySelector(".stat-result")) lcd.scrollTop = 0;
      if (record && next.summary && recordStatResult) {
        const numbers = summaryRows(next.summary).map(([, label, n]) => label + " = " + summaryNumber(n, true));
        await recordStatResult(summaryTitle(), numbers, [summarySource(), t("sci.varianceDivisor")],
          {workbench:"stat", statTab:tab, fields:{...s, summaryQuartiles:quartiles()}, ...normalOrderTag(s.formula), numberLocales:savedLocales(), listFile:currentFile()}, next.summary);
      }
      if ((next.inference || next.model) && recordStatResult) {
        const outcome = next.inference || next.model;
        const kind = tab === "intervals" ? s.interval : s.test;
        const numbers = Object.entries({estimate:"θ̂", statistic:statSymbol(kind), p:"p", df:"df", df2:"df₂",
          lower:"L", upper:"U", se:"SE", r:"r", rSquared:"R²", mse:"MSE"}).filter(([key])=>outcome[key] != null)
          .map(([k,label]) => {
            const tail = k === "p" && extendedProbability(outcome);
            if (!tail) return label + " = " + formatLocaleScalarInput(outcome.location?.[k] ?? outcome[k]);
            const sign = tail.upperBound ? " " : " ≈ ";
            return label + sign + formatLocaleScalarInput(probabilityText(tail));
          });
        if (outcome.location?.difference != null)
          numbers.push(statCaption("meanDifference") + " = " + formatLocaleScalarInput(outcome.location.difference));
        if (next.model?.expression) numbers.unshift("ŷ = " + next.model.expression);
        for (const row of outcome.rows ?? []) {
          if (row.f != null || row.p != null)
            numbers.push(statSource(row.source) + " · F = " + (formatLocaleScalarInput(row.f) || "—")
              + " · p = " + (formatLocaleScalarInput(row.p) || "—"));
        }
        const title = next.model ? statCaption("models") + " · " + statModels[s.model] : statTestTitle(kind);
        const label = next.model ? title : statProcedure(outcome, title);
        const info = [
          next.model ? statProcedure(outcome, title) : "",
          next.level == null ? "" : statCaption("level") + " " + statDisplay(100 * next.level) + "%",
          fitScale(outcome),
          ...(outcome.warnings ?? []).map(statNote),
          ...(outcome.limitations ?? []).map(statNote),
          ...(outcome.assumptions ?? []).map(statNote),
          ...diagnosticValues(outcome).map(([k, symbol]) => symbol + " = " + formatLocaleScalarInput(outcome[k])),
          precisionNote(outcome) ?? outcome.arithmeticTier,
        ];
        await recordStatResult(label, numbers, info.filter(Boolean),
          {workbench:"stat", statTab:tab, fields:{...s}, ...normalOrderTag(s.formula), numberLocales:savedLocales(), listFile:currentFile()}, outcome);
      }
    } catch (e) {
      if (task === generation) {
        result = null;
        message = e.message;
        error = true;
        refresh();
        if (tab === "lists") focusCell(true);
        if (tab === "setup" && lcd) lcd.scrollTop = 0;
        // The refreshed form has replaced the rejected input. Keep a
        // correction on that field, even when σ is the first editable value.
        if (tab === "intervals") {
          const level = origin?.querySelector('[data-stat-field="level"][aria-invalid]');
          if (level && origin === lcd && focusDeckField) focusDeckField(level);
          else if (level) {
            level.focus({ preventScroll:true });
            level.select();
          }
        }
      }
    }
  }
  function readout(key, label, value, symbol = "") {
    // Keep mathematical labels in their own bidi context. In an RTL
    // interface a trailing inequality sign otherwise moves ahead of x.
    const caption = el("span", {}, [el("bdi", { text: label, attrs: { dir: "auto" } })]);
    if (symbol) caption.append(" · ", el("bdi", { text: symbol, attrs: { dir: "ltr" } }));
    const name = symbol ? label + " · " + symbol : label;
    return el("div", { className: "stat-reading" }, [
      caption,
      el("output", { text: statDisplay(value), dataset: { statResult: key }, attrs: { dir: "ltr", "aria-label": name } }),
    ]);
  }
  function numericTable(headers, rows, key, indexed = false) {
    const table = el("table", { className: "stat-numeric", dataset: { statTable: key } });
    table.append(
      el("thead", {}, [
        el(
          "tr",
          {},
          headers.map((text, i) => el("th", { attrs: { scope: "col" } }, [
            ...(indexed && i ? [el("small", { text: "A[" + statNo(i) + "]", attrs: { dir: "ltr" } })] : []),
            el("bdi", { text, attrs: { dir: key === "interaction" ? "ltr" : "auto" } }),
          ])),
        ),
      ]),
    );
    const body = el("tbody");
    for (const row of rows)
      body.append(
        el(
          "tr",
          {},
          row.map((v, i) => {
            const rowLabel = (key === "anova" || key === "interaction") && i === 0;
            // Alignment belongs to the table. Only the text inside a cell
            // changes direction, so headers and values share the same edge.
            const dir = typeof v === "number" || v == null || key === "interaction" ? "ltr" : "auto";
            return el(rowLabel ? "th" : "td", rowLabel ? { attrs: { scope: "row" } } : {}, [
              el("bdi", { text: statDisplay(v), attrs: { dir } }),
            ]);
          }),
        ),
      );
    table.append(body);
    // Match the numerical x-axis and the initial scroll position in RTL.
    const attrs = key === "interaction" ? { dir: "ltr" } : {};
    return el("div", { className: "stat-table-scroll", attrs }, [table]);
  }
  function saveOutput(target, data) {
    if (entry(target).values.length) throw Error(statCaption("occupied"));
    listBook.write(currentFile(), Number(target), { values: data.map(String), colors: data.map(() => 0) });
    loadedCell();
    message = t("pct.saved");
    error = false;
    refresh();
  }
  function plotControls(layers) {
    const l = layers[traceLayer],
      points = l?.points ?? [];
    const buttons = [
      listButton("zoomIn", "+", () => adjustZoom(1.25)),
      listButton("zoomOut", "−", () => adjustZoom(0.8)),
      listButton("reset", t("g3.reset"), () => {
        zoom = 1;
        cursor = null;
        refresh();
      }),
    ];
    if (points.length)
      buttons.push(
        listButton(
          "trace",
          t("g3.trace"),
          () => {
            cursor = cursor === null ? 0 : null;
            refresh();
          },
          { "aria-pressed": cursor !== null },
        ),
      );
    if (cursor !== null)
      buttons.push(
        listButton("prevPoint", "←", () => step(-1)),
        listButton("nextPoint", "→", () => step(1)),
      );
    if (layers.length > 1)
      buttons.push(
        field("traceLayer", statCaption("graph"), traceLayer, {
          options: layers.map((layer, i) => [String(i), statNo(1 + layer.channel)]),
          edit: (v) => {
            traceLayer = Number(v);
            cursor = null;
            refresh();
          },
        }),
      );
    return actions(...buttons);
  }
  function precisionNote(outcome) {
    if (outcome.inputTreatment === "decimal34_moments") return t("sci.momentsNote");
    if (outcome.inputTreatment === "decimal34_centered") return t("sci.centeredNote");
    return null;
  }
  function addNotes(shown, outcome, title) {
    const body = [];
    if (statMethods.has(outcome.method))
      body.push(el("p", { text: statProcedure(outcome, title) }));
    for (const message of outcome.assumptions ?? []) {
      if (statMessages.get(message) === "pMeaning") continue;
      body.push(el("p", { text: statNote(message) }));
    }
    for (const message of outcome.limitations ?? []) {
      const note = el("p", { text: statNote(message) });
      if (statMessages.get(message) === "scope") body.push(note);
      else shown.append(note);
    }
    for (const [key, symbol] of diagnosticValues(outcome))
      body.push(readout(key, symbol, outcome[key]));
    const note = precisionNote(outcome);
    if (note)
      body.push(el("p", { text: note, dataset: { statPrecision: "decimal34" } }));
    else if (outcome.arithmeticTier) body.push(readout("precision", t("sci.tier"), outcome.arithmeticTier));
    const label = outcome.assumptions?.length ? t("sci.assumptions") : t("sci.method");
    shown.append(group(label + " · " + t("sci.tier"), ...body));
  }
  // Filtering is a reading aid. Leave the full table and the recorded answer
  // intact, and update both views without replacing the focused button.
  function syncInteraction(root) {
    const plot = root?.querySelector('svg[data-stat-plot^="interaction"]');
    if (!plot) return;
    const active = selectedSeries;
    let title = statCaption("interaction");
    root.querySelectorAll("[data-stat-series]").forEach((button, i) => {
      button.setAttribute("aria-pressed", String(i === active));
      if (i === active) title += " · " + button.textContent;
    });
    plot.setAttribute("aria-label", title);
    plot.querySelectorAll('[data-stat-layer="interaction"]').forEach((layer, i) => {
      layer.classList.toggle("stat-series-hidden", active !== null && active !== i);
    });
    root.querySelectorAll('[data-stat-table="interaction"] tbody tr').forEach((row, i) => {
      if (i === active) row.setAttribute("aria-current", "true");
      else row.removeAttribute("aria-current");
    });
  }
  function seriesKey(value, index) {
    const hint = statCaption("isolate");
    const button = el("button", {
      type: "button", dataset: { statSeries: index },
      attrs: { title: hint, "aria-description": hint, "aria-pressed": "false" },
    }, [interactionKey(index), el("bdi", { text: "B = " + value, attrs: { dir: "ltr" } })]);
    button.addEventListener("click", () => {
      selectedSeries = selectedSeries === index ? null : index;
      syncInteraction(lcd);
      syncInteraction(pane);
    });
    return button;
  }
  function resultPanel() {
    const { model, inference, layers } = result;
    const shown = el("section", { className: "stat-result", attrs: { "aria-label": t("lcd.result") } });
    if (result.storedText !== undefined) {
      shown.append(el("strong", { className: "stat-title", text: result.storedLabel, attrs: { dir: "auto" } }),
        el("output", { className: "stat-saved", text: result.storedText, attrs: { dir: "auto" } }));
      return shown;
    }
    for (const warning of (inference || model)?.warnings ?? [])
      shown.append(el("p", { className: "stat-error", text: t("sci.warnings") + " · " + statNote(warning) }));
    const graph = document.createDocumentFragment();
    if (layers?.length) {
      const axis = inference?.plot?.xScale;
      const scaleNote = axis === "log10" ? statCaption("logDensity")
        : axis === "asinh" ? statCaption("signedDensity") : "";
      const label = [t(statTabs[tab]), scaleNote].filter(Boolean).join(" · ");
      graph.append(statPlot(layers, { zoom, cursor, traceLayer, label }));
      if (scaleNote) graph.append(el("p", { className: "stat-scale-note", text: scaleNote }));
      if (tab === "chart" && layers.length > 1)
        graph.append(
          el(
            "div",
            { className: "stat-legend" },
            layers.map((l) =>
              el("span", {
                text: statNo(l.channel + 1) + " · " + l.caption,
                dataset: { channel: l.channel },
              }),
            ),
          ),
        );
      if (tab === "chart" || tab === "models") {
        if (layers[0].kind !== "pie") graph.append(plotControls(layers));
        const pt = cursor === null ? null : layers[traceLayer]?.points[cursor];
        if (pt) graph.append(readout("trace", t("g3.trace"), pt.map(statDisplay).join(getLocaleMeta(getCurrentLocale()).decimal === "," ? " ; " : ", ")));
      }
    }
    if (!model && !inference) shown.append(graph);
    if (model) {
      const equation = "ŷ = " + (s.model === "medMed" ? "ax + b" : statModels[s.model]);
      const primary = el("div", { className: "stat-primary" }, [
        el("div", { className: "stat-equation", text: equation, attrs: { dir: "ltr" } }),
        ...model.coefficients.map((v, i) => readout("coefficient" + i, "abcde"[i], v)),
      ]);
      for (const [k, label] of Object.entries({ r: "r", rSquared: "R²", mse: "MSe", forecast: "ŷ" })) {
        const scale = k === "rSquared" ? fitScale(model) : k === "forecast" ? statCaption("predict") : "";
        const row = readout(k, scale || label, model[k], scale ? label : "");
        // A missing forecast is different from a prediction of zero.
        row.hidden = model[k] == null;
        primary.append(row);
      }
      shown.append(primary, graph);
      addNotes(shown, model, equation);
      shown.append(
        input("functionSlot", statCaption("saveFunction"), {
          options: statSeq(6).map((i) => [String(i), "y" + statNo(i)]),
        }),
        listButton("saveFunction", statCaption("saveFunction"), () => {
          if (
            !saveFunction(
              Number(s.functionSlot),
              model.expression,
              s.model === "sinusoidal" ? model.coefficients : null,
            )
          )
            throw Error(statCaption("occupied"));
          message = t("pct.saved");
          error = false;
          refresh();
        }),
        input("residualList", statCaption("residuals"), { options: seriesOptions() }),
        listButton("saveResiduals", statCaption("residuals"), () =>
          saveOutput(s.residualList, model.residuals),
        ),
        group(
          t("lcd.formula"),
          el("output", {
            className: "stat-stored-expression",
            text: model.expression,
            attrs: { dir: "ltr" },
          }),
        ),
        group(
          "ŷ · ε",
          numericTable(
            ["x", "ŷ", "ε"],
            model.predictions.map((v, i) => [result.x[i], v, model.residuals[i]]),
            "fit",
          ),
        ),
      );
    }
    if (inference) {
      const kind = tab === "intervals" ? s.interval : s.test;
      const title = statProcedure(inference, statTestTitle(kind));
      const heading = result.level == null ? title
        : title + " · " + statCaption("intervals") + " " + statDisplay(100 * result.level) + "%";
      const primary = el("div", { className: "stat-primary" }, [
        el("div", { className: "stat-title", text: heading }),
      ]);
      const labels = {
        lower: [statCaption("lower")], upper: [statCaption("upper")], estimate: [statCaption("estimate"), "θ̂"],
        statistic: [statCaption("statistic"), statSymbol(kind)], p: [statCaption("pValue")],
      };
      const tail = extendedProbability(inference);
      for (const [key, [label, symbol]] of Object.entries(labels))
        if (inference[key] != null) {
          const extended = key === "p" && tail;
          const precise = inference.location?.[key];
          const value = extended ? formatLocaleScalarInput(probabilityText(extended))
            : precise != null ? formatLocaleScalarInput(precise) : inference[key];
          primary.append(readout(key, label, value, symbol));
        }
      shown.append(primary);
      const explanation = inference.assumptions?.find(m => statMessages.get(m) === "pMeaning");
      if (explanation) shown.append(lesson(explanation));
      if (tail) {
        const key = tail.upperBound ? "sci.distBound" : "sci.distScaled";
        shown.append(el("p", { className: "stat-note", text: t(key) }));
      }
      shown.append(graph);
      if (inference.location?.difference != null)
        shown.append(readout("difference", statCaption("meanDifference"),
          formatLocaleScalarInput(inference.location.difference), "Δ"));
      const extra = {
        df: [statCaption("degrees"), inference.df2 == null ? "df" : "df₁"],
        df2: [statCaption("degrees"), "df₂"],
        se: [statCaption("standardError")],
        critical: [statCaption("critical")],
      };
      for (const [key, [label, symbol]] of Object.entries(extra))
        if (inference[key] != null) shown.append(readout(key, label, inference[key], symbol));
      for (const [k, label] of Object.entries({ left: "x ≤", right: "x ≥" }))
        if (inference.plot?.[k] != null) shown.append(readout("plot." + k, label, inference.plot[k]));
      if (inference.regression)
        for (const [k, v] of Object.entries(inference.regression))
          shown.append(readout("regression." + k, k === "r2" ? "r²" :
            k === "residual_sd" ? statCaption("residualSd") : k, v));
      if (inference.rows) {
        shown.append(
          numericTable(
            [statCaption("effect"), "SS", "df", "MS", "F", "p"],
            inference.rows.map((r) => [statSource(r.source), r.ss, r.df, r.ms, r.f, r.p]),
            "anova",
          ),
        );
      }
      if (inference.interaction) {
        const { levelsA, levelsB, means } = inference.interaction;
        const labelsA = levelsA.map(v => formatLocaleScalarInput(v));
        const labelsB = levelsB.map(v => formatLocaleScalarInput(v));
        // Use column numbers only when the original identifiers would
        // overlap. Put the same key above the full label in the table.
        const indexed = labelsA.length > 5 || labelsA.some(v => v.length > (labelsA.length > 3 ? 3 : 8));
        const lines = means.map((r, i) => ({
          kind: "interaction",
          points: r.map((v, j) => [j + 1, v]),
          channel: i % 6,
          categories: levelsA,
          indexed,
        }));
        shown.append(
          statPlot(lines, { cursor: null, traceLayer: 0, zoom: 1, label: statCaption("interaction") }),
          el(
            "div",
            { className: "stat-legend" },
            labelsB.map(seriesKey),
          ),
          numericTable(
            ["B ∖ A", ...labelsA],
            labelsB.map((v, i) => [v, ...means[i]]),
            "interaction", indexed,
          ),
        );
      }
      if (inference.expected)
        shown.append(
          group(
            statCaption("expected"),
            numericTable(
              inference.expected[0].map((_, i) => statNo(i + 1)),
              inference.expected,
              "expected",
            ),
          ),
        );
      if (inference.contributions)
        shown.append(
          group(
            statCaption("contributions"),
            numericTable(
              ["i", "χ²"],
              inference.contributions.map((v, i) => [i + 1, v]),
              "contributions",
            ),
            input("contributionList", t("bundle.list"), { options: seriesOptions() }),
            listButton("saveContributions", t("bundle.exportList"), () =>
              saveOutput(s.contributionList, inference.contributions),
            ),
          ),
        );
      addNotes(shown, inference, title);
    }
    // Every box plot on one screen uses the same method, so one line is enough.
    const method = quartileCaption(layers?.find((l) => l.boxPlot), t);
    if (method) shown.append(el("p", { text: method, dataset: { statNote: "quartiles" }, attrs: { dir: "auto" } }));
    if (tab === "chart")
      for (const l of layers) {
        const readings = [];
        if (l.boxPlot) readings.push(numericTable(["Min", "Q₁", "Med", "Q₃", "Max"], [l.boxPlot], "boxPlot"));
        if (l.outliers?.length)
          readings.push(
            numericTable(
              [statCaption("outliers")],
              l.outliers.map((v) => [v]),
              "outliers",
            ),
          );
        if (l.bins?.length) readings.push(numericTable(["x₁", "x₂", "n"], l.bins, "bins"));
        if (l.points?.length) readings.push(numericTable(["x", "y"], l.points, "points"));
        if (l.overlay?.length) readings.push(numericTable(["x", "f(x)"], l.overlay, "overlay"));
        for (const [i, points] of (l.series ?? []).entries())
          readings.push(numericTable(["x", "y" + statNo(i + 1)], points, "series" + i));
        if (readings.length) shown.append(group(t("sci.table") + " " + statNo(l.channel + 1), ...readings));
      }
    if (model?.summaryPoints?.length)
      shown.append(group("Med–Med", numericTable(["x", "y"], model.summaryPoints, "summaryPoints")));
    return shown;
  }
  function adjustZoom(scale) {
    zoom = Math.max(0.25, Math.min(12, zoom * scale));
    refresh();
  }
  function step(delta) {
    const pts = result?.layers?.[traceLayer]?.points;
    if (!pts?.length) return;
    cursor = Math.max(0, Math.min(pts.length - 1, (cursor ?? 0) + delta));
    refresh();
  }
  function draw(host, companion, languageChange = false) {
    renderCache = new Map();
    // A result recalled from History is a snapshot and has no live inputs.
    if (result?.current && !result.current()) {
      discard();
      message = t("sci.stale");
    }
    const root = el("div", {
      className: "stat-lab " + (companion ? "stat-companion" : "stat-lcd"),
      dataset: { statTab: tab },
    });
    if (companion)
      root.append(
        el(
          "nav",
          { className: "stat-tabs" },
          Object.entries(statTabs).map(([k, key]) =>
            listButton("tab-" + k, t(key), () => changeTab(k), { "aria-pressed": k === tab }),
          ),
        ),
      );
    const nodes = tab === "setup" ? setupPanel() :
      tab === "lists"
        ? listPanel(companion)
        : tab === "models"
          ? modelPanel()
          : tab === "chart"
            ? chartPanel()
            : inferPanel();
    if (result) root.append(result.summary ? summaryPanel() : resultPanel());
    if (message) {
      const notice = el("output", {
        className: error ? "stat-error" : "stat-feedback",
        text: message,
        attrs: { role: "status" },
      });
      if (error && tab === "intervals" && confidenceLevel() === null) {
        const level = nodes[0].querySelector('[data-stat-field="level"]');
        notice.id = companion ? "statLevelHintPane" : "statLevelHintLcd";
        level.setAttribute("aria-invalid", "true");
        level.setAttribute("aria-describedby", notice.id);
        notice.textContent = statCaption("level");
        // Isolating the example alone still swaps the Arabic-Indic numbers
        // around "=". Keep each mathematical statement in its written order.
        for (const text of [statNo("0 < C < 1"), formatLocaleScalarInput(0.95) + " = " + statNo(95) + "%"])
          notice.append(" · ", el("bdi", { attrs:{ dir:"ltr" } }, [
            el("bdo", { text, attrs:{ dir:"ltr" } }),
          ]));
      }
      root.append(notice);
    }
    if (tab !== "lists" && tab !== "setup") {
      nodes.push(listButton("run", t("action.calculate"), () => calculate(true, companion ? pane : lcd)));
      if (result) root.append(group(t("lcd.parameters"), ...nodes));
      else root.append(...nodes);
    } else root.append(...nodes);
    const previous = host.firstElementChild;
    if (!languageChange || previous?.dataset.statTab !== tab || !relabelControls(previous, root))
      host.replaceChildren(root);
    else if (!companion) {
      const note = previous.querySelector(".stat-lesson[open]");
      if (note && note.contains(document.activeElement)) revealNote(note);
    }
    if (result?.inference?.interaction) syncInteraction(host);
    renderCache = null;
  }
  return {
    calculate,
    stepSummary,
    inSummary: () => tab === "setup" && s.setupStage === "summary",
    summaryVisible: () => tab === "setup" && !!result,
    showOriginal(text, label) {
      generation++;
      result = { storedText: text, storedLabel: label };
      message="";error=false;refresh();
    },
    refreshLocale,
    // Keep the shortcuts on both setup screens in sync. A settings change
    // can refresh a result but must not add History or republish a register.
    quartilesChanged() {
      const shown = result?.summary ? [result.summary] : result?.layers ?? [];
      if (quartilesOutdated(shown, quartiles())) {
        discard();
        refresh();
        calculate(false);
      } else if (tab === "setup") refresh();
    },
    render(host, next, languageChange = false) {
      if (next !== tab) {
        discard();
        tab = next;
      }
      lcd = host;
      draw(host, false, languageChange);
    },
    renderCompanion(host, next, legacyResult, languageChange = false) {
      pane = host;
      if (!["parameters", "result"].includes(next)) {
        draw(host, true, languageChange);
        return;
      }
      const nav = el(
        "nav",
        { className: "stat-tabs" },
        Object.entries(statTabs).map(([k, key]) =>
          listButton("tab-" + k, t(key), () => changeTab(k), { "aria-pressed": k === next }),
        ),
      );
      host.replaceChildren(
        el("div", { className: "stat-companion" }, [nav, legacyResult ? legacyResult.cloneNode(true) :
          next === "result" ? el("output", { text: t("sci.stale"), attrs: { role: "status" } }) : null]),
      );
    },
    move(key) {
      if (tab === "setup") return moveSetup(key);
      if (tab === "lists" && ["ok", "exe"].includes(key)) {
        // The deck edits via setRangeText, so blur alone may not fire the
        // native change event. Consume a row jump before saving any value.
        const row = lcd?.querySelector('[data-stat-field="row"]');
        if (row && row.value !== statNo(s.row)) {
          row.dispatchEvent(new Event("change"));
          focusCell(error);
          return true;
        }
      }
      if (
        lcd?.contains(document.activeElement) &&
        document.activeElement.tagName === "SUMMARY" &&
        ["ok", "exe"].includes(key)
      ) {
        document.activeElement.click();
        return true;
      }
      if (result?.layers?.length && cursor !== null && ["left", "right"].includes(key)) {
        step(key === "left" ? -1 : 1);
        return true;
      }
      if (
        tab === "lists" &&
        lcd?.contains(document.activeElement) &&
        document.activeElement?.dataset?.statCell
      ) {
        const [col, row] = document.activeElement.dataset.statCell.split(",").map(Number);
        if (["ok", "exe"].includes(key)) {
          const input = lcd.querySelector('[data-stat-field="value"]');
          input.focus();
          input.select();
          return true;
        }
        const delta = {
          left: [-1, 0],
          right: [1, 0],
          up: [0, -1],
          down: [0, 1],
          "page-up": [0, -8],
          "page-down": [0, 8],
        }[key];
        if (delta) {
          change(() => selected(Math.max(1, Math.min(26, col + delta[0])), row + delta[1]));
          lcd.querySelector(`[data-stat-cell="${s.list},${s.row}"]`)?.focus();
          return true;
        }
      }
      return false;
    },
    editSelectedCell(lastField, text) {
      if (tab !== "lists") return null;
      const input = lcd?.querySelector('[data-stat-field="value"]');
      if (!input) return null;
      if (text === ".") markCellDecimal(input);
      const cell = lcd.contains(document.activeElement) && document.activeElement.dataset.statCell;
      // Preserve an explicitly chosen editor. With a freshly attached list,
      // the generic first field would be the row number, not its value.
      if (!cell && lastField?.isConnected && lcd.contains(lastField) && !lastField.disabled) return null;
      input.focus();
      if (cell || !selection.edited) input.select();
      else input.setSelectionRange(input.value.length, input.value.length);
      return input;
    },
    back() {
      if (tab === "setup") {
        if (result || message) {
          discard();
          refresh();
        } else if (s.setupStage === "summary") change(() => { s.setupStage = "menu"; });
        else changeTab("lists");
        if (lcd) lcd.scrollTop = 0;
        return true;
      }
      if (result || message) {
        discard();
        refresh();
        return true;
      }
      return false;
    },
    capture() {
      return { fields: { ...s }, ...normalOrderTag(s.formula), numberLocales: savedLocales(), charts: charts.map((c) => ({ ...c })) };
    },
    restore(saved) {
      if (!saved?.fields) return;
      generation++;
      selection = null;
      for (const k of Object.keys(s)) {
        const v = k === "formula" ? savedWorksheetSource(saved.fields[k], saved) : saved.fields[k];
        if (typeof v === "string" && v.length <= 4096) s[k] = v;
      }
      for (const k of [
        "summaryX",
        "summaryFreq",
        "pairedX",
        "pairedY",
        "pairedFreq",
        "list",
        "x",
        "y",
        "sample",
        "sample2",
        "values",
        "residualList",
        "contributionList",
        "freq",
        "freq1",
        "freq2",
        "extraBar",
        "extraBar2",
        "row",
        "slot",
        "functionSlot",
      ]) {
        const limit = k === "row" ? 999 : k === "slot" ? 3 : k === "functionSlot" ? 6 : 26;
        const min = ["summaryFreq", "pairedFreq", "freq", "freq1", "freq2", "extraBar", "extraBar2"].includes(k) ? 0 : 1;
        const index = boundedDecimalInteger(s[k], min, limit);
        s[k] = index === null ? defaults[k] : String(index);
      }
      for (const key of numericFields)
        locales.set(key, normalizeLocale(saved.numberLocales?.[key]) ?? getCurrentLocale());
      refreshLocale();
      if (!["menu", "summary"].includes(s.setupStage)) s.setupStage = defaults.setupStage;
      if (!["summary", "paired"].includes(s.summaryKind)) s.summaryKind = defaults.summaryKind;
      if (!Object.hasOwn(statModels, s.model)) s.model = defaults.model;
      if (!["comma", "semicolon", "decimalComma"].includes(s.csvFormat)) s.csvFormat = defaults.csvFormat;
      if (!["file", "list"].includes(s.csvTarget)) s.csvTarget = defaults.csvTarget;
      if (!statTestIds.includes(s.test)) s.test = defaults.test;
      if (!statTestIds.slice(0, 6).includes(s.interval)) s.interval = defaults.interval;
      for (let i = 0; i < 3; i++) {
        const c = saved.charts?.[i];
        if (
          c &&
          ["off", "scatter", ...Object.keys(statKinds), ...Object.keys(statModels)].includes(c.kind) &&
          ["x", "y", "freq"].every(
            (k) =>
              Number.isInteger(Number(c[k])) && Number(c[k]) >= (k === "freq" ? 0 : 1) && Number(c[k]) <= 26,
          )
        )
          charts[i] = { kind: c.kind, x: c.x, y: c.y, freq: c.freq };
      }
    },
  };
}
