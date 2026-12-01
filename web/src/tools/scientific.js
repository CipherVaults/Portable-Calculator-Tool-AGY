/* Portable Calculator Tool — Scientific Calculator (M4-B v1.2.0)
 * Powered 100% by M4-A Rust/WASM `calc.scientific.eval`, `calc.scientific.press`, and `calc.memory`.
 * Zero JS math; 34-digit decimal arithmetic; DEG / RAD / GRAD; inline byte-span error reporting.
 */

import { engineCall } from "../engine.js";
import { byId, copyToClipboard, el } from "../dom.js";
import { localizeDigits, normalizeAsciiDigits, t } from "../i18n.js";
import { textbookExpression, textbookDecimal, textbookMixed } from "./textbook.js";
import { mountScienceForm } from "./scientific-panels.js";
import { mountCasioControls } from "./casio-controls.js";
import { reduceCatalogExpression } from "./casio-catalog.js";

function sciDefaultState() {
  return {
    expression: "",
    angleUnit: "deg",
    ans: "0",
    display: "0",
    displayGrouped: "0",
    steps: [],
    memory: { slots: [] },
    justEvaluated: false,
    error: null,
  };
}

export function initScientificTool({
  getMemoryBank,
  setMemoryBank,
  recordHistory,
  isToolActive,
  onSelectSciFinish,
  handoffToPercent,
  handoffToStandard,
  onSubmodeChanged,
  moveGraphCursor,
  surface = "main",
}) {
  let state = sciDefaultState();
  let secondMode = false;
  let homeGridOpen = false;
  let busyChain = Promise.resolve();
  const keyFlashTimers = new Map();

  const exprInput = byId("sciExprInput");
  exprInput.maxLength = 4096;
  const displayEl = byId("sciDisplay");
  const ansBadgeEl = byId("sciAnsBadge");
  const errorEl = byId("sciError");
  const evalBtn = byId("sciEvalBtn");
  const copyBtn = byId("sciCopyBtn");
  const secondBtn = byId("sciSecondBtn");
  const homeBtn = byId("sciHomeBtn");
  const toPercentBtn = byId("sciToPercentBtn");
  const toStdBtn = byId("sciToStdBtn");

  function flashSciKeycap(selector) {
    const btn = document.querySelector("#tool-scientific " + selector);
    if (!btn) return;
    btn.classList.add("is-key-pressed");
    const prev = keyFlashTimers.get(btn);
    if (prev) window.clearTimeout(prev);
    keyFlashTimers.set(
      btn,
      window.setTimeout(() => {
        btn.classList.remove("is-key-pressed");
        keyFlashTimers.delete(btn);
      }, 115)
    );
  }

  function flashKeyForChar(evKey) {
    if (/^[0-9.()^,*/+-]$/.test(evKey)) {
      flashSciKeycap('[data-sci-value="' + evKey + '"]');
    } else if (evKey === "%" || evKey === "!") {
      flashSciKeycap('[data-sci-value="' + evKey + '"]');
    } else if (evKey === "Enter" || evKey === "=") {
      flashSciKeycap("#sciEqualsBtn");
    } else if (evKey === "Backspace") {
      flashSciKeycap('[data-sci-action="backspace"]');
    } else if (evKey === "Escape") {
      flashSciKeycap('[data-sci-action="clear"]');
    }
  }

  const modes = ["run", "graph", "table", "equation", "matrix", "stat"];
  const forms = new Map();
  const panels = new Map();
  const tabs = new Map();
  const runHosts = new Map();
  const runSelectors = new Map();
  let mode = "run";
  let runKind = "real";
  let decimalMode = "NORM";
  let resultFormat = "auto";
  let complexMode = "real";
  let controls;
  let lastEditor = null;
  let cursorOnTabs = false;
  const natural = el("div", {
    id: "sciNatural",
    className: "sci-natural",
    attrs: { dir: "ltr", role: "math" },
  });
  const exactDisplay = el("div", { id: "sciExactDisplay", attrs: { dir: "ltr" } });
  const advancedDisplay = el("div", {
    id: "sciWorkResult",
    attrs: { dir: "ltr", role: "status", "aria-live": "polite" },
  });
  const formatBtn = el("button", { type: "button", id: "sciDecimalMode", text: decimalMode });
  const domainBtn = el("button", { type: "button", id: "sciDomain", text: "REAL" });
  const modeTag = el("span", { className: "num-ltr", text: "F-MODE 1" });
  const memoryBadge = el("span", { id: "sciMemoryBadge", className: "num-ltr", text: "M(0)" });
  const exactBtn = el("button", {
    id: "sciExactToggle",
    type: "button",
    className: "mode-btn",
    text: "S⇔D",
    attrs: { "aria-pressed": "false" },
  });
  const body = byId("card-scientific").querySelector(".calc-card-body");
  const runGrid = body.querySelector(".calc-grid");
  const topBar = runGrid.querySelector(".sci-topbar");
  const angleButtons = topBar.querySelector(".mode-toggle");
  const exprRow = exprInput.closest(".sci-expr-row");
  const screen = displayEl.closest(".calc-screen");
  const bezel = el("div", { className: "sci-bezel" });
  const softbar = el("div", {
    id: "sciSoftBar",
    className: "sci-softbar",
    attrs: { role: "tablist", "aria-label": t("tool.scientific") },
  });
  const titleCase = (name) => name[0].toUpperCase() + name.slice(1);
  function activeKind() {
    return mode === "run" ? runKind : mode;
  }
  function settings() {
    const graphAngle = (mode === "graph" || mode === "table") &&
      document.querySelector("[data-graph-angle][aria-pressed=true]")?.dataset.graphAngle;
    return {angleUnit: graphAngle || state.angleUnit, numberFormat: decimalMode, complexMode, resultFormat};
  }
  function capture(mode, inputs, result, steps) {
    return {version: 1, mode, settings: settings(), inputs, result, steps};
  }
  function recordForm(row) {
    const d = row.inputs;
    const submode = d.workbench === "stat" ? "stats" : d.workbench === "equation" ? "equation"
      : d.workbench === "matrix" ? (["dot","cross","angle","norm"].includes(d.op) ? "vector" : "matrix") : "runmat";
    return recordHistory({...row, casioState: capture(submode, d, row.result, row.ref.traceLines)});
  }
  function applySettings(saved) {
    if (!saved) return;
    if (["deg","rad","grad"].includes(saved.angleUnit)) state.angleUnit = saved.angleUnit;
    if (["NORM","FIX","SCI","ENG"].includes(saved.numberFormat)) decimalMode = saved.numberFormat;
    if (["real","rect","polar"].includes(saved.complexMode)) complexMode = saved.complexMode;
    if (["auto","exact","mixed","decimal","eng","sci"].includes(saved.resultFormat)) resultFormat = saved.resultFormat;
    formatBtn.textContent = decimalMode;
  }
  function decimal(value) {
    return textbookDecimal(value, ({decimal:"NORM",eng:"ENG",sci:"SCI"})[resultFormat] || decimalMode);
  }
  function exactResult() {
    if (!state.justEvaluated || state.error || !state.exact) return null;
    if (resultFormat === "exact") return state.exact;
    return resultFormat === "mixed" ? textbookMixed(state.exact) : null;
  }
  function updatePreview(kind, expr) {
    if (kind !== activeKind()) return;
    natural.replaceChildren(textbookExpression(expr));
    natural.setAttribute("aria-label", expr);
    advancedDisplay.replaceChildren();
    if (kind !== "real") controls?.sync(settings(), false);
  }
  function showRunResult() {
    if (state.expression) updatePreview("real", state.expression);
    else {
      natural.replaceChildren();
      natural.removeAttribute("aria-label");
    }
    const exact = state.justEvaluated && !state.error && state.exact ? state.exact : null;
    exactBtn.disabled = !exact;
    const exactShown = exactResult();
    exactBtn.setAttribute("aria-pressed", String(Boolean(exactShown)));
    displayEl.hidden = Boolean(exactShown);
    exactDisplay.hidden = !exactShown;
    if (exactShown) {
      const parts = exactShown.split(" ");
      exactDisplay.replaceChildren(...(parts.length === 2 ? [localizeDigits(parts[0]) + " ", textbookExpression(parts[1])] : [textbookExpression(exactShown)]));
      exactDisplay.setAttribute("aria-label", localizeDigits(exactShown));
    }
    const shown = state.error ? state.display : decimal(state.display || "0");
    displayEl.textContent = localizeDigits(shown);
    controls?.sync(settings(), state.justEvaluated && !state.error);
  }
  function refreshMode() {
    const real = activeKind() === "real";
    screen.hidden = !real;
    exprRow.hidden = !real;
    advancedDisplay.hidden = real;
    domainBtn.textContent = ({real: "REAL", rect:"a+bi", polar:"r∠θ"})[complexMode];
    formatBtn.disabled = !real;
    formatBtn.setAttribute("aria-label", t("sci.decimalMode") + " · " + decimalMode);
    exactBtn.title = t("sci.exactToggle");
    modeTag.textContent = "F-MODE " + (modes.indexOf(mode) + 1);
    for (const [name, tab] of tabs) {
      const selected = name === mode;
      tab.setAttribute("aria-selected", String(selected));
      tab.tabIndex = selected ? 0 : -1;
      panels.get(name).hidden = !selected;
    }
    for (const [name, host] of runHosts) {
      host.hidden = name !== runKind;
      runSelectors.get(name).setAttribute("aria-pressed", String(name === runKind));
    }
    if (real) showRunResult();
    else if (mode === "graph" || mode === "table") {
      const curve = byId("graphFnList")?.querySelector(".graph-fn-row:not(.is-disabled) .graph-fn-input")?.value;
      updatePreview(mode, curve || "x");
    } else forms.get(activeKind())?.show();
    syncAngleButtons();
    controls?.sync(settings(), real ? state.justEvaluated && !state.error : forms.get(activeKind())?.hasResult());
  }
  function setMode(next) {
    if (!modes.includes(next)) return;
    controls?.close();
    mode = next;
    refreshMode();
    onSubmodeChanged?.(next);
  }
  function setRunKind(next) {
    if (!runHosts.has(next)) return;
    runKind = next;
    if (next === "complex" && complexMode === "real") complexMode = "rect";
    if (next === "real") complexMode = "real";
    setMode("run");
  }
  function initWorkbench() {
    const status = el("div", { className: "sci-status" }, [
      angleButtons,
      formatBtn,
      domainBtn,
      modeTag,
      ansBadgeEl,
      memoryBadge,
    ]);
    const displayBody = el("div", { className: "sci-display-body" });
    const homeGrid = el("div", {
      id: "sciHomeGrid",
      className: "sci-home-grid hidden",
      attrs: { role: "region", "aria-label": "Scientific Apps" },
    });
    const homeApps = [
      { id: "run", kind: "real", glyph: "∑", key: "sci.run" },
      { id: "graph", glyph: "∿", key: "sci.graph" },
      { id: "table", glyph: "⊞", key: "sci.table" },
      { id: "equation", glyph: "x=", key: "sci.equation" },
      { id: "matrix", glyph: "[M]", key: "sci.matrix" },
      { id: "stat", glyph: "📊", key: "sci.stat" },
      { id: "run", kind: "calculus", glyph: "∫dx", key: "sci.calculus" },
      { id: "run", kind: "complex", glyph: "a+bi", key: "sci.complex" },
    ];
    for (const app of homeApps) {
      const tile = el("button", { type: "button", className: "sci-home-tile" }, [
        el("span", { className: "sci-home-tile-glyph num-ltr", text: app.glyph }),
        el("span", { className: "sci-home-tile-label", text: t(app.key), dataset: { i18n: app.key } }),
      ]);
      tile.addEventListener("click", () => {
        homeGridOpen = false;
        homeGrid.classList.add("hidden");
        homeBtn?.setAttribute("aria-pressed", "false");
        if (app.kind) setRunKind(app.kind);
        else setMode(app.id);
      });
      homeGrid.append(tile);
    }
    homeBtn?.addEventListener("click", () => {
      homeGridOpen = !homeGridOpen;
      homeGrid.classList.toggle("hidden", !homeGridOpen);
      homeBtn.setAttribute("aria-pressed", String(homeGridOpen));
    });
    const answer = el("div", { className: "sci-math-answer" }, [screen, advancedDisplay]);
    displayEl.after(exactDisplay);
    exprRow.append(exactBtn);
    displayBody.append(homeGrid, el("div", { className: "sci-digits" }, [natural, answer]), exprRow);
    bezel.append(status, displayBody, softbar);
    body.prepend(bezel);
    for (const [idx, name] of modes.entries()) {
      const key = "sci." + name;
      const panelId = "sciPanel" + titleCase(name);
      const tab = el(
        "button",
        {
          id: "sciSoft" + (idx + 1),
          type: "button",
          className: "sci-softkey",
          attrs: { role: "tab", "aria-controls": panelId, "aria-keyshortcuts": "Alt+F" + (idx + 1) },
        },
        [el("b", { text: "F" + (idx + 1) }), el("span", { text: t(key), dataset: { i18n: key } })],
      );
      tabs.set(name, tab);
      tab.addEventListener("click", () => setMode(name));
      tab.addEventListener("focus", () => { cursorOnTabs = true; });
      tab.addEventListener("keydown", (ev) => {
        const step = document.documentElement.dir === "rtl" ? -1 : 1;
        const target = { ArrowRight: (idx + step + 6) % 6, ArrowLeft: (idx - step + 6) % 6, Home: 0, End: 5 }[
          ev.key
        ];
        if (target === undefined) return;
        ev.preventDefault();
        setMode(modes[target]);
        tabs.get(modes[target]).focus();
      });
      softbar.append(tab);
      const panel = el("section", {
        id: panelId,
        className: "sci-subpanel",
        attrs: { role: "tabpanel", "aria-labelledby": tab.id },
      });
      panels.set(name, panel);
      body.append(panel);
    }
    const kindBar = el("div", { className: "sci-run-modes" });
    const runPanel = panels.get("run");
    runPanel.append(kindBar);
    for (const [name, key] of [
      ["real", "tool.scientific"],
      ["calculus", "sci.calculus"],
      ["complex", "sci.complex"],
    ]) {
      const btn = el("button", {
        type: "button",
        className: "mode-btn",
        text: t(key),
        dataset: { i18n: key, runKind: name },
      });
      btn.addEventListener("click", () => setRunKind(name));
      kindBar.append(btn);
      runSelectors.set(name, btn);
      const host = el("div", { id: "sciRun" + titleCase(name) });
      runPanel.append(host);
      runHosts.set(name, host);
    }
    runHosts.get("real").append(runGrid);
    kindBar.append(secondBtn);
    topBar.remove();
    const extras = el("div", { className: "sci-combinatorics" });
    for (const [name, label] of [
      ["npr", "nPr"],
      ["ncr", "nCr"],
      ["gcd", "GCD"],
      ["lcm", "LCM"],
    ]) {
      const key = el("button", { type: "button", className: "calc-key calc-key-fn", text: label });
      key.addEventListener("click", () => editKey({ type: "insert", text: name + "(" }));
      extras.append(key);
    }
    runGrid.querySelector(".sci-keypad").before(extras);
    panels.get("graph").append(byId("card-graph-plot"));
    panels.get("table").append(byId("card-graph-table"));
    for (const kind of ["calculus", "complex", "equation", "matrix", "stat"]) {
      forms.set(
        kind,
        mountScienceForm(kind, runHosts.get(kind) || panels.get(kind), {
          angleUnit: () => state.angleUnit,
          complexMode: () => complexMode,
          decimal,
          preview: updatePreview,
          publish: (k, result) => {
            if (k === activeKind()) {
              advancedDisplay.replaceChildren(result.node);
              controls?.sync(settings(), true);
            }
          },
          recordHistory: recordForm,
          surface,
        }),
      );
    }
    exactBtn.addEventListener("click", () => {
      resultFormat = exactResult() ? "decimal" : "exact";
      showRunResult();
    });
    formatBtn.addEventListener("click", () => {
      decimalMode = { NORM: "FIX", FIX: "SCI", SCI: "ENG", ENG:"NORM" }[decimalMode];
      resultFormat = "auto";
      formatBtn.textContent = decimalMode;
      showRunResult();
    });
    domainBtn.addEventListener("click", () => setRunKind(activeKind() === "complex" ? "real" : "complex"));
    const controlsHost = el("div", {className:"sci-controls"});
    bezel.append(controlsHost);
    controls = mountCasioControls(controlsHost, {
      settings,
      cycleFormat() {
        const exact = activeKind() === "real" && state.exact;
        const cycle = [...(exact ? ["exact"] : []), ...(textbookMixed(exact) ? ["mixed"] : []), "decimal", "eng", "sci"];
        resultFormat = cycle[(cycle.indexOf(resultFormat) + 1) % cycle.length];
        if (activeKind() === "real") showRunResult();
        else forms.get(activeKind())?.show();
      },
      canInsert(token) {
        const graphEditor = mode === "graph" || ["calculus","equation"].includes(activeKind()) && getEditor()?.id.endsWith("-expression");
        return !graphEditor || /^(?:sin|cos|tan|asin|acos|atan|sinh|cosh|tanh|ln|log2?|exp|sqrt|cbrt|abs)\($/.test(token) || token === "e" || token === "π";
      },
      insert(token) {
        let field = getEditor();
        if (!field || field !== exprInput && !field.matches(".graph-fn-input,[id^='graphXExpr-'],[id$='-expression']")) {
          setRunKind("real");
          field = exprInput;
        }
        replaceSelected(field, token);
      },
      setAngle(unit) { document.querySelector('[data-sci-angle="' + unit + '"]').click(); },
      setNumber(value) { decimalMode = value; resultFormat = "auto"; formatBtn.textContent = value; refreshMode(); },
      setComplex(value) { complexMode = value; setRunKind(value === "real" ? "real" : "complex"); },
      clearMemory() { pressSciKey({type:"mc"}); },
      cursor: moveCursor,
    });
    secondBtn.removeAttribute("data-i18n");
    secondBtn.textContent = "SHIFT";
    evalBtn.removeAttribute("data-i18n");
    evalBtn.textContent = "EXE";
    evalBtn.title = t("sci.evalBtn");
    body.addEventListener("focusin", (ev) => {
      if (ev.target.matches('input[type="text"],input:not([type])')) {
        lastEditor = ev.target;
        cursorOnTabs = false;
      }
      if (ev.target.id === "graphCanvas") cursorOnTabs = false;
    });
    body.addEventListener("keydown", (ev) => {
      if (ev.key === "Shift" && !ev.repeat && !secondMode) {
        secondMode = true; syncSecondKeyLabels();
        window.addEventListener("keyup", releaseShift);
        window.addEventListener("blur", releaseShift);
      }
    });
    function releaseShift(ev) {
      if (ev.type === "keyup" && ev.key !== "Shift") return;
      secondMode = false; syncSecondKeyLabels();
      window.removeEventListener("keyup",releaseShift);
      window.removeEventListener("blur",releaseShift);
    }
    panels.get("graph").addEventListener("input", () => {
      if (mode === "graph") refreshMode();
    });
    panels.get("graph").addEventListener("graph-functions-change", () => {
      if (mode === "graph" || mode === "table") refreshMode();
    });
    byId("card-graph-plot").addEventListener("graph-angle-change", syncAngleButtons);
    document.addEventListener("keydown", (ev) => {
      const match = /^F([1-6])$/.exec(ev.key);
      if (
        !match ||
        !ev.altKey ||
        ev.ctrlKey ||
        ev.metaKey ||
        ev.shiftKey ||
        ev.defaultPrevented ||
        byId("tool-scientific").classList.contains("hidden") ||
        document.querySelector('[role="dialog"]:not(.hidden):not([hidden])')
      )
        return;
      ev.preventDefault();
      const next = modes[Number(match[1]) - 1];
      setMode(next);
      tabs.get(next).focus();
    });
    refreshMode();
  }

  function syncSharedMemoryIntoState() {
    const bank = getMemoryBank();
    if (bank && Array.isArray(bank.slots)) {
      state.memory = { slots: bank.slots.map((s) => ({ ...s })) };
    }
  }

  function renderDisplaySizeClass(text) {
    if (!displayEl) return;
    const len = String(text || "").length;
    displayEl.classList.toggle("is-long", len > 14 && len <= 22);
    displayEl.classList.toggle("is-xlong", len > 22);
  }

  function syncSecondKeyLabels() {
    if (secondBtn) {
      secondBtn.classList.toggle("active", secondMode);
      secondBtn.setAttribute("aria-pressed", String(secondMode));
    }
    document.querySelectorAll("#tool-scientific [data-sci-alt-label]").forEach((btn) => {
      btn.textContent = secondMode ? btn.dataset.sciAltLabel : btn.dataset.sciPrimaryLabel;
    });
  }

  function syncAngleButtons() {
    const graphAngle = document.querySelector("[data-graph-angle][aria-pressed=true]")?.dataset.graphAngle;
    const unit = mode === "graph" || mode === "table" ? graphAngle : state.angleUnit;
    document.querySelectorAll("#tool-scientific [data-sci-angle]").forEach((btn) => {
      const active = btn.dataset.sciAngle === unit;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-pressed", String(active));
    });
  }

  function renderMemoryPanel() {
    const bank = getMemoryBank();
    const slots = Array.isArray(bank?.slots) ? bank.slots : [];
    const hasMem = slots.length > 0;
    memoryBadge.textContent = "M(" + localizeDigits(String(slots.length)) + ")";
    const mcBtn = byId("sciMemMc");
    const mrBtn = byId("sciMemMr");
    if (mcBtn) mcBtn.disabled = !hasMem;
    if (mrBtn) mrBtn.disabled = !hasMem;
  }

  function render() {
    if (exprInput && exprInput.value !== state.expression) {
      exprInput.value = state.expression;
    }
    const shown = state.displayGrouped || state.display || "0";
    if (displayEl) {
      displayEl.textContent = localizeDigits(shown);
      displayEl.classList.toggle("is-error", Boolean(state.error));
      renderDisplaySizeClass(shown);
    }
    if (ansBadgeEl) {
      ansBadgeEl.textContent = t("sci.ansPrefix") + " " + localizeDigits(state.ans || "0");
    }

    if (errorEl) {
      if (state.error) {
        const msg = state.error.message || state.error.code || "Syntax error.";
        const sp = state.error.span;
        errorEl.textContent =
          sp && typeof sp.start === "number" && typeof sp.end === "number"
            ? t("sci.spanHint", { start: sp.start + 1, end: Math.max(sp.start + 1, sp.end), message: msg })
            : msg;
        errorEl.classList.remove("hidden");
        exprInput?.setAttribute("aria-invalid", "true");
        exprInput?.classList.add("is-invalid");
      } else {
        errorEl.textContent = "";
        errorEl.classList.add("hidden");
        exprInput?.removeAttribute("aria-invalid");
        exprInput?.classList.remove("is-invalid");
      }
    }

    const hasValidValue = !state.error && state.display !== "Error";
    if (copyBtn) copyBtn.disabled = !hasValidValue;
    if (toPercentBtn) toPercentBtn.disabled = !hasValidValue;
    if (toStdBtn) toStdBtn.disabled = !hasValidValue;

    syncAngleButtons();
    syncSecondKeyLabels();
    renderMemoryPanel();
    if (activeKind() === "real") showRunResult();
  }

  async function runMemorySlotAction(action, slotIdx) {
    syncSharedMemoryIntoState();
    const value = state.error ? "0" : state.display || state.ans || "0";
    const req = {
      memory: state.memory,
      action,
      slot: slotIdx,
    };
    if (action === "ms" || action === "m_plus" || action === "m_minus") {
      req.value = value;
    }
    const resp = await engineCall("calc.memory", req);
    if (resp.ok !== "true") return;
    const res = resp.result;
    state.memory = res.memory;
    setMemoryBank(res.memory);
    if (action === "mr" && typeof res.recalled === "string") {
      await pressSciKey({ type: "insert", text: res.recalled });
      return;
    }
    render();
  }

  function getEditor() {
    if (lastEditor?.isConnected && lastEditor.getClientRects().length) return lastEditor;
    if (activeKind() === "real") return exprInput;
    if (mode === "graph") return byId("graphFnList").querySelector(".graph-fn-input");
    const host = mode === "run" ? runHosts.get(runKind) : panels.get(mode);
    return host?.querySelector('input[type="text"]');
  }

  function replaceSelected(field, token, backspace = false) {
    if (!field) return;
    let start = field.selectionStart ?? field.value.length;
    const end = field.selectionEnd ?? start;
    if (backspace && start === end && start > 0) {
      const prefix = Array.from(field.value.slice(0, start));
      start -= prefix.at(-1).length;
    }
    if (field.maxLength > 0 && field.value.length - (end - start) + token.length > field.maxLength) return;
    field.setRangeText(token, start, end, "end");
    field.dispatchEvent(new Event("input", {bubbles:true}));
    field.focus();
  }

  function editKey(key) {
    const field = exprInput;
    if (!state.justEvaluated && (field.selectionStart !== field.value.length || field.selectionEnd !== field.value.length)) {
      const {type, text, name, op} = key;
      const token = type === "insert" ? text : type === "constant" ? ({pi:"π", ans:"Ans"})[name] || name
        : type === "postfix" ? op : type === "func" ? (({ten_pow:"10^", two_pow:"2^", reciprocal:"1/"})[name] || name) + "(" : "";
      if (token || type === "backspace") { replaceSelected(field, token, type === "backspace"); return; }
    }
    return pressSciKey(key);
  }

  function moveCursor(direction) {
    if (cursorOnTabs && ["Left", "Right"].includes(direction)) {
      const rtl = document.documentElement.dir === "rtl" ? -1 : 1;
      const next = modes[(modes.indexOf(mode) + 6 + (direction === "Left" ? -rtl : rtl)) % 6];
      setMode(next); tabs.get(next).focus(); return;
    }
    if (direction === "Up" && !cursorOnTabs) { tabs.get(mode).focus(); return; }
    if (cursorOnTabs && ["Down","OK"].includes(direction)) {
      cursorOnTabs = false;
      (mode === "graph" ? byId("graphCanvas") : getEditor() || panels.get(mode).querySelector("button"))?.focus();
      return;
    }
    if (mode === "graph" && ["Left","Right","OK"].includes(direction)) {
      moveGraphCursor?.(direction); return;
    }
    if (direction === "OK") {
      if (activeKind() === "real") evalBtn.click();
      else if (mode === "table") byId("graphTableUpdateBtn").click();
      else byId("sci-" + activeKind() + "-submit")?.click();
      return;
    }
    const field = getEditor();
    if (!field) return;
    field.focus();
    if (direction === "Down") {
      const host = mode === "run" ? runHosts.get(runKind) : panels.get(mode);
      const fields = Array.from(host.querySelectorAll('input[type="text"]'));
      if (fields.length) fields[(fields.indexOf(field) + 1) % fields.length].focus();
      return;
    }
    const pos = direction === "Left" ? Math.max(0, field.selectionStart - 1) : Math.min(field.value.length, field.selectionEnd + 1);
    field.setSelectionRange(pos, pos);
    if (field === exprInput) state.justEvaluated = false;
  }

  function pressSciKey(keyObj, save = true) {
    busyChain = busyChain.catch(() => undefined).then(async () => {
      syncSharedMemoryIntoState();
      if (exprInput && keyObj.type !== "set_expression" && state.expression !== exprInput.value) {
        state.expression = normalizeAsciiDigits(exprInput.value);
      }
      const prevExpr = state.expression;
      const prevAns = state.ans;
      let expression = prevExpr;
      if (keyObj.type === "equals") {
        try { expression = await reduceCatalogExpression(prevExpr, state.angleUnit, prevAns); }
        catch (err) {
          state.error = {code:"invalid_request", message:err.message};
          state.display = "Error"; state.justEvaluated = false; render(); return;
        }
      }
      const resp = await engineCall("calc.scientific.press", { state: {...state, expression}, key: keyObj });
      if (resp.ok !== "true") {
        state.error = resp.error || { code: "error", message: "Evaluation failed." };
        render();
        return;
      }
      state = resp.result;
      if (expression !== prevExpr) {
        state.expression = prevExpr;
        state.exact = null;
      }
      if (["mc","ms","m_plus","m_minus"].includes(keyObj.type)) setMemoryBank(state.memory);
      render();

      if (save && keyObj.type === "equals" && !state.error && prevExpr.trim()) {
        const traceLines =
          Array.isArray(state.steps) && state.steps.length > 0
            ? state.steps.map((s) => s.text)
            : [prevExpr.trim() + " = " + state.display];
        const inputs = {expression: prevExpr, angleUnit:state.angleUnit, ans:prevAns, canonical:state.display};
        const result = exactResult() || decimal(state.display);
        await recordHistory({
          tool: "scientific",
          calculator: "scientific",
          expression: prevExpr.trim() + " [" + String(state.angleUnit || "deg").toUpperCase() + "]",
          result, inputs,
          casioState: capture("runmat", inputs, result, traceLines),
          ref: { traceLines },
          savedBy: "manual",
          surface,
        });
      }
    });
    return busyChain;
  }

  async function evaluateExpression(exprText, angleUnitOverride = null, save = true) {
    if (angleUnitOverride) {
      await pressSciKey({ type: "set_angle_unit", angle_unit: angleUnitOverride });
    }
    await pressSciKey({ type: "set_expression", expression: String(exprText ?? "") });
    await pressSciKey({ type: "equals" }, save);
  }

  // Expression direct typing
  exprInput?.addEventListener("input", () => {
    state.expression = normalizeAsciiDigits(exprInput.value);
    state.justEvaluated = false;
    showRunResult();
    if (state.error) {
      state.error = null;
      errorEl?.classList.add("hidden");
      exprInput.removeAttribute("aria-invalid");
      exprInput.classList.remove("is-invalid");
    }
  });

  exprInput?.addEventListener("keydown", (ev) => {
    flashKeyForChar(ev.key);
    if (ev.key === "Enter") {
      ev.preventDefault();
      pressSciKey({ type: "equals" });
    }
  });

  // Direct keyboard typing anywhere in Scientific Pro without manually clicking the input first
  document.addEventListener("keydown", (ev) => {
    if (typeof isToolActive === "function" && !isToolActive()) return;
    if (activeKind() !== "real") return;
    if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
    const target = ev.target;
    if (
      target &&
      (target.tagName === "INPUT" ||
        target.tagName === "TEXTAREA" ||
        target.tagName === "SELECT" ||
        target.isContentEditable)
    ) {
      return;
    }
    if (document.querySelector(".modal-backdrop:not(.hidden)")) return;
    if (ev.key === "Enter" || ev.key === "=") {
      ev.preventDefault();
      flashKeyForChar("Enter");
      pressSciKey({ type: "equals" });
    } else if (ev.key === "Backspace") {
      ev.preventDefault();
      flashKeyForChar("Backspace");
      editKey({ type: "backspace" });
    } else if (ev.key === "Escape") {
      ev.preventDefault();
      flashKeyForChar("Escape");
      pressSciKey({ type: "clear" });
    } else if (ev.key.length === 1 && /^[0-9.()^,*/+%!a-zA-Z-]$/.test(ev.key)) {
      ev.preventDefault();
      flashKeyForChar(ev.key);
      editKey({ type: "insert", text: ev.key });
    }
  });

  document.querySelectorAll("#sciQuickFinishToggle [data-sci-quick-finish]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const choice = btn.dataset.sciQuickFinish;
      if (choice && typeof onSelectSciFinish === "function") {
        onSelectSciFinish(choice);
      }
    });
  });

  evalBtn?.addEventListener("click", () => pressSciKey({ type: "equals" }));

  // Angle mode pills (DEG | RAD | GRAD)
  document.querySelectorAll("#tool-scientific [data-sci-angle]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const unit = btn.dataset.sciAngle;
      if (!unit) return;
      if (mode === "graph" || mode === "table") document.querySelector('[data-graph-angle="' + unit + '"]')?.click();
      else {
        const form = forms.get(activeKind());
        pressSciKey({ type: "set_angle_unit", angle_unit: unit }).then(() => {
          if (form?.hasResult()) form.recalculate();
        });
      }
    });
  });

  // 2nd toggle
  secondBtn?.addEventListener("click", () => {
    secondMode = !secondMode;
    syncSecondKeyLabels();
  });

  // Scientific keypad buttons
  document.querySelectorAll("#tool-scientific [data-sci-action]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const useAlt = secondMode && btn.dataset.sciAltAction;
      const action = useAlt ? btn.dataset.sciAltAction : btn.dataset.sciAction;
      const val = useAlt ? btn.dataset.sciAltValue : btn.dataset.sciValue;
      if (action === "insert") editKey({ type: "insert", text: val });
      else if (action === "func") editKey({ type: "func", name: val });
      else if (action === "constant") editKey({ type: "constant", name: val });
      else if (action === "postfix") editKey({ type: "postfix", op: val });
      else if (action === "negate") pressSciKey({ type: "negate" });
      else if (action === "backspace") editKey({ type: "backspace" });
      else if (action === "clear_entry") pressSciKey({ type: "clear_entry" });
      else if (action === "clear") pressSciKey({ type: "clear" });
      else if (action === "equals") pressSciKey({ type: "equals" });
      else if (action === "mc") pressSciKey({ type: "mc" });
      else if (action === "mr") pressSciKey({ type: "mr" });
      else if (action === "ms") pressSciKey({ type: "ms" });
      else if (action === "m_plus") pressSciKey({ type: "m_plus" });
      else if (action === "m_minus") pressSciKey({ type: "m_minus" });
      if (useAlt) { secondMode = false; syncSecondKeyLabels(); }
    });
  });

  copyBtn?.addEventListener("click", () => {
    if (!state.error) {
      copyToClipboard(state.display, copyBtn, t("action.copy"), t("action.copied"));
    }
  });

  toPercentBtn?.addEventListener("click", () => {
    if (!state.error && typeof handoffToPercent === "function") {
      handoffToPercent(state.display);
    }
  });

  toStdBtn?.addEventListener("click", () => {
    if (!state.error && typeof handoffToStandard === "function") {
      handoffToStandard(state.display);
    }
  });

  initWorkbench();
  render();

  return {
    setMode,
    settings,
    applySettings,
    onActivated: () => { refreshMode(); onSubmodeChanged?.(mode); },
    pressSciKey,
    evaluateExpression,
    insertValue: async (val) => {
      setRunKind("real");
      await pressSciKey({ type: "insert", text: String(val ?? "") });
      exprInput?.focus();
    },
    getCurrentValue: () => (state.error ? null : state.display),
    onMemoryUpdated: () => {
      syncSharedMemoryIntoState();
      renderMemoryPanel();
    },
    onLocaleChanged: () => {
      softbar.setAttribute("aria-label",t("tool.scientific"));
      formatBtn.setAttribute("aria-label",t("sci.decimalMode") + " · " + decimalMode);
      exactBtn.title = t("sci.exactToggle");
      evalBtn.title = t("sci.evalBtn");
      render(); refreshMode();
    },
    clearAll: () => {
      const workform = forms.get(activeKind());
      if (workform) workform.clear();
      else return pressSciKey({ type: "clear" });
    },
    restoreEntry: async (entry) => {
      await busyChain;
      const snap = entry?.casioState;
      const data = snap?.inputs || entry?.inputs || {};
      applySettings(snap?.settings);
      if (forms.has(data.workbench)) {
        if (["deg","rad","grad"].includes(data.angleUnit)) {
          await pressSciKey({type:"set_angle_unit",angle_unit:data.angleUnit});
        }
        if (runHosts.has(data.workbench)) setRunKind(data.workbench);
        else setMode(data.workbench);
        await forms.get(data.workbench).restore(data);
        return "card-scientific";
      }
      setRunKind("real");
      const expr = data.expression || "";
      const unit = data.angleUnit || "deg";
      if (expr) {
        if (typeof data.ans === "string") state.ans = data.ans;
        await evaluateExpression(expr, unit, false);
      }
      return "card-scientific";
    },
  };
}
