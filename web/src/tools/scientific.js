import { originalGraphAnswers } from "./graph-answers.js";
import { plotDefaults } from "./plot-preferences.js";
import { engineCall, fullHistoryResult, historyPreview, historySnapshot } from "../engine.js";
import { calculationNotice, normalTailLimit, savedWarnings, scaledResultNote, scientificErrorMessage } from "./scientific-errors.js";
import { el, byId, focusableWithin, copyToClipboard, bindDecimalInput, decimalKeyText, isNumpadDecimal } from "../dom.js";
import { buildIcon } from "../icons.js";
import { DISTRIBUTION_NAMES, isDistributionValue, distributionResults, distributionInput, referencedResults } from "./distribution-data.js";
import { t, localizeDigits } from "../i18n.js";
import { boundedDecimalInteger, normalizeExpressionNumbers } from "../locale-number.js";
import { mountInstrumentHardware, instrumentGlyph } from "./instrument-hardware.js";
import { createInstrumentGraph } from "./instrument-graph.js";
import { createMathEditor, mathDocument, fractionTemplate } from "./math-document.js";
import { instrumentSettingItems, createSettingPanel, applyInstrumentDisplay } from "./instrument-settings.js";
import { openInstrumentSession, validNumberedSeries } from "./instrument-session.js";
import { createDatabaseApp } from "./database.js";
import { createFinancialApp } from "./financial.js";
import { createProbSimApp } from "./prob-sim.js";
import { createGraph3dApp } from "./graph3d.js";
import { distributionMenu, distributionOutside, distributionReplay, saveDistributionHistory } from "./distribution-functions.js";
import { createGeometryApp } from "./geometry.js";
import { createStatLab } from "./stat-lab.js";
import { ALPHA_REGISTERS, drawGuide, drawSignature, normalOrderTag, normalSignature, savedWorksheetSource, worksheetDecimalInput } from "./worksheet.js";
import { fractionTerms, sexagesimalInput, worksheetCommand, worksheetStore, worksheetOverrides, worksheetReplay, worksheetListItems, worksheetHistoryRow, worksheetPreview, worksheetRelation } from "./worksheet.js";
import { worksheetArrayAnswer, worksheetArrayReplay } from "./worksheet-arrays.js";
import { answerExact, decimalNames, exactAnswers, exactClaims } from "./exact-answers.js";
import { COMPLEX_CONVERSIONS, answerForm, hasComplexInput, isComplexAnswer, polarText, polarViews, rectangularText, takeConversion, usedBindings } from "./complex-answer.js";
import { displayRounding, roundingFor, roundLastAnswer, savedRounding, tidyRounding } from "./display-rounding.js";
import { createStatLists } from "./stat-lists.js";
import { createLcdApp } from "./lcd-apps.js";
import { mountScienceForm } from "./scientific-panels.js";
import { functionOptions, graphInputs, graphSourceLabel, hasFunctionVariable, recallPoints, savedFunctionGraph } from "./function-recall.js";
import { createLcdWorksheet, exactOperand, operandInsertion } from "./lcd-worksheet.js";
import { renderWorksheet } from "./worksheet-view.js";
import { mixedTemplate, textbookResult, textbookDecimal, textbookMixed } from "./textbook.js";
import {
  catalogConversionExample, isCatalogConversion, catalogConversionInput, catalogUnitMenu,
} from "./catalog-units.js";
import {
  SCIENTIFIC_CATALOG, CATALOG_SYMBOLS, INTEGER_OPERATORS, LIST_REDUCTIONS, LIST_REGISTERS, rememberCatalogInput, orderedCatalogHistory,
} from "./catalog-history.js";
import { catalogOperatorInput, catalogOperatorLabel, isCatalogOperator } from "./catalog-operators.js";
import {
  reduceCatalogExpression,
  substituteScientificBindings,
} from "./scientific-catalog.js";

import { quartileCaption, savedQuartileMethod } from "./quartile-method.js";
import { LCD_APPS, LCD_NAMES, LCD_TABS, LCD_TAB_NAMES, LCD_OPTION_KEYS } from "./instrument-directory.js";

const LCD_ALPHA_KEYS = [
  "var-x",
  "fraction",
  "radical",
  "power",
  "square",
  "exp",
  "comma",
  "sin",
  "cos",
  "tan",
  "open",
  "close",
  "7",
  "8",
  "9",
  "4",
  "5",
  "6",
  "times",
  "divide",
  "1",
  "2",
  "3",
  "plus",
  "minus",
  "0",
];
const LCD_PRIMARY = {
  "var-x": "x",
  fraction: fractionTemplate,
  radical: "sqrt(□)",
  power: "^(□)",
  square: "^2",
  exp: "exp(□)",
  comma: ",",
  sin: "sin(□)",
  cos: "cos(□)",
  tan: "tan(□)",
  open: "(",
  close: ")",
  times: "*",
  divide: "/",
  plus: "+",
  minus: "-",
  exp10: "E",
  decimal: ".",
};
const LCD_SECOND = {
  fraction: mixedTemplate,
  radical: "(□)^(1/(□))",
  power: "log(□,□)",
  square: "log(□)",
  exp: "ln(□)",
  comma: ":",
  sin: "asin(□)",
  cos: "acos(□)",
  tan: "atan(□)",
  open: "=",
  7: "π",
  8: "∠",
  9: "i",
  4: "[",
  5: "]",
  1: "r",
  2: "θ",
  minus: "-",
  plus: "□+□/60+□/3600",
};
const LCD_GRAPH_APPS = new Set(["graph", "dynamic", "conic", "projected"]);
function lcdButton(text, run, attrs = {}) {
  const btn = el("button", { type: "button", text, attrs });
  btn.addEventListener("click", run);
  return btn;
}

