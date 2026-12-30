import { bindDecimalInput, el, downloadTextFile, updateDraftText, trackDraftComposition } from "../dom.js";
import { worksheetCsvText, worksheetReadCsv, worksheetRangePoints, worksheetPlot, worksheetBounds,
  worksheetAddress, worksheetAddressMessage, worksheetWalk, worksheetRewrite, worksheetSortedTags } from "./worksheet-graphs.js";
import { engineCall } from "../engine.js";
import { evaluateBaseEntry } from "./base-entry.js";
import { coefficientListParts, parseCoefficient, resolveCoefficient, translateCoefficient } from "./scientific-coefficients.js";
import { t, applyI18nToDom, normalizeAsciiDigits, localizeDigits, getCurrentLocale, normalizeLocale } from "../i18n.js";
import { parseLocalizedFiniteNumber, parseLocalizedNumber, splitLocalizedList, translateNumberDraft } from "../locale-number.js";

// Bind labels without replacing the controls. The form can be detached
// while another LCD tab is open, so refresh it on a language change too.
function translated(key) {
  return { text: t(key), dataset: { i18n: key } };
}
function captionProps(caption) {
  return typeof caption === "string" ? { text: caption } : caption;
}
function lcdField(parent, caption, value, options) {
  const control = options
    ? el("select")
    : el("input", {
        type: "text",
        attrs: { maxlength: 4096, dir: "ltr", autocomplete: "off", spellcheck: "false" },
      });
  if (options) for (const [id, text] of options) control.append(el("option", { value: id, ...captionProps(text) }));
  control.value = value;
  parent.append(el("label", { className: "lcd-field" }, [el("span", captionProps(caption)), control]));
  return control;
}

const sheetColorLabels = ["sci.colorNone", "sci.colorOne", "sci.colorTwo", "sci.colorThree"];

function lcdGrid(headers, rows, select) {
  const table = el("table", { className: "lcd-data", attrs: { dir: "ltr" } });
  const tr = el("tr");
  headers.forEach((text) => tr.append(el("th", { text })));
  table.append(el("thead", {}, [tr]));
  const body = el("tbody");
  for (const row of rows) {
    const record = el("tr");
    for (const [i, value] of row.entries()) {
      const cell = el(select && !i ? "th" : "td", { text: localizeDigits(String(value ?? "")) });
      if (select && !i) cell.setAttribute("scope", "row");
      if (select && i) select(cell, body.children.length, i - 1);
      record.append(cell);
    }
    body.append(record);
  }
  table.append(body);
  return table;
}
function recurrenceValue(row, key) {
  if (key === "n") return row.n;
  return key.startsWith("Σ") ? row.sums?.[key.slice(1)] : row.values?.[key];
}

export function createLcdApp(id, { angle, changeTab, record, publishVariable, storeList, listBook, openListEditor, setSheetAngle,
    bindings = () => ({}), changed = () => {} }) {
  let baseAnswer = null;
  const inputs = el("form", { className: "lcd-form" });
  const output = el("div", { className: "lcd-output", attrs: { "aria-live": "polite" } });
  const error = el("div", { className: "lcd-error", attrs: { role: "alert" } });
  const submit = el("button", { type: "submit", text: t("action.calculate") });
  const fields = new Map();
  const locales = new Map();
  const composing = new Map();
  const lists = new Set(["coefficients", "seeds", "seedsB", "seedsC"]);
  function seedParts(raw, locale) {
    const text = raw.replace(/[\n\r\t،]/g, ";");
    return /[÷/π√(]|pi|[*×]10\^/i.test(text) ? coefficientListParts(text, locale) : null;
  }
  function translatedSeeds(field, from, to) {
    if (from === to) return null;
    const parts = seedParts(field.value, from);
    if (!parts || parts.length > 2) return null;
    const moved = parts.map(part => translateCoefficient(part, from, to, field.maxLength) ??
      translateNumberDraft(part, from, to));
    const raw = moved.map(term => term.raw).join("; ");
    return raw.length <= field.maxLength && moved.every(term => term.locale === to)
      ? { raw, locale: to } : { raw: field.value, locale: from };
  }
  function refreshLocale() {
    const current = getCurrentLocale();
    for (const [key, previous] of locales) {
      if (composing.has(key)) continue;
      const field = fields.get(key);
      const ratio = id === "inequality" && gridNames.includes(key) ?
        translateCoefficient(field.value, previous, current, field.maxLength) : null;
      const seeds = id === "recursion" && lists.has(key) ? translatedSeeds(field, previous, current) : null;
      const next = seeds ?? ratio ?? translateNumberDraft(field.value, previous, current, lists.has(key), field.maxLength);
      updateDraftText(field, next.raw);
      locales.set(key, next.locale);
    }
    applyI18nToDom(inputs);
    if (id === "inequality" || id === "base") applyI18nToDom(output);
    submit.textContent = t("action.calculate");
    if (id === "sheet" && (sheetCells.length || tags.size || aim)) {
      applyI18nToDom(desk);
      drawSheet();
      syncCompanion();
    }
  }
  function resetLocales(saved) {
    composing.clear();
    const numbers = {
      sheet: ["seqStart", "seqStep", "seqEnd"],
      inequality: ["coefficients", "lo", "hi", ...gridNames],
      recursion: ["seeds", "seedsB", "seedsC", "initial", "start", "count", "step"],
    };
    for (const key of numbers[id] || []) {
      // Previously each comma in these particular lists separated two items.
      const previous = normalizeLocale(saved?.[key]) ?? (lists.has(key) ? "en" : getCurrentLocale());
      locales.set(key, previous);
    }
    refreshLocale();
  }
  let revision = 0,
    sheetCells = [],
    selected = "A1",
    generation = 0;
  const sampleSheet = [
    ["A1", "2"],
    ["B1", "6"],
    ["C1", "=A1*B1"],
    ["A2", "3"],
    ["B2", "5"],
    ["C2", "=A2*B2"],
    ["A3", "4"],
    ["B3", "3"],
    ["C3", "=A3*B3"],
  ];
  const sources = new Map(sampleSheet);
  let values = new Map(),
    sheetDraft = null, sequenceRows = [], grabbing = false;
  let companion=null,activePlot=null,lcdHost=null;
  let tags = new Map(), books = [], clip = null, stale = false;
  let activeBook = "";
  let refreshBookMenu;
  let staleBadge;
  function setSheetStale(next) {
    stale = next;
    if (staleBadge) staleBadge.hidden = !next;
  }
  const serializeCells = map => Array.from(map, ([address, source]) => ({address, source}));
  function sheetBindings() {
    const vars = Object.fromEntries(Object.entries(bindings()).filter(([name, val]) =>
      /^[A-Z]$/.test(name) && typeof val === "string" && !val.endsWith("i")));
    return Object.keys(vars).length ? { bindings: vars } : {};
  }
  // A new draft can coexist with a sort or transfer. A new committed edit
  // starts its own calculation, which always supersedes the earlier request.
  let pendingGrid = null;
  async function sortSheet(sort) {
    if (!keepDraft()) return;
    const data = capture(), summary = sheetSummary(selected);
    const ticket = ++generation;
    pendingGrid = ticket;
    let result;
    try {
      result = await engineCall("calc.sheet.recalculate", {
        version: 1, revision: revision + 1, angleUnit: angle(), cells: serializeCells(sources), ...sheetBindings(), sort,
      });
    } finally {
      if (pendingGrid === ticket) pendingGrid = null;
    }
    if (ticket !== generation) return;
    if (result.ok !== "true") throw Error(result.error?.message || t("sci.invalid"));
    // The reader could have marked a cell while waiting. Use the latest tags
    // for both the newly sorted sheet and its Undo and History snapshots.
    const nextTags = worksheetSortedTags(tags, sort.range, result.result.sortedFrom);
    const before = { cells: new Map(sources), tags, activeBook };
    const known = !sources.size || untouchedSample() || sheetText() === recorded;
    revision++;
    sources.clear();
    tags = nextTags;
    undo = null;
    setSheetStale(false);
    drawResult(result.result);
    if (!entering && !edited && value("address").toUpperCase() === selected) {
      fields.get("source").value = sources.get(selected) || "";
      updateSheetFeedback();
    }
    syncCompanion();
    if (changedCells(before.cells).length || [...tags].some(([key, tag]) => before.tags.get(key) !== tag)) {
      if (!known) record?.("sheet", { ...data, tags: Object.fromEntries(before.tags) }, summary);
      fresh = false;
      keepUndo(t(sort.ascending ? "lab.sortUp" : "lab.sortDown"), before, true);
    }
    changed();
  }
  function captureRange(cut) {
    const rect = worksheetBounds(value("range"));
    const cells = [];
    worksheetWalk(rect, address => cells.push({ address, source: sources.get(address), tag: tags.get(address) }));
    clip = { rect, cells, cut };
  }
  // Relative references move with the copy. A $ keeps its row or column.
  const movedSource = (source, dx, dy) => worksheetRewrite(source, (c, r, fixedC, fixedR) =>
    [c + (fixedC ? 0 : dx), r + (fixedR ? 0 : dy)]);
  function pastePlan() {
    if (!clip) throw Error(t("sci.invalid"));
    const origin = worksheetBounds(value("address"));
    const dx = origin.col - clip.rect.col, dy = origin.row - clip.rect.row;
    const next = new Map(sources), nextTags = new Map(tags);
    if (clip.cut) {
      for (const {address, source, tag} of clip.cells) {
        if (sources.get(address) !== source || tags.get(address) !== tag) throw Error(t("sci.invalid"));
        next.delete(address); nextTags.delete(address);
      }
    }
    for (const cell of clip.cells) {
      const {col, row} = worksheetBounds(cell.address);
      const address = worksheetAddress(col + dx, row + dy);
      if (cell.source === undefined) next.delete(address);
      else next.set(address, movedSource(cell.source, dx, dy));
      if (cell.tag === undefined) nextTags.delete(address);
      else nextTags.set(address, cell.tag);
    }
    return { next, nextTags };
  }
  function shiftSheet(axis, delta) {
    if (!keepDraft()) return;
    const pivot = worksheetBounds(value("address"))[axis];
    function move(c, r) {
      const coordinate = axis === "col" ? c : r;
      if (coordinate === pivot && delta < 0) return null;
      if (coordinate < pivot) return [c, r];
      return axis === "col" ? [c + delta, r] : [c, r + delta];
    }
    const next = new Map(), nextTags = new Map(), gone = [], broken = [];
    const count = text => text.split("#REF!").length;
    for (const address of new Set([...sources.keys(), ...tags.keys()])) {
      const {col, row} = worksheetBounds(address);
      const position = move(col, row), source = sources.get(address);
      if (!position) {
        gone.push({ address, source: source ?? "" });
        continue;
      }
      const destination = worksheetAddress(...position);
      if (tags.has(address)) nextTags.set(destination, tags.get(address));
      if (source === undefined) continue;
      const moved = worksheetRewrite(source, move);
      next.set(destination, moved);
      if (count(moved) > count(source)) broken.push({ address, source });
    }
    const rect = axis === "col" ? { col: pivot, row: 1, width: 1, height: 999 } : { col: 0, row: pivot, width: 26, height: 1 };
    const title = delta < 0 ? "sci.delete" : "lcd.insert";
    // Moved cells lose nothing. Deleted ones do, and so do formulas that read them.
    startSheet({ title, rect, next, nextTags, losing: untouchedSample() ? [] : [...gone, ...broken],
      whole: t(title) + " " + rectText(rect), always: true });
  }
  let sequenceRun = 0, fillDialog = null, fillRange = null;
  async function sequenceFill() {
    const rect = worksheetBounds(value("range"));
    const count = rect.width * rect.height;
    const ticket = ++sequenceRun;
    const waiting = () => ticket === sequenceRun && fillDialog.open;
    const decimal = name => {
      const parsed = parseLocalizedNumber(value(name), locales.get(name));
      if (!parsed.ok || parsed.empty) throw Error(t("error.invalidNumber"));
      return parsed.canonical;
    };
    const start = decimal("seqStart"), step = decimal("seqStep"), variable = value("seqVariable"), expression = value("seq");
    if (!/^[A-Za-z]$/.test(variable)) throw Error(t("sci.invalid"));
    async function evaluate(source) {
      const response = await engineCall("calc.scientific.eval",{expression:source,angleUnit:angle()});
      if (response.ok !== "true") throw Error(response.error?.message || t("sci.invalid"));
      return response.result.value;
    }
    const bound = i => i === 0 ? Promise.resolve(start) : evaluate("("+start+")+"+i+"*("+step+")");
    const end = await bound(count-1);
    if (value("seqEnd") && await evaluate("("+decimal("seqEnd")+")-("+end+")") !== "0") throw Error(t("sci.invalid"));
    const entries=[];
    for(let first=0;first<count;first+=999) {
      if(!waiting())return;
      const last=Math.min(first+998,count-1);
      const result=await engineCall("calc.worksheet",{action:"seq", variable, expression, start:await bound(first),
        end:last===count-1?end:await bound(last),step,angleUnit:angle()});
      if(result.ok!=="true" || result.result.values.length!==last-first+1)throw Error(result.error?.message||t("sci.invalid"));
      entries.push(...result.result.values);
    }
    if (!waiting()) return;
    fillDialog.close();
    const filled = new Map();
    worksheetWalk(rect, (address, c, r) => filled.set(address, String(entries[r*rect.width+c])));
    startButton("fill", worksheetAddress(rect.col, rect.row),
      worksheetAddress(rect.col + rect.width - 1, rect.row + rect.height - 1), filled);
  }
  function sendRange() {
    if (stale) throw Error(t("sci.stale"));
    const rect = worksheetBounds(value("range"));
    const first = number("list");
    if (first + rect.width - 1 > 26) throw Error(t("sci.invalid"));
    const columns = Object.fromEntries(Array.from({length:rect.width}, (_, i) => [first + i, []]));
    worksheetWalk(rect, (address, c) => {
      const val = values.get(address);
      if (typeof val !== "string" || !/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(val)) throw Error(t("sci.invalid"));
      columns[first+c].push(val);
    });
    listBook.beginWorksheet().apply(columns);
    openListEditor?.();
  }
  function syncCompanion() {
    if (!companion?.isConnected || lcdHost?.closest("#card-scientific")?.dataset.lcdApp!==id) return;
    if (id === "inequality" || id === "base") {
      const title = t(id === "inequality" ? "lcd.inequality" : "lcd.baseN");
      const result = output.hasChildNodes() ? output.cloneNode(true)
        : el("p", { className: "companion-note", text: t("platform.emptyResult") });
      // Only the original LCD announces a changed result.
      result.removeAttribute("aria-live");
      companion.replaceChildren(el("h2", { text: title }), result);
      return;
    }
    const title=t(id==="sheet"?"lcd.sheet":"lcd.recursion");
    const children=[el("h2",{text:title})];
    if (activePlot) children.push(worksheetPlot(activePlot.series,activePlot.title));
    if (id === "sheet") {
      const address = notedCell();
      const issue = explainCell(address);
      if (issue) children.push(el("p", { className: "sheet-context" }, [
        el("bdi", { text: address, attrs: { dir: "ltr" } }), " · ", issue.help,
      ]));
    }
    const data=output.querySelector("table")?.cloneNode(true);
    if(data){
      for(const cell of data.querySelectorAll("[data-address]")){
        const addr=cell.dataset.address;delete cell.dataset.address;
        cell.addEventListener("click",()=>openCell(addr));
      }
      children.push(data);
    }
    companion.replaceChildren(...children);
  }
  function plot(host,series,title){
    activePlot={series,title};host.replaceChildren(worksheetPlot(series,title));syncCompanion();
  }

  function add(key, label, value, options) {
    const control = lcdField(inputs, label, value, options);
    control.dataset.field = key;
    fields.set(key, control);
    return control;
  }
  function value(key) {
    return normalizeAsciiDigits(fields.get(key).value.trim());
  }
  function number(key) {
    const parsed = parseLocalizedFiniteNumber(fields.get(key).value, locales.get(key));
    if (!parsed.ok || parsed.empty) throw Error(t(parsed.messageKey || "error.invalidNumber"));
    return parsed.number;
  }
  function list(key) {
    const result = splitLocalizedList(value(key), locales.get(key));
    if (!result.ok) throw Error(t(result.messageKey || "error.invalidNumber"));
    return result.values;
  }
  function seedNodes(key) {
    const source = value(key), locale = locales.get(key);
    if (!source) return []; // An explicit sequence such as a(n) = n has order zero.
    const parts = seedParts(source, locale);
    const nodes = parts ? parts.map(part => parseCoefficient(part, locale)) :
      list(key).map(value => ({ kind: "number", value }));
    // Dropping a missing seed could turn a second-order rule into a first-order rule.
    if (!nodes.length || nodes.length > 2 ||
        /(?:^|[;؛；、،])\s*(?:[;؛；、،]|$)|[,，]\s*[,，]/.test(source))
      throw Error(t("error.invalidNumber"));
    return nodes;
  }
  // The first three choices keep coefficients indexed by exponent. A fresh
  // quadratic opens directly in its leading cell. The original list editor
  // remains available for pastes and for sessions saved before the grid.
  const gridNames = ["a4", "a3", "a2", "a1", "a0"];
  function gridKeys() {
    if (id !== "inequality") return [];
    const n = { grid2: 2, grid3: 3, grid4: 4 }[value("model")];
    return n ? gridNames.slice(4 - n) : [];
  }
  function coefficientAt(key) {
    return parseCoefficient(value(key), locales.get(key));
  }
  function selectCell(node, focus) {
    if (focus) focus(node);
    else node.focus({ preventScroll: true });
    node.setSelectionRange(0, node.value.length);
    node.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
  function gridPaste(keys) {
    if (!keys.length || keys.slice(1).some(k => value(k))) return false;
    const first = keys[0], raw = value(first), locale = locales.get(first);
    // Single decimal commas and valid thousands groups belong to one cell.
    if (!/[;؛；、,，]/.test(raw) || parseLocalizedNumber(raw, locale).ok) return false;
    const parts = coefficientListParts(raw, locale);
    if (!parts || parts.length !== keys.length) return false;
    // Validate the entire row before changing any of the user's input.
    for (const part of parts) parseCoefficient(part, locale);
    for (const [i, name] of keys.entries()) {
      fields.get(name).value = parts[i];
      locales.set(name, locale);
    }
    changed();
    return true;
  }
  function advanceCoefficient(input, key, focus) {
    const keys = gridKeys(), i = keys.indexOf(input?.dataset.field);
    if (i < 0 || !inputs.isConnected || document.activeElement === submit) return false;
    error.textContent = "";
    if (key === "exe") {
      try {
        if (!i && gridPaste(keys)) { calculate(); return true; }
        coefficientAt(keys[i]);
      } catch (e) {
        error.textContent = e.message;
        selectCell(input, focus);
        return true;
      }
      if (i === keys.length - 1) { calculate(); return true; }
    }
    const name = keys[i + (key === "up" ? -1 : 1)];
    if (!name) return false;
    selectCell(fields.get(name), focus);
    return true;
  }
  async function polynomialTerms(ticket) {
    const keys = gridKeys();
    if (!keys.length) {
      if (value("model") !== "polynomial") throw Error(t("sci.invalid"));
      const source = value("coefficients"), locale = locales.get("coefficients");
      if (!/[÷/π√(]|pi|[*×]10\^/i.test(source)) {
        const data = list("coefficients");
        if (data.length < 1 || data.length > 5 || /(?:^|[;؛；、])\s*(?:[;؛；、]|$)/.test(source))
          throw Error(t("error.invalidNumber"));
        return data;
      }
      const parts = coefficientListParts(source, locale);
      if (!parts) throw Error(t("error.invalidNumber"));
      const parsed = parts.map(part => parseCoefficient(part, locales.get("coefficients")));
      return Promise.all(parsed.map(resolveCoefficient));
    }
    gridPaste(keys);
    const out = [];
    for (const name of keys) {
      if (ticket !== generation) return [];
      try { out.push(await resolveCoefficient(coefficientAt(name))); }
      catch (e) {
        if (ticket === generation && inputs.isConnected) selectCell(fields.get(name));
        throw e;
      }
    }
    return out;
  }
  const sheetAddress = /^[A-Z][1-9]\d{0,2}$/;
  // Keep machine codes and raw cell values out of localized display strings.
  const issues = new Map();
  let returnAddress = "";
  let formulaNote, gridNote;
  function explainCell(address) {
    const issue = issues.get(address);
    if (stale || !issue) return null;
    const { error, cause } = issue;
    const code = cause?.code || error;
    const ref = sheetAddress.test(cause?.address) ? cause.address : "";
    const vars = { cell: ref };
    if (code === "circular_reference") return { label: t("lcd.sheetCycle"), help: t("lcd.sheetCycleHelp") };
    if (code === "invalid_formula") return { label: t("lcd.sheetSyntax"), help: t("lcd.sheetSyntaxHelp") };
    if (code === "divide_by_zero") return { label: "÷0", help: t("lcd.sheetZeroHelp") };
    if (code === "overflow") return { label: t("lcd.sheetLimit"), help: t("lcd.sheetHighHelp") };
    if (code === "underflow") return { label: t("lcd.sheetLimit"), help: t("lcd.sheetLowHelp") };
    if (ref && code === "dependency_error") return { label: ref, help: t("lcd.sheetRefHelp", vars), ref };
    if (ref && code === "text_operand") return { label: ref, help: t("lcd.sheetTextHelp", vars), ref };
    return { label: t("lcd.sheetValue"), help: t("lcd.sheetValueHelp") };
  }
  function sheetUnedited() {
    return value("address").toUpperCase() === selected &&
      value("source") === (sources.get(selected) || "");
  }
  function followReference(address, back) {
    if (!sheetUnedited() || stale || !sheetAddress.test(address)) return;
    const from = back ? "" : returnAddress || selected;
    sheetSelect(address);
    returnAddress = from;
    drawSheet();
    syncCompanion();
    changeTab(back ? "cells" : "formula");
    if (back) revealSelection();
    else fields.get("source").focus();
  }
  function showIssue(node, issue, editor, address = selected) {
    if (!node) return;
    const dirty = !sheetUnedited();
    const children = [];
    if (issue && !(editor && dirty)) {
      children.push(el("bdi", { text: address, attrs: { dir: "ltr" } }), " · ", issue.help);
    }
    const button = (address, back) => {
      const text = back ? t("lcd.sheetBack", { cell: address }) : t("lcd.sheetGo", { cell: address });
      const jump = el("button", { type: "button", text, dataset: { sheetJump: address } });
      jump.addEventListener("click", () => followReference(address, back));
      children.push(" ", jump);
    };
    if (!dirty && !stale) {
      if (editor && issue?.ref) button(issue.ref, false);
      if (returnAddress && returnAddress !== selected) button(returnAddress, true);
    }
    node.replaceChildren(...children);
    node.hidden = !children.length;
  }
  function updateSheetFeedback() {
    if (!formulaNote) return;
    const issue = explainCell(selected);
    showIssue(formulaNote, issue, true);
    showIssue(gridNote, explainCell(notedCell()), false, notedCell());
    const source = fields.get("source");
    if (issue && sheetUnedited()) {
      source.setAttribute("aria-invalid", "true");
      source.setAttribute("aria-describedby", formulaNote.id);
    } else {
      source.removeAttribute("aria-invalid");
      source.removeAttribute("aria-describedby");
    }
  }
  function revealSelection() {
    if (!output.isConnected) return;
    const pane = output.querySelector(".sheet-scroll");
    const cell = pane?.querySelector('[data-address="' + shownCell() + '"]');
    if (!cell) return;
    // Scroll only the grid. Keep the row and column headings in view and
    // leave the explanation and the surrounding page where they are.
    const frame = pane.getBoundingClientRect();
    const rect = cell.getBoundingClientRect();
    const top = frame.top + pane.querySelector("thead").getBoundingClientRect().height;
    const left = frame.left + cell.parentElement.cells[0].getBoundingClientRect().width;
    const bottom = frame.top + pane.clientHeight;
    const right = frame.left + pane.clientWidth;
    if (rect.top < top) pane.scrollTop += Math.floor(rect.top - top);
    else if (rect.bottom > bottom) pane.scrollTop += Math.ceil(rect.bottom - bottom);
    if (rect.left < left || rect.width > right - left) pane.scrollLeft += Math.floor(rect.left - left);
    else if (rect.right > right) pane.scrollLeft += Math.ceil(rect.right - right);
  }
  function sheetSelect(address) {
    if (!sheetAddress.test(address)) return;
    selected = address;
    returnAddress = lastEntry = "";
    entering = edited = plainStart = false;
    chosenField = null;
    desk.replaceChildren(entryError);
    if (fields.has("range")) fields.get("range").value = address;
    fields.get("address").value = address;
    fields.get("source").value = sources.get(address) || "";
    updateSheetFeedback();
    output
      .querySelectorAll("[data-address]")
      .forEach((cell) => cell.setAttribute("aria-selected", String(cell.dataset.address === address)));
  }
  function drawSheet() {
    // Keep the initial four-column grid compact. Address entry can commit a cell
    // anywhere in A1:Z999; keep that cell visible after recalculating.
    const colCount = Math.max(4, ...[shownCell(), ...values.keys()].map(a => a.charCodeAt(0) - 64));
    const cols = Array.from({ length: Math.min(colCount, 26) }, (_, i) => String.fromCharCode(65 + i));
    const firstRow = Math.floor((Number(shownCell().slice(1)) - 1) / 10) * 10 + 1;
    const rows = Array.from({ length: 10 }, (_, r) => [
      r + firstRow,
      ...cols.map((c) => values.get(c + (r + firstRow)) ?? ""),
    ]).filter(row => row[0] <= 999);
    const grid = lcdGrid(["", ...cols], rows, (cell, r, c) => {
      const addr = cols[c] + (r + firstRow);
      cell.dataset.address = addr;
      const issue = explainCell(addr);
      if (issue) {
        const { error, cause } = issues.get(addr);
        cell.dataset.sheetError = error;
        cell.dataset.sheetCause = cause?.code || error;
        cell.title = addr + " · " + issue.help;
        cell.setAttribute("aria-label", cell.title);
        cell.replaceChildren("! ", el("bdi", { text: issue.label, attrs: { dir: "auto" } }));
      }
      const tag = tags.get(addr);
      if (tag) {
        cell.dataset.statColor = String(tag);
        cell.classList.add("sheet-highlight-" + tag);
        // Keep the value or the explanation of an error in the accessible
        // name. A blank cell can have a highlight too.
        const contents = cell.title || [addr, cell.textContent].filter(Boolean).join(" · ");
        cell.title = contents + " · " + t(sheetColorLabels[tag]);
        cell.setAttribute("aria-label", cell.title);
      }
      cell.tabIndex = -1;
      cell.setAttribute("aria-selected", String(addr === selected));
      cell.addEventListener("click", (event) => {
        if(event.shiftKey && !aim) {
          fields.get("chartRange").value=selected+":"+addr;
          fields.get("range").value=selected+":"+addr;
          fillRange.value=selected+":"+addr;
          const rect = worksheetBounds(value("range"));
          output.querySelectorAll("[data-address]").forEach(item => {
            const {col,row} = worksheetBounds(item.dataset.address);
            item.setAttribute("aria-selected", String(col>=rect.col && col<rect.col+rect.width && row>=rect.row && row<rect.row+rect.height));
          });
          return;
        }
        if (grabbing) {
          const source = fields.get("source");
          source.setRangeText(addr, source.selectionStart, source.selectionEnd, "end");
          grabbing = false;
          changeTab("formula");
          source.focus();
          return;
        }
        openCell(addr);
      });
    });
    updateSheetFeedback();
    const scroll = el("div", { className: "sheet-scroll", attrs: { dir: "ltr" } }, grid);
    // Leave the entry line where it is, so that an answer to the last cell
    // doesn't take the focus or the caret from the next one.
    for (const node of [...output.children]) if (![desk, refusedNote, aimNote].includes(node)) node.remove();
    output.prepend(...(stale ? [el("strong", {text:t("sci.stale")})] : []), gridNote, scroll);
    showAim();
    revealSelection();
  }
  // Direct entry. Digits typed on the grid go into the formula field, which
  // stands below the grid until EXE stores them and moves down one cell.
  const desk = el("div", { className: "sheet-entry" });
  const entryError = el("div", { className: "lcd-error", attrs: { role: "alert" } });
  const refusedNote = el("div", { className: "lcd-error", attrs: { role: "alert" } });
  let entering = false, edited = false, chosenField = null, lastEntry = "";
  // Set on a new document only. An older or changed sheet belongs to the reader.
  let fresh = true, plainStart = false;
  let unanswered = [], accepted = null, entryReply = null;
  // The sheet to go back to if the engine refuses what comes next.
  const sheetState = () => ({ cells: [...sources], tags, fresh, activeBook, unit: angle(), undo: undo && { ...undo, cells: new Map(undo.cells) } });
  function untouchedSample() {
    return fresh && !tags.size && !books.length && sources.size === sampleSheet.length &&
      sampleSheet.every(([address, source]) => sources.get(address) === source);
  }
  // After an entry the cursor waits one cell below. Keep explaining the entry.
  function notedCell() {
    return !explainCell(selected) && explainCell(lastEntry) ? lastEntry : selected;
  }
  function openCell(address) {
    if (aim) return aimAt(address);
    if (entering && !storeEntry()) return;
    refusedNote.remove();
    sheetSelect(address);
    syncCompanion();
    changeTab("formula");
  }
  function placeSource() {
    const label = fields.get("source").parentElement;
    if (entering) desk.replaceChildren(label, entryError);
    else fields.get("address").parentElement.after(label);
  }
  // The field that takes the next key. On the grid that is none until a key types something.
  function activeField(typing) {
    const source = fields.get("source");
    if (typing && aim?.manageBook) endAim();
    if (!entering && output.isConnected) {
      // While a cell is being picked for a formula, that formula keeps the keys.
      if (!typing || grabbing) return null;
      endAim();
      sheetSelect(selected);
      source.value = "";
      entering = plainStart = true;
      placeSource();
      revealSelection();
    }
    if (entering && output.isConnected) return source;
    if (!inputs.isConnected) return null;
    if (chosenField?.isConnected) return chosenField;
    if (typing && (!edited || !source.value)) plainStart = source.selectionStart === 0 && source.selectionEnd === source.value.length;
    return source;
  }
  function cancelEntry() {
    if (!entering || !output.isConnected) return false;
    entryError.textContent = "";
    sheetSelect(selected);
    revealSelection();
    return true;
  }
  function enter() {
    if (aim) {
      confirmAim();
    } else if (output.isConnected && !entering) {
      changeTab("formula");
    } else if (edited || entering) {
      storeEntry(1);
    } else {
      const address = value("address").toUpperCase();
      if (address === selected || !sheetAddress.test(address)) return calculate();
      // A new address alone opens that cell. It never copies the old formula there.
      sheetSelect(address);
      drawSheet();
      syncCompanion();
      changeTab("cells");
    }
  }
  function showSheetError(message, control) {
    // Keep the live alert next to the relevant control and reveal it within
    // the LCD. Leave the document scroll position and the draft alone.
    const row = control.closest("details, .lcd-field") ?? control;
    if (row.parentElement === inputs) row.after(error);
    error.dir = "auto";
    error.textContent = message;
    const pane = error.closest(".lcd-content");
    if (!pane) return;
    const box = error.getBoundingClientRect(), frame = pane.getBoundingClientRect();
    if (box.bottom > frame.bottom) pane.scrollTop += Math.ceil(box.bottom - frame.bottom);
    else if (box.top < frame.top) pane.scrollTop += Math.floor(box.top - frame.top);
  }
  function storeEntry(down = 0) {
    if (entering && !value("source")) return cancelEntry();
    const address = value("address").toUpperCase();
    // The ×10ˣ key types a sign that only Calculate reads. Cells take the letter e.
    const source = value("source").replace(/ᴇ\(([+−-]?\d+)\)/g, "e$1").replace(/ᴇ/g, "e");
    // A plain first entry starts an empty sheet instead of joining the sample.
    // A formula that reads a cell uses the sample, so it keeps it.
    const replace = plainStart && untouchedSample() && !/^=.*[A-Z]\$?[1-9]/i.test(source);
    const badAddress = !sheetAddress.test(address);
    if (badAddress || new TextEncoder().encode(source).length > 1024 ||
        (source && !replace && !sources.has(address) && sources.size >= 2048)) {
      entryError.textContent = badAddress ? worksheetAddressMessage(address) : t("sci.invalid");
      showSheetError(entryError.textContent, fields.get(badAddress ? "address" : "source"));
      return false;
    }
    entryError.textContent = error.textContent = "";
    accepted ??= sheetState();
    unanswered.push({ address, source });
    keepTyped(address);
    if (replace) sources.clear();
    if (source) sources.set(address, source); else sources.delete(address);
    fresh = plainStart = false;
    // Move on before the engine answers. The next key already belongs to the next cell.
    const back = returnAddress;
    const { col, row } = worksheetBounds(address);
    sheetSelect(worksheetAddress(col, Math.max(1, Math.min(999, row + down))));
    lastEntry = address;
    if (back !== selected) returnAddress = back;
    placeSource();
    if (value("recalc") === "manual") {
      // Until the reader recalculates, show what was typed.
      // An answer that is still on its way no longer describes this sheet.
      generation++;
      if (replace) values.clear();
      if (source) values.set(address, source); else values.delete(address);
      unanswered = [];
      accepted = null;
      setSheetStale(true);
    }
    drawSheet();
    syncCompanion();
    changed();
    if (!output.isConnected) changeTab("cells");
    if (unanswered.length) recalculateEntries();
    return true;
  }
  function recalculateEntries() {
    entryReply = calculateEntries();
  }
  async function calculateEntries() {
    const ticket = ++generation;
    let result;
    try {
      result = await engineCall(...request(null, true));
    } catch (e) {
      result = { error: { message: e.message } };
    }
    if (ticket !== generation) return;
    const entries = unanswered, before = accepted;
    if (result.ok === "true") {
      setSheetStale(false);
      drawResult(result.result);
      syncCompanion();
      const { address } = entries.at(-1);
      const data = capture();
      Object.assign(data.fields, { address, source: sources.get(address) || "", range: address });
      record?.("sheet", data, sheetSummary(address), result.result);
      recorded = sheetText();
      return true;
    }
    // Refused. Take back only what the engine hasn't accepted, and show its text.
    unanswered = [];
    accepted = null;
    sources.clear();
    for (const [address, source] of before.cells) sources.set(address, source);
    tags = before.tags;
    undo = before.undo;
    fresh = before.fresh;
    if (activeBook !== before.activeBook) nameBook(before.activeBook);
    if (before.whole && angle() !== before.unit) setSheetAngle?.(before.unit);
    aim = null;
    const reason = result.error?.message || t("sci.invalid");
    if (entries.length === 1 && !before.whole && !entering && !edited) {
      sheetSelect(entries[0].address);
      fields.get("source").value = entries[0].source;
      edited = true;
      entering = output.isConnected;
      placeSource();
      entryError.textContent = error.textContent = reason;
    } else {
      // The reader is already typing elsewhere. Keep the text on the screen until they move.
      refusedNote.textContent = [before.whole, cellTexts(entries.slice(before.count ?? 0)), reason].filter(Boolean).join(" · ");
      desk.after(refusedNote);
      if (!output.isConnected) error.textContent = refusedNote.textContent;
    }
    drawSheet();
    syncCompanion();
    changed();
    if (before.waiting?.length) {
      unanswered = before.waiting;
      accepted = before.base;
      recalculateEntries();
    }
  }
  // Copy, paste and fill from TOOLS. The arrows or a tap choose the cells, EXE
  // goes on and BACK gives up. Filled cells are named and need one more EXE.
  let aim = null, recorded = "";
  const aimNote = el("div", { className: "sheet-context sheet-aim" });
  const shownCell = () => aim?.head ?? selected;
  const sheetText = () => JSON.stringify([...sources, ...tags]);
  function cellTexts(entries) {
    return entries.slice(0, 4).map(({ address, source }) => address + ": " + source).join(" · ") +
      (entries.length > 4 ? " · … (" + entries.length + ")" : "");
  }
  function aimRect() {
    if (aim.kind === "sheet") return aim.rect ?? worksheetBounds(selected);
    if (aim.kind !== "paste") return worksheetBounds(aim.from + ":" + aim.head);
    return { ...worksheetBounds(selected), width: clip.rect.width, height: clip.rect.height };
  }
  function rectText({ col, row, width, height }) {
    const first = worksheetAddress(col, row);
    if (width * height === 1) return first;
    return first + ":" + worksheetAddress(Math.min(25, col + width - 1), Math.min(999, row + height - 1));
  }
  function showAim() {
    if (aim?.kind === "paste" && !clip) aim = null;
    if (!aim) return aimNote.remove();
    const rect = aimRect();
    const names = (aim.names ?? []).flatMap((name, i) => [i ? " → " : "", el("bdi", {
      text: !aim.manageBook && [...name].length > 24 ? [...name].slice(0, 23).join("") + "…" : name, attrs: { dir: "auto" } })]);
    const source = aim.kind === "paste" ? rectText(clip.rect) + " → " : aim.kind === "fill" && !aim.filled ? selected + " → " : "";
    const button = (key, run) => {
      const node = el("button", { type: "button", text: t(key), attrs: { "data-i18n": key } });
      node.addEventListener("click", run);
      return node;
    };
    aimNote.replaceChildren(
      aim.title ? t(aim.title) : t(aim.lost && aim.kind !== "clear" ? "sci.confirmRange" : { copy: "sci.keyCopy", paste: "sci.keyPaste", fill: "lcd.fill", clear: "action.clear" }[aim.kind]), " ",
      el("bdi", aim.manageBook
        ? { className: "sheet-book-names", attrs: { dir: "ltr", tabindex: "0" } }
        : { attrs: { dir: "ltr" } }, names.length ? names : [source + rectText(rect)]),
      ...(aim.lost ? [el("div", { className: "sheet-lost", text: cellTexts(aim.lost), attrs: { dir: "ltr" } })] : []),
      el("div", aim.manageBook ? { className: "sheet-book-actions" } : {},
        [button("sci.keyConfirm", confirmAim), button("action.cancel", leaveAim)]),
      el("div", { text: aim.why || "", attrs: { role: "alert" } }),
    );
    desk.after(aimNote);
    for (const cell of output.querySelectorAll("[data-address]")) {
      const { col, row } = worksheetBounds(cell.dataset.address);
      cell.setAttribute("aria-selected", String(col >= rect.col && col < rect.col + rect.width &&
        row >= rect.row && row < rect.row + rect.height));
    }
  }
  function startAim(kind) {
    // Finish the number being typed, as a tap on another cell does.
    if ((entering || edited) && value("source") && !storeEntry()) return;
    refusedNote.remove();
    // Cells marked with SHIFT and a click, or typed as the cell range, count.
    let from = selected, head = selected;
    try {
      const { col, row, width, height } = worksheetBounds(value("range"));
      if (width * height > 1) {
        from = worksheetAddress(col, row);
        head = worksheetAddress(col + width - 1, row + height - 1);
      }
    } catch { /* The note shows the cells in use. */ }
    changeTab("cells");
    sheetSelect(selected);
    aim = kind === "paste" ? { kind } : { kind, from, head };
    drawSheet();
  }
  // Paste, Fill and the sequence on the Formula tab. An empty place needs no
  // question. Otherwise the grid asks as it does for TOOLS.
  function startButton(kind, from, head, filled) {
    const address = value("address").toUpperCase();
    if (!sheetAddress.test(address)) throw Error(worksheetAddressMessage(address));
    if (kind === "paste" && !clip) throw Error(t("sci.invalid"));
    const draft = edited && value("source");
    if (draft && kind === "fill" && !filled) {
      // Each relative coordinate moves monotonically across a rectangle.
      // Check both extremes before committing the formula on the entry line.
      const origin = worksheetBounds(address);
      for (const corner of [from, head]) {
        const { col, row } = worksheetBounds(corner);
        movedSource(draft, col - origin.col, row - origin.row);
      }
    }
    if (draft && !storeEntry()) return;
    if (address !== selected) sheetSelect(address);
    aim = { kind, from, head, filled, button: true };
    confirmAim();
  }
  // Workbooks, files and other actions that exchange the sheet itself.
  function startSheet(options) {
    aim?.cancel?.();
    aim = { kind: "sheet", button: true, ...options };
    confirmAim();
  }
  // A formula that was typed but not stored yet belongs to the sheet too.
  const keepDraft = () => !(entering || edited) || !value("source") || storeEntry();
  function nameBook(name) {
    activeBook = name;
    if (name) fields.get("bookName").value = name;
  }
  // What the next contents would take away from the sheet, or from a workbook
  // that is replaced: everything that no other saved workbook holds.
  function unsavedCells(next, nextTags, replaced) {
    const content = ({ cells, tags }) => JSON.stringify([[...cells].sort(), [...tags].sort()]);
    const read = book => ({ name: book.name, cells: new Map(book.cells.map(c => [c.address, c.source])), tags: new Map(Object.entries(book.tags)) });
    const old = replaced ? read(replaced) : { cells: sources, tags };
    const kept = books.filter(book => book !== replaced).map(read);
    if ((!replaced && untouchedSample()) || kept.some(book => content(book) === content(old))) return [];
    const saved = !replaced && kept.find(book => book.name === activeBook) || { cells: new Map(), tags: new Map() };
    return [...new Set([old.cells, saved.cells, old.tags, saved.tags].flatMap(map => [...map.keys()]))].filter(address =>
      [[old.cells, saved.cells, next], [old.tags, saved.tags, nextTags]].some(([map, base, later]) =>
        map.get(address) !== base.get(address) && map.get(address) !== later.get(address)))
      .map(address => ({ address, source: old.cells.get(address) ?? "" }));
  }
  function aimAt(address) {
    // A sequence was made for its own cells. Moving away gives it up.
    if (aim.filled || aim.kind === "sheet") return endAim();
    if (aim.kind === "paste") sheetSelect(address);
    else {
      // The engine takes 2,048 cells. Stop the range there.
      try { worksheetBounds(aim.from + ":" + address); } catch { return; }
      aim.head = address;
    }
    aim.lost = aim.why = null;
    if (output.querySelector('[data-address="' + address + '"]')) {
      showAim();
      revealSelection();
    } else drawSheet();
    syncCompanion();
  }
  function endAim() {
    if (!aim) return false;
    aim.cancel?.();
    aim = null;
    drawSheet();
    return true;
  }
  // BACK steps out of the question first, then out of the operation.
  function leaveAim() {
    if (!aim?.lost || aim.filled || aim.kind === "sheet") return endAim();
    aim.lost = null;
    showAim();
    return true;
  }
  const changedCells = next => [...new Set([...next.keys(), ...sources.keys()])]
    .filter(address => next.get(address) !== sources.get(address));
  function checkCells(next, nextTags) {
    if (next.size > 2048 || nextTags.size > 2048 ||
        changedCells(next).some(address => new TextEncoder().encode(next.get(address)).length > 1024)) throw Error(t("sci.invalid"));
  }
  // Like a typed entry, the cells change at once and their answers come later.
  function putCells(next, nextTags, whole) {
    const changes = changedCells(next);
    if (changes.length) {
      // If the engine refuses a whole sheet, entries made just before it stand.
      if (whole) {
        accepted = { ...sheetState(), whole, count: changes.length, waiting: unanswered, base: accepted };
        unanswered = [];
      } else accepted ??= sheetState();
      unanswered.push(...changes.map(address => ({ address, source: next.get(address) ?? "" })));
      sources.clear();
      for (const [address, source] of next) sources.set(address, source);
      fresh = false;
    }
    tags = nextTags;
  }
  function showCells() {
    drawSheet();
    syncCompanion();
    changed();
    if (unanswered.length) recalculateEntries();
  }
  // Undo for the last paste or fill, kept until the page closes. Each cell goes
  // back on its own, and only while it still holds what the paste or fill put there.
  let undo = null;
  // A whole sheet goes back only if nothing was typed since. Otherwise its
  // addresses no longer mean the same cells, and History is the way back.
  function keepUndo(range, before, whole) {
    const cells = new Map();
    for (const address of new Set([...before.cells.keys(), ...sources.keys(), ...before.tags.keys(), ...tags.keys()])) {
      const cell = { source: before.cells.get(address), tag: before.tags.get(address), nowSource: sources.get(address), nowTag: tags.get(address) };
      if (cell.source !== cell.nowSource || cell.tag !== cell.nowTag) cells.set(address, cell);
    }
    if (cells.size) undo = { range, cells, ...(whole ? { whole: before } : null) };
  }
  function keepTyped(address) {
    if (undo?.whole) undo = null;
    else undo?.cells.delete(address);
  }
  const undoCells = () => [...undo?.cells ?? []].filter(([address, cell]) =>
    cell.source !== cell.nowSource ? sources.get(address) === cell.nowSource : tags.get(address) === cell.nowTag);
  function canUndoBook(book) {
    if (!book || (book.now ? !books.includes(book.now) : books.length >= 32)) return false;
    // A later Save may already be using the old name.
    return !books.some(other => other !== book.now && other.name === book.before.name);
  }
  function undoLast() {
    const next = new Map(sources), nextTags = new Map(tags), cells = undoCells();
    const { whole, book } = undo;
    changeTab("cells");
    if (book) {
      if (!canUndoBook(book)) return;
      if (book.now) books[books.indexOf(book.now)] = book.before;
      else books.splice(book.index, 0, book.before);
      undo = null;
      if (!book.key) nameBook(book.open);
      else {
        // Only the saved copy changed. Keep any newer edits on the grid.
        const current = book.now?.name ?? "";
        if (book.open === book.before.name && activeBook === current) activeBook = book.before.name;
        const field = fields.get("bookName");
        if (field.value.trim() === current && book.nameChanged) field.value = book.before.name;
      }
      refreshBookMenu(book.before.name);
      changed();
      return;
    }
    try {
      for (const [address, { source, tag, nowTag }] of cells) {
        if (source === undefined) next.delete(address); else next.set(address, source);
        if (tags.get(address) !== nowTag) continue;
        if (tag === undefined) nextTags.delete(address); else nextTags.set(address, tag);
      }
      checkCells(next, nextTags);
      putCells(next, nextTags, whole && t("geo.undo"));
      undo = null;
      if (whole) nameBook(whole.activeBook);
      if (whole && whole.unit !== whole.newUnit && angle() === whole.newUnit) setSheetAngle?.(whole.unit);
      if (aim?.kind !== "paste") aim = null;
      else aim.lost = aim.why = null;
      if (!entering) sheetSelect(cells[0][0]);
      showCells();
    } catch (e) {
      refusedNote.textContent = e.message;
      desk.after(refusedNote);
    }
  }
  function confirmAim() {
    const now = aim, { kind, lost, button } = now;
    try {
      if (now.manageBook) {
        now.manageBook();
        aim = null;
        drawSheet();
        changed();
        return;
      }
      const rect = aimRect();
      if (kind === "copy") {
        fields.get("range").value = rectText(rect);
        captureRange(false);
        sheetSelect(worksheetAddress(rect.col, rect.row));
        aim = { kind: "paste" };
        drawSheet();
        return;
      }
      let plan;
      if (kind === "paste") plan = pastePlan();
      else if (kind === "sheet") plan = now;
      else if (kind === "clear") {
        // The contents only. Colors have their own button on the Formula tab.
        plan = { next: new Map(sources), nextTags: tags };
        worksheetWalk(rect, address => plan.next.delete(address));
      } else if (aim.filled) plan = { next: new Map([...sources, ...aim.filled]), nextTags: tags };
      else {
        const source = sources.get(selected), origin = worksheetBounds(selected);
        if (!source) throw Error(t("sci.invalid"));
        plan = { next: new Map(sources), nextTags: tags };
        worksheetWalk(rect, (address, c, r) => plan.next.set(address,
          movedSource(source, rect.col + c - origin.col, rect.row + r - origin.row)));
      }
      const { next, nextTags } = plan;
      const changes = changedCells(next);
      const leaving = new Set(kind === "paste" && clip.cut ? clip.cells.map(cell => cell.address) : []);
      // Nobody misses the sample while it is untouched.
      const covered = now.losing ?? (untouchedSample() ? [] : changes.filter(address => sources.has(address) && !leaving.has(address))
        .map(address => ({ address, source: sources.get(address) })));
      checkCells(next, nextTags);
      if (covered.length && !lost) {
        const asked = aim;
        asked.lost = covered;
        if (!output.isConnected) changeTab("cells");
        aim = asked;
        drawSheet();
        return;
      }
      // Put the sheet as it was in History first, unless its last step is there already.
      if ((covered.length || now.always && changes.length && !untouchedSample()) && !now.elsewhere && sheetText() !== recorded)
        record?.("sheet", capture(), sheetSummary(selected));
      const before = { cells: new Map(sources), tags, activeBook, unit: angle() };
      putCells(next, nextTags, now.whole);
      keepUndo(now.whole ?? rectText(rect), before, now.whole);
      if (button) sheetSelect(selected);
      if (button && kind === "fill" && !aim.filled) changeTab("cells");
      now.finish?.();
      before.newUnit = angle();
      if (kind !== "paste" || clip.cut || button) aim = null;
      else aim.lost = aim.why = null;
      if (kind === "paste") {
        // A single cell moves on, so that EXE again continues down the column.
        if (!button && !clip.cut && clip.cells.length === 1 && rect.row < 999) sheetSelect(worksheetAddress(rect.col, rect.row + 1));
        if (clip.cut) clip = null;
      }
      showCells();
    } catch (e) {
      if (!output.isConnected) {
        aim = null;
        throw e;
      }
      aim.why = e.message;
      showAim();
    }
  }
  function sheetTools() {
    return [
      { label: t("sci.keyCopy"), run: () => startAim("copy") },
      { label: t("lcd.fill"), run: () => startAim("fill") },
      ...(clip ? [{ label: t("sci.keyPaste"), run: () => startAim("paste") }] : []),
      ...(undoCells().length || canUndoBook(undo?.book)
        ? [{ label: t("geo.undo") + " " + (undo.book?.key ? t(undo.book.key) : undo.range), run: undoLast }] : []),
      { label: t("action.clear"), run: () => startAim("clear") },
    ];
  }
  function sheetSummary(address) {
    const issue = explainCell(address);
    const resultText = localizeDigits(String(values.get(address) ?? ""));
    const first = issue ? address + " · " + issue.help
      : resultText ? address + " = " + resultText : address;
    // Read the cells one by one. The grid may be off the screen by now.
    const grid = [...output.querySelector("table").rows].map(row => [...row.cells].map(cell => cell.textContent).join("\t"));
    return [first, ...grid].join("\n").slice(0, 512);
  }
  function drawResult(data) {
    if (id === "sheet") {
      // Every accepted sheet already holds the entries stored so far.
      unanswered = [];
      accepted = null;
      const standing = undoCells();
      sheetCells = data.cells;
      issues.clear();
      for (const cell of sheetCells) {
        if (cell.error) issues.set(cell.address, { error: cell.error.code || cell.error, cause: cell.cause });
        if (!cell.source) sources.delete(cell.address);
        else sources.set(cell.address, cell.source);
      }
      // The engine may tidy a formula. That is still the pasted formula.
      for (const [address, cell] of standing) if (cell.source !== cell.nowSource) cell.nowSource = sources.get(address);
      values = new Map(sheetCells.map((c) => [c.address, c.value]));
      drawSheet();
    } else if (id === "recursion") {
      sequenceRows = data.rows;
      const names=Object.keys(sequenceRows[0]?.values||{});
      const matrix=sequenceRows.map(r=>[r.n,...names.map(n=>r.values[n]),...names.map(n=>r.sums?.[n])]);
      publishVariable?.("RResult",matrix);
      output.replaceChildren(lcdGrid(["n",...names.map(n=>n+"ₙ"),...names.map(n=>"Σ"+n+"ₖ")],matrix));
    } else if (id === "inequality") {
      const intervals = data.intervals.map(
        (i) => (i.loClosed ? "[" : "(") + (i.lo ?? "−∞") + ", " + (i.hi ?? "+∞") + (i.hiClosed ? "]" : ")"),
      );
      for (const p of data.points || []) intervals.push("{" + p + "}");
      // A sampled empty set is not a proof of no solutions. Keep the
      // warning ahead of long interval lists, including in History.
      const sampling = data.coverage?.startsWith("sampledSignChangesInWindow");
      const partial = data.incomplete === true;
      const rounding = data.uncertainEdges?.length > 0;
      const range = el("div", { className: "inequality-intervals", text: intervals.join(" ∪ ") || "∅",
        attrs: { dir: "ltr" } });
      output.replaceChildren();
      const note = key => output.append(el("div", {
        ...translated(key), className: key === "lcd.searchWindow" ? "interval-note" : "interval-note area-warning",
        attrs: { dir: "auto" },
      }));
      if (partial) note("lcd.searchPartial");
      if (rounding) note("lcd.searchRounding");
      if (sampling && !partial) note("lcd.searchWindow");
      output.append(range);
    } else if (id === "base") {
      const r = data.readouts;
      output.replaceChildren(
        lcdGrid(
          ["", ""],
          [
            ["DEC", r.decSigned],
            ["HEX", r.hexRaw],
            ["BIN", r.bin],
            ["OCT", r.oct],
            ...(r.decSigned !== r.decUnsigned ? [[t("prog.unsignedPrefix"), r.decUnsigned]] : []),
          ],
        ),
      );
    }
  }
  function request(fill, readSheet = false) {
    if (id === "sheet") {
      const address = value("address").toUpperCase();
      sheetDraft = readSheet || fill ? null : { address, sourceOrNull: value("source") || null };
      if (sheetDraft && !sheetAddress.test(address)) throw Error(worksheetAddressMessage(address));
      return [
        "calc.sheet.recalculate",
        {
          version: 1,
          revision: ++revision,
          angleUnit: angle(),
          ...sheetBindings(),
          cells: [...sources].map(([address, source]) => ({ address, source })),
          edits: sheetDraft ? [sheetDraft] : [],
          ...(fill ? { fill } : {}),
        },
      ];
    }
    if (id === "recursion") {
      const rules = ["", "B", "C"].filter(k => !k || value("rhs" + k)).map(k => {
        const seeds = seedNodes("seeds" + k);
        return { id: k.toLowerCase() || "a", order: seeds.length, rhs: value("rhs" + k), seeds };
      });
      return [
        "calc.recurrence.table",
        {
          rules,
          initialIndex: number("initial"),
          start: number("start"),
          count: number("count"),
          step: number("step"),
          withCumulative: true,
          angleUnit: angle(),
        },
      ];
    }
    if (id === "inequality") {
      const bounded = value("model") === "expression";
      const args = bounded
        ? { expression: value("expression"), xMin: number("lo"), xMax: number("hi"), angleUnit: angle() }
        : {};
      return ["calc.inequality.solve", { ...args, relation: value("relation") }];
    }
    return ["prog.eval", {
      a: value("a"), b: value("b"), op: value("op"), width: value("width"), radix: value("radix"),
    }];
  }
  async function calculate(save = true, show = save, fill = null, readSheet = false) {
    const ticket = ++generation;
    try {
      const [op, req] = request(fill, readSheet);
      if (id === "recursion") {
        for (const rule of req.rules) {
          rule.seeds = await Promise.all(rule.seeds.map(resolveCoefficient));
          if (ticket !== generation) return false;
        }
      }
      if (id === "inequality" && value("model") !== "expression") {
        req.coefficients = await polynomialTerms(ticket);
        if (ticket !== generation) return false;
      }
      if (id === "sheet" && value("recalc") === "manual" && save && sheetDraft) {
        const {address, sourceOrNull} = sheetDraft;
        if ((sourceOrNull?.length ?? 0) > 1024 ||
          (sourceOrNull && !sources.has(address) && sources.size >= 2048)) throw Error(t("sci.invalid"));
        if (sourceOrNull) sources.set(address, sourceOrNull); else sources.delete(address);
        selected = address;
        setSheetStale(true);
        drawSheet();
        syncCompanion();
        changed();
        if (show) changeTab("cells");
        return true;
      }
      const result = id === "base"
        ? await evaluateBaseEntry(req, () => ticket === generation)
        : await engineCall(op, req);
      if (ticket !== generation) return;
      if (result.ok !== "true") throw Error(result.error?.message || t("sci.invalid"));
      error.textContent = "";
      if (id === "base" && save) baseAnswer = result.result.readouts;
      if (id === "sheet") setSheetStale(false);
      if (id === "sheet" && sheetDraft) {
        if (sheetDraft.sourceOrNull === null) sources.delete(sheetDraft.address);
        selected = sheetDraft.address;
      }
      drawResult(result.result);
      syncCompanion();
      if (show) changeTab(id === "sheet" ? "cells" : id === "recursion" ? "table" : "result");
      if (save) {
        // Keep transient navigation buttons out of the saved calculation.
        // Lead with the selected result, even when the table exceeds 512 characters.
        const summary = id === "sheet" ? sheetSummary(selected) : output.innerText.slice(0, 512);
        record?.(id, capture(), summary, result.result);
        if (id === "sheet") recorded = sheetText();
      }
    } catch (e) {
      if (ticket === generation) {
        if (id === "sheet" && sheetDraft && !sheetAddress.test(sheetDraft.address))
          showSheetError(e.message, fields.get("address"));
        else error.textContent = e.message;
        if (unanswered.length) recalculateEntries();
      }
      return false;
    }
    return true;
  }
  function capture() {
    const data = { fields: Object.fromEntries([...fields].map(([k, f]) => [k, f.value])) };
    if (locales.size) data.numberLocales = Object.fromEntries(locales);
    if (id === "sheet") Object.assign(data, {cells: serializeCells(sources), tags: Object.fromEntries(tags), books, activeBook, stale},
      untouchedSample() ? { sample: true } : null);
    return data;
  }
  if (id === "sheet") {
    add("address", translated("lcd.cell"), selected);
    output.classList.add("sheet-output");
    output.append(desk);
    const formula = add("source", translated("lcd.formula"), sources.get(selected));
    formula.addEventListener("input", () => {
      edited = true;
      entryError.textContent = "";
      // AC or DEL on the last character gives up the entry. It never empties the cell.
      if (entering && !formula.value) cancelEntry();
    });
    inputs.addEventListener("focusin", (event) => {
      if (event.target.matches("input, textarea")) chosenField = event.target;
    });
    formulaNote = el("div", { className: "sheet-context", id: "sheetFormulaNote", attrs: { role: "status", dir: "auto", hidden: "" } });
    gridNote = el("div", { className: "sheet-context", attrs: { dir: "auto", hidden: "" } });
    inputs.append(formulaNote);
    formula.addEventListener("input", updateSheetFeedback);
    fields.get("address").addEventListener("input", () => {
      entryError.textContent = "";
      updateSheetFeedback();
    });
    function sheetButton(parent, caption, run) {
      const button = Array.isArray(caption)
        ? el("button", { type: "button" }, [el("span", caption[0]), " · ", el("span", caption[1])])
        : el("button", { type: "button", ...caption });
      parent.append(button);
      button.addEventListener("click",async()=>{
        try {error.textContent="";await run();}
        catch(e){showSheetError(e.message, button);if(unanswered.length)recalculateEntries();}
      });
      return button;
    }
    add("range", translated("sci.range"), selected);
    const recalc = add("recalc", translated("sci.recalculate"), "auto", [["auto",translated("sci.automatic")],["manual",translated("sci.manual")]]);
    staleBadge = el("output",{...translated("sci.stale")});
    staleBadge.hidden = true;
    inputs.append(staleBadge);
    sheetButton(inputs,translated("sci.recalculate"),()=>calculate(false,true,null,true));
    recalc.addEventListener("change",async()=>{
      if (recalc.value === "auto" && stale && await calculate(false,false,null,true)) staleBadge.hidden = true;
    });
    const editGroup = el("details",{},[el("summary",{...translated("sci.range")})]);inputs.append(editGroup);
    sheetButton(editGroup,translated("action.copy"),()=>captureRange(false));
    sheetButton(editGroup,translated("sci.cut"),()=>captureRange(true));
    sheetButton(editGroup,translated("sci.keyPaste"),()=>startButton("paste"));
    const color = lcdField(editGroup,translated("lab.color"),"0",sheetColorLabels.map((key, i) => [i, translated(key)]));
    sheetButton(editGroup,translated("lab.color"),()=>{
      const next = new Map(tags);
      worksheetWalk(worksheetBounds(value("range")), address => {
        if (color.value === "0") next.delete(address);else next.set(address,Number(color.value));
      });
      if (next.size>2048) throw Error(t("sci.invalid"));
      if (undo?.whole) undo=null;
      tags = next;
      drawSheet();
      syncCompanion();
      changed();
    });
    for (const [axis,caption] of [["row",translated("lab.row")],["col",translated("sci.column")]]) {
      sheetButton(editGroup,[translated("lcd.insert"), caption],()=>shiftSheet(axis,1));
      sheetButton(editGroup,[translated("sci.delete"), caption],()=>shiftSheet(axis,-1));
    }
    const sortColumn = lcdField(editGroup,translated("sci.column"),"A");
    for (const ascending of [true,false]) sheetButton(editGroup,translated(ascending?"lab.sortUp":"lab.sortDown"),()=>sortSheet(
      {range:value("range"),column:sortColumn.value.trim().toUpperCase(),ascending}));
    fillDialog=el("dialog",{className:"lcd-output",attrs:{"aria-label":t("sci.sequenceFill"),"data-i18n-aria-label":"sci.sequenceFill"}});
    const dialogError=el("output",{attrs:{role:"alert"}});
    editGroup.append(fillDialog);
    fields.set("seq",lcdField(fillDialog,"f(x)","x"));
    fields.set("seqVariable",lcdField(fillDialog,translated("db.variable"),"x"));
    fields.set("seqStart",lcdField(fillDialog,"x₀","1"));
    fields.set("seqStep",lcdField(fillDialog,"Δx","1"));
    fields.set("seqEnd",lcdField(fillDialog,"xₙ",""));
    fillDialog.append(dialogError);
    sheetButton(fillDialog,translated("lcd.fill"),async()=>{
      try {await sequenceFill();}
      catch(e){if(!fillDialog.open)throw e;dialogError.textContent=e.message;}
    });
    sheetButton(fillDialog,translated("action.cancel"),()=>fillDialog.close());
    sheetButton(editGroup,translated("sci.sequenceFill"),()=>{dialogError.textContent="";fillDialog.showModal();});
    const listChoices=Array.from({length:26},(_,i)=>[String(i+1),String(i+1)]);
    fields.set("list",lcdField(editGroup,translated("geo.startList"),"1",listChoices));
    sheetButton(editGroup,translated("geo.exportLists"),sendRange);
    const library = el("details", { attrs: { dir: "auto" } }, [el("summary", translated("sci.workbook"))]);
    inputs.append(library);
    fields.set("bookName",lcdField(library,translated("geo.name"),""));
    fields.get("bookName").dir = "auto";
    const saved = lcdField(library,translated("sci.workbook"),"",[]);
    const actions = el("div", { className: "sheet-book-actions" });
    library.append(actions);
    function bookMenu(preferred = activeBook || saved.value) {
      saved.replaceChildren(...books.map(book => el("option", { value: book.name, text: book.name, attrs: { dir: "auto" } })));
      if (books.some(book => book.name === preferred)) saved.value = preferred;
      rename.disabled = remove.disabled = !books.length;
    }
    async function manageBook(deleting) {
      const before = books.find(book => book.name === saved.value);
      const name = fields.get("bookName").value.trim();
      const key = deleting ? "sci.deleteWorkbook" : "sci.renameWorkbook";
      function validate() {
        if (!before || !books.includes(before)) throw Error(t("sci.invalid"));
        if (!deleting && (!name || name.length > 64 || books.some(book => book.name === name)))
          throw Error(t("sci.workbookNameHint"));
        if (pendingGrid === generation) throw Error(t("sci.sheetUpdating"));
      }
      validate();
      if (unanswered.length) {
        const reply = entryReply;
        if (!await reply || reply !== entryReply || !inputs.isConnected || saved.value !== before.name ||
            fields.get("bookName").value.trim() !== name) return;
        validate();
      }
      // Always confirm the full names, even for empty or identical books.
      // The live sheet and its entry line are independent of the saved copy.
      changeTab("cells");
      aim = {
        kind: "sheet", title: deleting ? "sci.deleteWorkbookPrompt" : "sci.renameWorkbookPrompt",
        names: deleting ? [before.name] : [before.name, name],
        manageBook() {
          validate();
          const index = books.indexOf(before);
          const now = deleting ? null : { ...before, name };
          const nameChanged = !deleting || name === before.name;
          undo = { cells: new Map(), book: { key, before, now, index, open: activeBook, nameChanged } };
          if (deleting) books.splice(index, 1);
          else books[index] = now;
          fresh = false;
          if (activeBook === before.name) activeBook = now?.name ?? "";
          if (nameChanged) fields.get("bookName").value = now?.name ?? "";
          bookMenu(now?.name ?? activeBook);
        },
      };
      drawSheet();
    }
    async function saveBook(replace) {
      const name = fields.get("bookName").value.trim();
      if (!name || name.length>64) throw Error(t("sci.invalid"));
      const target = () => {
        const index = books.findIndex(b => b.name === name);
        if ((index >= 0) !== replace || (index < 0 && books.length >= 32)) throw Error(t("sci.invalid"));
        return index;
      };
      const index = target(), earlier = books[index];
      // Include the entry on the formula line. Wait for its committed value
      // (10+10 becomes 20), and never save an edit that the engine rejected.
      if (!keepDraft()) return;
      if (unanswered.length) {
        const reply = entryReply;
        if (!await reply || reply !== entryReply) return;
        if (target() !== index || books[index] !== earlier) throw Error(t("sci.invalid"));
      }
      const book={name,cells:serializeCells(sources),tags:Object.fromEntries(tags)};
      const finish=()=>{
        if(index>=0) books[index]=book;else books.push(book);
        activeBook=name;
        bookMenu();saved.value=name;changed();error.textContent=t("pct.saved");
      };
      // Saving the open workbook again is the usual step. Another one's contents would be lost.
      const losing=replace && name!==activeBook ? unsavedCells(sources,tags,earlier) : [];
      if(!losing.length)return finish();
      startSheet({elsewhere:true,title:"sci.replaceWorkbook",names:[name],next:new Map(sources),nextTags:tags,
        losing,finish(){
          undo={range:t("sci.replaceWorkbook"),cells:new Map(),book:{before:earlier,now:book,open:activeBook}};
          finish();
        }});
    }
    const sheetName=()=>activeBook||t("lcd.sheet");
    function openSheet(whole,name,next,nextTags,finish) {
      startSheet({whole,names:[sheetName(),name],next,nextTags,losing:unsavedCells(next,nextTags),finish});
    }
    // A pending sort or table transfer owns the next grid. Do not save its
    // predecessor or let a second action supersede a committed entry.
    function workbookButton(key, run) {
      return sheetButton(actions, translated(key), () => {
        if (pendingGrid === generation) {
          showSheetError(t("sci.sheetUpdating"), actions);
          return;
        }
        return run();
      });
    }
    workbookButton("db.save",()=>saveBook(false));
    workbookButton("sci.newWorkbook",()=>{
      const name = fields.get("bookName").value.trim();
      if (!name || name.length>64 || books.length>=32 || books.some(book=>book.name===name)) throw Error(t("sci.invalid"));
      if (!keepDraft()) return;
      openSheet(t("sci.newWorkbook"),name,new Map(),new Map(),()=>{
        books.push({name,cells:[],tags:{}});
        nameBook(name);
        bookMenu();saved.value=name;changed();
      });
    });
    workbookButton("sci.replaceWorkbook",()=>saveBook(true));
    workbookButton("sci.open",()=>{
      const book=books.find(b=>b.name===saved.value);
      if(!book)throw Error(t("sci.invalid"));
      if (!keepDraft()) return;
      openSheet(t("sci.open"),book.name,new Map(book.cells.map(c=>[c.address,c.source])),new Map(Object.entries(book.tags)),()=>nameBook(book.name));
    });
    const rename = workbookButton("sci.renameWorkbook", () => manageBook(false));
    const remove = workbookButton("sci.deleteWorkbook", () => manageBook(true));
    refreshBookMenu = bookMenu;
    bookMenu();
    library.addEventListener("toggle",()=>{if(library.open)bookMenu();});
    const grab = el("button",{type:"button",...translated("bundle.grab")});
    grab.addEventListener("click",()=>{grabbing=true;changeTab("cells");});
    inputs.append(grab);
    let reading=0;
    const csvFile=el("input",{type:"file",attrs:{accept:".csv,text/csv","aria-label":t("bundle.importCsv"),"data-i18n-aria-label":"bundle.importCsv"}});
    csvFile.addEventListener("change",async()=>{
      const file=csvFile.files[0]; if(!file)return;
      const token=++reading;
      try{
        error.textContent="";
        if(file.size>1024*1024)throw Error(t("sci.invalid"));
        const text=await file.text();
        if(token!==reading)return;
        // Nothing in it, or not a text file. That is no sheet to put in place of this one.
        if(!text.trim() || text.includes("\0"))throw Error(t("sci.invalid"));
        if(!keepDraft())return;
        const csv=worksheetReadCsv(text, angle());
        openSheet(t("bundle.importCsv"),file.name,new Map(csv.cells.map(c=>[c.address,c.source])),new Map(),()=>{
          setSheetAngle?.(csv.angleUnit);
          // The imported cells are not the workbook that was open.
          activeBook="";
          sheetSelect("A1");
          changeTab("cells");
        });
      }catch(e){if(token===reading)error.textContent=e.message;}finally{csvFile.value="";}
    });
    const csvExport=el("button",{type:"button",...translated("action.exportCsv")});
    const csvMode=add("csvMode",translated("lab.csvFormat"),"value",[["value",translated("lab.value")],["formula",translated("lcd.formula")]]);
    csvExport.addEventListener("click",()=>{
      if(stale && csvMode.value==="value"){error.textContent=t("sci.stale");return;}
      const cells=csvMode.value==="formula"?serializeCells(sources):sheetCells;
      downloadTextFile("worksheet.csv",worksheetCsvText(cells,{mode:csvMode.value,angleUnit:angle()}),"text/csv;charset=utf-8");
    });
    inputs.append(el("label",{className:"lcd-field"},[el("span",{...translated("bundle.importCsv")}),csvFile]),csvExport);
    add("chartRange",translated("bundle.chartRange"),"A1:B3");
    const fillGroup = el("details", {}, [el("summary", { ...translated("lcd.fill") })]);
    inputs.append(fillGroup);
    fillRange = lcdField(fillGroup, "A1:D10", "C1:C10");
    sheetButton(fillGroup, translated("lcd.fill"), () => {
      const { col, row, width, height } = worksheetBounds(fillRange.value);
      startButton("fill", worksheetAddress(col, row), worksheetAddress(col + width - 1, row + height - 1));
    });
    fields.get("address").addEventListener("change", () => {
      const address = value("address").toUpperCase();
      // Correcting an invalid address back to the current cell is not a
      // request to discard the formula that is still being edited.
      if (address !== selected || !edited) sheetSelect(address);
      syncCompanion();
    });
  } else if (id === "recursion") {
    add("rhs", "aₙ₊ₛ =", "a(n+1)+a(n)");
    add("seeds", translated("lcd.seeds"), "0,1");
    add("rhsB", "bₙ₊ₛ =", "");
    add("seedsB", "b₀, b₁", "1");
    add("rhsC", "cₙ₊ₛ =", "");
    add("seedsC", "c₀, c₁", "1");
    add("initial", "n₀", "0");
    add("start", "n", "0");
    add("count", "N", "6");
    add("step", "Δn", "1");
    const series = ["n","a","b","c","Σa","Σb","Σc"].map(k=>[k,k]);
    add("nSequence","y(n)","a",series.slice(1));
    add("plotX","x","a",series);
    add("plotY","y","b",series);
    add("exportColumn",translated("sci.column"),"a",series);
    add("list",translated("lab.lists"),"1",Array.from({length:26},(_,i)=>[i+1,String(i+1)]));
    const save = el("button",{type:"button",...translated("bundle.exportList")});
    save.addEventListener("click",async()=>{
      try {
        if(!await calculate(false,false))return;
        const column=sequenceRows.map(row=>recurrenceValue(row,value("exportColumn")));
        if (!storeList(Number(value("list")),column)) throw Error(t("sci.invalid"));
        error.textContent=t("pct.saved");
      } catch(e) {error.textContent=e.message;}
    });
    inputs.append(save);
  } else if (id === "inequality") {
    const model = add("model", translated("sci.operation"), "grid2", [
      ["grid2", "a₂x² + a₁x + a₀"],
      ["grid3", "a₃x³ + … + a₀"],
      ["grid4", "a₄x⁴ + … + a₀"],
      ["polynomial", "p(x)  ·  aₙ; …; a₀"],
      ["expression", "f(x), x ∈ [a, b]"],
    ]);
    const relation = add("relation", "p(x) ⋚ 0", "le", [
      ["lt", "<"], ["le", "≤"], ["gt", ">"], ["ge", "≥"],
    ]);
    const labels = ["a₄ · x⁴", "a₃ · x³", "a₂ · x²", "a₁ · x", "a₀"];
    gridNames.forEach((key, i) => add(key, labels[i], ""));
    add("coefficients", translated("lcd.coefficients"), "").placeholder = "1; 2; −3/4";
    add("expression", "f(x)", "sin(x)");
    add("lo", "a", "-4");
    add("hi", "b", "4");
    const update = () => {
      const keys = gridKeys();
      const bounded = model.value === "expression";
      relation.parentElement.firstChild.textContent = bounded ? "f(x) ⋚ 0" : "p(x) ⋚ 0";
      for (const k of [...gridNames, "expression", "lo", "hi", "coefficients"]) {
        const field = fields.get(k);
        const show = k === "coefficients" ? model.value === "polynomial" :
          gridNames.includes(k) ? keys.includes(k) : bounded;
        field.parentElement.hidden = field.disabled = !show;
      }
      error.textContent = "";
      generation++;
    };
    model.addEventListener("change", update);
    update();
  } else {
    const operand = add("a", "A", "");
    operand.placeholder = "1 + 2";
    operand.autocapitalize = "characters";
    add(
      "radix",
      translated("lcd.base"),
      "dec",
      ["dec", "hex", "bin", "oct"].map((k) => [k, k.toUpperCase()]),
    );
    add("width", translated("lcd.wordBits"), "dword", [
      ["byte", "8"],
      ["word", "16"],
      ["dword", "32"],
      ["qword", "64"],
    ]);
    add(
      "op",
      translated("sci.operation"),
      "convert",
      ["convert", "add", "sub", "mul", "div", "mod", "and", "or", "xor", "xnor", "not", "lsh", "rsh"].map((k) => [
        k,
        k === "convert" ? translated("lcd.convert") :
          ({ add: "+", sub: "−", mul: "×", div: "÷" })[k] ?? k.toUpperCase(),
      ]),
    );
    add("b", "B", "");
  }
  resetLocales();
  for (const key of locales.keys()) {
    const field = fields.get(key);
    bindDecimalInput(field, true, { locale: () => locales.get(key), list: lists.has(key) });
    trackDraftComposition(field, composing, () => key, refreshLocale);
    field.addEventListener("input", () => {
      if (!composing.has(key)) locales.set(key, getCurrentLocale());
    });
  }
  inputs.append(submit, error);
  inputs.addEventListener("submit", (e) => {
    e.preventDefault();
    if (id === "sheet") enter(); else calculate();
  });
  inputs.addEventListener("input", () => {
    // A stored entry still needs its answer. Typing the next one doesn't cancel it.
    if (!unanswered.length && pendingGrid !== generation) generation++;
    if ((id === "inequality" || id === "base") && output.hasChildNodes()) {
      output.replaceChildren();
      syncCompanion();
    }
    error.textContent = "";
  });
  if (id === "sheet") calculate(false, false, null, true);
  return {
    refreshLocale,
    unmount() {
      if (id === "base") { generation++; baseAnswer = null; }
      if (id === "recursion") generation++;
    },
    baseCatalog() {
      const hex = value("radix") === "hex";
      // B and D are both valid hex digits. Keep the prefix unambiguous
      // even for a following word made entirely of zeros and ones.
      return [
        ["lcd.hexDigits", [..."ABCDEF"].map(v => [v, v])],
        ["lcd.basePrefix", [..."dhbo"].map(v => [v, hex && /[bd]/.test(v) ? "0" + v + ":" : v])],
        ["lcd.logicOps", [
          ["Neg()", "Neg(□)"], ["Not()", "Not(□)"],
          ...["and", "or", "xor", "xnor"].map(v => [v, " " + v + " "]),
        ]],
      ];
    },
    baseValue() {
      if (!baseAnswer) return "0";
      return baseAnswer[{ dec: "decSigned", hex: "hexRaw", bin: "binRaw", oct: "octRaw" }[value("radix")]];
    },
    startBase(cycle = false) {
      if (id !== "base") return;
      generation++;
      const radix = fields.get("radix");
      if (cycle) radix.selectedIndex = (radix.selectedIndex + 1) % radix.options.length;
      fields.get("a").value = fields.get("b").value = "";
      fields.get("op").value = "convert";
      output.replaceChildren();
      error.textContent = "";
      changeTab("parameters");
      changed();
    },
    documentName: () => id==="sheet" ? activeBook : "",
    renderCompanion(host) {companion=host;syncCompanion();},
    render(host, tab) {
      lcdHost=host;activePlot=null;
      if (id === "sheet" && tab === "chart") {
        try {plot(host,[worksheetRangePoints(sheetCells,value("chartRange"))],value("chartRange"));}
        catch(e){host.replaceChildren(el("output",{text:e.message}));}
        return;
      }
      if (id === "recursion" && ["graph","phase","web"].includes(tab)) {
        const container=el("div",{className:"lcd-output"});host.replaceChildren(container);
        const draw = async()=>{
          if (!await calculate(false,false)) throw Error(error.textContent);
          if (!container.isConnected) return;
          if (tab!=="web") {
            const x=tab==="graph"?"n":value("plotX"), y=tab==="graph"?value("nSequence"):value("plotY");
            const points=sequenceRows.map(r=>[recurrenceValue(r,x),recurrenceValue(r,y)].map(v=>v==null?NaN:Number(v)));
            if (!points.every(p=>p.every(Number.isFinite))) throw Error(t("bundle.twoRules"));
            plot(container,[points],x+", "+y);return;
          }
          if (seedNodes("seeds").length!==1 || number("step")!==1) throw Error(t("bundle.webRule"));
          const sequence=sequenceRows.map(r=>Number(r.values.a));
          if (sequence.length<2 || !sequence.every(Number.isFinite)) throw Error(t("sci.invalid"));
          const staircase=[[sequence[0],0]];
          for(let i=1;i<sequence.length;i++)staircase.push([sequence[i-1],sequence[i]],[sequence[i],sequence[i]]);
          const lo=Math.min(...sequence),hi=Math.max(...sequence),pad=Math.max((hi-lo)/12,0.05);
          const expression=value("rhs").replace(/\ba\s*\(\s*n\s*\)/gi,"(x)");
          const curve=await engineCall("graph.sample",{functions:[{id:"a",expression}],angleUnit:angle(),xMin:lo-pad,xMax:hi+pad,yMin:lo-pad,yMax:hi+pad,pixelWidth:256});
          if(!container.isConnected)return;
          if(curve.ok!=="true" || curve.result.curves[0].error)throw Error(t("bundle.webRule"));
          const paths=curve.result.curves[0].segments;
          const view=el("div"),controls=el("div",{className:"lcd-field"});
          container.replaceChildren(controls,view);
          let position=1, timer=null;
          const paint=()=>plot(view,[[[lo-pad,lo-pad],[hi+pad,hi+pad]],staircase.slice(0,position),...paths],"aₙ, aₙ₊₁");
          function stop(){clearInterval(timer);timer=null;}
          function step(){
            if(!view.isConnected || position===staircase.length){stop();return;}
            position=Math.min(position+2,staircase.length);paint();
          }
          for(const [label,run] of [[t("graph.tableStep"),step],[t("geo.play"),()=>{if(timer===null){step();timer=setInterval(step,500);}else stop();}],
            [t("g3.reset"),()=>{stop();position=1;paint();}]]) {
            const b=el("button",{type:"button",text:label});b.addEventListener("click",run);controls.append(b);
          }
          paint();
        };
        draw().catch(e=>{container.textContent=e.message;});
        return;
      }
      if (id === "sheet") {
        // Leaving the grid ends a copy, paste or fill. Nothing has changed yet.
        if (tab !== "cells" || !output.isConnected) endAim();
        // Unfinished text follows the reader between the grid and the editor.
        const source = fields.get("source");
        if (tab !== "cells") grabbing = false;
        entering = tab === "cells" && !grabbing && Boolean(source.value) && (entering || edited);
        placeSource();
      }
      host.replaceChildren(["result", "table", "cells"].includes(tab) ? output : inputs);
      if (id === "sheet") {
        const source = fields.get("source");
        // Select an unchanged cell's text, so the first key replaces it.
        if (tab === "formula" && !edited && document.activeElement !== source) source.setSelectionRange(0, source.value.length);
        updateSheetFeedback();
        if (tab === "cells") {
          // A typed address can be on a different ten-row page of the grid.
          if (!output.querySelector('[data-address="' + shownCell() + '"]')) drawSheet();
          else revealSelection();
        }
      }
    },
    calculate,
    ...(id === "inequality" ? { advanceCoefficient } : {}),
    ...(id === "sheet" ? { activeField, enter, back: () => leaveAim() || cancelEntry(), tools: sheetTools } : {}),
    async storeTable(address, rows) {
      if (id !== "sheet" || !sheetAddress.test(address) || !rows.length || !rows[0].length) return false;
      const column = address.charCodeAt(0), row = Number(address.slice(1));
      if (column + rows[0].length > 91 || row + rows.length > 1000) return false;
      const incoming = new Map(), encoder = new TextEncoder();
      for (const [r, cells] of rows.entries()) {
        if (cells.length !== rows[0].length || !cells.every(v =>
          Number.isFinite(v) || (typeof v === "string" && encoder.encode(v).length <= 1023))) return false;
        cells.forEach((v, c) => {
          const numeric = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(String(v));
          incoming.set(String.fromCharCode(column + c) + (row + r), numeric ? String(v) : "'" + v);
        });
      }
      // keepDraft can add, replace or remove cells outside the incoming rectangle.
      // Both the capacity check and the table must use the same updated sheet as Undo.
      if (!keepDraft()) return false;
      const next = new Map([...sources, ...incoming]);
      if (next.size > 2048) return false;
      // The other app has already asked. Keep a way back.
      const data = capture(), summary = sheetSummary(selected);
      const ticket = ++generation;
      pendingGrid = ticket;
      let result;
      try {
        result = await engineCall("calc.sheet.recalculate", {
          version: 1, revision: revision + 1, angleUnit: angle(), ...sheetBindings(), cells: serializeCells(next),
        });
      } finally {
        if (pendingGrid === ticket) pendingGrid = null;
        // A failed transfer must not strand an earlier edit whose answer it superseded.
        if (ticket === generation && result?.ok !== "true" && unanswered.length) recalculateEntries();
      }
      if (ticket !== generation || result.ok !== "true") return false;
      // A transfer replaces cell contents only. Undo and History must keep
      // every color selected while the engine was processing the table.
      const before = { cells: new Map(sources), tags };
      const lost = !untouchedSample() && sheetText() !== recorded && changedCells(next).some(key => sources.has(key));
      revision++;
      if (lost) record?.("sheet", { ...data, tags: Object.fromEntries(tags) }, summary);
      undo = null;
      fresh = false;
      // The grid takes keys while the table is on its way. Leave the next draft alone.
      const editing = entering || edited;
      if (!editing) selected = address;
      setSheetStale(false);
      drawResult(result.result);
      keepUndo(address + ":" + String.fromCharCode(column + rows[0].length - 1) + (row + rows.length - 1), before);
      if (!editing) sheetSelect(address);
      syncCompanion();
      return true;
    },
    async storeCell(address,valueToStore) {
      if(id!=="sheet" || !sheetAddress.test(address)) return false;
      if (!keepDraft()) return false;
      sheetSelect(address);
      const text = String(valueToStore);
      if (sources.has(address) && sources.get(address) !== text && !untouchedSample()) {
        // The other app waits for the answer. A cancel leaves its message empty.
        return new Promise((stored, cancelled) => startSheet({ kind: "fill", from: address, head: address, filled: new Map([[address, text]]),
          finish: () => stored(true), cancel: () => cancelled(Error("")) }));
      }
      keepTyped(address);
      fields.get("source").value=text;
      return calculate(false,false);
    },
    move(key) {
      if (id !== "sheet" || !output.isConnected) return false;
      if (aim?.manageBook) return endAim();
      if (entering) {
        if (key === "up" || key === "down") storeEntry(key === "up" ? -1 : 1);
        else if (key === "left" || key === "right") {
          const source = fields.get("source");
          const at = Math.max(0, Math.min(source.value.length, key === "left" ? source.selectionStart - 1 : source.selectionEnd + 1));
          source.setSelectionRange(at, at + (source.value[at] === "□" ? 1 : 0));
        }
        return true;
      }
      refusedNote.remove();
      const from = shownCell();
      const c = Math.max(0, Math.min(25, from.charCodeAt(0) - 65 + ({ left: -1, right: 1 }[key] || 0)));
      const r = Math.max(1, Math.min(999, Number(from.slice(1)) + ({ up: -1, down: 1 }[key] || 0)));
      if (aim) {
        aimAt(worksheetAddress(c, r));
        return true;
      }
      sheetSelect(String.fromCharCode(65 + c) + r);
      if (!output.querySelector('[aria-selected="true"]')) drawSheet();
      syncCompanion();
      revealSelection();
      return true;
    },
    capture,
    restore(data, commit = true) {
      // An earlier sheet from History takes the place of this one.
      const historySheet = id === "sheet" && Array.isArray(data.cells) && data.workbench === "sheet";
      const recalled = historySheet && !untouchedSample();
      const before = recalled && { cells: new Map(sources), tags, activeBook };
      const known = recalled && !entering && !edited && sheetText() === recorded;
      const current = recalled && [capture(), sheetSummary(selected)];
      if (id === "sheet" && Array.isArray(data.cells)) {
        returnAddress = lastEntry = "";
        entering = edited = false;
        aim = undo = null;
        fresh = data.sample === true;
        unanswered = [];
        accepted = null;
        issues.clear();
        sources.clear();
        for (const cell of data.cells)
          if (cell && typeof cell.address === "string" && typeof cell.source === "string")
            sources.set(cell.address, cell.source);
        tags = new Map(Object.entries(data.tags || {}));
        // History restores the grid without reviving a deleted book or its
        // former name. Loading the full project restores the saved library.
        if (!historySheet) books = structuredClone(data.books || []);
        activeBook = books.some(book=>book.name===data.activeBook) ? data.activeBook : "";
        // A workbook that was saved again since is not the one this sheet came from.
        const saved = historySheet && books.find(book => book.name === activeBook);
        if (saved && JSON.stringify(saved) !== JSON.stringify(data.books?.find(book => book.name === activeBook))) activeBook = "";
        refreshBookMenu(activeBook);
      }
      for (const [key, v] of Object.entries(data.fields || {}))
        if (fields.has(key) && typeof v === "string") fields.get(key).value = v;
      if (historySheet && !activeBook && data.activeBook && fields.get("bookName").value.trim() === data.activeBook)
        fields.get("bookName").value = "";
      resetLocales(data.numberLocales);
      if (id === "inequality") fields.get("model").dispatchEvent(new Event("change"));
      if (id === "sheet" && sheetAddress.test(value("address").toUpperCase())) {
        selected = value("address").toUpperCase();
        edited = value("source") !== (sources.get(selected) || "");
      }
      if (recalled) {
        keepUndo(t("label.history"), before, true);
        if (undo && !known && before.cells.size) record?.("sheet", ...current);
        recorded = sheetText();
      }
      if (id === "sheet" && data.stale === true && value("recalc") === "manual") {
        generation++;
        setSheetStale(true);
        values=new Map(sources);sheetCells=[];drawSheet();
        return Promise.resolve();
      }
      return id === "sheet"
        ? calculate(false, false, null, true)
        : commit
          ? calculate(false)
          : Promise.resolve();
    },
  };
}