export function initScientificTool({
  getMemoryBank,
  getHistory = () => [],
  recordHistory,
  isToolActive,
  openTool,
  onLaunchFromCompanion,
  onSubmodeChanged,
  onPersistStateChange,
  getStartScreen = () => "calculate",
  saveStartScreen = async () => false,
  getPostResultMode = () => "answer",
  surface = "main",
}) {
  const card = byId("card-scientific");
  const hw = mountInstrumentHardware(card, dispatch, eraseTarget);
  const { lcd, viewport, status, softbar } = hw;
  let lastDeckInputWasTouch = false;
  function isTouchHandheld() {
    return (
      lastDeckInputWasTouch ||
      (typeof window !== "undefined" &&
        typeof window.matchMedia === "function" &&
        window.matchMedia("(pointer: coarse)").matches)
    );
  }
  function focusWithoutSoftKeyboard(node) {
    if (!node || !node.isConnected) return;
    const isSoftKeyboardInput =
      (node.tagName === "INPUT" || node.tagName === "TEXTAREA") &&
      node.inputMode !== "none" &&
      !node.readOnly &&
      !node.disabled;
    if (isSoftKeyboardInput && isTouchHandheld()) return;
    node.focus({ preventScroll: true });
  }
  function blurSoftKeyboardIfNeeded() {
    if (!isTouchHandheld()) return;
    const active = document.activeElement;
    if (
      active &&
      (active.tagName === "INPUT" || active.tagName === "TEXTAREA") &&
      active.inputMode !== "none" &&
      typeof active.blur === "function"
    ) {
      active.blur();
    }
  }
  const sheet = byId("sciWorksheet");
  const expression = byId("sciExprInput"),
    display = byId("sciDisplay"),
    error = byId("sciError");
  error.setAttribute("dir", "auto");
  expression.setAttribute("aria-errormessage", "sciError");
  bindDecimalInput(expression, false);
  const natural = el("div", { id: "sciNatural", attrs: { role: "group", dir: "ltr" } });
  const mathEditor = createMathEditor(expression, natural, { captureResult, restoreResult });
  const exactDisplay = el("div", { id: "sciExactDisplay", attrs: { role: "math", dir: "ltr" } });
  const latestAns = el("div", { id: "sciLatestAns", attrs: { dir: "ltr", role: "status", hidden: "" } });
  sheet.prepend(el("div", { className: "lcd-expression" }, [natural]));
  const graphSource = el("div", { id: "sciGraphSource", attrs: { dir: "auto", role: "status", hidden: "" } });
  const drawHint = el("div", { id: "sciDrawHint", attrs: { dir: "ltr", hidden: "" } });
  expression.after(drawHint);
  const moreDigits = el("button", { id: "sciMoreDigits", attrs: { type: "button", hidden: "", dir: "auto" } });
  moreDigits.addEventListener("click", () => {
    expandedDigits = displayedRow === expandedDigits ? null : displayedRow;
    paintValue();
    focusWithoutSoftKeyboard(expression);
  });
  const entryNotice = el("div", { id: "sciEntryNotice", attrs: { role: "alert", dir: "auto", hidden: "" } });
  sheet.append(exactDisplay, moreDigits, graphSource, latestAns, entryNotice);
  const content = el("div", { className: "lcd-content" });
  // Keypad navigation must focus the real field so a second arrow moves on.
  // Suppress the mobile keyboard only while the deck owns that field. A
  // direct tap, external key or blur restores its original native behavior.
  const deckModes = new WeakMap();
  function restoreFieldMode({ target }) {
    if (!deckModes.has(target)) return;
    const mode = deckModes.get(target);
    deckModes.delete(target);
    if (mode === null) target.removeAttribute("inputmode");
    else target.setAttribute("inputmode", mode);
  }
  for (const type of ["pointerdown", "keydown", "focusout"])
    content.addEventListener(type, restoreFieldMode, true);
  function focusDeckField(node) {
    if (!node?.isConnected || node.disabled) return;
    const text = node.matches("input, textarea") && !node.readOnly;
    if (text && isTouchHandheld() && node.inputMode !== "none") {
      deckModes.set(node, node.getAttribute("inputmode"));
      node.inputMode = "none";
    }
    node.focus({ preventScroll:true });
    if (text && node.selectionStart !== null) node.setSelectionRange(0, node.value.length);
    const bounds = content.getBoundingClientRect(), box = node.getBoundingClientRect();
    if (box.top < bounds.top) content.scrollTop -= Math.ceil(bounds.top - box.top);
    else if (box.bottom > bounds.bottom) content.scrollTop += Math.ceil(box.bottom - bounds.bottom);
  }
  viewport.replaceChildren(content);
  const graph = createInstrumentGraph({
    t,
    recordHistory,
    publishVariable,
    invalidateTable: () => {
      if (!Object.hasOwn(variableData, "FResult")) return;
      delete variableData.FResult;
      session.schedule();
    },
    onTraceChange: () => session.schedule(),
    isToolActive,
    confirmWindow: () => confirmGraphWindow,
    tableWithGraph: () => tableWithGraph,
    plotStyle: () => plotStyle,
    onEditFunction: (target, field, fromCompanion) => {
      if (app !== target || tab !== "functions" || lcdScreenStack.length) setApp(target, "functions");
      const input = content.querySelector('[data-graph-field="' + field + '"]');
      if (fromCompanion) onLaunchFromCompanion?.(input);
      return input;
    },
    capsule: result => makeCapsule({ unit: angleUnit, seed, bindings: Object.fromEntries(symbols), ...result }),
    readList: (id) => listBook.read(listBook.active(), id).values,
    storeList,
    surface,
    settings: () => settings(),
    defaultAngle: () => graphAngle,
    onChange: (tab) => {
      if (tab && LCD_GRAPH_APPS.has(app)) changeTab(tab);
    },
  });
  const aux = new Map(),
    forms = new Map(),
    formHosts = new Map(),
    results = new Map(),
    symbols = new Map(),
    proofs = exactAnswers(),
    polarForms = polarViews();
  const session = openInstrumentSession(surface);
  let started = isToolActive();
  const deferredForms = new Map(Object.entries(session.initial?.forms || {}));
  const lcdScreenStack = [],
    lastTabs = new Map();
  let app = "calculate",
    tab = "worksheet",
    modifier = "",
    angleUnit = "deg",
    graphAngle = "rad",
    numberFormat = "NORM",
    displayPolicy = { fixDigits: 6, sciDigits: 10, norm: 1 },
    complexMode = "real",
    resultFormat = "exact",
    fractionResult = "improper",
    rootPi = true,
    engineeringSymbols = false,
    quartiles = "standard",
    showOptionNumbers = true,
    holdDelete = true,
    confirmGraphWindow = true,
    tableWithGraph = false;
  let ans = "0",
    ansIsLast = true,
    canonical = "0",
    exact = null,
    approximateDisplay = false,
    evaluated = false,
    resultGraph = null,
    resultInputs = null,
    resultCaret = null,
    awaitingResult = null,
    exprRevision = 0,
    pending = Promise.resolve();
  let graphReturn = null,
    overlay = null,
    lastField = null,
    opener = null,
    selectedHistory = 0,
    companionTab = "calculate",
    independent = false,
    pinnedTab = null,
    clipboard = "",
    clipAnchor = null,
    overwrite = false,
    snapshot = null,
    catalogHistory = [],
    graphFullscreen = false,
    wrapNext = false,
    editingRow = null,
    formatKey = session.initial?.options.formatKey ?? "toggle",
    exponentKey = session.initial?.options.exponentKey ?? "engineering",
    seed = session.initial?.seed ?? 1,
    series = session.initial?.series ?? null,
    worksheetText = session.initial?.calculator.special ?? "";
  let worksheetRows = [];
  let writesAfter = [], manualRevision = 0;
  function editIndex() {
    return editingRow === null ? -1 : editingRow - worksheetStart;
  }
  function noteManualWrite(names) {
    graph.setVariables(symbols);
    proofs.drop(names);
    manualRevision++;
    const last = writesAfter.length - 1;
    if (last >= 0 && writesAfter[last] !== null)
      writesAfter[last] = [...new Set(writesAfter[last] + names)].sort().join("");
  }
  function noteRegisterWrite(kind, name) {
    manualRevision++;
    const last = worksheetRows.at(-1);
    if (last) last.manualArrays = [...new Set([...(last.manualArrays ?? []), kind + "." + name])];
  }
  function markListWrites(row, ids) {
    if (row?.manualLists && ids.length) row.manualLists = [...new Set([...row.manualLists, ...ids])];
  }
  function liveRegisters() {
    return forms.get("matrix")?.registerBank() ?? deferredForms.get("matrix")?.bank ?? {};
  }
  function storeRegisters(bank) {
    if (!bank) return;
    const form = forms.get("matrix");
    if (form) form.replaceRegisterBank(bank);
    else deferredForms.set("matrix", {
      op: "add", size: "2", fields: {}, ...deferredForms.get("matrix"), bank,
    });
  }
  // Positions remain stable when the oldest row drops out of the 30-row window.
  // The epoch changes when a different document takes over the instrument.
  let worksheetStart = 0, worksheetEpoch = 0;
  const listBook = createStatLists(session, ids => {
    manualRevision++;
    markListWrites(worksheetRows.at(-1), ids);
  });
  const variableData = Object.assign(Object.create(null), session.initial?.variableData);
  const extraApps = new Set(["financial", "database", "probsim", "graph3d", "geometry"]);
  const companionApps = new Set([...extraApps, "sheet", "recursion", "stat", "calculate", "equation",
    "distribution", "matrix", "complex", "calculus", "inequality", "base"]);
  const followedView = () => companionApps.has(app) ? app : tab === "table" ? "table" : "graph";
  let statLab = null;
  const inStatLab = () => app === "stat" && !["parameters", "result"].includes(tab);
  function dataLab() {
    if (!statLab) {
      statLab = createStatLab({
        listBook, changeTab, focusDeckField, changed: () => session.schedule(), angle: () => angleUnit,
        formatSummary: value => textbookDecimal(value, numberFormat, { ...displayPolicy, normDigits: 10 }),
        refreshBar: () => { if (app === "stat" && tab === "setup") drawChrome(); },
        recordStatResult: (expression, numbers, details, inputs, outcome) => {
          const capsule = makeCapsule({unit:angleUnit,seed,bindings:Object.fromEntries(symbols),...outcome});
          const preview = numbers.join(" · ") || expression;
          const result = [preview, ...details].join("\n");
          return recordHistory({
            tool:"scientific", calculator:"scientific", surface, expression, result:preview,
            instrumentState: {
              version: 1, mode: "stats", settings: settings(), inputs: { ...inputs, capsule },
              result, steps: [expression, ...numbers, ...details],
            },
          });
        },
        saveFunction: (slot, formula, radians) => {
          const saved = graph.storeRegression(slot, formula, radians);
          if (saved) session.schedule();
          return saved;
        },
        publishVariable,
        quartiles: () => quartiles,
        setQuartiles: value => {
          quartiles = savedQuartileMethod(value);
          forms.get("stat")?.quartilesChanged();
        },
      });
      statLab.restore(session.initial?.statLab);
    }
    return statLab;
  }
  function publishVariable(name, value) {
    const numeric = (v) =>
      typeof v !== "object" && /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(String(v));
    if (Array.isArray(value)) {
      if (
        value.length > 1000 ||
        !value.every(
          (row) =>
            Array.isArray(row) &&
            row.length <= 26 &&
            row.every(
              (cell) => cell === null || numeric(cell) || (typeof cell === "string" && cell.endsWith("i")),
            ),
        )
      )
        return;
      variableData[name] = value.map((row) => row.map((cell) => (cell === null ? null : String(cell))));
    } else if (numeric(value)) variableData[name] = String(value);
    else return;
    session.schedule();
  }
  function storeList(index, values) {
    if (
      !Number.isInteger(Number(index)) ||
      Number(index) < 1 ||
      Number(index) > 26 ||
      !Array.isArray(values) ||
      values.length > 999 ||
      !values.every((v) => /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(String(v)))
    )
      return false;
    listBook.write(listBook.active(), index, { values });
    session.schedule();
    return true;
  }
  const title = (a = app) => (a === "base" ? "Base-N" : t(LCD_NAMES[a] || "sci." + a));
  const graphApp = () => LCD_GRAPH_APPS.has(app);
  const activeAngle = () => graphApp() ? graph.angleUnit(app) : angleUnit;
  const settings = () => ({
    angleUnit: activeAngle(),
    numberFormat,
    complexMode,
    resultFormat,
  });
  const nameOfTab = (k) => t(LCD_TAB_NAMES[k]);
  function captureSession() {
    const index = editIndex();
    const decimalInputs = proofs.decimals(ans, symbols);
    const savedForms = new Map(deferredForms);
    for (const [id, form] of [...forms, ...aux]) savedForms.set(id, form.capture());
    return {
      app,
      tab,
      lastTabs: Object.fromEntries(lastTabs),
      options: {
        angleUnit,
        graphAngle,
        numberFormat,
        displayPolicy: { ...displayPolicy },
        complexMode,
        resultFormat,
        ...(fractionResult === "mixed" ? { fractionResult } : {}),
        ...(!rootPi ? { rootPi } : {}),
        ...(engineeringSymbols ? { engineeringSymbols } : {}),
        showOptionNumbers,
        holdDelete,
        lcdFont: screenStyle.font,
        lcdSize: screenStyle.size,
        lcdLight: screenStyle.light,
        confirmGraphWindow,
        tableWithGraph,
        plot: { ...plotStyle },
        formatKey,
        exponentKey,
        quartiles,
      },
      worksheet: worksheetRows.map(row => ({ ...row, ...normalOrderTag(row.source) })),
      worksheetWrites: writesAfter.slice(),
      ...(catalogHistory.length ? { catalogHistory: catalogHistory.map(item => ({ ...item })) } : {}),
      listFile: listBook.active(),
      lists: listBook.sessionLists(),
      seed,
      ...(series ? { series } : {}),
      variableData,
      calculator: {
        expression: expression.value,
        ...normalOrderTag(expression.value),
        ...(worksheetRows[index] ? { correction: {
          index, source: worksheetRows[index].source, ...(inlineCorrection ? { inline: true } : {}),
        } } : {}),
        start: expression.selectionStart || 0,
        end: expression.selectionEnd || 0,
        ans,
        ansIsLast,
        canonical,
        exact,
        evaluated,
        ...(evaluated && resultGraph ? { functionGraph:resultGraph } : {}),
        ...(evaluated && resultGraph && resultInputs ? { functionInputs:resultInputs } : {}),
        ...(answerReady() ? { answerReady: true } : {}),
        special: worksheetText,
        approximate: approximateDisplay,
      },
      symbols: Object.fromEntries(symbols),
      exacts: proofs.claims(ans, symbols),
      ...(decimalInputs.length ? { decimalInputs } : {}),
      graph: graph.captureSession(),
      statLab: statLab?.capture() ?? session.initial?.statLab,
      forms: Object.fromEntries(savedForms),
    };
  }
  function recoverForm(id, controller) {
    if (!deferredForms.has(id)) return;
    const data = deferredForms.get(id);
    deferredForms.delete(id);
    const saved = id === "matrix" ? controller.prepareMatrixSession(data) : data;
    const resultView = ["result", "table"].includes(app === id ? tab : lastTabs.get(id));
    if (forms.get(id) !== controller) return controller.restore(saved, resultView);
    const restored = controller.restore(saved, resultView, { session: true });
    if (resultView) {
      // Restoring a saved answer may finish after the user has returned to
      // the inputs. Cache it without navigating or rewriting variables.
      restored.then(() => {
        if (app === id && tab === "result" && !controller.restoring() && !results.has(id))
          changeTab(id === "equation" ? "coefficients" : "parameters");
      });
    }
  }
  function canAssign() {
    return app === "calculate" && tab === "worksheet" && !lcdScreenStack.length;
  }
  function activeField(forKeypadEdit = false) {
    if (app === "database") return aux.get(app)?.activeField() ?? null;
    if (app === "matrix") {
      const focused = document.activeElement;
      if (focused?.closest(".matrix-waiting")) return null;
      // Register actions and lists have their own focus. A digit, DEL or
      // AC on Save or Recall must not change the previously selected cell.
      if (focused?.closest(".matrix-register") && focused.tagName !== "INPUT") return null;
      if (lastField?.closest(".matrix-register:not([open])")) lastField = null;
    }
    if (app === "sheet") return aux.get(app)?.activeField(Boolean(forKeypadEdit && !forKeypadEdit.erase)) ?? null;
    if (graphApp() && tab === "functions") {
      const field = graph.functionField(lastField, forKeypadEdit);
      if (field) return field;
    }
    if (lastField?.isConnected && !lastField.disabled && content.contains(lastField)) return lastField;
    if (app === "calculate" && tab === "worksheet") return expression;
    return content.querySelector("input:not([disabled]), textarea:not([disabled])");
  }
  function needsClosingBracket(field) {
    let open = 0;
    for (let at = 0; at < field.selectionEnd; at++) {
      if (field.value[at] === "(") open++;
      if (field.value[at] === ")" && open > 0) open--;
    }
    // In an inner template, consume its own supplied brackets before
    // closing a missing outer bracket at the end of the formula.
    const suffix = field.value.slice(field.selectionEnd);
    return /^\)+$/.test(suffix) && open > suffix.length;
  }
  function movePlainSlot(field, key) {
    if (!field || field === expression || !["text", "search", "textarea"].includes(field.type) ||
        !field.value.includes("□")) return false;
    const next = key === "down" ? field.value.indexOf("□", field.selectionEnd)
      : field.selectionStart > 0 ? field.value.lastIndexOf("□", field.selectionStart - 1) : -1;
    if (next < 0) return false;
    focusWithoutSoftKeyboard(field);
    field.setSelectionRange(next, next + 1);
    return true;
  }
  function selectSlot(field, start) {
    const index = field.value.indexOf("□", start);
    if (index < 0) return false;
    field.setSelectionRange(index, index + 1);
    return true;
  }
  // Keep showing the result while the user navigates to correct its formula.
  // An untouched result can start a chain only while the corresponding
  // answer memory still contains that result.
  function editFormula() {
    resultCaret = null;
    awaitingResult = null;
  }
  function sameAnswer() {
    if (!worksheetText) return canonical === ans;
    if (worksheetText.startsWith("[")) return Boolean(worksheetArrayAnswer(worksheetText, liveRegisters()));
    const last = listBook.answer();
    return !!last && worksheetText === "{" + last.join(", ") + "}";
  }
  function chainAnswer() {
    return worksheetArrayAnswer(worksheetText, liveRegisters()) || (worksheetListItems(worksheetText) ? "List Ans" : "Ans");
  }
  function answerReady() {
    return resultCaret !== null && evaluated && sameAnswer() && editingRow === null &&
      expression.selectionStart === resultCaret && expression.selectionEnd === resultCaret;
  }
  function followsAnswer() {
    return answerReady() && getPostResultMode() !== "edit";
  }
  function captureResult() {
    if (!evaluated || (worksheetText && !worksheetListItems(worksheetText) && !worksheetArrayAnswer(worksheetText, liveRegisters()))) return null;
    return { canonical, exact, worksheetText, displayedRow, resultGraph, resultInputs, approximateDisplay, resultNotes, ready: answerReady(), epoch: worksheetEpoch };
  }
  function restoreResult(saved) {
    if (saved.epoch !== worksheetEpoch) return;
    displayedRow = saved.displayedRow;
    canonical = saved.canonical;
    worksheetText = saved.worksheetText;
    exact = saved.exact;
    resultGraph = saved.resultGraph;
    resultInputs = saved.resultInputs;
    showResultNotes(saved.resultNotes);
    evaluated = true;
    // Undo restores an editor snapshot, never the worksheet or its current Ans.
    if (saved.ready && sameAnswer()) resultCaret = expression.selectionEnd;
    chooseFormat(saved.approximateDisplay ? "decimal" : resultFormat, saved.approximateDisplay);
    session.schedule();
  }
  const operator = /^[+*/^!%×÷−→°∠▶ᴇ=<>≤≥≠-]/;
  function blankCalculation() {
    return expression.value === "" && editingRow === null && !wrapNext;
  }
  function startsCalculation(text) {
    // Clearing every row leaves Ans intact. It is available even with an
    // empty worksheet, including between a rapid EXE, AC and the next key.
    return blankCalculation() && (/^[+*/×÷−!°=<>≤≥≠-]$/.test(text) ||
      ["ᴇ", "ᴇ(□)", "*10^(□)"].includes(text));
  }
  function waitingForAnswer() {
    return awaitingResult !== null && awaitingResult.ticket === exprRevision &&
      expression.selectionStart === awaitingResult.caret && expression.selectionEnd === awaitingResult.caret &&
      (awaitingResult.target !== null || getPostResultMode() !== "edit");
  }
  function queueEdit(key) {
    if (!waitingForAnswer()) return false;
    const { queue, target } = awaitingResult;
    // After an operator the next edit belongs to the new draft. A correction
    // also has to finish before another keystroke can reuse its row.
    if (!queue.length && target === null) return false;
    if (queue.length < expression.maxLength) queue.push({ key });
    return true;
  }
  function continueInput(request) {
    if (awaitingResult !== request) return;
    awaitingResult = null;
    // Replay dependent keys only after a successful result. A failed EXE
    // leaves its original draft and cannot silently multiply an older Ans.
    if (request.ticket !== exprRevision || !request.queue.length || (worksheetText && !answerReady())) return;
    // The user may have opened another LCD screen while EXE was pending.
    // Never redirect worksheet keystrokes into a newly focused field.
    if (!isToolActive() || app !== "calculate" || tab !== "worksheet" ||
        lcdScreenStack.length || activeField() !== expression) return;
    for (const action of request.queue) {
      if (action.submit) evaluate(true, null, action.approximate);
      else if (action.key) dispatch(action.key);
      else if (action.catalog) insertFromCatalog(action.catalog);
      else insert(action.text, false, action.entry);
    }
  }
  function insertFromCatalog(token) {
    if (!insert(token, false, null, true)) return;
    catalogHistory = rememberCatalogInput(catalogHistory, token);
    session.schedule();
  }
  function insert(text, erase = false, entry = null, fromCatalog = false) {
    if (app === "base" && !lcdScreenStack.length) {
      const engine = aux.get("base");
      if (text === "Ans") text = engine.baseValue();
      if (tab === "result") {
        if (!erase && entry !== "negative" && /^(?:[+−×÷*/-]| (?:and|or|xor|xnor) )$/.test(text))
          text = engine.baseValue() + text;
        engine.startBase();
        lastField = null;
      }
    }
    const trace = !erase && app === "graph" && !lcdScreenStack.length &&
      graph.startTraceEntry(text);
    const field = trace || (inStatLab() && statLab.editSelectedCell(lastField, text)) || activeField({ text, erase });
    if (!field || !["text", "search", "textarea"].includes(field.type)) return;
    // Step over a supplied closing bracket only when no outer function still
    // needs one. A fraction inside an open sin(…) also ends in parentheses.
    if (text === ")" && !erase && (field !== expression || (!waitingForAnswer() && !followsAnswer())) &&
        field.selectionStart === field.selectionEnd && field.value[field.selectionEnd] === ")" &&
        !needsClosingBracket(field)) {
      const after = field.selectionEnd + 1;
      field.setSelectionRange(after, after);
      if (field === expression) mathEditor.render(evaluated);
      return true;
    }
    if (field === expression) {
      // The worksheet can navigate structured slots. Plain fields keep their own grammar.
      if (entry === "index") text = "root(□,□)";
      const conversion = fromCatalog && (text === catalogConversionExample || isCatalogConversion(text));
      const infix = fromCatalog && isCatalogOperator(text);
      const waiting = !erase && waitingForAnswer();
      if (waiting && (awaitingResult.target !== null || awaitingResult.queue.length || conversion || infix || operator.test(text))) {
        if (awaitingResult.queue.length < expression.maxLength)
          awaitingResult.queue.push(fromCatalog ? { catalog: text } : { text, entry });
        return;
      }
      const replace = !erase && (waiting || followsAnswer());
      if (infix) {
        // nPr and nCr retain their prefix calls on a blank worksheet.
        // The other infix keys require a value to their left even after AC.
        const reuse = replace || (blankCalculation() && !text.endsWith("("));
        wrapNext = false;
        return mathEditor.insert(catalogOperatorInput(text, field, reuse ? chainAnswer() : ""), { replace });
      }
      // A pasted -3 and the shifted (−) key supply a sign. Only an
      // operator key should turn that subtraction into Ans−3.
      if (!erase && entry !== "negative" && entry !== "paste" && operator.test(text) &&
          (replace || startsCalculation(text)))
        text = chainAnswer() + text.replace(/^×/, "*").replace(/^÷/, "/").replace(/^−/, "-");
      if (wrapNext && !erase) {
        wrapNext = false;
        // Only a function or template can take the following operand.
        // A digit or an operator must not replace an entire fraction.
        const beforeWrap = conversion || text.includes("□") || text === "^2" ? mathEditor.wrapFollowing() : undefined;
        return mathEditor.insert(conversion ? catalogConversionInput(text, field) : text, { entry, beforeWrap });
      }
      if (conversion) {
        const answer = replace ? chainAnswer() : "";
        return mathEditor.insert(catalogConversionInput(text, field, answer), { replace });
      }
      return mathEditor.insert(text, { erase, overwrite, replace, entry });
    }
    if (fromCatalog && INTEGER_OPERATORS.includes(text)) text = catalogOperatorInput(text, field);
    focusWithoutSoftKeyboard(field);
    let start = field.selectionStart,
      end = field.selectionEnd;
    if (erase && start === end)
      start = Math.max(0, start - (Array.from(field.value.slice(0, start)).at(-1)?.length || 0));
    if (overwrite && !erase && end === start && end < field.value.length) end++;
    const selected = field.value.slice(start, end);
    if (text.includes("□") && selected && selected !== "□") text = text.replace("□", () => selected);
    if (field.maxLength > 0 && field.value.length - (end - start) + text.length > field.maxLength) return;
    field.setRangeText(text, start, end, "end");
    if (text.includes("□")) selectSlot(field, start);
    field.dispatchEvent(new Event("input", { bubbles: true }));
    return true;
  }
  function appHistory() {
    return getHistory().filter((r) => r.tool === "scientific" || r.tool === "graphing");
  }
  let activeExample = null;
  function pickExample(example) {
    if (expression.value || editingRow !== null || evaluated || awaitingResult) return;
    activeExample = example;
    replaceFormula(example.source);
    expression.dispatchEvent(new Event("input", { bubbles: true }));
    onLaunchFromCompanion?.();
    focusWithoutSoftKeyboard(expression);
  }
  let resultNotes = null, rejectedInput = null;
  // Rust locations count UTF-8 bytes. Selection ranges count UTF-16 code
  // units. Do not point to rewritten catalog syntax or a failed later row.
  function errorRange(source, failure) {
    const blank = source.indexOf("□");
    if (blank >= 0) return [blank, blank + 1];
    if (failure.source !== source || !failure.span) return null;
    const { start, end } = failure.span;
    let offset = 0, units = 0, from = start === 0 ? 0 : null;
    for (const ch of source) {
      const cp = ch.codePointAt(0);
      offset += cp < 128 ? 1 : cp < 2048 ? 2 : cp < 65536 ? 3 : 4;
      units += ch.length;
      if (offset === start) from = units;
      if (offset === end && from !== null) return [from, units];
    }
    return null;
  }
  function showResultNotes(capsule) {
    resultNotes = capsule?.warnings ? { warnings: capsule.warnings,
      nextSeries: validNumberedSeries(capsule.nextSeries) ? capsule.nextSeries : null } : null;
    const lines = savedWarnings(resultNotes);
    // Keep limitations visible. Reserve alert styling for a rejected calculation.
    const info = lines.length === 1 && [t("lab.normalTailLimit"), t("sci.distScaled")].includes(lines[0]);
    error.setAttribute("role", info ? "status" : "alert");
    error.textContent = lines.join(" · ");
    error.classList.toggle("hidden", !lines.length);
  }
  function showCalculationError(message) {
    resultNotes = null;
    error.setAttribute("role", "alert");
    calculationNotice(error, message);
    error.classList.remove("hidden");
  }
  // Keep a direct reference. Repeated identical expressions can represent
  // different operations (including independent random draws).
  let displayedRow = null, inlineCorrection = false;
  const lcdRows = createLcdWorksheet({
    sheet, content, expression, natural, display, exactDisplay, reveal: revealWorksheetLine,
    announce: text => hw.announce(text),
    edit(position, row, key) {
      if (worksheetRows[position - worksheetStart] !== row || !canAssign()) return;
      recallWorksheetRow(position, row, true);
      const cursor = key === "right" ? 0 : row.source.length;
      expression.setSelectionRange(cursor, cursor);
      revealWorksheetLine(expression);
    },
    copy(position, row) {
      if (worksheetRows[position - worksheetStart] !== row || !canAssign()) return;
      const items = worksheetListItems(row.special);
      if (items) return inspectList(items, row.special);
      // Never copy a rounded label, or the scalar Ans that preceded a
      // non-numeric result. PASTE uses the calculator's local clipboard.
      if (row.special || !/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[Ee][+-]?\d+)?$/.test(row.value)) {
        hw.announce(t("sci.noScalar"));
        return;
      }
      clipboard = row.value;
      hw.announce(t("sci.valueCopied"));
      focusWithoutSoftKeyboard(expression);
      lcdRows.revealCurrent();
    },
    fresh() {
      if (!canAssign()) return;
      dispatch("ac");
      focusWithoutSoftKeyboard(expression);
    },
  });
  // Count a mixed fraction's whole part and separators too. A decimal
  // literal requests a decimal first, even when the engine knows its ratio.
  // FORMAT still exposes the exact value. Never shorten a saved operand.
  function decimalFirst(row) {
    if (!row?.exact || !/^-?\d+\/\d+$/.test(row.exact)) return false;
    if (worksheetDecimalInput(row)) return true;
    return textbookMixed(row.exact).replace(/^-/, "").length > 10;
  }
  // These switches only affect presentation. Keep the proven expression
  // available for Ans, replay and exact copies, even when √ and π are off.
  function symbolic(text) {
    return /sqrt\(|pi/.test(text || "");
  }
  function preferredExact(text, format) {
    if (!rootPi && symbolic(text)) return null;
    if (format === "mixed") return textbookMixed(text);
    if (format === "exact" && fractionResult === "mixed") return textbookMixed(text) ?? text;
    return format === "exact" || format === "improper" ? text : null;
  }
  function hasEngineeringSymbol(text) {
    return engineeringSymbols && text.includes("\u00a0");
  }
  function preferDecimal(row, text, decimal) {
    if (symbolic(text)) return !rootPi;
    return decimalFirst(row) || hasEngineeringSymbol(decimal);
  }
  function numberPolicy() {
    // Explicit ENG and Reverse ENG must still show the selected power.
    return { ...displayPolicy, engineeringSymbols: engineeringSymbols && !["eng", "sci"].includes(resultFormat) };
  }
  function rowDecimal(value, mode, notes) {
    const text = textbookDecimal(value, mode, numberPolicy());
    if (mode === "FIX" && notes?.warnings?.includes(scaledResultNote) &&
        /^0(?:\.0*)?$/.test(text) && /[1-9]/.test(value.split(/[Ee]/)[0]))
      return textbookDecimal(value, "NORM", displayPolicy);
    return text;
  }
  function decimalParts(value, view, digits) {
    return view ? polarText(view, digits)
      : isComplexAnswer(value) ? rectangularText(value, digits) : digits(value);
  }
  function conciseDecimal(value, mode, full, view) {
    const text = mode === "NORM" ? decimalParts(value, view, part =>
      textbookDecimal(part, mode, { ...numberPolicy(), normDigits: 10 })) : full;
    return { text, rounded: text !== full };
  }
  // An earlier answer retains the form and angle unit in which it was
  // entered. After a reload show its saved text while rebuilding the exact
  // polar view. Never reinterpret a stored degree angle as radians.
  const previousPolar = new WeakMap();
  let polarRevision = 0, repaintPending = false;
  function savedPolarView(row) {
    if (!row.display?.includes("∠")) return null;
    if (previousPolar.has(row)) return previousPolar.get(row);
    const args = [row.value, row.exact, row.unit];
    const view = polarForms.peek(...args);
    previousPolar.set(row, view);
    if (view === undefined) polarForms.load(...args).then(found => {
      previousPolar.set(row, found);
      if (repaintPending || !worksheetRows.includes(row)) return;
      repaintPending = true;
      requestAnimationFrame(() => {
        repaintPending = false;
        polarRevision++;
        paintLcdRows();
        refreshWorksheet();
      });
    });
    return view;
  }
  function pastPresentation(row, full = false) {
    if (row.special) return { text: row.display };
    const view = savedPolarView(row);
    if (!view && row.display?.includes("∠")) return { text: row.display };
    const proven = view ? view.exact : row.exact;
    const mode = resultFormat === "eng" ? "ENG" : resultFormat === "sci" ? "SCI" : numberFormat;
    const text = decimalParts(row.value, view, value => rowDecimal(value, mode, row.capsule));
    // The companion keeps full earlier answers. Never label a hidden
    // radical or multiple of π as equal to a finite decimal.
    if (full && !hasEngineeringSymbol(text) && (rootPi || !symbolic(proven)))
      return { text: preferredExact(proven, "exact") || row.display };
    const auto = resultFormat === "exact" && preferDecimal(row, proven, text);
    const pretty = !auto && preferredExact(proven, resultFormat);
    if (pretty) return { text: pretty, structured: true };
    const shown = auto && !full ? conciseDecimal(row.value, mode, text, view) : { text };
    if (!rootPi && symbolic(proven)) shown.rounded = true;
    return shown;
  }
  let forcedFraction = null, forcedFormat = "exact", expandedDigits = null;
  // Manual ENG shifts belong to the live answer. Saving, recalling or
  // computing another value always starts at its natural exponent.
  let engStep = 0;
  function toggleFormat() {
    const exactNext = approximateDisplay || resultFormat === "decimal" || answerPresentation().auto;
    chooseFormat(exactNext ? "exact" : "decimal", false, true);
  }
  function paintLcdRows() {
    const current = evaluated && !expression.hasAttribute("aria-invalid") && displayedRow &&
      displayedRow.source === normalizeExpressionNumbers(expression.value) ? displayedRow : null;
    lcdRows.paint({
      rows: worksheetRows, offset: worksheetStart, current, correction: editIndex(),
      settled: Boolean(current && followsAnswer()),
      format: pastPresentation,
      policy: [resultFormat, policyLabel(), fractionResult, rootPi, engineeringSymbols, polarRevision].join("/"),
    });
  }
  function browseWorksheet(key) {
    if (!canAssign() || clipAnchor !== null || modifier || waitingForAnswer()) return false;
    if (lcdRows.selected()) return lcdRows.move(key);
    if (!worksheetRows.length || !["up", "down", "page-up", "page-down"].includes(key)) return false;
    // While entering a fraction, Up and Down still traverse its slots.
    if (!followsAnswer() && mathEditor.move(key)) return true;
    return lcdRows.move(key);
  }
  function leaveReview() {
    lcdRows.release();
    if (sheet.hasAttribute("data-lcd-settled")) {
      sheet.removeAttribute("data-lcd-settled");
      paintLcdRows();
      revealWorksheetLine(expression);
    }
  }
  function discardRows(all, selected) {
    if (!canAssign()) return;
    const index = selected ? selected.position - worksheetStart : -1;
    if (!all && worksheetRows[index] !== selected?.row) return;
    // Clearing this view cannot erase shared History or mutate registers.
    // Cancel in-flight replays before renumbering any edit destinations.
    worksheetEpoch++;
    exprRevision++;
    editFormula();
    lcdRows.release();
    if (all) {
      worksheetRows = [];
      writesAfter = [];
      worksheetStart = 0;
      editingRow = null;
    } else {
      worksheetRows = worksheetRows.filter((_, i) => i !== index);
      const prior = index - 1;
      if (prior >= 0) {
        // Preserve a register write between surviving snapshots, even
        // when the deleted assignment wrote the same numeric value.
        const removed = worksheetStore(selected.row.source)?.names ?? "";
        writesAfter[prior] = writesAfter[prior] === null || writesAfter[index] === null ? null
          : [...new Set(writesAfter[prior] + removed + writesAfter[index])].sort().join("");
        const { arrayWrites = [], manualArrays = [] } = selected.row;
        if (arrayWrites.length || manualArrays.length) {
          const previous = worksheetRows[prior];
          previous.manualArrays = [...new Set([...(previous.manualArrays ?? []), ...arrayWrites, ...manualArrays])];
        }
        const ids = [...(selected.row.manualLists ?? [])];
        if (selected.row.destination) ids.push(String(selected.row.destination));
        if (selected.row.values || worksheetListItems(selected.row.special)) ids.push("Ans");
        markListWrites(worksheetRows[prior], ids);
        // Removing a printed line does not roll back its register writes.
        const { written, outside } = selected.row;
        if (written || outside) {
          const previous = worksheetRows[prior];
          previous.outside = { ...previous.outside, ...written, ...outside };
        }
      }
      writesAfter.splice(index, 1);
      if (editIndex() === index) editingRow = null;
      else if (editIndex() > index) editingRow--;
    }
    if (all || selected.row === displayedRow) {
      displayedRow = null;
      inlineCorrection = false;
      if (evaluated) {
        expression.value = "";
        expression.dispatchEvent(new Event("input", { bubbles: true }));
      }
    }
    if (evaluated && sameAnswer() && editingRow === null) resultCaret = expression.selectionEnd;
    paintValue();
    refreshWorksheet();
    refreshTitle();
    session.schedule();
    focusWithoutSoftKeyboard(expression);
  }
  async function insertEarlierResult(line) {
    const { position, row } = line;
    const source = expression.value, ticket = exprRevision, focus = document.activeElement;
    const start = expression.selectionStart, end = expression.selectionEnd, replace = followsAnswer();
    const current = () => isToolActive() && canAssign() && activeField() === expression &&
      lcdRows.selected() === line && worksheetRows[position - worksheetStart] === row &&
      document.activeElement === focus && exprRevision === ticket && !waitingForAnswer() && followsAnswer() === replace &&
      expression.value === source && expression.selectionStart === start && expression.selectionEnd === end;
    if (!current()) return;
    const literal = await exactOperand(row, engineCall).catch(() => null);
    // A reply cannot replace an edit, follow a deleted row or steal focus
    // from another application after the operator has moved on.
    if (!current()) return;
    lcdRows.release();
    focusWithoutSoftKeyboard(expression);
    if (!literal) return refuseEntry("sci.insertUnverified");
    const token = replace ? literal : operandInsertion(source, start, end, literal);
    if (!token) return refuseEntry("sci.insertPosition");
    if (!mathEditor.insert(token, { replace })) refuseEntry();
  }
  function worksheetChoices() {
    if (!canAssign() || !worksheetRows.length) return [];
    const selected = lcdRows.selected();
    const choices = [];
    if (selected) choices.push({ label: t("sci.deleteRow", { row: localizeDigits(String(selected.position + 1)) }),
      run: () => discardRows(false, selected) });
    choices.push({ label: t("sci.clearRows"), items: [
      { label: t("action.cancel"), back: true },
      { label: t("sci.clearRows"), run: () => discardRows(true) },
    ] });
    if (selected?.answer && selected.row.exact && !selected.row.special)
      choices.push({ label: t("sci.insertExactResult"), run: () => insertEarlierResult(selected) });
    return choices;
  }
  function recallWorksheetRow(position, row, inPlace = false) {
    if (worksheetRows[position - worksheetStart] !== row) return;
    // A recalled row owns the display even if another EXE is in flight.
    activeExample = null;
    exprRevision++;
    editingRow = position;
    inlineCorrection = inPlace;
    displayedRow = row;
    showResultNotes(row.capsule);
    expression.removeAttribute("aria-invalid");
    dmsText = null;
    editFormula();
    expression.value = row.source;
    changeAngle(row.unit);
    canonical = row.value;
    worksheetText = row.special || "";
    exact = row.exact;
    useRowGraph(row);
    evaluated = true;
    if (app === "calculate" && !lcdScreenStack.length) changeTab("worksheet");
    else setApp("calculate", "worksheet");
    focusWithoutSoftKeyboard(expression);
  }
  function openSheetEditor() {
    editFormula();
    if (!canAssign()) setApp("calculate", "worksheet");
    onLaunchFromCompanion?.();
    focusWithoutSoftKeyboard(expression);
    session.schedule();
  }
  function useRowGraph(row) {
    resultGraph = row.functionGraph;
    resultInputs = resultGraph ? graphInputs(row.source, row.unit, row.prior, row.bindings) : null;
  }
  function worksheetView(host) {
    const invalid = expression.getAttribute("aria-invalid") === "true";
    const ready = evaluated && !invalid;
    const { pretty, decimal, shown, format, mode, proven, full } = answerPresentation();
    const alternative = preferredExact(proven, "exact");
    const hasExact = ready && !worksheetText && alternative && alternative !== decimal;
    const paired = hasExact && format !== "dms" && pretty !== decimal;
    const decimalKind = mode === "ENG" || hasEngineeringSymbol(decimal) ? t("sci.formatEng")
      : mode === "SCI" || decimal.includes(" × 10^") ? t("sci.formatSci") : t("sci.formatDecimal");
    const exactKind = /^-?\d+ \d+\/\d+$/.test(pretty || alternative) ? t("sci.formatMixed") : t("sci.formatExact");
    byId("companionDocument").textContent = angleUnit.toUpperCase() + " · " + policyLabel();
    renderWorksheet(host, {
      source: normalizeExpressionNumbers(expression.value),
      primary: ready ? { text: pretty || shown, kind: pretty ? exactKind : decimalKind } : null,
      secondary: paired ? (pretty ? { text: decimal, kind: decimalKind } : { text: alternative, kind: exactKind }) : null,
      copyValue: pretty ? proven : worksheetText || (format === "dms" && dmsText) || full,
      latest: ready && canonical !== ans && !worksheetText ? ans : "",
      notice: error.classList.contains("hidden") ? "" : error.textContent,
      position: ready ? resultNotes?.nextSeries : null,
      graph: ready ? resultGraph : null,
      graphInputs: ready ? resultInputs : null,
      invalid, value: canonical, special: worksheetText, correction: editingRow,
      rows: worksheetRows, offset: worksheetStart,
      previousAnswer: row => pastPresentation(row, true),
      edit: openSheetEditor, example: activeExample?.source === expression.value ? activeExample : null,
      pick: pickExample,
      submit() {
        if (!canAssign()) setApp("calculate", "worksheet");
        evaluate();
        onLaunchFromCompanion?.();
        focusWithoutSoftKeyboard(expression);
      },
      recall(position, row) {
        recallWorksheetRow(position, row);
        onLaunchFromCompanion?.();
      },
    });
  }
  function refreshWorksheet() {
    if (companionTab === "calculate") drawCompanionList();
  }
  // Reuse rows by ID. A newly saved answer must not move the reader's
  // place or interrupt keyboard focus on an earlier calculation.
  const historyRowData = new WeakMap();
  function refreshCompanionHistory(languageChange = false) {
    if (surface === "mini" || companionTab !== "history") return;
    const host = byId("sciWbSolverPane");
    const pane = byId("sciRightWorkbench");
    const top = pane.getBoundingClientRect().top;
    const old = new Map([...host.querySelectorAll(".companion-history")].map(b => [b.dataset.rowId, b]));
    const anchor = pane.scrollTop > 0 && [...old.values()].find(b => b.getBoundingClientRect().bottom > top);
    const y = anchor ? anchor.getBoundingClientRect().top : 0;
    const items = appHistory().slice(0, 100);
    if (!items.length) {
      host.replaceChildren(el("p", { className: "companion-note", text: t("platform.noCalcHistory") }));
      return;
    }
    if (!old.size) host.replaceChildren();
    const ids = new Set(items.map(row => row.id));
    for (const [id, btn] of old) if (!ids.has(id)) btn.remove();
    items.forEach((row, index) => {
      const btn = old.get(row.id) || lcdButton("", () => {
        const saved = appHistory().find(r => r.id === row.id);
        if (!saved) return;
        recallHistory(saved);
        onLaunchFromCompanion?.();
      });
      if (host.children[index] !== btn) host.insertBefore(btn, host.children[index] || null);
      btn.dataset.historyIndex = String(index);
      if (!languageChange && historyRowData.get(btn) === row) return;
      historyRowData.set(btn, row);
      btn.dataset.rowId = row.id;
      btn.className = "companion-history";
      const formula = el("bdi", { className: "sci-history-math", attrs: { dir: "ltr" } });
      const input = historySnapshot(row)?.inputs || row.inputs;
      const source = row.tool === "scientific" && input?.expression
        ? savedWorksheetSource(row.expression, input).replace(/\*+|\/+/g, op => op === "*" ? "×" : op === "/" ? "÷" : op)
        : row.expression;
      const relation = row.tool === "scientific" ? worksheetRelation(input?.capsule, savedFunctionGraph(input)) : " = ";
      formula.append(localizeDigits(source) + relation, el("strong", { text: localizeDigits(historyPreview(row)) }));
      btn.replaceChildren(formula, el("span", { className: "companion-recall", text: t("platform.recall") }));
      const notices = savedWarnings(input?.capsule, row.result);
      if (notices.length)
        btn.append(el("span", { className: "companion-warning", text: notices.join(" · ") }));
    });
    if (anchor?.isConnected) pane.scrollTop += anchor.getBoundingClientRect().top - y;
  }
  function recallHistory(row) {
    if (row.tool !== "graphing") return restoreEntry(row);
    const input = historySnapshot(row)?.inputs || row.inputs || {};
    const plot = ["polar", "parametric"].includes(input.plotType) ? "projected" : "graph";
    const mode = ["graph", "projected", "dynamic", "conic"].includes(input.instrumentApp) ? input.instrumentApp : plot;
    setMode(mode);
    return graph.restoreEntry(row, { recalculate: false, angleUnit });
  }
  function historyView(host) {
    const rows = appHistory();
    host.replaceChildren();
    if (host === content && worksheetRows.length) {
      [...worksheetRows].reverse().forEach((row, i) => {
        const position = worksheetStart + worksheetRows.length - i - 1;
        const button = lcdButton("", () => recallWorksheetRow(position, row));
        // Keep localized formulas in entry order without overriding the language of warnings.
        button.append(el("bdi", {
          className: "sci-history-math",
          attrs: { dir: "ltr" },
          text: localizeDigits(row.source + worksheetRelation(row.capsule, row.functionGraph) + row.display),
        }));
        for (const warning of savedWarnings(row.capsule)) button.append(" · " + warning);
        button.dataset.historyIndex = String(i);
        host.append(button);
      });
      return;
    }
    if (!rows.length) {
      host.append(el("span", { text: "—" }));
      return;
    }
    rows.slice(0, 100).forEach((r, i) => {
      const input = historySnapshot(r)?.inputs || r.inputs;
      const relation = r.tool === "scientific" ? worksheetRelation(input?.capsule, savedFunctionGraph(input)) : " = ";
      const source = r.tool === "scientific" && input?.expression ? savedWorksheetSource(r.expression, input) : r.expression;
      const b = lcdButton([source + relation + historyPreview(r), ...savedWarnings(input?.capsule, r.result)].join(" · "), () => {
        recallHistory(r);
      });
      b.dataset.historyIndex = String(i);
      b.setAttribute("aria-current", String(i === selectedHistory));
      host.append(b);
    });
  }
  let dmsText = null;
  function showLatestAns() {
    latestAns.hidden = !evaluated || canonical === ans || Boolean(worksheetText);
    latestAns.textContent = latestAns.hidden ? "" : t("sci.ansPrefix") + " " + localizeDigits(ans);
  }
  function answerPresentation() {
    const forced = displayedRow && displayedRow === forcedFraction;
    const requested = approximateDisplay ? "decimal" : forced ? forcedFormat : resultFormat;
    const mode = requested === "eng" ? "ENG" : requested === "sci" ? "SCI" : numberFormat;
    const view = polarAnswer();
    const proven = view ? view.exact : exact;
    const digits = value => requested === "eng" && engStep
      ? textbookDecimal(value, mode, { ...displayPolicy, engStep })
      : rowDecimal(value, mode, resultNotes);
    const decimal = decimalParts(canonical, view, digits);
    const auto = evaluated && !forced && requested === "exact" && preferDecimal(displayedRow, proven, decimal);
    const format = auto ? "decimal" : requested;
    const pretty = evaluated && !worksheetText && preferredExact(proven, format);
    const shown = (evaluated && (worksheetText || (format === "dms" && dmsText))) || decimal;
    return { format, mode, pretty, decimal, shown, auto, proven, view, full: view ? view.value : canonical };
  }
  // The answer as r∠θ in the current angle unit, if it is shown that way. A form that
  // isn't known yet, as after a reload, is painted once the engine has answered.
  function polarAnswer() {
    if (!evaluated || worksheetText || answerForm(expression.value, complexMode, canonical) !== "polar") return null;
    const ticket = [canonical, exact, angleUnit];
    const view = polarForms.peek(...ticket);
    if (view === undefined) polarForms.load(...ticket).then(found => {
      if (!found || !evaluated || ticket.some((part, i) => part !== [canonical, exact, angleUnit][i])) return;
      paintValue();
      refreshWorksheet();
    });
    return view ?? null;
  }
  // The LCD has its own viewport. A tall stack of fractions can place
  // the input, answer or correction below it. Never move the whole page.
  function revealWorksheetLine(line) {
    if (sheet.parentElement !== content || !sheet.isConnected || !content.clientHeight) return;
    content.scrollLeft = 0;
    if (content.scrollHeight <= content.clientHeight) return;
    const frame = content.getBoundingClientRect();
    const row = line.getBoundingClientRect();
    if (!row.height) return;
    if (row.top < frame.top || row.height > frame.height) content.scrollTop += Math.floor(row.top - frame.top);
    else if (row.bottom > frame.bottom) content.scrollTop += Math.ceil(row.bottom - frame.bottom);
  }
  function showNumericText(value) {
    const text = localizeDigits(value);
    display.toggleAttribute("data-long", value.length > 27);
    display.toggleAttribute("data-list", Boolean(worksheetListItems(value)));
    // The factor, sign and exponent belong together. Let the mantissa
    // wrap independently without inserting characters in copied results.
    const marker = / × 10\^-?\d+$/.exec(value)?.index;
    if (marker !== undefined) {
      display.replaceChildren(text.slice(0, marker + 1),
        el("span", { className: "lcd-scale", text: text.slice(marker + 1) }));
    } else display.textContent = text;
  }
  function paintValue() {
    showLatestAns();
    const signature = drawSignature(expression.value);
    drawHint.hidden = !signature;
    if (signature) {
      drawHint.textContent = localizeDigits(signature);
      drawHint.append(el("span", { className: "sr-only", text: drawGuide(expression.value, evaluated ? resultNotes?.nextSeries : null), attrs: { dir: "auto" } }));
      expression.setAttribute("aria-describedby", drawHint.id);
    } else {
      drawHint.replaceChildren();
      expression.removeAttribute("aria-describedby");
    }
    graphSource.hidden = !evaluated || !resultGraph || expression.getAttribute("aria-invalid") === "true";
    graphSource.textContent = graphSource.hidden ? "" : graphSourceLabel(resultGraph);
    mathEditor.render(evaluated);
    const { pretty, shown, mode, auto, view } = answerPresentation();
    const preview = auto && !worksheetText ? conciseDecimal(canonical, mode, shown, view) : null;
    const expanded = expandedDigits !== null && expandedDigits === displayedRow;
    const rounded = Boolean(preview?.rounded && !expanded);
    moreDigits.hidden = !preview?.rounded;
    moreDigits.textContent = t(expanded ? "sci.fewerDigits" : "percent.change.digits");
    moreDigits.setAttribute("aria-expanded", String(expanded));
    const digits = rounded ? preview.text : shown;
    const approximate = rounded || (evaluated && !worksheetText && !rootPi && symbolic(exact));
    display.toggleAttribute("data-lcd-rounded", approximate);
    if (approximate) display.setAttribute("aria-label", "≈ " + localizeDigits(digits));
    else display.removeAttribute("aria-label");
    exactDisplay.hidden = !pretty;
    exactDisplay.toggleAttribute("data-long", !!pretty && /[0-9]{28}/.test(pretty));
    if (pretty) {
      exactDisplay.replaceChildren(textbookResult(pretty));
      exactDisplay.setAttribute("aria-label", pretty);
    }
    // A previous answer remains available through Ans and History. It is
    // not the answer to the unfinished expression currently on the LCD.
    display.hidden = Boolean(pretty) || (!evaluated && (expression.value !== "" || worksheetRows.length > 0));
    showNumericText(digits);
    paintLcdRows();
    if (sheet.hasAttribute("data-lcd-settled")) lcdRows.revealCurrent();
    else if (evaluated) revealWorksheetLine(pretty ? exactDisplay : display);
  }
  expression.maxLength = 4096;
  function pointAtFormula() {
    editFormula();
    leaveReview();
  }
  expression.addEventListener("pointerdown", pointAtFormula);
  natural.addEventListener("pointerdown", pointAtFormula);
  expression.addEventListener("keydown", ev => {
    if (!ev.isComposing && !ev.shiftKey && !ev.ctrlKey && !ev.metaKey && !ev.altKey) {
      const action = { ArrowUp: "up", ArrowDown: "down", PageUp: "page-up", PageDown: "page-down",
        ArrowLeft: "left", ArrowRight: "right", Enter: "ok", Escape: "back" }[ev.key];
      if (action && browseWorksheet(action)) {
        ev.preventDefault();
        ev.stopImmediatePropagation();
        return;
      }
    }
    if (clipAnchor !== null && !lcdScreenStack.length && !ev.isComposing &&
        !ev.shiftKey && !ev.ctrlKey && !ev.metaKey && !ev.altKey) {
      const selectionKey = { ArrowLeft: "left", ArrowRight: "right", Enter: "ok", Escape: "back" }[ev.key];
      if (selectionKey) {
        ev.preventDefault();
        ev.stopImmediatePropagation();
        dispatch(selectionKey);
        return;
      }
    }
    if (ev.isComposing || !/^(Arrow\w+|Home|End|Backspace|Delete)$/.test(ev.key)) return;
    const key = { ArrowLeft: "left", ArrowRight: "right", Backspace: "delete" }[ev.key];
    if (key && !ev.shiftKey && !ev.ctrlKey && !ev.metaKey && !ev.altKey && queueEdit(key)) {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      return;
    }
    editFormula();
    leaveReview();
  }, true);
  // A text input may remove line endings or truncate at maxLength before
  // emitting input. Never let a pasted column become one different number.
  function refuseEntry(reason = "sci.singleFormula") {
    entryNotice.dataset.reason = reason;
    entryNotice.textContent = t(reason, { max: localizeDigits(String(expression.maxLength)) });
    entryNotice.hidden = false;
    revealWorksheetLine(entryNotice);
  }
  function invalidEntry(raw, remaining = 0) {
    return /[\r\n\u2028\u2029]/.test(raw.trim()) || remaining + raw.length > expression.maxLength;
  }
  function bulkEntry(event, raw) {
    if (!raw || event.defaultPrevented || !event.cancelable) return;
    const fresh = followsAnswer() || waitingForAnswer();
    const remaining = fresh ? 0 : expression.value.length - (expression.selectionEnd - expression.selectionStart);
    if (invalidEntry(raw, remaining)) {
      event.preventDefault();
      refuseEntry();
      return;
    }
    // Preserve native selection replacement, IME and undo in a draft.
    if (!fresh) return;
    event.preventDefault();
    enterCommitted(raw);
  }
  function enterCommitted(raw) {
    const text = raw.trim();
    if (!text) return;
    // A leading sign on a whole pasted value belongs to that value.
    // Fold full-width operators while retaining the entered digit shapes.
    const lead = normalizeExpressionNumbers(text[0]);
    const signed = text.length > 1 && /^[+-]/.test(lead);
    const chain = !signed && operator.test(lead);
    if (chain && text.length + chainAnswer().length > expression.maxLength) return refuseEntry();
    const token = chain ? lead + text.slice(1) : text;
    if (insert(token, false, signed ? "paste" : null) === false) refuseEntry();
  }
  expression.addEventListener("paste", ev => bulkEntry(ev, ev.clipboardData?.getData("text/plain")));
  expression.addEventListener("beforeinput", ev => {
    if (!ev.cancelable || ev.defaultPrevented || ev.isComposing) return;
    if (ev.inputType === "insertFromPaste" || (ev.inputType === "insertText" && ev.data?.length > 1))
      return bulkEntry(ev, ev.data ?? ev.dataTransfer?.getData("text/plain"));
    if (ev.inputType !== "insertText" || ev.data?.length !== 1) return;
    // A typed leading hyphen still enters a negative literal. The keypad
    // and numeric pad have distinct subtraction keys.
    if (!followsAnswer() && !waitingForAnswer() && (ev.data === "-" || !startsCalculation(ev.data))) return;
    ev.preventDefault();
    insert(ev.data);
  }, true);
  // The shared IME handler publishes one committed input, possibly after
  // EXE finishes. Keep the original selection while the candidate changes.
  let composition = null;
  expression.addEventListener("compositionstart", () => {
    composition = { source: expression.value, start: expression.selectionStart, end: expression.selectionEnd,
      direction: expression.selectionDirection, fresh: followsAnswer() || waitingForAnswer(), ticket: exprRevision };
  });
  expression.addEventListener("compositionend", ev => {
    if (!ev.data) composition = null;
    else if (composition) composition.text = ev.data;
  });
  expression.addEventListener("input", () => {
    const edit = composition;
    composition = null;
    if (edit?.text && edit.ticket === exprRevision && activeField() === expression) {
      const { source, start, end, direction, text, fresh } = edit;
      const reject = invalidEntry(text, fresh ? 0 : source.length - (end - start));
      if (reject || (fresh && expression.value === source.slice(0, start) + text + source.slice(end))) {
        expression.value = source;
        expression.setSelectionRange(start, end, direction);
        if (fresh && evaluated) resultCaret = start;
        if (reject) refuseEntry();
        else enterCommitted(text);
        return;
      }
    }
    entryNotice.hidden = true;
    clearArmedUntil = 0;
    rejectedInput = null;
    lcdRows.release();
    displayedRow = null;
    if (activeExample?.source !== expression.value) activeExample = null;
    clipAnchor = null;
    editFormula();
    exprRevision++;
    evaluated = false;
    resultGraph = resultInputs = null;
    approximateDisplay = false;
    worksheetText = "";
    error.classList.add("hidden");
    expression.removeAttribute("aria-invalid");
    paintValue();
    revealWorksheetLine(expression);
    if (companionTab === "calculate") drawCompanionList();
  });
  content.addEventListener("focusin", (ev) => {
    if (!ev.target.matches("input,textarea")) return;
    lastField = ev.target;
    if (graphApp()) refreshKeyNames(false);
  });
  content.addEventListener("change", (ev) => {
    if (graphApp() && ev.target.matches("select")) refreshKeyNames(false);
  });
  sheet.querySelector("#sciEvalBtn").addEventListener("click", () => evaluate());
  async function computeRow(source, unit, previousAns, bindings, state, listData, bank, saved, position, registers, exacts, decimals, round) {
    const store = worksheetStore(source);
    if (!store && /(?:→|->)\s*(?:[A-Za-zθ~][A-Za-zθ~\s]*|[Yy][0-9]+)?\s*$/u.test(source) && !/(?:→|->)\s*(?:List\s*Ans|(?:Mat|Vct)\s*[A-Z])\s*$/i.test(source))
      throw Error(t("sci.assignHint"));
    const { formula, form } = takeConversion(store ? store.expression : source);
    if (store && (!formula || /(?:→|->)(?!\s*\[)/.test(formula))) throw Error(t("sci.assignHint"));
    let recall;
    if (hasFunctionVariable(formula)) {
      const numbers = Object.fromEntries(Object.entries(bindings).filter(([, v]) =>
        typeof v === "string" && !v.endsWith("i")));
      if (!previousAns.endsWith("i")) numbers.Ans = previousAns;
      recall = await recallPoints(formula, bank, saved, unit, numbers, round.to);
    }
    const row = await computeValue(recall?.expression ?? formula, unit, previousAns, bindings, state, listData, position, registers, exacts, round);
    // Correcting a prior line repeats each later rounding in its original setting.
    Object.assign(row, roundingFor(formula, round.to), { ansIsLast: round.last });
    registers.finish(row);
    row.exacts = exacts;
    if (decimals.length) row.decimalInputs = decimals;
    // Store the position before each row, even across ordinary calculations.
    // A correction replays the suffix on a draft and can still roll back.
    if (position) {
      row.series = position;
      if (row.nextSeries === undefined) row.nextSeries = position;
    }
    if (store && (row.special || row.values || row.destination)) throw Error(t("sci.assignHint"));
    if (form && row.special) throw Error(t("sci.invalid"));
    // The worksheet and History keep the text of the form that was shown.
    if (!row.special && answerForm(source, complexMode, row.value) === "polar") {
      const view = await polarForms.load(row.value, row.exact, unit);
      if (view) row.display = view.value;
    }
    if (!recall) return { ...row, source };
    // Display and store the entered expression. Decimal rendering of a
    // binary64 graph value must never promise an exact answer.
    return { ...row, source, functionGraph:recall.snapshot, exact:null,
      exactness:"approximate", arithmeticTier:"binary64", precision:null,
      method:row.method || "direct_evaluation" };
  }
  async function computeValue(source, unit, previousAns, bindings, state, listData, position, registers, exacts, round) {
    if (source.includes("□")) throw Error(t("sci.invalid"));
    const named = /^(FResult|RResult|SimResult|PlyResult)$/.exec(source.trim());
    if (named && Array.isArray(bindings[named[1]])) {
      const display = JSON.stringify(bindings[named[1]]).replaceAll('"', "");
      return {
        source,
        unit,
        prior: previousAns,
        bindings,
        seed: state,
        nextSeed: state,
        value: previousAns,
        special: display,
        exact: null,
        display,
      };
    }
    const data = distributionInput(roundLastAnswer(source, round.last), bindings, t);
    if (data.values) return {
      source, unit, prior: previousAns, bindings, seed: state, nextSeed: state, value: previousAns,
      special: data.display, display: data.display, values: data.values, exact: null,
    };
    // An indexed result is written into the formula as digits. The engine
    // would read them as typed, although the stored result was rounded.
    const typed = data.expression === source && !/\b(?:FResult|RResult|SimResult|PlyResult)\[/.test(source);
    const indexed = sexagesimalInput(data.expression, previousAns).replace(
      /\b(FResult|RResult|SimResult|PlyResult)\[(\d+),(\d+)\]/g,
      (_, key, r, c) => {
        const value = bindings[key]?.[Number(r) - 1]?.[Number(c) - 1];
        if (value == null) throw Error(t("sci.invalid"));
        return "(" + value + ")";
      },
    );
    const scalarBindings = Object.fromEntries(
      Object.entries(bindings).filter(([, v]) => typeof v === "string" && !v.endsWith("i")),
    );
    const command = await worksheetCommand(indexed, {
      lists: listData,
      registers,
      seed: state,
      series: position,
      angleUnit: unit,
      bindings: { ...scalarBindings, Ans: previousAns.endsWith("i") ? "0" : previousAns },
      complexAns: previousAns.endsWith("i"),
      exact: exacts,
      rounding: round.to,
    });
    if (command)
      return {
        source,
        unit,
        prior: previousAns,
        bindings,
        seed: state,
        value: String(command.value ?? previousAns),
        special: command.value === undefined ? command.display : "",
        exact: null,
        display: command.display,
        nextSeed: command.seed ?? state,
        nextSeries: command.series,
        destination: command.destination,
        destinationValues: command.destinationValues,
        values: command.values, outputs: command.outputs,
        sampled: command.sampled, warnings: command.warnings ?? [], limitations: command.limitations ?? [],
        method: command.method ?? null, arithmeticTier: command.arithmeticTier ?? null, exactness: command.exactness ?? null,
      };
    const distribution = {};
    // The x key reads the uppercase memory in a scalar calculation. Keep
    // graph variables, solver arguments and names such as xInv independent.
    const scalar = Object.hasOwn(bindings, "X") ? indexed.replace(/[A-Za-z_][A-Za-z_0-9]*/g,
      name => name === "x" ? "X" : name) : indexed;
    const reduced = await reduceCatalogExpression(scalar, unit, previousAns, scalarBindings, distribution, exacts, round.to);
    const root = mathDocument(reduced);
    const complexAns = previousAns.endsWith("i");
    const complexSource = substituteScientificBindings(reduced, bindings);
    const hasExplicitImaginary = (complexAns && /\bans\b/i.test(reduced)) || hasComplexInput(complexSource);
    const allowComplexExtension = complexMode !== "real";
    let r = null;
    if (hasExplicitImaginary) {
      r = await evaluateComplex();
    } else {
      r = await engineCall("calc.scientific.document", {
        version: 1,
        root,
        bindings: {
          ...scalarBindings,
          Ans: complexAns ? "0" : previousAns,
        },
        exact: exacts,
        angleUnit: unit,
        requestedRepresentation: "decimal",
        ...roundingFor(reduced, round.to),
      });
      if (r.ok !== "true" && allowComplexExtension) {
        const complexReply = await evaluateComplex();
        if (complexReply.ok === "true") {
          r = complexReply;
        }
      }
    }
    if (r.ok !== "true") {
      const failure = Error(r.error?.message === "Unexpected character ':'." ?
        t("sci.separateCalculations") : scientificErrorMessage(r.error));
      if (root.kind === "expression" && root.source === source) {
        failure.source = source;
        failure.span = r.error?.span;
      }
      throw failure;
    }
    const value = String(r.result.value);
    return {
      source,
      unit,
      prior: previousAns,
      bindings,
      seed: state,
      nextSeed: state,
      value,
      special: "",
      exact: typed && reduced === scalar ? (r.result.exact ?? null) : null,
      display: value,
      arithmeticTier: distribution.method ? "mixed" : r.result.arithmeticTier ?? "decimal34",
      precision: distribution.method ? null : r.result.precision ?? null,
      method: distribution.method ?? r.result.method ?? null,
      exactness: distribution.method ? "approximate" : r.result.exactness ?? (r.result.exact != null ? "exact" : null),
      warnings: distribution.note ? [distribution.note, ...(r.result.warnings ?? [])] : r.result.warnings ?? [],
      limitations: r.result.limitations ?? [],
    };

    async function evaluateComplex() {
      const args = { expression: complexSource, ans: previousAns };
      const reply = await engineCall("calc.complex.eval", { expression: reduced, angleUnit: unit,
        bindings: { ...usedBindings(reduced, bindings), Ans: previousAns }, exact: exacts });
      // Older engines reject the added fields. Their radian evaluator remains
      // valid for radian sessions and expressions independent of angular units.
      if (reply.error?.code === "invalid_request" &&
          (unit === "rad" || !/\b(?:a?sin|a?cos|a?tan|arg)\s*\(/i.test(complexSource)))
        return engineCall("calc.complex.eval", args);
      return reply;
    }
  }
  function makeCapsule(row) {
    return { angleUnit: row.unit, numberFormat, resultFormat, complexMode, seed: row.seed, arithmeticTier: row.arithmeticTier ?? null,
      method: row.method ?? null, exactness: row.exactness ?? null, displayPolicy: { ...displayPolicy },
      warnings: [...(row.sampled ? [t("lcd.sampledRoots")] : []), ...[row.warnings, row.limitations].flatMap(v =>
        Array.isArray(v) ? v.map(w => typeof w === "string" ? w : JSON.stringify(w)) : v ? [String(v)] : [])],
      ...(row.irr ? { irr: row.irr } : {}),
      ...(row.series ? { series: row.series } : {}),
      ...(row.nextSeries ? { nextSeries: row.nextSeries } : {}),
      bindingsSnapshot: structuredClone(row.bindings) };
  }
  async function calculateSource(source, unit, previousAns, request) {
    const { ticket, save, approximate, target, epoch } = request;
    if (epoch !== worksheetEpoch) return;
    try {
      const idx = target === null ? null : target - worksheetStart;
      const edited = idx === null ? null : worksheetRows[idx];
      if (idx !== null && !edited) throw Error(t("sci.invalid"));
      const listEdit = listBook.beginWorksheet({ fromCalculate: true });
      const draftLists = listEdit.lists;
      const replay = worksheetReplay();
      const arrays = worksheetArrayReplay(liveRegisters());
      const answers = distributionReplay(worksheetRows, idx, variableData);
      const liveSymbols = Object.fromEntries(symbols);
      const bindings = {
        ...referencedResults(source, answers.values()),
        ...(edited ? answers.kept(edited, source) : liveSymbols),
      };
      const exacts = edited ? exactClaims(edited.exacts) : proofs.claims(previousAns, symbols);
      const decimals = edited ? decimalNames(edited.decimalInputs) : proofs.decimals(previousAns, symbols);
      let row = await computeRow(source, unit, edited?.prior ?? previousAns, bindings, edited?.seed ?? seed, {
        ...draftLists,
        ...edited?.readLists,
      }, request.functions, edited?.functionGraph, edited ? edited.series ?? null : series, arrays.at(edited), exacts, decimals,
        { to: request.rounding, last: edited ? edited.ansIsLast ?? !worksheetRows[idx - 1]?.special : ansIsLast });
      const reads = (line, sourceLists) =>
        Object.fromEntries(
          [...line.matchAll(/List\s*(2[0-6]|1\d|[1-9]|Ans)\b/gi)]
            .map((m) => (m[1].toLowerCase() === "ans" ? "Ans" : m[1]))
            .map((id) => [id, sourceLists[id]])
            .filter(([, v]) => v),
        );
      row.readLists = reads(source, { ...draftLists, ...edited?.readLists });
      row.capsule = makeCapsule(row);
      const first = row,
        replacements = [row],
        changedLists = {};
      const applyLists = (result, original) => {
        // Leave the live file untouched until the whole suffix is valid.
        // Replaying a store can update earlier readers, but never a list
        // manually replaced or cleared between rows, or in another file.
        const old = original?.destination;
        if (old && old !== result.destination && original.readLists?.[old])
          changedLists[old] = original.readLists[old];
        if (result.values) changedLists.Ans = result.values;
        if (result.destination) changedLists[result.destination] = result.destinationValues;
        // Older sessions don't record file switches or manual overwrites.
        // Keep those rows readable, but don't infer permission to rewrite
        // a numbered list from an incomplete sequence of writes.
        if (!original) result.manualLists = [];
        else if (original.manualLists) {
          result.manualLists = original.manualLists;
          for (const id of result.manualLists) delete changedLists[id];
        } else if (Object.keys(changedLists).some(id => id !== "Ans"))
          throw Error(t("sci.replayConflict"));
      };
      applyLists(row, edited);
      const advance = index => replay.advance(row, worksheetRows[index], writesAfter[index],
        worksheetRows[index + 1]?.bindings ?? liveSymbols);
      const historyOutputs = row.outputs;
      advance(edited ? idx : worksheetRows.length);
      answers.advance(row, edited ? idx : worksheetRows.length);
      if (edited) {
        for (let i = idx + 1; i < worksheetRows.length; i++) {
          const later = answers.reading(worksheetRows[i], i);
          const atRow = { ...draftLists, ...later.readLists, ...changedLists };
          row = await computeRow(later.source, later.unit, row.value, replay.bindingsAt(later.bindings),
            row.nextSeed, atRow, null, later.functionGraph, row.nextSeries ?? null, arrays.at(later),
            exactClaims({ ...replay.exactsAt(later.exacts), Ans: answerExact(row) }),
            replay.decimalsAt(later.decimalInputs, row),
            { to: savedRounding(later), last: !row.special });
          advance(i);
          answers.advance(row, i);
          row.capsule = makeCapsule(row);
          row.readLists = reads(later.source, atRow);
          replacements.push(row);
          applyLists(row, later);
        }
      }
      if (epoch !== worksheetEpoch) return;
      if (save) {
        if (request.revision !== manualRevision) throw Error(t("sci.replayConflict"));
        listEdit.apply(changedLists);
        storeRegisters(arrays.result());
        replay.commit(symbols, proofs);
        answers.commit(variableData);
        graph.setVariables(symbols);
        if (!edited) writesAfter = [...writesAfter, ""].slice(-30);
        const updated = (edited ? worksheetRows.slice(0, idx) : worksheetRows).concat(replacements.map(worksheetHistoryRow));
        worksheetStart += Math.max(0, updated.length - 30);
        worksheetRows = updated.slice(-30);
        if (ticket === exprRevision && editingRow !== null) {
          editingRow = null;
          refreshTitle();
        }
        seed = row.nextSeed;
        series = row.nextSeries ?? null;
      }
      ans = row.value;
      ansIsLast = !row.special;
      proofs.set("Ans", ans, answerExact(row), worksheetDecimalInput(row));
      // An intervening Undo may have restored a previous answer. An older
      // request can advance Ans, but cannot make that selection answer-ready.
      if (ticket !== exprRevision && !sameAnswer()) resultCaret = null;
      const value = first.value;
      if (ticket === exprRevision) {
        forcedFraction = expandedDigits = null;
        const followReplay = edited && request.inPlace;
        const visible = followReplay ? row : first;
        displayedRow = save ? worksheetRows[followReplay || !edited ? worksheetRows.length - 1 : idx] : null;
        inlineCorrection = false;
        if (followReplay) {
          expression.value = visible.source;
          expression.setSelectionRange(visible.source.length, visible.source.length);
          changeAngle(visible.unit);
        }
        canonical = visible.value;
        exact = visible.exact;
        useRowGraph(visible);
        worksheetText = visible.special;
        evaluated = true;
        if (awaitingResult === request && (target === null || followReplay) && sameAnswer() &&
            expression.selectionStart === expression.selectionEnd)
          resultCaret = expression.selectionEnd;
        showResultNotes(visible.capsule);
        expression.removeAttribute("aria-invalid");
        chooseFormat(approximate ? "decimal" : resultFormat, approximate);
        if (companionTab !== "calculate") drawCompanionList();
      } else {
        // A newer edit owns the input, but a completed row is now available.
        paintLcdRows();
        lcdRows.revealCurrent();
        refreshWorksheet();
      }
      showLatestAns();
      continueInput(request);
      if (save) {
        session.schedule();
        // A 999-value result fits a history snapshot once. Keep the full
        // answer in result for Copy and restore. Summarize the visible line.
        const summary = worksheetPreview(first.special);
        const decimalInputs = proofs.decimals(ans, symbols).filter(name => name !== "Ans");
        if (worksheetDecimalInput(first)) decimalInputs.push("Ans");
        const inputs = {
          expression: source,
          ...normalOrderTag(source),
          angleUnit: unit,
          complexMode,
          ans: first.prior,
          canonical: value,
          capsule: first.capsule, exact: first.exact,
          ...(summary === first.special ? { special: first.special } : {}),
          ...(first.functionGraph ? { functionGraph:first.functionGraph } : {}),
          bindings: Object.fromEntries(symbols),
          exacts: exactClaims({ ...proofs.claims(ans, symbols), Ans: answerExact(first) }),
          ...(decimalInputs.length ? { decimalInputs } : {}),
          ...(first.arithmeticTier ? { arithmeticTier: first.arithmeticTier } : {}),
          ...(first.precision != null ? { precision: first.precision } : {}),
        };
        const view = answerForm(source, complexMode, value) === "polar" && polarForms.peek(value, first.exact, unit);
        const proven = view ? view.exact : first.exact;
        const result =
          first.special || (proven && resultFormat === "exact" && !approximate ? proven : first.display);
        const instrumentState = {
          version: 1, mode: "runmat", settings: settings(), inputs, result,
          steps: [source + worksheetRelation(first.capsule, first.functionGraph) + (summary || first.display)],
        };
        if (historyOutputs) saveDistributionHistory(instrumentState, historyOutputs);
        await recordHistory({
          tool: "scientific",
          calculator: "scientific",
          surface,
          expression: source,
          result: summary || result,
          inputs,
          instrumentState,
        });
      }
    } catch (e) {
      if (awaitingResult === request) awaitingResult = null;
      if (ticket === exprRevision) {
        graphSource.hidden = true;
        rejectedInput = { source, range: errorRange(source, e) };
        showCalculationError(e.message);
        expression.setAttribute("aria-invalid", "true");
        revealWorksheetLine(error);
        refreshWorksheet();
      }
    }
  }
  function evaluate(save = true, previousAns = null, approximate = false) {
    entryNotice.hidden = true;
    if (save && waitingForAnswer()) {
      const queue = awaitingResult.queue;
      if (queue.length && !queue.at(-1).submit && queue.length < expression.maxLength)
        queue.push({ submit: true, approximate });
      return pending;
    }
    editFormula();
    const written = tidyRounding(expression.value);
    // Show the line as it is worked out, so that more can be typed after it.
    if (save && written !== expression.value) mathEditor.insert(written, { replace: true });
    const source = normalizeExpressionNumbers(written),
      unit = angleUnit,
      ticket = ++exprRevision;
    if (!source.trim()) return Promise.resolve();
    // Bind the edit destination at submission. Resolve Ans only when preceding
    // calculations finish so queued expressions can still build on one another.
    const request = { ticket, save, approximate, target: save ? editingRow : null, inPlace: inlineCorrection,
      functions:hasFunctionVariable(source) ? graph.functionBank() : null,
      epoch: worksheetEpoch, revision: manualRevision,
      rounding: displayRounding(numberFormat, displayPolicy) };
    // EXE commits a selected template slot too. Collapse that selection
    // at submission so Up reviews the result and a following operator uses Ans.
    if (save && expression.selectionStart !== expression.selectionEnd && getPostResultMode() !== "edit")
      expression.setSelectionRange(expression.selectionEnd, expression.selectionEnd);
    if (save && expression.selectionStart === expression.selectionEnd) {
      // Keep a following keystroke inside the formula, never after the
      // destination letter. Set the caret before queuing even a rapid EXE.
      const store = worksheetStore(expression.value);
      if (store && expression.selectionEnd === expression.value.length &&
          (editingRow !== null || getPostResultMode() === "edit"))
        expression.setSelectionRange(store.end, store.end);
      request.caret = expression.selectionEnd;
      request.queue = [];
      awaitingResult = request;
    }
    pending = pending
      .catch(() => {})
      .then(() => calculateSource(source, unit, previousAns ?? ans, request));
    return pending;
  }
  function changeTab(next) {
    if (!LCD_TABS[app].includes(next) && !(graphApp() && next === "parameters")) return;
    if (app === "graph3d" && aux.has(app)) {
      aux.get(app).chooseTab(next);
      return;
    }
    if (graphApp() && ["functions", "parameters"].includes(tab) && next !== tab && graph.commitDraft?.(next))
      return;
    if (app === "stat" && next === "result") forms.get(app)?.syncStatistics();
    if (next === "result" && !results.has(app) && forms.has(app) && !forms.get(app).restoring()) {
      forms.get(app).recalculate();
      return;
    }
    if (["result", "table"].includes(next) && aux.has(app) && next !== tab) {
      aux.get(app).calculate(false, true);
      return;
    }
    if (next !== "parameters") graphReturn = null;
    tab = next;
    if (graphApp() || app === "calculate") followInstrument();
    lastTabs.set(app, tab);
    render();
  }
  function setApp(next, requested) {
    if (!LCD_TABS[next]) return;
    started = true;
    if (next !== app) aux.get(app)?.unmount?.();
    lastTabs.set(app, tab);
    graphReturn = null;
    graphFullscreen = false;
    // A view change keeps the worksheet draft and its edit destination together.
    wrapNext = false;
    dismissAll();
    modifier = "";
    app = next;
    // Launching Calculate always lands on an editable sheet. History is
    // a destination the user opens explicitly, never a remembered editor.
    tab = requested || (app === "calculate" ? "worksheet" : app === "base" ? "parameters" : lastTabs.get(app))
      || (app === "graph" ? "graph" : LCD_TABS[app][0]);
    if (!LCD_TABS[app].includes(tab)) tab = LCD_TABS[app][0];
    followInstrument();
    render();
    onSubmodeChanged?.(app === "calculate" ? "run" : app === "graph" && tab === "table" ? "table" : app);
  }
  function setMode(mode) {
    if (mode === "run") setApp("calculate", "worksheet");
    else if (mode === "table") setApp("graph", "table");
    else setApp(mode, mode === "graph" ? "graph" : undefined);
  }
  function showForm(kind) {
    if (!forms.has(kind)) {
      const host = el("div", { className: "lcd-form-host" });
      formHosts.set(kind, host);
      forms.set(
        kind,
        mountScienceForm(kind, host, {
          angleUnit: () => angleUnit,
          settings,
          bindings: () => Object.fromEntries(symbols),
          capsule: result => makeCapsule({unit:angleUnit, seed, bindings:Object.fromEntries(symbols), ...result}),
          readList: (id) => listBook.read(listBook.active(), id).values,
          listFile: () => listBook.active(),
          storeList,
          registerWrite: noteRegisterWrite,
          changed: () => session.schedule(),
          complexMode: () => complexMode,
          quartiles: () => quartiles,
          fractionResult: () => fractionResult,
          decimal: (x) => textbookDecimal(x, numberFormat, displayPolicy),
          preview() {
            results.delete(kind);
          },
          publish(k, result, request, restoring) {
            // Publishing a stored view (e.g. after switching tabs) cannot
            // overwrite the most recent calculation with an old result.
            if (k === "distribution" && request) {
              const values = distributionResults(request, result.data);
              if (!restoring) {
                for (const [name, value] of Object.entries(values)) {
                  if (value === null) delete variableData[name];
                  else variableData[name] = value;
                }
                distributionOutside(worksheetRows, values);
                noteManualWrite("");
                session.schedule();
              }
              result.outputs = values;
            }
            if (!restoring && k === "stat") {
              publishVariable("Xbar", result.data?.mean);
              publishVariable("R2", result.data?.r2 ?? result.data?.rSquared);
            }
            if (!restoring && k === "equation" && result.data?.roots)
              publishVariable(
                "PlyResult",
                result.data.roots.map((z) => [
                  String(z.im) === "0" ? z.re : z.re + (String(z.im).startsWith("-") ? "" : "+") + z.im + "i",
                ]),
              );
            if (!restoring && k === "equation" && result.data?.values && !result.data.coverage)
              publishVariable(
                "SimResult",
                result.data.values.map((v) => [v]),
              );
            results.set(k, result);
            if (app === k && (!restoring || tab === "result")) {
              tab = "result";
              lastTabs.set(app, tab);
              render();
            }
          },
          recordHistory,
          surface,
        }),
      );
    }
    recoverForm(kind, forms.get(kind));
    if (kind === "stat") {
      const form = forms.get(kind);
      form.syncStatistics();
      if (tab === "result" && !results.has(kind) && !form.restoring()) {
        tab = "parameters";
        lastTabs.set(kind, tab);
      }
    }
    const answer = tab === "result" && results.get(kind);
    if (tab === "result" && !answer && forms.get(kind).restoring()) {
      content.replaceChildren(el("div", { text: t("lcd.result") + " …", attrs: { role: "status" } }));
      return;
    }
    content.replaceChildren(answer ? answer.node : formHosts.get(kind));
    if (kind === "distribution" && answer?.outputs) {
      const row = el("div", { className: "distribution-reuse" });
      for (const [name, value] of Object.entries(answer.outputs)) {
        if (value === null || JSON.stringify(value) !== JSON.stringify(variableData[name])) continue;
        const caption = t("sci.distributionRecall", { name });
        const button = lcdButton("", () => {
          setApp("calculate", "worksheet");
          insert(name);
        }, { title: caption, "aria-label": caption });
        button.dataset.resultName = name;
        button.append(el("bdi", { text: name, attrs: { dir: "ltr" } }), el("span", {
          text: "↗", attrs: { "aria-hidden": "true" },
        }));
        row.append(button);
      }
      if (row.childElementCount) content.append(row);
    }
    if (kind === "equation" && answer?.reviseSolver) {
      const action = lcdButton(t("sci.solveEdit"), () => {
        changeTab("coefficients");
        const lower = byId("sci-equation-lower");
        (lower?.value ? lower : byId("sci-equation-x0"))?.focus();
      });
      action.dataset.solverEdit = "true";
      content.append(el("div", { className: "distribution-reuse" }, [action]));
    }
    if (kind === "calculus" && answer?.reviseArea) {
      const action = lcdButton(t("sci.breaks"), () => {
        changeTab("parameters");
        byId("sci-calculus-breakpoints")?.focus();
      });
      action.dataset.areaReview = "breakpoints";
      content.append(el("div", { className: "distribution-reuse" }, [action]));
    }
    if (answer?.details) content.append(answer.details);
  }
  function render(refreshPlot = true, languageChange = false) {
    if (languageChange && !entryNotice.hidden) refuseEntry(entryNotice.dataset.reason);
    if (languageChange && resultNotes && !error.classList.contains("hidden")) showResultNotes(resultNotes);
    if (!graphApp()) graph.unmount();
    if (app === "calculate") {
      sheet.hidden = tab === "history";
      if (sheet.hidden) {
        viewport.append(sheet);
        historyView(content);
      } else {
        content.replaceChildren(sheet);
        paintValue();
      }
    } else if (graphApp()) graph.mount(content, app, tab, refreshPlot && isToolActive());
    else if (inStatLab()) dataLab().render(content, tab, languageChange);
    else if (["sheet", "recursion", "inequality", "base"].includes(app) || extraApps.has(app)) {
      const id = app;
      if (!aux.has(id)) {
        const hooks = {
          openChoices,
          focusDeckField,
          storeVariable: (name, value) => {
            symbols.set(name, String(value));
            noteManualWrite(name);
            session.schedule();
          },
          storeCell: async (address, value) => {
            setApp("sheet", "cells");
            return aux.get("sheet").storeCell(address, String(value));
          },
          insertValue: (value) => {
            setApp("calculate", "worksheet");
            insert(String(value));
          },
          storeList,
          listBook,
          bindings: () => Object.fromEntries(symbols),
          openListEditor: () => setApp("stat", "lists"),
          setSheetAngle: unit => {changeAngle(unit);session.schedule();},
          writeTable: async (cell, rows) => {
            const previousTab = tab;
            setApp("sheet", "cells");
            const accepted = await aux.get("sheet").storeTable(cell, rows);
            if (!accepted) setApp(id, previousTab);
            else session.schedule();
            return accepted;
          },
          readList: (id) => listBook.read(listBook.active(), id).values,
          publishVariable,
          openTool,
          changed: () => session.schedule(),
          angle: () => angleUnit,
          changeTab: (next) => {
            if (app === id) {
              tab = next;
              lastTabs.set(id, next);
              render();
            }
          },
          record: (kind, data, result, diagnostics = {}) =>
            recordHistory({
              tool: "scientific",
              calculator: "scientific",
              surface,
              expression: title(kind),
              result,
              inputs: { workbench: kind, ...data, capsule: makeCapsule({ unit: angleUnit, seed,
                bindings: Object.fromEntries(symbols), ...diagnostics }) },
            }),
        };
        const factory = {
          database: createDatabaseApp,
          financial: createFinancialApp,
          probsim: createProbSimApp,
          graph3d: createGraph3dApp,
          geometry: createGeometryApp,
        }[id];
        aux.set(id, factory ? factory(hooks) : createLcdApp(id, hooks));
      }
      recoverForm(id, aux.get(id));
      aux.get(id).render(content, tab, languageChange);
    } else showForm(app);
    applyInstrumentDisplay(lcd, screenStyle);
    card.dataset.lcdApp = app;
    card.dataset.lcdTab = tab;
    softbar.hidden = graphFullscreen && graphApp() && tab === "graph" && !lcdScreenStack.length;
    card.classList.toggle("lcd-fullscreen", softbar.hidden);
    drawChrome();
    drawOverlay();
    drawCompanionList(languageChange);
    session.schedule();
  }
  const lcdTitle = el("bdi", { attrs: { dir: "auto" } });
  const statusTitle = el("strong", {}, [lcdTitle]);
  function refreshTitle() {
    if (settingsIndex() >= 0) lcdTitle.textContent = t("sci.barSettings");
    else if (lcdScreenStack.at(-1)?.kind === "home") lcdTitle.textContent = t("sci.home");
    else if (canAssign() && worksheetRows[editIndex()])
      lcdTitle.textContent = t("sci.editRow", { row: editIndex() + 1 });
    else lcdTitle.textContent = title();
  }
  // One shortcut decision serves both keyboard dispatch and spoken names.
  // The first twelve letter positions work directly in a numbered LCD menu.
  function optionShortcut(key) {
    const index = LCD_ALPHA_KEYS.indexOf(key);
    if (index >= 0 && (index < 12 || modifier === "alpha" || modifier === "a-lock")) {
      return String.fromCharCode(65 + index);
    }
    return /^[0-9]$/.test(key) ? key : "";
  }
  function refreshKeyNames(announce = true) {
    const top = lcdScreenStack.at(-1);
    const sleeping = top?.kind === "sleep";
    const menu = Boolean(top && !sleeping);
    hw.setModifier(sleeping ? "" : modifier, {
      sleeping, menu, announce: announce && !sleeping, assign: canAssign(),
      variable: graphApp() && !top ? activeField()?.dataset.graphVariable : null,
      toggleFormat: formatKey === "toggle",
      pinAction: top?.kind === "recent" && top.items[top.index]?.token ? pinLabel(top.items[top.index]) : null,
      shortcut: menu ? id => {
        const code = optionShortcut(id);
        return code ? top.items[top.shortcuts.indexOf(code)]?.label : null;
      } : null,
    });
  }
  let shutdownTimer;
  function displayPower(sleeping) {
    const next = sleeping ? "off" : "on";
    if (card.dataset.lcdPower === next) return;
    card.dataset.lcdPower = next;
    if (!lcd) return;
    lcd.dataset.power = next;
    lcd.inert = sleeping;
    window.clearTimeout(shutdownTimer);
    if (sleeping) {
      // The instrument is already off. ON can interrupt the mark immediately.
      lcd.setAttribute("data-signature", "");
      shutdownTimer = window.setTimeout(() => lcd.removeAttribute("data-signature"), 900);
    } else {
      lcd.removeAttribute("data-signature");
    }
  }
  function drawChrome() {
    const top = lcdScreenStack.at(-1);
    const sleeping = top?.kind === "sleep";
    displayPower(sleeping);
    status.inert = sleeping;
    softbar.inert = sleeping;
    status.setAttribute("aria-hidden", String(sleeping));
    softbar.setAttribute("aria-hidden", String(sleeping));
    byId("sciAlphaBtn")?.setAttribute("aria-pressed", String(!sleeping && (modifier === "alpha" || modifier === "a-lock")));
    byId("sciShiftMirrorBtn")?.setAttribute("aria-pressed", String(!sleeping && modifier === "shift"));
    refreshKeyNames();
    if (surface !== "mini") byId("companionSettingsBtn").disabled = sleeping;
    if (sleeping) {
      status.replaceChildren();
      softbar.replaceChildren();
      return;
    }
    refreshTitle();
    status.replaceChildren(
      el("span", { text: { deg: "Deg", rad: "Rad", grad: "Grad" }[activeAngle()] }),
      el("span", { text: policyLabel() }),
      el("span", { text: complexMode === "real" ? "Real" : complexMode === "rect" ? "a+bi" : "r∠θ" }),
      el("b", { text: modifier.toUpperCase() }),
      statusTitle,
    );
    if (settingsIndex() >= 0) {
      softbar.replaceChildren(
        lcdButton("▲", () => navigate("up"), { "aria-label": t("sci.cursorUp") }),
        lcdButton(t("db.back"), () => leaveSettings(false)),
        lcdButton(t("action.done"), () => leaveSettings(true)),
        lcdButton("▼", () => navigate("down"), { "aria-label": t("sci.cursorDown") }),
      );
      return;
    }
    if (top?.kind === "capture") {
      softbar.replaceChildren(
        lcdButton("▲", () => navigate("page-up"), { "aria-label": t("sci.cursorUp") }),
        lcdButton(t("db.back"), back),
        lcdButton(t("sci.selectAll"), () => {
          const text = byId("sciScreenText");
          text.focus({ preventScroll: true });
          text.select();
        }),
        lcdButton("▼", () => navigate("page-down"), { "aria-label": t("sci.cursorDown") }),
      );
      return;
    }
    if (top?.kind === "home") {
      softbar.replaceChildren(
        lcdButton("|←", () => navigate("left"), { "aria-label": t("sci.cursorLeft") }),
        lcdButton(t("lcd.apps"), () => drawOverlay(true), { "aria-pressed": "true" }),
        lcdButton(t("palette.hintOpen"), () => activate(top)),
        lcdButton("→|", () => navigate("right"), { "aria-label": t("sci.cursorRight") }),
      );
      return;
    }
    if (app === "stat" && tab === "setup" && statLab?.inSummary()) {
      const shown = statLab.summaryVisible();
      softbar.replaceChildren(
        tabArrow("|←", -1),
        lcdButton(nameOfTab("setup"), () => { if (shown) stepTab(-1); }, { "aria-pressed": String(!shown) }),
        lcdButton(nameOfTab("result"), () => { if (!shown) stepTab(1); }, { "aria-pressed": String(shown) }),
        tabArrow("→|", 1),
      );
      return;
    }
    const tabs = LCD_TABS[app],
      index = Math.max(0, tabs.indexOf(tab));
    const names = tabs.slice(Math.min(index, tabs.length - 2), Math.min(index, tabs.length - 2) + 2);
    softbar.replaceChildren(
      tabArrow("|←", -1),
      ...names.map((k) =>
        lcdButton(
          nameOfTab(k),
          () => {
            if (!lcdScreenStack.length) changeTab(k);
          },
          { "aria-pressed": String(k === tab) },
        ),
      ),
      tabArrow("→|", 1),
    );
  }
  function adjacentTab(delta) {
    if (app === "stat" && tab === "setup" && delta > 0 && statLab?.summaryVisible()) return undefined;
    const tabs = LCD_TABS[app];
    if (app === "graph" && tab === "parameters" && graph.reviewingWindow())
      return delta < 0 ? "functions" : "graph";
    const index = tabs.indexOf(tab) + delta;
    // Distribution proceeds from inputs to results. Its arrows stop at each end.
    return app === "distribution" ? tabs[index] : tabs[(index + tabs.length) % tabs.length];
  }
  function tabArrow(label, delta) {
    const previous = delta < 0;
    const name = lcdScreenStack.length
      ? t(previous ? "sci.cursorLeft" : "sci.cursorRight")
      : t(previous ? "sci.keyPrev" : "sci.keyNext");
    const button = lcdButton(label, () => stepTab(delta), { "aria-label": name });
    button.disabled = !lcdScreenStack.length && !adjacentTab(delta);
    return button;
  }
  function stepTab(delta) {
    if (lcdScreenStack.length) {
      navigate(delta < 0 ? "left" : "right");
      return;
    }
    if (app === "stat" && tab === "setup" && statLab?.stepSummary(delta)) return;
    const next = adjacentTab(delta);
    if (next) changeTab(next);
  }
  function frame(kind, label, items, focus = true, selected, origin) {
    if (app === "dynamic") graph.stop();
    if (lcdScreenStack.at(-1)?.label === label) return;
    if (!lcdScreenStack.length) {
      const f = (app === "database" && aux.get(app)?.current()) || activeField();
      opener = f ? { node: f, start: f.selectionStart, end: f.selectionEnd, direction: f.selectionDirection } : null;
    }
    // A Database letter picker can span two pages. Enter the page containing
    // the existing letter so confirming twice cannot silently retarget a store.
    const present = items.findIndex(item => item.present);
    if (present >= 0) selected = present;
    if (origin !== "graph-answers" && items.length > LCD_OPTION_KEYS.length) {
      if (present >= 20) selected = 20;
      const tail = items.slice(20);
      items = [...items.slice(0, 20), { label: tail[0].label + " …", items: tail }];
    }
    const index = kind === "home" ? Math.max(0, LCD_APPS.findIndex(([id]) => id === app)) : 0;
    // Reserve zero for additions so existing category numbers keep working.
    const functions = origin === "variable" && app === "calculate" && tab === "worksheet"
      ? functionOptions(graph.functionBank(), insert) : [];
    if (functions.length) {
      items = [...functions, ...items];
      selected ??= 1;
    }
    const includeLastList = kind === "list-slots" && listBook.answer();
    if (includeLastList) {
      items = [{ label: "List Ans", run: () => insert("List Ans") }, ...items];
      selected = 1;
    }
    const shortcuts = origin === "graph-answers" ? "" : kind === "catalog" || kind === "list-result" || includeLastList || origin === "settings" || functions.length
      ? "0" + LCD_OPTION_KEYS : LCD_OPTION_KEYS;
    lcdScreenStack.push({ kind, label, items, shortcuts, index: selected ?? index, origin });
    drawChrome();
    drawOverlay(focus);
  }
  function dismissAll() {
    lcdScreenStack.length = 0;
    syncSettingPanel();
    if (!independent && ["home", "variable"].includes(companionTab)) companionTab = followedView();
    overlay?.remove();
    overlay = null;
    content.inert = false;
    displayPower(false);
    status.inert = false;
    softbar.inert = false;
    status.setAttribute("aria-hidden", "false");
    softbar.setAttribute("aria-hidden", "false");
  }
  function back() {
    if (settingsIndex() >= 0) return leaveSettings(false);
    if (!lcdScreenStack.length) {
      if (app === "calculate" && tab === "worksheet" && expression.getAttribute("aria-invalid") === "true") {
        error.classList.add("hidden");
        expression.removeAttribute("aria-invalid");
        editFormula();
        leaveReview();
        focusWithoutSoftKeyboard(expression);
        if (rejectedInput?.range && rejectedInput.source === normalizeExpressionNumbers(expression.value))
          expression.setSelectionRange(...rejectedInput.range);
        rejectedInput = null;
        paintValue();
        revealWorksheetLine(expression);
        refreshWorksheet();
        return;
      }
      if (app === "calculate" && tab === "worksheet" && inlineCorrection && editingRow !== null &&
          !waitingForAnswer()) {
        clearWorksheetEntry(true);
        return;
      }
      if (app === "graph" && graph.traceBack()) return;
      if (inStatLab() && statLab.back()) return;
      if (aux.get(app)?.back?.()) return;
      if (app === "calculate" && tab === "history") {
        changeTab("worksheet");
        return;
      }
      if (tab === "result" && !graphApp()) {
        tab = LCD_TABS[app][0];
        render();
        return;
      }
      if (app === "graph" && tab === "parameters" && graph.reviewingWindow()) {
        changeTab("functions");
        return;
      }
      if (graphReturn && graphApp() && tab === "parameters") {
        const previous = graphReturn;
        graphReturn = null;
        tab = previous.tab;
        lcdScreenStack.push(...previous.stack);
        render();
        drawOverlay(true);
        return;
      }
      home();
      return;
    }
    const closing = lcdScreenStack.pop();
    if (!independent && (closing.kind === "home" || closing.origin === "variable")) {
      followInstrument();
      drawCompanionList();
    }
    drawChrome();
    drawOverlay(true);
    if (!lcdScreenStack.length && opener?.node.isConnected) {
      focusWithoutSoftKeyboard(opener.node);
      if (opener.start !== null && opener.node.setSelectionRange)
        opener.node.setSelectionRange(opener.start, opener.end, opener.direction);
    }
  }
  function catalogChoice(token) {
    const label = app === "calculate" && tab === "worksheet" && isCatalogOperator(token)
      ? catalogOperatorLabel(token, expression, followsAnswer() || waitingForAnswer()) : token;
    return { label, token, run: () => insertFromCatalog(token) };
  }
  function catalogLists() {
    return {
      label: t("bundle.list"),
      rows: () => LIST_REDUCTIONS.map(op => ({
        label: op,
        rows: () => {
          // Read the active file once and only when choosing a register.
          const lists = listBook.registers();
          return LIST_REGISTERS.map(id => ({
            ...catalogChoice(op + "(List " + id + ")"),
            label: t("bundle.list") + " " + localizeDigits(String(id)),
            count: lists[id].length,
          }));
        },
      })),
    };
  }
  function historyChoices() {
    return catalogHistory.length
      ? orderedCatalogHistory(catalogHistory).map(item => catalogChoice(item.token))
      : [{ label: t("db.back"), back: true }];
  }
  function pinLabel({ token, label }) {
    const active = catalogHistory.find(item => item.token === token)?.pinned;
    return t(active ? "sci.unpinTemplate" : "sci.pinTemplate", { token: label });
  }
  function updatePin(button, choice) {
    const active = catalogHistory.find(item => item.token === choice.token)?.pinned;
    button.setAttribute("aria-pressed", String(active));
    button.title = pinLabel(choice);
    button.setAttribute("aria-label", t("sci.pinTemplate", { token: choice.label }));
  }
  function selectRecent(f, index, pin = false) {
    f.index = index;
    const list = byId("sciLcdMenu");
    for (const [i, row] of Array.from(list.children).entries()) {
      row.firstElementChild.setAttribute("aria-current", String(i === index));
      for (const control of row.children) control.tabIndex = i === index ? 0 : -1;
    }
    const row = list.children[index];
    (pin ? row.lastElementChild : row.firstElementChild).focus({ preventScroll: true });
    revealOption(list, index, false);
    refreshKeyNames(false);
  }
  function toggleCatalogPin(f, index, pin = false) {
    const token = f.items[index]?.token;
    if (!token) return;
    catalogHistory = catalogHistory.map(item =>
      item.token === token ? { token, pinned: !item.pinned } : item);
    // Preserve the cursor and scroll position until History reopens.
    const list = byId("sciLcdMenu");
    const control = list.children[index].querySelector(".catalog-pin");
    updatePin(control, f.items[index]);
    selectRecent(f, index, pin);
    session.schedule();
  }
  function catalogRow(f, i, button) {
    const choice = f.items[i];
    const row = el("div", { className: "catalog-row" });
    button.replaceChildren(el("bdi", { text: choice.label, attrs: { dir: "ltr" } }));
    const pin = lcdButton("", () => toggleCatalogPin(f, i, true), {
      tabindex: i === f.index ? "0" : "-1",
    });
    pin.className = "catalog-pin";
    const icon = buildIcon("pin");
    icon.setAttribute("viewBox", "7 7 34 34");
    pin.append(icon);
    updatePin(pin, choice);
    row.append(button, pin);
    return row;
  }
  function drawOverlay(focus = false) {
    if (settingPanel?.wantsFocus() || settingPanel?.active() &&
      byId("sciRightWorkbench").contains(document.activeElement)) focus = false;
    syncSettingPanel();
    overlay?.remove();
    overlay = null;
    const f = lcdScreenStack.at(-1);
    content.inert = Boolean(f);
    if (!f) return;
    overlay = el("div", {
      className: "lcd-overlay lcd-" + f.kind,
      attrs: { role: ["home", "recent", "capture"].includes(f.kind) ? "group" : "menu", "aria-label": f.label },
    });
    overlay.dataset.menu = f.label;
    if (f.kind === "sleep") {
      viewport.append(overlay);
      return;
    }
    // The HOME tile is a destination. Use the whole display for its menu
    // and current values. A shortcut over an active worksheet can stay compact.
    const fullSettings = settingsIndex() > 0 && lcdScreenStack[settingsIndex() - 1].kind === "home";
    if (fullSettings) overlay.classList.add("lcd-settings-page");
    if (f.kind !== "home" && !(fullSettings && f.origin === "settings"))
      overlay.append(el("header", { text: f.label }));
    if (settingsIndex() >= 0 && f.origin !== "settings" && startError && f.items[0]?.key === "start") {
      overlay.append(el("div", {
        className: "catalog-hint", text: t("modal.settings.saveError"), attrs: { role: "alert" },
      }));
    }
    if (f.kind === "capture") {
      const text = el("textarea", {
        id: "sciScreenText", value: snapshot,
        attrs: { readonly: "", "aria-label": f.label, dir: "auto", inputmode: "none", spellcheck: "false" },
      });
      overlay.append(text);
      viewport.append(overlay);
      if (focus) text.focus({ preventScroll: true });
      return;
    }
    if (f.kind === "recent" && !catalogHistory.length)
      overlay.append(el("div", { className: "catalog-hint", text: t("sci.catalogEmpty") }));
    const list = el("div", {
      className: "lcd-menu-items",
      id: f.kind === "home" ? "sciHomeGrid" : "sciLcdMenu",
    });
    f.items.forEach((item, i) => {
      const b = lcdButton(
        item.label,
        () => {
          f.index = i;
          activate(f);
        },
        {
          "aria-label": item.label,
          "aria-current": String(i === f.index),
          tabindex: i === f.index ? "0" : "-1",
        },
      );
      if (f.kind === "home") {
        b.dataset.app = LCD_APPS[i][0];
        b.replaceChildren(instrumentGlyph(LCD_APPS[i][2]), el("span", { text: item.label }));
      }
      if (settingsIndex() >= 0 && item.key) {
        b.dataset.setting = item.key;
        if (item.key === "exponent") b.replaceChildren(el("bdi", { text: item.label, attrs: { dir: "ltr" } }));
        if (fullSettings && item.detail && item.items) {
          b.append(el("bdi", { className: "lcd-setting-value", text: item.detail }));
          b.setAttribute("aria-label", item.label + ", " + item.detail);
        }
        if (item.pressed) b.append(el("span", { className:"lcd-check", text:" ✓", attrs:{ "aria-hidden":"true" } }));
      }
      if (typeof item.pressed === "boolean") b.setAttribute("aria-pressed", String(item.pressed));
      if (f.shortcuts[i]) {
        b.setAttribute("aria-keyshortcuts", f.shortcuts[i]);
        if (showOptionNumbers) b.dataset.option = f.shortcuts[i];
      }
      // Keep literal formulas and symbols in input order, including an
      // unmatched opening parenthesis. Localized labels keep the menu direction.
      if (item.token && (item.label === item.token || isCatalogOperator(item.token)))
        b.replaceChildren(el("bdi", { text: item.label, attrs: { dir: "ltr" } }));
      if (item.coordinate) b.replaceChildren(el("bdi", { className: "ig-answer", text:item.label, attrs:{ dir:"ltr" } }));
      // A right-to-left menu must never reverse the conversion direction.
      if (item.unitCode) {
        b.replaceChildren(el("span", {}, [
          el("bdi", { text: item.unitCode, attrs: { dir: "ltr" } }), item.label.slice(item.unitCode.length),
        ]));
      }
      if (item.count !== undefined) {
        const count = "n = " + localizeDigits(String(item.count));
        b.append(el("bdi", { className: "lcd-setting-value", text: count, attrs: { dir: "ltr" } }));
        b.setAttribute("aria-label", item.label + ", " + count);
      }
      if (item.copyText && item.value) {
        b.replaceChildren(
          el("span", { text: t("action.copy") }),
          el("bdi", { className: "lcd-list-number", text: item.value, attrs: { dir: "ltr" } }),
        );
      }
      if (item.items || item.history || item.rows) {
        b.setAttribute("aria-haspopup", "menu");
        b.append(el("span", { className: "lcd-chevron", text: "›" }));
      }
      list.append(f.kind === "recent" && item.token ? catalogRow(f, i, b) : b);
    });
    overlay.append(list);
    viewport.append(overlay);
    if (focus || f.index > 0) revealOption(list, f.index, focus);
  }
  function revealOption(list, index, focus) {
    const active = list.children[index];
    if (!active) return;
    if (focus) (active.querySelector("button") ?? active).focus({ preventScroll: true });
    // Reveal only inside the LCD. Never scroll the page to move the cursor.
    const row = active.getBoundingClientRect();
    const box = list.getBoundingClientRect();
    if (row.top < box.top) list.scrollTop += row.top - box.top;
    else if (row.bottom > box.bottom) list.scrollTop += row.bottom - box.bottom;
  }
  function selectOption(shortcut) {
    const f = lcdScreenStack.at(-1);
    const index = f?.shortcuts.indexOf(shortcut) ?? -1;
    if (!f || index < 0 || index >= f.items.length) return false;
    f.index = index;
    modifier = "";
    activate(f, true);
    return true;
  }
  function activate(f, keypad = false) {
    const item = f.items[f.index];
    if (!item) return;
    if (item.back) return back();
    // Keep HOME underneath Settings. Returning must reveal the same tile,
    // with the underlying application, selection and draft still intact.
    if (f.kind === "home" && LCD_APPS[f.index][0] === "settings") {
      syncHomeHighlight();
      return openSettings(0, true);
    }
    if (item.copyText) return copyListValue(item.copyText);
    if (item.rows) return frame("menu", item.label, item.rows());
    if (item.history) return frame("recent", item.label, historyChoices());
    if (item.items) {
      // Start a list of settings at the top. Only a group of alternatives
      // should open on the current value, never on an unrelated toggle.
      const chosen = settingsIndex() >= 0 &&
        (item.key === "number" || item.items.every(it => typeof it.pressed === "boolean"))
        ? item.items.findIndex(it => it.pressed) : -1;
      frame(item.section ?? "menu", item.label, item.items, true, Math.max(0, chosen));
      return;
    }
    if (settingsIndex() >= 0) {
      // Option numbers and the direction pad keep the settings list
      // available for the next change. A direct click in a companion
      // or touch picker remains a quick one-step selection.
      const root = settingsIndex();
      const returnToList = keypad && !item.stay && lcdScreenStack.length > root + 1;
      if (returnToList) lcdScreenStack.length = root + 1;
      else if (!item.stay) leaveSettings(true);
      item.run?.();
      if (item.stay || returnToList) updateSettings(true);
      return;
    }
    const previous = graphApp() && f.kind === "menu" ? { tab, stack: [...lcdScreenStack] } : null;
    dismissAll();
    item.run?.();
    if (previous && tab === "parameters") graphReturn = previous;
    drawChrome();
  }
  function navigate(key) {
    const f = lcdScreenStack.at(-1);
    if (!f) return false;
    if (f.kind === "sleep") return true;
    if (f.kind === "capture") {
      const text = byId("sciScreenText");
      if (["ok", "exe", "left"].includes(key)) back();
      else if (text && ["up", "down", "page-up", "page-down"].includes(key)) {
        const line = parseFloat(getComputedStyle(text).lineHeight) || 16;
        const distance = key.startsWith("page-") ? Math.max(line, text.clientHeight - line) : line;
        text.scrollTop += key.endsWith("up") ? -distance : distance;
      }
      return true;
    }
    if (key === "ok" || key === "exe" || (key === "right" && f.kind !== "home")) {
      activate(f, true);
      return true;
    }
    if (key === "left" && f.kind !== "home") {
      back();
      return true;
    }
    const step = f.kind === "home" ? 4 : 1,
      delta = { left: -1, right: 1, up: -step, down: step, "page-up": -4, "page-down": 4 }[key];
    if (delta !== undefined) {
      const row = Math.floor(f.index / 4) * 4;
      const inRow = f.kind === "home" && (key === "left" || key === "right");
      // Use the same single-step wrap as Settings for the catalog hierarchy.
      // Do not cycle in History, a worksheet, a grid or on a page jump.
      const catalog = f.kind === "catalog" || (f.kind === "menu" && lcdScreenStack.some(s => s.kind === "catalog"));
      const cycle = (settingsIndex() >= 0 || catalog) && f.items.length && (key === "up" || key === "down");
      f.index = cycle ? (f.index + delta + f.items.length) % f.items.length : Math.min(
        inRow ? Math.min(row + 3, f.items.length - 1) : f.items.length - 1,
        Math.max(inRow ? row : 0, f.index + delta),
      );
      if (f.kind === "recent" && f.items[f.index].token) {
        selectRecent(f, f.index, document.activeElement?.classList.contains("catalog-pin"));
        return true;
      }
      const grid = f.origin === "graph-answers" ? byId("sciLcdMenu") : f.kind === "home" && byId("sciHomeGrid");
      if (grid) {
        // Keep the same nodes and scroll offset across key repeats.
        const previous = grid.querySelector('[aria-current="true"]');
        previous?.setAttribute("aria-current", "false");
        previous?.setAttribute("tabindex", "-1");
        grid.children[f.index].setAttribute("aria-current", "true");
        grid.children[f.index].tabIndex = 0;
        revealOption(grid, f.index, true);
        if (f.kind === "home") syncHomeHighlight();
      } else drawOverlay(true);
    }
    return true;
  }
  function home(focus = true, selected) {
    modifier = "";
    dismissAll();
    frame(
      "home",
      t("sci.home"),
      LCD_APPS.map(([id]) => ({ label: title(id), run: () => setApp(id) })),
      focus,
      selected,
    );
    if (!independent) {
      followInstrument();
      drawCompanionList();
    }
  }
  function distributionVariables(fromCatalog) {
    const choice = token => fromCatalog ? catalogChoice(token) : { label: token, run: () => insert(token) };
    return {
      label: t("sci.distribution"),
      items: DISTRIBUTION_NAMES.map(name => {
        const value = variableData[name];
        if (Array.isArray(value)) return {
          label: name + "   { " + localizeDigits(String(value.length)) + " }",
          items: [choice(name), choice(name + "[□]")],
        };
        const number = value === undefined ? "—" : localizeDigits(textbookDecimal(value, numberFormat, displayPolicy));
        return { ...choice(name), label: name + "   " + number };
      }),
    };
  }
  function variables() {
    const scalar = [...ALPHA_REGISTERS];
    return [
      ...scalar.map((id) => ({
        label: id + "   " + (symbols.get(id) ?? "—"),
        items: [
          { label: t("lcd.insert"), run: () => insert(id, false, "register") },
          {
            label: id + " ← Ans",
            run: () => {
              symbols.set(id, ans);
              noteManualWrite(id);
              proofs.set(id, ans, proofs.claims(ans, symbols).Ans, proofs.decimals(ans, symbols).includes("Ans"));
              drawCompanionList();
              session.schedule();
            },
          },
          ...(symbols.has(id)
            ? [
                {
                  label: t("action.clear"),
                  run: () => {
                    symbols.delete(id);
                    noteManualWrite(id);
                    drawCompanionList();
                    session.schedule();
                  },
                },
              ]
            : []),
        ],
      })),
      {
        label: t("lcd.variableData"),
        items: [distributionVariables(false), ...Object.entries({
          Xbar: "x̄",
          R2: "r²",
          FResult: "F Result",
          RResult: "R Result",
          SimResult: "Sim Result",
          PlyResult: "Ply Result",
        }).map(([id, label]) => ({
          label:
            label +
            "   " +
            (Array.isArray(variableData[id])
              ? variableData[id].length + "×" + (variableData[id][0]?.length ?? 0)
              : (variableData[id] ?? "—")),
          run: () => insert(id),
        }))],
      },
      {
        label: "List 1–26", section: "list-slots",
        items: scalar.map((_, i) => ({ label: "List " + (i + 1), run: () => insert("List " + (i + 1)) })),
      },
      { label: "Ans   " + ans, run: () => insert("Ans", false, "register") },
      ...(getMemoryBank()?.slots || []).map((s, i) => ({
        label: "M" + (i + 1) + "   " + s.value,
        run: () => insert(s.value),
      })),
      ...["Mat", "Vct"].map(prefix => {
        const slots = liveRegisters()[prefix.toLowerCase()] ?? {};
        return { label: prefix + " A–Z", items: [...scalar, ...(slots.Ans ? ["Ans"] : [])].map(id => {
          const token = prefix + " " + id;
          const value = slots[id];
          const size = value ? (prefix === "Mat" ? value.length + "×" + value[0].length : "1×" + value.length) : "—";
          return { label: token + "   " + localizeDigits(size), run: () => insert(token) };
        }) };
      }),
    ];
  }
  // FORMAT on a list uses its confirmed entries. A later replay can leave
  // List Ans pointing at a different row, so never read it for this view.
  function inspectList(items, original = worksheetText) {
    const label = t("bundle.list") + " · " + localizeDigits(String(items.length));
    // Build only the visible level. At most three selections reach any row.
    function range(from, to) {
      const count = to - from;
      const step = count > 100 ? 100 : count > 10 ? 10 : 1;
      const choices = [];
      for (let i = from; i < to; i += step) {
        const end = Math.min(i + step, to);
        const start = localizeDigits(String(i + 1));
        if (step > 1) {
          choices.push({
            label: t("sci.rowRange", { start, end: localizeDigits(String(end)) }),
            rows: () => range(i, end),
          });
        } else {
          const value = "[" + start + "] " + localizeDigits(items[i]);
          choices.push({ label: t("action.copy") + " " + value, value, copyText: items[i] });
        }
      }
      return choices;
    }
    frame("list-result", label, [
      { label: t("sci.copyAnswer"), copyText: original },
      ...range(0, items.length),
    ]);
  }
  async function copyListValue(text) {
    const menu = overlay;
    const button = menu?.querySelector('button[aria-current="true"]');
    const focused = button && document.activeElement === button;
    const ok = await copyToClipboard(text);
    if (!menu || overlay !== menu) return;
    if (focused && document.activeElement === document.body) button.focus({ preventScroll: true });
    const feedback = ok ? t("action.copied") : t("sci.copyFailed");
    hw.announce(feedback);
    const header = menu.querySelector("header");
    if (!header) return;
    const title = menu.dataset.menu;
    header.textContent = feedback;
    window.setTimeout(() => {
      if (overlay === menu && header.textContent === feedback) header.textContent = title;
    }, ok ? 1500 : 4000);
  }
  function chooseFormat(format, temporary = false, explicit = false) {
    const reverse = format === "reverseEng";
    const stepping = explicit && evaluated && !worksheetText && (format === "eng" || reverse);
    const continuing = resultFormat === "eng" && !approximateDisplay;
    const next = reverse ? (continuing ? engStep - 1 : -1) : (continuing ? engStep + 1 : 0);
    engStep = stepping ? Math.max(-10, Math.min(10, next)) : 0;
    if (reverse) format = "eng";
    if (explicit) {
      // FORMAT changes this fraction. The next EXE follows the standing choice.
      forcedFraction = ["exact", "improper", "mixed"].includes(format) ? displayedRow : null;
      forcedFormat = format;
      if (forcedFraction) format = "exact";
    }
    approximateDisplay = temporary;
    if (!temporary) resultFormat = format;
    dmsText = null;
    paintValue();
    refreshWorksheet();
    if (evaluated && !worksheetText && format === "dms") {
      const ticket = exprRevision;
      engineCall("calc.scientific.format", {
        value: { expression: canonical },
        representation: "sexagesimal",
        angleUnit,
        digits: 6,
      }).then((r) => {
        if (ticket === exprRevision && !worksheetText && !approximateDisplay && resultFormat === "dms") {
          if (r.ok === "true") {
            display.hidden = false;
            exactDisplay.hidden = true;
            dmsText = r.result.linearText;
            showNumericText(dmsText);
          } else {
            showCalculationError(scientificErrorMessage(r.error));
          }
          revealWorksheetLine(r.ok === "true" ? display : error);
          refreshWorksheet();
        }
      });
    }
  }
  function policyLabel() {
    const value = { NORM: displayPolicy.norm, FIX: displayPolicy.fixDigits, SCI: displayPolicy.sciDigits }[numberFormat];
    return numberFormat + (value === undefined ? "" : " " + value);
  }
  function readPolicy(policy) {
    for (const [key, min, max] of [["norm", 1, 2], ["fixDigits", 0, 9], ["sciDigits", 1, 10]]) {
      const n = policy?.[key];
      if (Number.isInteger(n) && n >= min && n <= max) displayPolicy[key] = n;
    }
  }
  const displayDefaults = { font: "classic", size: 100, light: 100 };
  let plotStyle = { ...plotDefaults };
  let screenStyle = { ...displayDefaults };
  let explicitSettings = false;
  let startError = false;
  function refreshStartChoice(saved = true) {
    startError = !saved;
    if (settingsIndex() >= 0) updateSettings(overlay?.contains(document.activeElement));
    if (!saved) hw.announce(t("modal.settings.saveError"));
  }
  const settingsIndex = () => lcdScreenStack.findIndex(f => f.origin === "settings");
  const settingPanel = surface === "mini" ? null : createSettingPanel({
    select(index) {
      if (index === null) {
        hw.flash("settings");
        explicitSettings = true;
        if (settingsIndex() < 0) showMenu("settings", 0, false);
        else drawOverlay();
        return;
      }
      const top = lcdScreenStack.at(-1);
      if (settingsIndex() < 0 || !top?.items[index]) return;
      top.index = index;
      activate(top);
    },
    move(index) {
      const top = lcdScreenStack.at(-1);
      if (settingsIndex() < 0 || !top?.items[index]) return;
      top.index = index;
      drawOverlay();
    },
    back: () => leaveSettings(false),
    done: () => leaveSettings(true),
  });
  function screenOptions() {
    return {
      ...screenStyle,
      numbers: showOptionNumbers, holdDelete,
      start: getStartScreen(), startError,
      angle: activeAngle(),
      number: numberFormat, policy: policyLabel(),
      calculate: app === "calculate", fractionResult, rootPi, engineeringSymbols,
      complex: { complex: "rect", "a+bi": "rect" }[complexMode] || complexMode,
      enlarged: hw.enlarged(),
      exponent: exponentKey, format: formatKey,
      graph: app === "graph", confirm: confirmGraphWindow, tableWithGraph,
      plot: graphApp() ? plotStyle : null,
      quartiles: app === "stat" ? quartiles : null,
    };
  }
  function syncSettingPanel() {
    if (!settingPanel) return;
    const index = settingsIndex();
    if (index < 0) explicitSettings = false;
    const show = index >= 0 && (!independent || explicitSettings);
    const root = lcdScreenStack[index];
    const preview = show && index < lcdScreenStack.length - 1 ? root.items[root.index]?.key : null;
    const wasActive = settingPanel.active();
    settingPanel.render(show ? lcdScreenStack.at(-1) : null, show && screenOptions(),
      preview === "display", preview === "plot" ? graph.preview : null);
    if (wasActive !== show) syncPanelControls();
  }
  function openSettings(selected, focus) {
    if (settingsIndex() >= 0) return leaveSettings(true);
    startError = false;
    frame("menu", t("sci.barSettings"), instrumentSettingItems(screenOptions(), applySetting), focus, selected, "settings");
  }
  function leaveSettings(all) {
    const index = settingsIndex();
    if (index < 0) return;
    const inPanel = settingPanel?.wantsFocus() || settingPanel?.active() &&
      byId("sciRightWorkbench").contains(document.activeElement);
    lcdScreenStack.length = all ? index : lcdScreenStack.length - 1;
    drawChrome();
    drawOverlay(!inPanel);
    if (settingsIndex() >= 0) return;
    // A menu opened over HOME returns there. Do not make a new worksheet
    // just to close a display preference, including on touch devices.
    if (!inPanel && !lcdScreenStack.length && opener?.node.isConnected) {
      focusWithoutSoftKeyboard(opener.node);
      if (opener.start !== null && opener.node.setSelectionRange)
        opener.node.setSelectionRange(opener.start, opener.end, opener.direction);
    }
  }
  function updateSettings(focus) {
    const start = settingsIndex();
    if (start < 0) return;
    let items = instrumentSettingItems(screenOptions(), applySetting);
    // Replace the menu frames as a unit so both screens have current labels,
    // current check marks and the same highlighted shortcut.
    for (let i = start; i < lcdScreenStack.length; ++i) {
      const f = lcdScreenStack[i];
      const parent = lcdScreenStack[i - 1];
      if (i > start) items = parent.items[parent.index].items;
      lcdScreenStack[i] = { ...f, items, label: i === start ? t("sci.barSettings") : parent.items[parent.index].label };
    }
    drawChrome();
    drawOverlay(focus);
  }
  function changeAngle(unit) {
    if (unit === angleUnit) return;
    angleUnit = unit;
    for (const [id, form] of forms) {
      const pending = form.running();
      const submittedHere = app === id && pending && !form.restoring();
      const hadAnswer = results.has(id);
      if (!form.angleChanged()) continue;
      // A draft stays a draft. EXE and a visible answer follow the same
      // unit even if a worksheet recall changed it from another app.
      if (hadAnswer || pending) {
        if (submittedHere) lastTabs.set(id, tab = "result");
        form.recalculate(false, true).then(() => {
          if (unit !== angleUnit || form.running()) return;
          if (!results.has(id)) {
            // A formula can be defined in degrees but not in radians.
            // Return to its inputs with the reason from this calculation.
            if (lastTabs.get(id) === "result") lastTabs.set(id, LCD_TABS[id][0]);
            if (app === id && tab === "result") changeTab(LCD_TABS[id][0]);
          }
          if (companionTab === id) drawCompanionList();
        });
      }
      if (app === id && tab === "result") render(false);
      else if (companionTab === id) drawCompanionList();
    }
  }
  function applySetting(key, value) {
    switch (key) {
      case "enlarge":
        hw.enlarge(value);
        if (settingPanel && byId("sciRightWorkbench").getAttribute("aria-modal") === "true") onLaunchFromCompanion?.();
        break;
      case "angle":
        changeAngle(value);
        graphAngle = value;
        graph.setAngle(value);
        if (app === "graph3d") aux.get(app)?.angleChanged();
        paintValue();
        refreshWorksheet();
        break;
      case "number": {
        const [mode, digits] = value;
        numberFormat = mode;
        if (mode !== "ENG") displayPolicy[{ FIX: "fixDigits", SCI: "sciDigits", NORM: "norm" }[mode]] = digits;
        paintValue();
        refreshWorksheet();
        break;
      }
      case "fractionResult": case "rootPi": case "engineeringSymbols":
        if (key === "fractionResult") {
          fractionResult = value;
          if (["mixed", "improper"].includes(resultFormat)) resultFormat = "exact";
        } else if (key === "rootPi") rootPi = value;
        else engineeringSymbols = value;
        forcedFraction = expandedDigits = null;
        paintValue();
        refreshWorksheet();
        break;
      case "complex":
        complexMode = value;
        if (app === "complex") forms.get("complex")?.show?.();
        paintValue();
        refreshWorksheet();
        break;
      case "start":
        saveStartScreen(value).then(saved => {
          if (!saved) refreshStartChoice(false);
        });
        return;
      case "numbers": showOptionNumbers = value; break;
      case "holdDelete": holdDelete = value; break;
      case "exponent": exponentKey = value; break;
      case "format": formatKey = value; break;
      case "quartiles":
        quartiles = savedQuartileMethod(value);
        statLab?.quartilesChanged();
        forms.get("stat")?.quartilesChanged();
        break;
      case "window": confirmGraphWindow = value; break;
      case "tableWithGraph":
        tableWithGraph = value;
        graph.resetTableWindow();
        break;
      case "axes": case "grid": case "labels": case "coordinates": case "equations":
        plotStyle[key] = value;
        graph.restyle();
        break;
      case "resetPlot":
        plotStyle = { ...plotDefaults };
        graph.restyle();
        break;
      case "font": case "size": case "light": screenStyle[key] = value; break;
      case "resetDisplay": screenStyle = { ...displayDefaults }; break;
      default: return;
    }
    applyInstrumentDisplay(lcd, screenStyle);
    if (key === "number" || key === "fractionResult") forms.get("matrix")?.formatInverse(null);
    if (key === "numbers" && companionTab === "home") drawCompanionList();
    drawChrome();
    session.schedule();
  }
  function simplifyFraction() {
    if (!canAssign() || waitingForAnswer()) return;
    // A previous step may have reduced the visible fraction, while its
    // formula still contains the original terms. Preserve the new terms.
    const fraction = evaluated && worksheetText ? worksheetText : expression.value;
    if (!fractionTerms(normalizeExpressionNumbers(fraction))) return refuseEntry("sci.simplifyFraction");
    // Wait for EXE. A divisor can follow the command and Undo should
    // restore both the original source and its cursor.
    if (!mathEditor.insert(fraction + "▶Simp", { replace: true })) return refuseEntry();
    focusWithoutSoftKeyboard(expression);
  }

  async function factorResult(line) {
    // Read the selected result directly. Recalling it would also replace the
    // current formula, angle and editing target. Ans must stay unchanged.
    const special = line ? line.row.special : worksheetText;
    const raw = line ? line.row.value : evaluated && canonical;
    const value = special ? null : boundedDecimalInteger(raw, 2, 999999999999);
    const title = t("lcd.factor");
    if (value === null) {
      const label = t("sci.integerRange", { min: localizeDigits("2"), max: localizeDigits("999999999999") });
      frame("menu", title, [{ label, run: () => {} }]);
      return;
    }
    const ticket = exprRevision;
    const epoch = worksheetEpoch;
    const data = await engineCall("calc.worksheet", { action: "factor", value });
    if (!isToolActive() || lcdScreenStack.length || app !== "calculate" ||
        exprRevision !== ticket || worksheetEpoch !== epoch || lcdRows.selected() !== line) return;
    const label = data.ok === "true"
      ? localizeDigits(data.result.factors.map(([p, n]) => p + (n > 1 ? "^" + n : "")).join(" × "))
      : t("sci.invalid");
    frame("menu", title + " · " + localizeDigits(String(value)), [{ label, run: () => {} }]);
  }

  function showMenu(key, selected, focus = true) {
    if (key === "settings") return openSettings(selected, focus);
    if (settingsIndex() >= 0) leaveSettings(true);
    if (app === "stat" && key === "tools") {
      frame("menu", t("sci.tools"), LCD_TABS.stat.filter(k => k !== "result").map(k => ({
        label: nameOfTab(k), run: () => changeTab(k),
      })));
      return;
    }
    if (["graph3d", "geometry"].includes(app) && key === "tools") {
      frame("menu", t("sci.tools"), aux.get(app).tools());
      return;
    }
    if (app === "base" && key === "catalog") {
      const choices = aux.get("base").baseCatalog();
      frame("menu", t("sci.catalog"), choices.map(([label, entries]) => ({
        label: t(label), items: entries.map(([name, text]) => ({ label: name, run: () => insert(text) })),
      })));
      return;
    }
    const line = canAssign() ? lcdRows.selected() : null;
    const special = line ? line.row.special || "" : worksheetText;
    const base = { label: t("lcd.baseN"), run: () => setApp("base") };
    const menus = {
      variable: [t("lcd.variables"), variables()],
      format: [
        t("sci.format"),
        [
          ["exact", "sci.formatExact"],
          ["decimal", "sci.formatDecimal"],
          ["improper", "lcd.improper"],
          ["mixed", "sci.formatMixed"],
          ["eng", "sci.formatEng"],
          ["dms", "lcd.dms"],
          ["reverseEng", "sci.reverseEng"],
        ]
          .filter(
            ([k]) =>
              !["exact", "improper", "mixed"].includes(k) ||
              (preferredExact(exact, "exact") && (k === "exact" || /^-?\d+\/\d+$/.test(exact))),
          )
          .map(([k, label]) => ({ label: t(label), run: () => chooseFormat(k, false, true) })),
      ],
      catalog: [
        t("sci.catalog"),
        [
          { label: t("label.history"), history: true },
          ...SCIENTIFIC_CATALOG.map(([k, tokens]) => {
            const items = tokens.map(catalogChoice);
            if (k === "lcd.variableData")
              return { label: t(k), section: "catalog", items: [distributionVariables(true), ...items] };
            if (k === "sci.distribution") return { label: t(k), items: distributionMenu(tokens, catalogChoice) };
            // Not kept in the catalog history, which older versions check word by word.
            if (k === "sci.complex") items.push(...COMPLEX_CONVERSIONS.map(catalogChoice));
            return { label: t(k), items };
          }),
          {
            label: t("lcd.symbols"),
            items: CATALOG_SYMBOLS.map(catalogChoice),
          },
          base,
          // Existing catalog shortcuts stay in place after copying.
          ...(snapshot ? [{ label: t("lcd.capture"), section: "capture", items: [] }] : []),
          ...(app === "calculate" && tab === "worksheet"
            ? [catalogUnitMenu(t, insertFromCatalog), catalogLists()] : []),
        ],
      ],
      tools: [
        t("sci.tools"),
        graphApp()
          ? graph.tools(app)
          : [
              { label: t("sci.calculus"), run: () => setApp("calculus") },
              { label: t("sci.complex"), run: () => setApp("complex") },
              base,
              ...(app === "calculate" && !worksheetListItems(special) && !special.startsWith("[")
                ? [
                    {
                      label: t("lcd.factor"),
                      run: () => factorResult(line),
                    },
                    {
                      label: "▶Simp",
                      run: simplifyFraction,
                    },
                  ]
                : []),
              ...(app === "sheet" ? aux.get(app)?.tools() ?? [] : []),
              ...worksheetChoices(),
            ],
      ],
    };
    const [label, items] = menus[key];
    if (key === "catalog") frame("catalog", label, items, true, catalogHistory.length ? 0 : 1);
    else frame("menu", label, items, focus, selected, key);
    if (key === "variable" && !independent) {
      followInstrument();
      drawCompanionList();
    }
  }
  function openChoices(control) {
    frame(
      "menu",
      control.closest("label")?.querySelector("span")?.textContent || t("sci.operation"),
      [...control.options]
        .filter((o) => !o.disabled)
        .map((o) => ({
          label: o.textContent,
          present: control.dataset.dbControl === "variable" && o.selected,
          run: () => {
            control.value = o.value;
            control.dispatchEvent(new Event("change", { bubbles: true }));
            control.dispatchEvent(new Event("input", { bubbles: true }));
            focusWithoutSoftKeyboard(control);
          },
        })),
    );
  }
  content.addEventListener("mousedown", (ev) => {
    if (ev.button !== 0 || ev.target.tagName !== "SELECT" || ev.target.disabled) return;
    ev.preventDefault();
    openChoices(ev.target);
  });
  function changeFocus(key, from) {
    const nodes = inStatLab() ? Array.from(content.querySelectorAll("input, textarea, select, button, summary"))
      .filter(node => !node.disabled && node.getClientRects().length) : focusableWithin(content);
    if (!nodes.length) return;
    const idx = nodes.indexOf(from);
    focusDeckField(nodes[Math.max(0, Math.min(nodes.length - 1, idx + (key === "up" ? -1 : 1)))]);
  }
  // The typeset expression, editable source and spoken version describe
  // one line. Copy it once in the syntax accepted by the calculator.
  function answerText(screen) {
    // A typeset fraction may occupy two lines. Its single-line label
    // carries the division sign and the row boundaries of a matrix.
    // Read only the visible answer, without replacing nodes on the LCD.
    const text = screen.innerText;
    const exact = screen.querySelector(".vector-exact[aria-label], .matrix-scroll > .book-matrix[aria-label]");
    if (!exact?.getClientRects().length) return text;
    const layout = exact.innerText.trim();
    const label = exact.getAttribute("aria-label");
    if (!layout || !label || !text.startsWith(layout)) return text;
    return label + text.slice(layout.length);
  }
  async function copyScreenText() {
    const worksheet = !overlay && sheet.parentElement === content && !sheet.hidden;
    let text;
    if (worksheet) {
      const source = expression.value;
      const answer = expression.getAttribute("aria-invalid") === "true" ? ""
        : !exactDisplay.hidden ? exactDisplay.getAttribute("aria-label")
        : !display.hidden ? display.textContent : "";
      text = [
        source,
        answer !== source && answer,
        !graphSource.hidden && graphSource.textContent,
        !latestAns.hidden && latestAns.textContent,
        !error.classList.contains("hidden") && error.textContent,
      ].filter(Boolean).join("\n");
    } else {
      // A menu covers the previous worksheet. Never copy through it.
      text = byId("sciScreenText")?.value ?? answerText(overlay || content);
    }
    snapshot = text.length <= 4096 ? text : text.slice(0, 4095).replace(/[\uD800-\uDBFF]$/, "") + "…";
    // Pasting the screen's consecutive lines into one field could join
    // the expression and result into a different number.
    if (!overlay) clipboard = worksheet ? expression.value || (display.hidden ? "" : display.textContent) : snapshot;
    hw.announce(t("math.copyScreen"));
    try {
      await navigator.clipboard?.writeText(snapshot);
    } catch {
      // The text remains available in CATALOG if the host refuses a write.
    }
  }

  function selectionMenu(field) {
    const { selectionStart: start, selectionEnd: end, selectionDirection: direction } = field;
    if (start === null || start === end) return;
    const selected = field.value.slice(start, end);
    const restore = () => {
      focusWithoutSoftKeyboard(field);
      field.setSelectionRange(start, end, direction);
    };
    // Copy and Cut share the instrument's private buffer with SHIFT + decimal.
    const actions = [{ label: t("sci.keyCopy"), run() {
      clipboard = selected;
      restore();
    } }];
    if (field === expression) actions.push({ label: t("sci.cut"), run() {
      restore();
      if (field.value.slice(start, end) === selected && mathEditor.insert("")) clipboard = selected;
    } });
    frame("menu", t("sci.keyCopy"), actions);
  }

  // A single AC on a restored blank draft must never erase the worksheet.
  // Only a second consecutive AC can clear it. TOOLS also offers confirmation.
  let clearArmedUntil = 0;

  function clearWorksheetEntry(cancel = false) {
    // On the LCD the user is replacing an existing row. Clearing its text
    // must not silently move the next EXE to the end of the worksheet.
    // Back or a second AC in the empty slot cancels without committing.
    // History's separate editor keeps AC as its one-step cancel.
    const inRow = inlineCorrection && editingRow !== null;
    if (!inRow || cancel || !expression.value || waitingForAnswer()) {
      inlineCorrection = false;
      editingRow = null;
    }
    wrapNext = false;
    expression.value = "";
    expression.dispatchEvent(new Event("input", { bubbles: true }));
    canonical = "0";
    exact = null;
    refreshTitle();
    paintValue();
    // Cancelling a row must never arm a clear of the entire worksheet.
    if (!inRow && worksheetRows.length) clearArmedUntil = performance.now() + 2000;
  }

  // Ordinary editing only. SHIFT+DEL is INS, ALPHA has its own keys, and menus, dialogs,
  // result lists, a list cell or a pending EXE get one action per press.
  function eraseTarget() {
    if (modifier || clipAnchor !== null || lcdScreenStack.length || !isToolActive() ||
        waitingForAnswer() || document.activeElement?.dataset.statCell ||
        document.querySelector(".modal-backdrop:not(.hidden)")) return null;
    if (app === "calculate" && tab !== "worksheet") return null;
    const field = activeField();
    if (!field || !["text", "search", "textarea"].includes(field.type) || field.disabled || field.readOnly ||
        (field !== expression && !field.getClientRects().length)) return null;
    // A tap still belongs to this field when repeat is off or the caret starts at zero.
    return { field, repeat: holdDelete && field.value.length > 0 && field.selectionEnd > 0 };
  }

  function dispatch(key, meta = null) {
    entryNotice.hidden = true;
    const repeatClear = key === "ac" && performance.now() < clearArmedUntil;
    clearArmedUntil = 0;
    if (key !== "on" && lcdScreenStack.at(-1)?.kind === "sleep") return;
    lastDeckInputWasTouch = Boolean(meta?.touch);
    const beforeKey = document.activeElement;
    blurSoftKeyboardIfNeeded();
    if (browseWorksheet(key)) return;
    if (!["tools", "up", "down", "page-up", "page-down"].includes(key) && !lcdScreenStack.length) lcdRows.release();
    if (!lcdScreenStack.length && app === "calculate" && tab === "worksheet" &&
        ["left", "right", "up", "down", "delete"].includes(key)) {
      if (["left", "right", "delete"].includes(key) && queueEdit(key)) return;
      editFormula();
      leaveReview();
    }
    if (clipAnchor !== null && !lcdScreenStack.length && modifier !== "shift") {
      const field = activeField();
      if (field === expression && (key === "left" || key === "right")) {
        const edge = field.selectionDirection === "backward" ? field.selectionStart : field.selectionEnd;
        const cursor = Math.max(0, Math.min(field.value.length, edge + (key === "left" ? -1 : 1)));
        field.setSelectionRange(Math.min(clipAnchor, cursor), Math.max(clipAnchor, cursor), cursor < clipAnchor ? "backward" : "forward");
        return;
      }
      if (field === expression && key === "back") {
        // Cancel an unfinished selection at the original cursor. Leaving
        // it active would replace those digits on the next keypress.
        field.setSelectionRange(clipAnchor, clipAnchor);
        clipAnchor = null;
        return;
      }
      if (key !== "shift") clipAnchor = null;
      if (field === expression && (key === "ok" || key === "exe")) {
        selectionMenu(field);
        return;
      }
    }
    if (key === "on") {
      const wasSleeping = lcdScreenStack.at(-1)?.kind === "sleep";
      dismissAll();
      modifier = "";
      error.classList.add("hidden");
      expression.removeAttribute("aria-invalid");
      if (wasSleeping) {
        hw.announce(t("sci.powerOn"));
        const start = getStartScreen();
        if (start === "home") {
          render(false);
          home();
          return;
        }
        if (start === "calculate") {
          setApp("calculate", "worksheet");
          focusWithoutSoftKeyboard(expression);
          return;
        }
      }
      render();
      focusWithoutSoftKeyboard(activeField());
      return;
    }
    if (key === "tools" && lcdScreenStack.at(-1)?.kind === "recent") {
      const f = lcdScreenStack.at(-1);
      toggleCatalogPin(f, f.index);
      return;
    }
    if (!lcdScreenStack.length && app === "matrix" && tab === "parameters") {
      const register = beforeKey?.closest(".matrix-register[open]");
      const closeRegister = key === "back" && register && content.contains(register);
      if (closeRegister) {
        register.open = false;
        focusDeckField(register.querySelector("summary"));
      }
      if (closeRegister || forms.get("matrix")?.moveDraft(key, focusDeckField)) {
        modifier = "";
        drawChrome();
        return;
      }
    }
    if (key === "back") {
      modifier = "";
      back();
      return;
    }
    if (key === "home") {
      home();
      return;
    }
    if (
      lcdScreenStack.length &&
      ["ok", "exe", "up", "down", "left", "right", "page-up", "page-down"].includes(key)
    ) {
      navigate(key);
      return;
    }
    if (key === "prev" || key === "next") {
      stepTab(key === "prev" ? -1 : 1);
      return;
    }
    if (key === "shift" || key === "alpha") {
      modifier =
        key === "alpha" && modifier === "shift"
          ? "a-lock"
          : modifier === key || modifier === "a-lock"
            ? ""
            : key;
      drawChrome();
      return;
    }
    if (lcdScreenStack.length) {
      const shortcut = optionShortcut(key);
      if (shortcut) {
        selectOption(shortcut);
        return;
      }
    }
    if (modifier === "shift" && key === "ac") {
      graph.stop?.();
      session.flushNow();
      dismissAll();
      modifier = "";
      frame("sleep", t("sci.keyOff"), []);
      byId("sciOnKey").focus();
      hw.announce(t("sci.powerOff"));
      return;
    }
    // Menu shortcuts have already been handled. Modified keys must
    // never type, paste or arm an edit in the field behind the menu.
    const reading = lcdScreenStack.at(-1)?.kind === "capture";
    if (reading || (modifier && lcdScreenStack.length)) {
      if (modifier === "shift" && key === "exp10") copyScreenText();
      if (reading && key === "ac") back();
      modifier = "";
      drawChrome();
      return;
    }
    // Only Calculate has an approximate EXE. In another app keep EXE local,
    // including on a hardware keyboard, even if a formula is waiting in Calculate.
    if (modifier === "shift" && key === "exe" && !canAssign()) {
      modifier = "";
      drawChrome();
    }
    if (app === "database" && !lcdScreenStack.length && (!modifier || modifier === "shift") &&
        (key === "format" || (modifier === "shift" && key === "delete" && !activeField()))) {
      modifier = "";
      drawChrome();
      return;
    }
    if (app === "base" && !lcdScreenStack.length) {
      // In Base-N the six lettered function keys are digits. ALPHA
      // remains a second route and SHIFT + FORMAT recalls only Base-N Ans.
      const hexKey = LCD_ALPHA_KEYS.indexOf(key);
      if (!modifier && hexKey >= 0 && hexKey < 6) {
        insert(String.fromCharCode(65 + hexKey));
        return;
      }
      if (key === "format" && !modifier) {
        aux.get("base").startBase(true);
        lastField = null;
        return;
      }
      if (key === "format" && modifier === "shift") {
        modifier = "";
        insert("Ans");
        drawChrome();
        return;
      }
      if (tab === "result" && key === "ac") {
        aux.get("base").startBase();
        lastField = null;
        return;
      }
    }
    // FORMAT belongs to the matrix result while an inverse is on
    // screen. Leave the Calculate worksheet and its standing format alone.
    if (key === "format" && app === "matrix" && tab === "result" && !lcdScreenStack.length &&
        (!modifier || modifier === "shift") && forms.get("matrix")?.hasInverseResult()) {
      const panel = forms.get("matrix");
      const toggle = (modifier === "shift") !== (formatKey === "toggle");
      modifier = "";
      if (!panel.hasInverseFractions()) {
        // The worksheet toggle would silently change a different app.
        hw.announce(t("sci.formatDecimal"));
      } else if (toggle) panel.formatInverse("toggle");
      else frame("menu", t("sci.format"), [
        ["exact", "sci.formatExact"], ["decimal", "sci.formatDecimal"],
        ["improper", "lcd.improper"], ["mixed", "sci.formatMixed"],
      ].map(([mode, label]) => ({ label: t(label), run: () => panel.formatInverse(mode) })));
      drawChrome();
      return;
    }
    if (key === "format" && (!modifier || modifier === "shift") && canAssign() && evaluated) {
      const entries = worksheetListItems(worksheetText);
      if (entries) {
        modifier = "";
        return inspectList(entries);
      }
    }
    if (modifier === "shift" && key === "var-x") {
      modifier = "";
      if (canAssign()) {
        insert("→");
        drawChrome();
        hw.announce(t("sci.assignHint"));
      } else showMenu("variable");
      return;
    }
    if (modifier === "alpha" || modifier === "a-lock") {
      const i = LCD_ALPHA_KEYS.indexOf(key),
        token = i >= 0 ? String.fromCharCode(65 + i) : { decimal: " ", exp10: '"', format: "Ans" }[key];
      if (token !== undefined) {
        insert(token, false, "register");
        if (modifier === "alpha") modifier = "";
        drawChrome();
        return;
      }
    }
    if (modifier === "shift") {
      if (key === "delete") {
        if (app === "calculate") wrapNext = true;
        else overwrite = !overwrite;
      } else if (key === "0") {
        const f = activeField();
        if (f && f.selectionStart !== null) {
          const start = f.selectionStart, end = f.selectionEnd;
          if (start === end && f === expression) {
            editFormula();
            clipAnchor = start;
            hw.announce(t("math.extend"));
          } else {
            clipAnchor = null;
            selectionMenu(f);
          }
        }
      } else if (key === "decimal") {
        if (clipboard) insert(clipboard, false, "paste");
      } else if (key === "exp10") copyScreenText();
      else if (key === "format") {
        if (formatKey === "toggle") showMenu("format");
        else toggleFormat();
      } else if (key === "exe") {
        evaluate(true, null, true);
      } else if (LCD_SECOND[key]) {
        const entry = { radical: "index", power: "base", minus: "negative", "1": "register", sin: "trig", cos: "trig", tan: "trig" }[key];
        // Other workspaces take ordinary expressions, without worksheet syntax.
        const token = key === "plus" && activeField() === expression ? "°" : LCD_SECOND[key];
        insert(token, false, entry);
      } else return;
      modifier = "";
      drawChrome();
      return;
    }
    if (["catalog", "tools", "settings", "variable", "format"].includes(key)) {
      if (key === "format" && formatKey === "toggle")
        toggleFormat();
      else showMenu(key);
      return;
    }
    if (lcdScreenStack.length) return;
    if (graphApp() && tab === "graph" && ["page-up", "page-down"].includes(key)) {
      graphFullscreen = key === "page-down";
      render();
      return;
    }
    if ((key === "up" || key === "down") && movePlainSlot(activeField(), key)) return;
    if (["exe", "down", "up"].includes(key) &&
        (((app === "equation" || app === "inequality") && tab === "coefficients") ||
         (app === "matrix" && tab === "parameters")) &&
        (app === "inequality" ? aux : forms).get(app)?.advanceCoefficient(activeField(), key, node => {
          if (node.tagName === "INPUT") lastField = node;
          focusDeckField(node);
        })) return;
    if (inStatLab() && statLab.move(key)) return;
    if (extraApps.has(app) && aux.get(app)?.move?.(key)) return;
    if (["up", "down", "left", "right", "page-up", "page-down"].includes(key)) {
      if (graphApp() && (!["left", "right"].includes(key) || !content.querySelector("form"))) {
        graph.move(key, lastField);
        return;
      }
      if (app === "sheet" && tab === "cells") {
        aux.get(app)?.move(key);
        return;
      }
      if (app === "calculate" && tab === "worksheet" && mathEditor.move(key)) return;
      if (
        app === "calculate" &&
        tab === "history"
      ) {
        selectedHistory = Math.max(
          0,
          Math.min(
            (worksheetRows.length || appHistory().length) - 1,
            selectedHistory + ({ "page-up": -4, up: -1, "page-down": 4, down: 1 }[key] || 0),
          ),
        );
        historyView(content);
        content.children[selectedHistory]?.focus();
        return;
      }
      const f = activeField();
      if (f && f.selectionStart !== null && ["left", "right"].includes(key)) {
        focusWithoutSoftKeyboard(f);
        const pos = Math.max(
          0,
          Math.min(f.value.length, key === "left" ? f.selectionStart - 1 : f.selectionEnd + 1),
        );
        f.setSelectionRange(pos, pos + (f.value[pos] === "□" ? 1 : 0));
        return;
      }
      changeFocus(key === "up" || key === "page-up" ? "up" : "down", beforeKey);
      return;
    }
    const focused = document.activeElement;
    if (key === "ok" && content.contains(focused)) {
      if (focused.tagName === "SELECT") {
        if (graphApp() && focused.closest(".ig-root-picker")) {
          graph.move("ok");
          return;
        }
        openChoices(focused);
        return;
      }
      if (focused.matches(".ig-form summary, .matrix-register summary, button:enabled")) {
        focused.click();
        return;
      }
    }
    if (key === "ok" || key === "exe") {
      if (inStatLab()) {
        if (content.contains(focused) && focused.tagName === "BUTTON") focused.click();
        else statLab.calculate();
        return;
      }
      if (app === "calculate") {
        if (tab === "history") content.children[selectedHistory]?.click();
        else evaluate();
        return;
      }
      if (app === "sheet") {
        aux.get(app)?.enter();
        return;
      }
      if (graphApp()) {
        graph.move(key, lastField);
        return;
      }
      if (aux.has(app)) aux.get(app).calculate();
      else byId("sci-" + app + "-submit")?.click();
      return;
    }
    if (key === "ac") {
      if (app === "graph" && graph.cancelTableEntry()) return;
      const f = activeField();
      if (f === expression) {
        if (repeatClear && !f.value && !f.selectionStart && editingRow === null && worksheetRows.length && !awaitingResult)
          return discardRows(true);
        clearWorksheetEntry();
        return;
      }
      wrapNext = false;
      if (f) {
        f.value = "";
        f.dispatchEvent(new Event("input", { bubbles: true }));
      }
      return;
    }
    if (key === "delete") {
      insert("", true);
      return;
    }
    if (key === "exp10") {
      insert({ power: "*10^(□)", mantissa: "ᴇ", engineering: "ᴇ(□)" }[exponentKey]);
      return;
    }
    const variable = key === "var-x" && graphApp() ? activeField()?.dataset.graphVariable : null;
    // The list key is unambiguous even when a pasted comma could be a
    // decimal mark or a thousands separator. Leave native text input alone.
    if (key === "comma" && graphApp() && ["xs", "params"].includes(activeField()?.dataset.graphField)) {
      insert(";");
      return;
    }
    const decimal = key === "decimal" ? decimalKeyText(activeField()) : null;
    const token = variable ?? decimal ?? LCD_PRIMARY[key] ?? (/^\d$/.test(key) ? key : null);
    if (token !== null) {
      const entry = key === "var-x" ? "register" : ["sin", "cos", "tan"].includes(key) ? "trig" : null;
      insert(token, false, entry);
    }
  }
  document.addEventListener("keydown", (ev) => {
    if (
      !isToolActive() ||
      ev.defaultPrevented ||
      ev.isComposing ||
      ev.ctrlKey ||
      ev.metaKey ||
      document.querySelector(".modal-backdrop:not(.hidden), .right-dock.is-drawer")
    )
      return;
    const sleeping = lcdScreenStack.at(-1)?.kind === "sleep";
    if (ev.altKey) {
      if (sleeping) return;
      const m = /^F([1-6])$/.exec(ev.key);
      if (m) {
        ev.preventDefault();
        setMode(["run", "graph", "table", "equation", "matrix", "stat"][Number(m[1]) - 1]);
      }
      return;
    }
    const inField = ev.target.matches?.("input,textarea,select,[contenteditable=true]");
    if (inField && !viewport.contains(ev.target)) return;
    if (ev.target.id === "sciScreenText" && !["Enter", "Escape"].includes(ev.key)) return;
    if (ev.target.closest?.("#sciWbSettings")) return;
    // Enter on a disclosure reveals the row. Submitting here would skip
    // the settings the keyboard user came to inspect.
    if (!lcdScreenStack.length && ev.key === "Enter" && ev.target.matches?.(".ig-form summary")) return;
    if (ev.target.closest?.(".sci-wb-tabs, .ig-edit-error, .companion-header, .companion-history") &&
        !/^[0-9+*/.()=-]$/.test(ev.key)) return;
    if (ev.target.closest?.(".sheet-review") && ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight",
        "PageUp", "PageDown", "Home", "End", "Backspace"].includes(ev.key)) return;
    if (ev.target.closest?.(".sci-right-workbench[aria-modal=true]") ||
        (ev.key === "Enter" && ev.target.closest?.(".sci-right-workbench button"))) return;
    if (ev.key === "Enter" && (ev.target.id === "sci-matrix-rowText" ||
        ev.target.closest?.(".catalog-pin, .distribution-details summary, .matrix-answer summary, .matrix-register summary"))) return;
    if (sleeping && ev.key.length === 1 && ev.key !== " ") {
      if (!ev.repeat) flashCharacter(ev.key, ev);
      return;
    }
    if (lcdScreenStack.length && /^[a-z0-9]$/i.test(ev.key)) {
      ev.preventDefault();
      if (!ev.repeat) selectOption(ev.key.toUpperCase());
      return;
    }
    const key = {
      Escape: "back",
      ArrowUp: "up",
      ArrowDown: "down",
      ArrowLeft: "left",
      ArrowRight: "right",
      PageUp: "page-up",
      PageDown: "page-down",
      Home: "home",
      Enter: ev.target.tagName === "SELECT" ? "ok" : "exe",
      Backspace: "delete",
    }[ev.key];
    if (ev.key === "Insert" && ev.shiftKey && app === "calculate" && !lcdScreenStack.length) {
      ev.preventDefault();
      wrapNext = true;
      return;
    }
    if (inField && !lcdScreenStack.length && !["Enter", "Escape"].includes(ev.key)) {
      // Leave editing, selection and input-method composition to the field.
      if (ev.target === expression) {
        if (ev.code === "NumpadSubtract" && ev.key === "-" && startsCalculation(ev.key)) {
          ev.preventDefault();
          insert(ev.key);
        }
        if (ev.key.length === 1) flashCharacter(ev.key, ev);
        else if (ev.key === "Backspace" || ev.key === "Delete") hw.flash("delete", ev);
        else if (ev.key.startsWith("Arrow")) hw.flash(key, ev);
      }
      return;
    }
    if (["graph3d", "geometry"].includes(app) && !inField && !lcdScreenStack.length && ["+", "-"].includes(ev.key)) {
      ev.preventDefault();
      dispatch(ev.key === "+" ? "plus" : "minus");
      return;
    }
    if (app === "geometry" && !inField && !lcdScreenStack.length && /^[1-9]$/.test(ev.key) && aux.get(app)?.move(ev.key)) {
      ev.preventDefault();
      return;
    }
    if (
      ev.key === "Enter" &&
      !lcdScreenStack.length &&
      ev.target.tagName === "BUTTON" &&
      !ev.target.closest("[data-key-id]")
    )
      return;
    if (key) {
      ev.preventDefault();
      if (ev.repeat && ["exe", "home", "back"].includes(key)) return;
      if (sleeping) {
        if (!ev.repeat) hw.flash(key, ev);
        return;
      }
      if (key === "exe" && ev.shiftKey) modifier = "shift";
      dispatch(key);
      hw.flash(key, ev);
      return;
    }
    if (!inField && !lcdScreenStack.length && isNumpadDecimal(ev)) {
      ev.preventDefault();
      insert(decimalKeyText(activeField()));
      hw.flash("decimal", ev);
      return;
    }
    if (!inField && !lcdScreenStack.length && app === "graph" && ["graph", "table", "link"].includes(tab) &&
        /^[٠-٩۰-۹٫]$/.test(ev.key)) {
      ev.preventDefault();
      insert(ev.key);
      return;
    }
    if (!inField && canAssign() && ev.key === ">" && expression.value.slice(0, expression.selectionStart).endsWith("-")) {
      ev.preventDefault();
      insert(">");
      return;
    }
    if (!inField && !lcdScreenStack.length && ev.key.length === 1 && /^[\da-zA-Zθ~.()+*/^,=!-]$/u.test(ev.key)) {
      ev.preventDefault();
      if (ev.key === "=" && app === "calculate") evaluate();
      else insert(ev.key);
      flashCharacter(ev.key, ev);
    }
  });
  function flashCharacter(character, ev) {
    const value = normalizeExpressionNumbers(character);
    const id = {
      "+": "plus", "-": "minus", "−": "minus", "*": "times", "×": "times",
      "/": "divide", "÷": "divide", "^": "power", ".": "decimal", ",": "comma",
      "(": "open", ")": "close", x: "var-x", X: "var-x", "=": "exe",
    }[value];
    if (id || /^\d$/.test(value)) hw.flash(id || value, ev);
  }
  function syncHomeHighlight() {
    if (companionTab !== "home" || surface === "mini") return;
    const current = lcdScreenStack.at(-1);
    const selected = current?.kind === "home" ? LCD_APPS[current.index][0] : app;
    for (const item of byId("sciWbSolverPane").querySelectorAll("[data-launch-app]")) {
      item.setAttribute("aria-current", String(item.dataset.launchApp === selected));
    }
  }
  function showHomeDirectory(host) {
    const directory = el("div", { className: "sci-directory", attrs: { role: "group", "aria-label": t("lcd.apps") } });
    LCD_APPS.forEach(([id, , glyph], i) => {
      const shortcut = LCD_OPTION_KEYS[i];
      const button = lcdButton("", () => {
        if (id === "settings") {
          const grid = lcdScreenStack.at(-1);
          if (grid?.kind === "home") {
            grid.index = i;
            syncHomeHighlight();
          }
          settingPanel.openFrom(button);
          return;
        }
        if (independent) setApp(id);
        else visitPanel(() => setApp(id));
        onLaunchFromCompanion?.();
      }, { "aria-keyshortcuts": shortcut });
      button.dataset.launchApp = id;
      button.append(instrumentGlyph(glyph), el("span", {}, [
        el("strong", { text: title(id) }),
        el("span", { text: t("home." + id) }),
      ]));
      if (showOptionNumbers) button.append(el("kbd", { text: shortcut, attrs: { dir: "ltr" } }));
      directory.append(button);
    });
    host.replaceChildren(el("h2", { className: "sci-directory-title", text: t("home.choose") }), directory);
    if (independent) directory.before(el("p", { className: "companion-note", text: t("platform.browseHint") }));
    syncHomeHighlight();
  }
  function drawCompanionList(languageChange = false) {
    if (surface === "mini") return;
    const host = byId("sciWbSolverPane");
    if (!host) return;
    syncPanelControls();
    const documentApp = independent && companionApps.has(companionTab) ? companionTab : app;
    const displayedTab = independent ? pinnedTab || tab : tab;
    const name = aux.get(documentApp)?.documentName?.();
    const directory = companionTab === "home";
    const documentLabel = name || title(documentApp);
    const tabLabel = nameOfTab(displayedTab);
    byId("companionDocument").textContent = companionApps.has(companionTab)
      ? documentLabel === tabLabel ? documentLabel : [documentLabel, tabLabel].join(" · ")
      : companionTab === "history" ? t("label.history") : companionTab === "variable" ? t("lcd.variables") : t("sci." + companionTab);
    const graphPane = ["graph", "table"].includes(companionTab);
    if (graphPane && graphApp()) byId("companionDocument").textContent = title(app);
    byId("companionHomeBtn").hidden = directory || !companionApps.has(documentApp);
    byId("sciWbGraphPane").hidden = !graphPane;
    host.hidden = graphPane;
    host.classList.remove("hidden");
    const appTab = byId("sciWorkbenchLayout").querySelector('[data-wb-choice="app"]');
    if (appTab) {
      appTab.textContent = directory || !companionApps.has(documentApp) ? t("lcd.apps") : title(documentApp);
    }
    const workbench = byId("sciRightWorkbench");
    if (workbench.dataset.panel !== companionTab) {
      const switching = workbench.hasAttribute("data-panel");
      workbench.dataset.panel = companionTab;
      workbench.classList.toggle("companion-list", ["home", "calculate", "history", "variable"].includes(companionTab));
      // New panes already start at the top. Writing scrollTop during
      // startup forces layout of the whole app before its first view.
      if (switching) {
        workbench.scrollTop = 0;
        host.scrollTop = 0;
      }
    }
    for (const button of byId("sciWorkbenchLayout").querySelectorAll("[data-wb-choice]")) {
      const selected = button.dataset.wbChoice === (directory || companionApps.has(companionTab) ? "app" : companionTab);
      button.setAttribute("aria-selected", String(selected));
      const focus = button.parentElement.contains(document.activeElement);
      button.tabIndex = (focus ? document.activeElement === button : selected) ? 0 : -1;
      if (selected) (graphPane ? byId("sciWbGraphPane") : host).setAttribute("aria-labelledby", button.id);
    }
    if (directory) return showHomeDirectory(host);
    if (companionTab === "calculate") return worksheetView(host);
    if (forms.has(companionTab) && companionTab !== "stat") {
      const answer = results.get(companionTab);
      if (!answer && forms.get(companionTab).restoring())
        return host.replaceChildren(el("p", { className: "companion-note", text: t("lcd.result") + " …" }));
      if (answer?.companion) {
        host.replaceChildren(answer.companion);
        return;
      }
      const preserved = answer?.text || "";
      const notes = answer?.notes ?? makeCapsule({ ...(answer?.data || {}), bindings: {} }).warnings;
      host.replaceChildren(...[preserved,...notes.filter(w => !preserved.includes(w))].filter(Boolean).map(text => el("p", { text })));
      if (!host.hasChildNodes()) host.append(el("p", { className: "companion-note", text: t("platform.emptyResult") }));
      return;
    }
    if (companionTab === "stat") {
      if (independent && displayedTab === "result") forms.get("stat")?.syncStatistics();
      byId("sciWbGraphPane").hidden = true;
      host.hidden = false;
      host.classList.remove("hidden");
      dataLab().renderCompanion(host, displayedTab, displayedTab === "result" ? results.get("stat")?.node : null,
        languageChange === true);
      return;
    }
    if (
      companionApps.has(companionTab) && aux.get(companionTab)?.renderCompanion
    ) {
      byId("sciWbGraphPane").hidden = true;
      host.hidden = false;
      host.classList.remove("hidden");
      aux.get(companionTab).renderCompanion(host, languageChange === true);
      return;
    }
    if (graphPane) {
      graph.showCompanion(companionTab, independent, languageChange === true);
      return;
    }
    if (companionTab === "history") refreshCompanionHistory(languageChange === true);
    if (companionTab === "variable")
      host.replaceChildren(
        ...[...functionOptions(graph.functionBank(), insert), ...variables()].map((i) =>
          lcdButton(i.label, () => {
            setApp("calculate");
            if (i.items) frame(i.section ?? "menu", i.label, i.items);
            else i.run();
          }),
        ),
      );
  }
  // Only the right pane owns this stack. Store view names and scroll offsets,
  // never a copy of a worksheet, cursor, graph data or undo history.
  const panelTrail = [];
  let movingFromPanel = false;
  function panelPosition() {
    return {
      panel: companionTab, app, tab: independent ? pinnedTab : tab,
      top: byId("sciRightWorkbench").scrollTop,
      inner: byId(["graph", "table"].includes(companionTab) ? "sciWbGraphPane" : "sciWbSolverPane").scrollTop,
    };
  }
  function visitPanel(run) {
    panelTrail.push(panelPosition());
    if (panelTrail.length > 32) panelTrail.shift();
    movingFromPanel = true;
    try { run(); } finally { movingFromPanel = false; }
  }
  function currentPanel() {
    if (lcdScreenStack.some(f => f.origin === "variable")) return "variable";
    if (lcdScreenStack.some(f => f.kind === "home")) return "home";
    if (app === "calculate" && tab === "history") return "history";
    return followedView();
  }
  function followInstrument() {
    if (independent) return;
    if (!movingFromPanel) panelTrail.length = 0;
    companionTab = currentPanel();
  }
  function syncPanelControls() {
    const workbench = byId("sciRightWorkbench");
    workbench.dataset.mode = independent ? "independent" : "linked";
    const previous = byId("companionBackBtn");
    const backLabel = settingPanel.active() ? "db.back" : independent || panelTrail.length ? "platform.panelBack" : "platform.calcBack";
    previous.title = t(backLabel);
    previous.setAttribute("aria-label", t(backLabel));
    previous.disabled = !settingPanel.active() && independent && !panelTrail.length && companionTab === "home";
    byId("companionLinkBtn").setAttribute("aria-pressed", String(!independent));
    byId("companionPinBtn").setAttribute("aria-pressed", String(independent));
    byId("companionSettingsBtn").disabled = lcdScreenStack.at(-1)?.kind === "sleep";
  }
  function choosePanelMode(free) {
    if (free === independent) return;
    independent = free;
    explicitSettings = false;
    syncSettingPanel();
    pinnedTab = tab;
    panelTrail.length = 0;
    if (!independent) companionTab = currentPanel();
    drawCompanionList();
  }
  function previousPanel() {
    if (settingPanel.active()) return leaveSettings(false);
    const overlay = lcdScreenStack.at(-1);
    if (!independent && overlay && overlay.kind !== "home" && overlay.origin !== "variable") {
      hw.flash("back");
      back();
      return;
    }
    const prior = panelTrail.pop();
    if (!prior) {
      if (!independent) {
        if (["history", "variable", "home"].includes(companionTab) && currentPanel() !== companionTab) {
          companionTab = currentPanel();
          drawCompanionList();
        } else {
          hw.flash("back");
          back();
        }
      } else {
        companionTab = "home";
        drawCompanionList();
      }
      return;
    }
    movingFromPanel = true;
    try {
      if (independent) pinnedTab = prior.tab;
      else {
        if (prior.app !== app || prior.tab !== tab || lcdScreenStack.length)
          setApp(prior.app, prior.tab);
        if (prior.panel === "home") home(false);
        else if (prior.panel === "variable") showMenu("variable", 0, false);
      }
      companionTab = prior.panel;
      drawCompanionList();
      byId("sciRightWorkbench").scrollTop = prior.top;
      byId(["graph", "table"].includes(companionTab) ? "sciWbGraphPane" : "sciWbSolverPane").scrollTop = prior.inner;
    } finally { movingFromPanel = false; }
  }
  function companion(next) {
    const current = !companionApps.has(app) || (!independent && lcdScreenStack.at(-1)?.kind === "home") ? "home" : app;
    const target = next === "app" ? current : next;
    if (companionTab === target) return;
    visitPanel(() => {
      if (!independent) {
        if (target === "home") return home(false);
        if (target === "history") {
          selectedHistory = 0;
          setApp("calculate", "history");
          return;
        }
        if (target === "variable") return showMenu("variable", 0, false);
        if (next === "app" && (lcdScreenStack.length || tab === "history")) {
          setApp(app, app === "calculate" ? "worksheet" : tab);
          return;
        }
      }
      if (!independent && ["graph", "table"].includes(target)) {
        if (graphApp() && LCD_TABS[app].includes(target) && !lcdScreenStack.length) changeTab(target);
        else setApp(graphApp() && LCD_TABS[app].includes(target) ? app : "graph", target);
        return;
      }
      if (independent && companionApps.has(target)) pinnedTab = tab;
      companionTab = target;
      drawCompanionList();
    });
  }
  if (surface !== "mini") {
    byId("companionPinBtn").addEventListener("click", () => choosePanelMode(true));
    byId("companionLinkBtn").addEventListener("click", () => choosePanelMode(false));
    byId("companionBackBtn").addEventListener("click", previousPanel);
    byId("companionHomeBtn").addEventListener("click", () => {
      if (independent) companion("home");
      else {
        hw.flash("home");
        visitPanel(() => home(false));
      }
    });
    byId("sciRightWorkbench").addEventListener("keydown", ev => {
      if (ev.defaultPrevented || ev.isComposing || ev.key !== "Escape" || ev.altKey || ev.metaKey || ev.ctrlKey ||
          ev.target.closest("input, textarea, select, [contenteditable=true], [aria-modal=true], .ig-edit-error")) return;
      if (!settingPanel.active() && !independent && !panelTrail.length) return;
      ev.preventDefault();
      ev.stopPropagation();
      previousPanel();
      byId("companionBackBtn").focus({ preventScroll: true });
    });
    const tabs = byId("sciWorkbenchLayout").querySelector(".sci-wb-tabs");
    const choices = [
      ["app", "lcd.apps"],
      ["graph", "sci.graph"],
      ["table", "sci.table"],
      ["history", "label.history"],
      ["variable", "lcd.variables"],
    ];
    tabs.replaceChildren(
      ...choices.map(([v, k]) => {
        const b = lcdButton(t(k), () => companion(v), {
          role: "tab",
          "aria-selected": String(v === "app"),
        });
        b.id = "sciWbTab-" + v;
        b.dataset.wbChoice = v;
        b.dataset.i18n = k;
        b.setAttribute("aria-controls", ["graph", "table"].includes(v) ? "sciWbGraphPane" : "sciWbSolverPane");
        return b;
      }),
    );
    for (const panel of [byId("sciWbGraphPane"), byId("sciWbSolverPane")]) panel.setAttribute("role", "tabpanel");
    tabs.addEventListener("focusin", ev => {
      for (const button of tabs.querySelectorAll("[data-wb-choice]")) button.tabIndex = button === ev.target ? 0 : -1;
    });
    tabs.addEventListener("focusout", ev => {
      if (tabs.contains(ev.relatedTarget)) return;
      for (const button of tabs.querySelectorAll("[data-wb-choice]"))
        button.tabIndex = button.getAttribute("aria-selected") === "true" ? 0 : -1;
    });
    // Manual activation keeps the current calculation while exploring tabs.
    tabs.addEventListener("keydown", ev => {
      if (ev.defaultPrevented || ev.isComposing || ev.altKey || ev.ctrlKey || ev.metaKey || ev.shiftKey) return;
      const items = [...tabs.querySelectorAll("[data-wb-choice]:not([hidden])")];
      const index = items.indexOf(ev.target);
      if (index < 0) return;
      const forward = getComputedStyle(tabs).direction === "rtl" ? -1 : 1;
      let next;
      if (ev.key === "Home") next = 0;
      else if (ev.key === "End") next = items.length - 1;
      else if (ev.key === "ArrowLeft") next = index - forward;
      else if (ev.key === "ArrowRight") next = index + forward;
      else return;
      ev.preventDefault();
      items[(next + items.length) % items.length].focus();
    });
    graph.mountCompanion(byId("sciWbGraphPane"), next => {
      setApp("graph", next);
      onLaunchFromCompanion?.();
    });
  }
  function applySettings(s) {
    if (!s) return;
    // A recalled Calculate row owns its input angle only. The live curves
    // keep their angle until an explicit change in the instrument settings.
    if (["deg", "rad", "grad"].includes(s.angleUnit)) changeAngle(s.angleUnit);
    if (["NORM", "FIX", "SCI", "ENG"].includes(s.numberFormat)) numberFormat = s.numberFormat;
    readPolicy(s.displayPolicy);
    if (s.complexMode) complexMode = s.complexMode;
    if (s.resultFormat) resultFormat = s.resultFormat;
  }
  // Explicit history restores and external calculations replace the formula.
  // They must never inherit a worksheet row recalled in a previous view.
  function replaceFormula(source) {
    displayedRow = null;
    inlineCorrection = false;
    editingRow = null;
    setApp("calculate", "worksheet");
    expression.value = source;
  }
  async function restoreEntry(entry, recalculate = false) {
    let data = historySnapshot(entry)?.inputs || entry.inputs || {};
    if (data.workbench === "matrix") {
      // Mount deferred sessions first. A refusal belongs beside the draft,
      // even when History was opened from another app or a saved result.
      setApp("matrix", "parameters");
      if (!forms.get("matrix").prepareMatrixHistory(data)) return false;
    }
    editFormula();
    if (data.expression) data = { ...data, expression: savedWorksheetSource(data.expression, data) };
    if (recalculate && data.expression) {
      replaceFormula(data.expression);
      await evaluate(true);
      return "card-scientific";
    }
    if (!recalculate) applySettings(data.capsule || historySnapshot(entry)?.settings);
    if (data.workbench === "stat" && ["intervals","tests","models","setup"].includes(data.statTab)) {
      if (Number.isInteger(data.listFile) && data.listFile>=1 && data.listFile<=6) listBook.select(data.listFile);
      if (!recalculate && data.statTab === "setup") {
        quartiles = savedQuartileMethod(data.fields?.summaryQuartiles);
        forms.get("stat")?.quartilesChanged();
      }
      setApp("stat",data.statTab);
      dataLab().restore(data);
      if (recalculate) await dataLab().calculate();
      else dataLab().showOriginal(fullHistoryResult(entry), entry.expression);
      return "card-scientific";
    }
    const distributions = {
      normalPdf: ["normal", "density"],
      normalCdf: ["normal", "cdf"],
      binomialPmf: ["binomial", "density"],
      binomialCdf: ["binomial", "cdf"],
    };
    if (data.workbench === "stat" && Object.hasOwn(distributions, data.op)) {
      const [op, query] = distributions[data.op];
      data = {
        ...data,
        workbench: "distribution",
        op,
        fields: { ...data.fields, query, x: data.fields?.x ?? data.fields?.k },
      };
    }
    // A reopened summary brings back the method of its numbers, for a box plot too.
    const summaryRow = !recalculate && data.workbench === "stat" && ["summary", "paired"].includes(data.op);
    if (summaryRow) {
      quartiles = savedQuartileMethod(data.quartiles);
      statLab?.quartilesChanged();
    }
    if (data.workbench && LCD_TABS[data.workbench]) {
      if (data.workbench !== "matrix")
        setApp(data.workbench, data.workbench === "stat" ? "parameters" : undefined);
      if (forms.has(app)) {
        const frozen = data.capsule && !recalculate;
        await forms.get(app).restore(data, !frozen && !recalculate);
        if (recalculate) await forms.get(app).recalculate(true);
        if (frozen) {
          const text = fullHistoryResult(entry);
          const lines = [...text.split("\n"), ...savedWarnings(data.capsule).filter(w => !text.includes(w))];
          // Rows from before the choice don't name their method.
          if (summaryRow && !data.quartiles) lines.push(quartileCaption({ quartileMode: "standard" }, t));
          results.set(app, { text, node: el("div", { className: "sci-saved-answer" },
            lines.map(line => el("p", { text: line, attrs: { dir: "auto" } }))) });
          changeTab("result");
        }
      }
      else if (aux.has(app)) {
        const controller = aux.get(app);
        await controller.restore(data, !data.capsule);
        if (data.capsule && recalculate) {
          await controller.calculate(true, true);
        } else if (data.capsule && controller.restoreRates?.(data.capsule.irr)) {
          changeTab("result");
        } else if (data.capsule) {
          const lines = [entry.result, ...savedWarnings(data.capsule)];
          frame("menu", t("math.restore"), lines.map(label => ({ label })));
        } else {
          tab = app === "sheet" ? "cells" : app === "recursion" ? "table" : "result";
          render();
        }
      }
    } else {
      exprRevision++;
      activeExample = null;
      replaceFormula(data.expression || "");
      changeAngle(data.angleUnit || "deg");
      if (data.bindings && typeof data.bindings === "object") {
        symbols.clear();
        for (const [k, v] of Object.entries(data.bindings))
          if (/^[A-Zrθ]$/u.test(k) && typeof v === "string") symbols.set(k, v);
        noteManualWrite(ALPHA_REGISTERS);
        proofs.load(data.exacts, data.bindings, data.decimalInputs);
      }
      proofs.drop(["Ans"]);
      if (data.capsule && typeof data.canonical === "string") {
        canonical = ans = data.canonical;
        proofs.set("Ans", ans, data.exacts?.Ans, decimalNames(data.decimalInputs).includes("Ans"));
        exact = data.exact ?? null;
        resultGraph = savedFunctionGraph(data);
        resultInputs = resultGraph ? graphInputs(data.expression, data.angleUnit, data.ans, data.capsule?.bindingsSnapshot) : null;
        const savedAnswer = historySnapshot(entry)?.result;
        worksheetText = data.special ?? (worksheetListItems(savedAnswer) ? savedAnswer : "");
        ansIsLast = !worksheetText;
        seed = data.capsule.seed ?? seed;
        series = validNumberedSeries(data.capsule.series) ? data.capsule.series ?? null : null;
        readPolicy(data.capsule.displayPolicy);
        const restored = {};
        for (const [key, value] of Object.entries(data.capsule.bindingsSnapshot || {})) {
          if (DISTRIBUTION_NAMES.includes(key)) {
            if (isDistributionValue(value)) restored[key] = value;
          } else if (!/^[A-Zrθ]$/u.test(key)) variableData[key] = value;
        }
        // Reading a row can also write the same name. Its outputs win.
        for (const [key, saved] of Object.entries(data.distributionOutputs ?? {})) {
          if (!DISTRIBUTION_NAMES.includes(key)) continue;
          const value = saved === "$result" ? worksheetListItems(savedAnswer) : saved;
          if (value === null || isDistributionValue(value)) restored[key] = value;
        }
        for (const [key, value] of Object.entries(restored)) {
          if (value === null) delete variableData[key];
          else variableData[key] = value;
        }
        if (Object.keys(restored).length) {
          distributionOutside(worksheetRows, restored);
          noteManualWrite("");
        }
        evaluated = true;
        paintValue();
        showResultNotes(data.capsule);
        expression.removeAttribute("aria-invalid");
        refreshWorksheet();
        session.schedule();
      } else await evaluate(false, data.ans ?? null);
    }
    return "card-scientific";
  }
  function applySessionDocument(saved) {
    if (!saved || typeof saved !== "object") return;
    const c = saved.calculator,
      o = saved.options;
    catalogHistory = (saved.catalogHistory ?? []).map(item => ({ ...item }));
    lastTabs.clear();
    for (const [id, last] of Object.entries(saved.lastTabs || {}))
      if (Object.hasOwn(LCD_TABS, id) && LCD_TABS[id].includes(last)) lastTabs.set(id, last);
    app = LCD_TABS[saved.app] ? saved.app : "calculate";
    tab =
      LCD_TABS[app].includes(saved.tab) || (graphApp() && saved.tab === "parameters")
        ? saved.tab
        : LCD_TABS[app][0];
    followInstrument();
    angleUnit = o.angleUnit;
    graphAngle = o.graphAngle;
    numberFormat = o.numberFormat;
    readPolicy(o.displayPolicy);
    complexMode = o.complexMode;
    resultFormat = o.resultFormat;
    fractionResult = o.fractionResult ?? "improper";
    rootPi = o.rootPi ?? true;
    engineeringSymbols = o.engineeringSymbols ?? false;
    approximateDisplay = c.approximate === true;
    showOptionNumbers = o.showOptionNumbers ?? true;
    holdDelete = o.holdDelete !== false;
    screenStyle = {
      font: o.lcdFont ?? displayDefaults.font,
      size: o.lcdSize ?? displayDefaults.size,
      light: o.lcdLight ?? displayDefaults.light,
    };
    confirmGraphWindow = o.confirmGraphWindow ?? true;
    tableWithGraph = o.tableWithGraph ?? false;
    plotStyle = { ...(o.plot ?? plotDefaults) };
    formatKey = o.formatKey ?? "toggle";
    exponentKey = o.exponentKey ?? "engineering";
    // Older builds saved a local choice only on the list setup screen.
    quartiles = savedQuartileMethod(o.quartiles ?? saved.statLab?.fields?.summaryQuartiles);
    seed = saved.seed ?? 1;
    series = saved.series ?? null;
    worksheetText = c.special ?? "";
    exprRevision++;
    worksheetEpoch++;
    worksheetStart = 0;
    editingRow = null;
    worksheetRows = Array.isArray(saved.worksheet) ? saved.worksheet.map(row =>
      worksheetHistoryRow({ ...row, source: savedWorksheetSource(row.source, row) })) : [];
    writesAfter = worksheetOverrides(worksheetRows, saved.worksheetWrites);
    const target = c.correction;
    if (Number.isInteger(target?.index) &&
        target.index >= 0 && target.index < worksheetRows.length &&
        saved.worksheet[target.index].source === target.source)
      editingRow = target.index;
    for (const k of Object.keys(variableData)) delete variableData[k];
    if (saved.variableData && typeof saved.variableData === "object") {
      Object.assign(variableData, saved.variableData);
    }
    listBook.restoreSession(saved);
    symbols.clear();
    for (const [id, v] of Object.entries(saved.symbols || {})) symbols.set(id, v);
    expression.value = savedWorksheetSource(c.expression, c);
    editFormula();
    expression.setSelectionRange(c.start, c.end);
    ans = c.ans;
    ansIsLast = c.ansIsLast ?? !worksheetRows.at(-1)?.special;
    proofs.clear();
    proofs.load(saved.exacts, { ...saved.symbols, Ans: ans }, saved.decimalInputs);
    canonical = c.canonical;
    exact = c.exact;
    evaluated = c.evaluated;
    // Restore the qualification attached to this answer without running
    // the formula. A correction can leave the active row before the end
    // of the worksheet. Match the actual result as well as its source.
    const original = evaluated && worksheetRows.slice().reverse().find(row =>
      row.source === expression.value && row.value === canonical && (row.special || "") === worksheetText);
    inlineCorrection = editingRow !== null && target?.inline === true;
    displayedRow = evaluated ? worksheetRows[editIndex()] || original || null : null;
    showResultNotes(original?.capsule ?? (evaluated && normalSignature(expression.value)
      ? { warnings: [normalTailLimit] } : null));
    expression.removeAttribute("aria-invalid");
    resultGraph = c.functionGraph;
    resultInputs = c.functionInputs;
    if (c.answerReady === true && evaluated && c.start === c.end && sameAnswer())
      resultCaret = c.end;
    deferredForms.clear();
    for (const [id, data] of Object.entries(saved.forms || {})) {
      deferredForms.set(id, data);
    }
    if (forms.has("matrix") && !deferredForms.has("matrix")) {
      deferredForms.set("matrix", { op: "add", size: "2", fields: {} });
    }
    for (const [id, controller] of [...forms, ...aux]) {
      if (deferredForms.has(id)) recoverForm(id, controller);
    }
    if (statLab && saved.statLab) statLab.restore(saved.statLab);
    dismissAll();
    graph.restoreSession(saved.graph, symbols);
    if (evaluated && !approximateDisplay && resultFormat === "dms") chooseFormat("dms");
  }
  if (session.initial) applySessionDocument(session.initial);
  const opening = getStartScreen();
  const restored = { app, tab };
  function prepareStart(choice) {
    // Select the destination before mounting a plot or form. A directory
    // overlays the saved app, so Back can always return to the draft.
    app = restored.app;
    tab = restored.tab;
    if (choice === "calculate") {
      if (app !== "calculate") lastTabs.set(app, tab);
      app = "calculate";
      tab = "worksheet";
    }
    followInstrument();
    render(false);
    if (choice === "home") home(false);
  }
  // Establish the initial session baseline without recording a navigation.
  prepareStart(opening);
  function withoutTable(snapshot) {
    const draft = { ...snapshot, variableData: { ...snapshot.variableData } };
    delete draft.variableData.FResult;
    return draft;
  }
  const plotBaseline = () => app === "graph" ? {
    source: JSON.stringify(withoutTable(captureSession())),
    variables: { ...variableData },
  } : null;
  let firstPlot = plotBaseline();
  function captureForStorage() {
    const snapshot = captureSession();
    if (firstPlot === null) return snapshot;
    // A sample is usable in Calculate and explicit exports. Drawing it alone
    // is not an edit. On restore, a pagehide during the first draw must not
    // replace a saved table with the transient empty one.
    const draft = withoutTable(snapshot);
    if (JSON.stringify(draft) !== firstPlot.source) firstPlot = null;
    else if (!session.initial) return draft;
    else if (graph.isDrawingTable()) return { ...draft, variableData: firstPlot.variables };
    return snapshot;
  }
  session.attach(captureForStorage, card);
  session.onStateChange((info) => {
    card.dataset.sessionState = info.state;
    onPersistStateChange?.(info);
  });
  return {
    setMode,
    settings,
    applySettings,
    restoreEntry,
    showOriginal(entry) {
      const snap = historySnapshot(entry);
      const value = fullHistoryResult(entry);
      const warnings = savedWarnings(snap?.inputs?.capsule, value);
      if (entry.tool === "graphing" && snap?.inputs?.solve?.mode) {
        const saved = originalGraphAnswers(value, snap.inputs.solve.index, warnings);
        if (saved) {
          frame("menu", t("math.restore"), saved.items, true, saved.index, "graph-answers");
          return;
        }
      }
      frame("menu", t("math.restore"), [value, ...warnings].map(label => ({ label })));
    },
    graph,
    captureProjectSession: captureSession,
    flushSession: () => session.flushNow(),
    importForReload: parts => session.importForReload(parts),
    exportStatListFiles: () => session.exportAllListFiles(),
    snapshotProjectStorage: () => ({
      key: session.key,
      rawEnvelope: session.snapshotRawEnvelope(),
      rawLists: session.snapshotRawListFiles(),
    }),
    sessionRestored: (snap) => session.envelopeRestored(snap?.rawEnvelope ?? null),
    applyImportedProject: ({ scientificSession, statListFiles } = {}, expectedLocal) => {
      if (!session.importProject({ scientificSession, statListFiles }, expectedLocal)) return false;
      if (scientificSession) {
        started = true;
        applySessionDocument(scientificSession);
      }
      render();
      return true;
    },
    canImportProject: () => session.canImport(),
    getPersistState: () => session.getState(),
    onDeactivated: () => graph.stop(),
    onActivated: () => {
      // Settings may have changed while Scientific was still unopened.
      // Once in use, switching workspaces never restarts the instrument.
      if (!started && opening !== getStartScreen()) {
        dismissAll();
        prepareStart(getStartScreen());
        firstPlot = plotBaseline();
      }
      started = true;
      render();
    },
    evaluateExpression: async (source, unit, save = true) => {
      replaceFormula(source);
      if (unit) changeAngle(unit);
      await evaluate(save);
    },
    insertValue: (v) => {
      setApp("calculate", "worksheet");
      insert(String(v));
    },
    getCurrentValue: () => canonical,
    clearAll: () => dispatch("ac"),
    onLocaleChanged: () => {
      for (const form of forms.values()) form.refreshLocale();
      for (const controller of aux.values()) controller.refreshLocale?.();
      statLab?.refreshLocale();
      if (graphApp()) graph.refreshLocale();
      for (const saved of [results.get("distribution"), results.get("equation")]) {
        if (!saved?.localize) continue;
        const expanded = saved.details.open;
        Object.assign(saved, saved.localize());
        saved.details.open = expanded;
      }
      const current = lcdScreenStack.at(-1);
      if (current?.kind === "sleep") {
        current.label = t("sci.keyOff");
        refreshKeyNames(false);
        drawOverlay();
        return;
      }
      const selected = current?.kind === "home" ? current.index : -1;
      const focusHome = overlay?.contains(document.activeElement);
      dismissAll();
      refreshKeyNames(false);
      if (app === "calculate" && tab === "worksheet") {
        // Keep the live input attached so a language change in a different
        // window does not steal focus, move the caret or save a new session.
        paintValue();
        drawChrome();
        drawCompanionList(true);
      } else if ((forms.has(app) && content.contains(formHosts.get(app))) ||
        (aux.get(app)?.refreshLocale && content.querySelector("form.lcd-form"))) {
        // Keep the original form mounted, including its IME and selection.
        drawChrome();
        drawCompanionList(true);
      } else render(false, true);
      if (selected >= 0) home(focusHome, selected);
    },
    onStartChanged: refreshStartChoice,
    onHistoryUpdated: refreshCompanionHistory,
    onMemoryUpdated: drawCompanionList,
  };
}
