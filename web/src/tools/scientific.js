/* Portable Calculator Tool — Scientific Calculator (M4-B v1.2.0)
 * Powered 100% by M4-A Rust/WASM `calc.scientific.eval`, `calc.scientific.press`, and `calc.memory`.
 * Zero JS math; 34-digit decimal arithmetic; DEG / RAD / GRAD; inline byte-span error reporting.
 */

import { engineCall } from "../engine.js";
import { byId, copyToClipboard, el, renderSingleLiveResult, renderTraceList } from "../dom.js";
import { localizeDigits, normalizeAsciiDigits, t } from "../i18n.js";
import { textbookExpression, textbookDecimal } from "./textbook.js";
import { mountScienceForm } from "./scientific-panels.js";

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
  handoffToPercent,
  handoffToStandard,
  onSubmodeChanged,
  surface = "main",
}) {
  let state = sciDefaultState();
  let secondMode = false;
  let stepText = "";
  let busyChain = Promise.resolve();

  const exprInput = byId("sciExprInput");
  exprInput.maxLength = 4096;
  const displayEl = byId("sciDisplay");
  const ansBadgeEl = byId("sciAnsBadge");
  const errorEl = byId("sciError");
  const traceEl = byId("sciTrace");
  const liveResultEl = byId("sciLiveResult");
  const evalBtn = byId("sciEvalBtn");
  const copyBtn = byId("sciCopyBtn");
  const copyStepsBtn = byId("sciCopyStepsBtn");
  const secondBtn = byId("sciSecondBtn");
  const memListEl = byId("sciMemoryList");
  const memCountEl = byId("sciMemoryCount");
  const toPercentBtn = byId("sciToPercentBtn");
  const toStdBtn = byId("sciToStdBtn");

  const modes = ["run", "graph", "table", "equation", "matrix", "stat"];
  const forms = new Map();
  const panels = new Map();
  const tabs = new Map();
  const runHosts = new Map();
  const runSelectors = new Map();
  let mode = "run";
  let runKind = "real";
  let decimalMode = "NORM";
  let exactMode = false;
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
  function updatePreview(kind, expr) {
    if (kind !== activeKind()) return;
    natural.replaceChildren(textbookExpression(expr));
    natural.setAttribute("aria-label", expr);
    advancedDisplay.replaceChildren();
  }
  function showRunResult() {
    if (state.expression) updatePreview("real", state.expression);
    else {
      natural.replaceChildren();
      natural.removeAttribute("aria-label");
    }
    const exact = state.justEvaluated && !state.error && state.exact ? state.exact : null;
    exactBtn.disabled = !exact;
    exactBtn.setAttribute("aria-pressed", String(exactMode && Boolean(exact)));
    const exactShown = exact && exactMode;
    displayEl.hidden = Boolean(exactShown);
    exactDisplay.hidden = !exactShown;
    if (exactShown) exactDisplay.replaceChildren(textbookExpression(exact));
    const shown = state.error ? state.display : textbookDecimal(state.display || "0", decimalMode);
    displayEl.textContent = localizeDigits(shown);
  }
  function refreshMode() {
    const real = activeKind() === "real";
    screen.hidden = !real;
    exprRow.hidden = !real;
    advancedDisplay.hidden = real;
    domainBtn.textContent = activeKind() === "complex" ? "CMPLX" : "REAL";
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
  }
  function setMode(next) {
    if (!modes.includes(next)) return;
    mode = next;
    refreshMode();
    onSubmodeChanged?.(next);
  }
  function setRunKind(next) {
    if (!runHosts.has(next)) return;
    runKind = next;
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
    const answer = el("div", { className: "sci-math-answer" }, [screen, advancedDisplay]);
    displayEl.after(exactDisplay);
    exprRow.append(exactBtn);
    displayBody.append(el("div", { className: "sci-digits" }, [natural, answer]), exprRow);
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
      key.addEventListener("click", () => pressSciKey({ type: "insert", text: name + "(" }));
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
          preview: updatePreview,
          publish: (k, result) => {
            if (k === activeKind()) advancedDisplay.replaceChildren(result.node);
          },
          recordHistory,
          surface,
        }),
      );
    }
    exactBtn.addEventListener("click", () => {
      exactMode = !exactMode;
      showRunResult();
    });
    formatBtn.addEventListener("click", () => {
      decimalMode = { NORM: "FIX", FIX: "SCI", SCI: "NORM" }[decimalMode];
      exactMode = false;
      formatBtn.textContent = decimalMode;
      showRunResult();
    });
    domainBtn.addEventListener("click", () => setRunKind(activeKind() === "complex" ? "real" : "complex"));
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
    if (memCountEl) memCountEl.textContent = "(" + slots.length + " / 20)";
    const mcBtn = byId("sciMemMc");
    const mrBtn = byId("sciMemMr");
    if (mcBtn) mcBtn.disabled = !hasMem;
    if (mrBtn) mrBtn.disabled = !hasMem;

    if (!memListEl) return;
    if (!hasMem) {
      memListEl.replaceChildren(el("div", { className: "mem-empty", text: t("std.memoryEmpty") }));
      return;
    }

    const rows = slots.map((slot, idx) => {
      const recallBtn = el("button", {
        type: "button",
        className: "mem-slot-btn",
        text: t("std.slotRecall"),
        attrs: { "aria-label": "Insert memory slot " + (idx + 1) },
      });
      recallBtn.addEventListener("click", () => runMemorySlotAction("mr", idx));

      const plusBtn = el("button", {
        type: "button",
        className: "mem-slot-btn",
        text: t("std.slotAdd"),
        attrs: { "aria-label": "Add result to memory slot " + (idx + 1) },
      });
      plusBtn.addEventListener("click", () => runMemorySlotAction("m_plus", idx));

      const minusBtn = el("button", {
        type: "button",
        className: "mem-slot-btn",
        text: t("std.slotSub"),
        attrs: { "aria-label": "Subtract result from memory slot " + (idx + 1) },
      });
      minusBtn.addEventListener("click", () => runMemorySlotAction("m_minus", idx));

      const clearBtn = el("button", {
        type: "button",
        className: "mem-slot-btn",
        text: t("std.slotClear"),
        attrs: { "aria-label": "Clear memory slot " + (idx + 1) },
      });
      clearBtn.addEventListener("click", () => runMemorySlotAction("mc", idx));

      return el("div", { className: "mem-slot-row" }, [
        el("span", { className: "mem-slot-idx num-ltr", text: "M" + (idx + 1) }),
        el("span", { className: "mem-slot-val num-ltr", text: slot.display || slot.value }),
        el("div", { className: "mem-slot-actions" }, [recallBtn, plusBtn, minusBtn, clearBtn]),
      ]);
    });
    memListEl.replaceChildren(...rows);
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

    const steps = Array.isArray(state.steps) ? state.steps : [];
    if (steps.length > 0) {
      renderTraceList(
        traceEl,
        steps.map((s) => s.text)
      );
      stepText = steps.map((s) => s.text).join("\n");
      if (copyStepsBtn) copyStepsBtn.disabled = false;
    } else {
      renderTraceList(traceEl, [t("sci.hint")], true);
      stepText = "";
      if (copyStepsBtn) copyStepsBtn.disabled = true;
    }

    const hasValidValue = !state.error && state.display !== "Error";
    renderSingleLiveResult(liveResultEl, hasValidValue ? shown : "—");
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

  function pressSciKey(keyObj) {
    busyChain = busyChain.then(async () => {
      syncSharedMemoryIntoState();
      if (exprInput && keyObj.type !== "set_expression" && state.expression !== exprInput.value) {
        state.expression = normalizeAsciiDigits(exprInput.value);
      }
      const prevExpr = state.expression;
      const resp = await engineCall("calc.scientific.press", { state, key: keyObj });
      if (resp.ok !== "true") {
        state.error = resp.error || { code: "error", message: "Evaluation failed." };
        render();
        return;
      }
      state = resp.result;
      setMemoryBank(state.memory);
      render();

      if (keyObj.type === "equals" && !state.error && prevExpr.trim()) {
        const traceLines =
          Array.isArray(state.steps) && state.steps.length > 0
            ? state.steps.map((s) => s.text)
            : [prevExpr.trim() + " = " + state.display];
        await recordHistory({
          tool: "scientific",
          calculator: "scientific",
          expression: prevExpr.trim() + " [" + String(state.angleUnit || "deg").toUpperCase() + "]",
          result: state.displayGrouped || state.display,
          inputs: {
            expression: prevExpr.trim(),
            angleUnit: state.angleUnit || "deg",
            canonical: state.display,
          },
          ref: { traceLines },
          savedBy: "manual",
          surface,
        });
      }
    });
    return busyChain;
  }

  async function evaluateExpression(exprText, angleUnitOverride = null) {
    if (angleUnitOverride) {
      await pressSciKey({ type: "set_angle_unit", angle_unit: angleUnitOverride });
    }
    await pressSciKey({ type: "set_expression", expression: String(exprText ?? "") });
    await pressSciKey({ type: "equals" });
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
    if (ev.key === "Enter") {
      ev.preventDefault();
      pressSciKey({ type: "equals" });
    }
  });

  evalBtn?.addEventListener("click", () => pressSciKey({ type: "equals" }));

  // Angle mode pills (DEG | RAD | GRAD)
  document.querySelectorAll("#tool-scientific [data-sci-angle]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const unit = btn.dataset.sciAngle;
      if (!unit) return;
      if (mode === "graph" || mode === "table") document.querySelector('[data-graph-angle="' + unit + '"]')?.click();
      else pressSciKey({ type: "set_angle_unit", angle_unit: unit });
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
      if (action === "insert") pressSciKey({ type: "insert", text: val });
      else if (action === "func") pressSciKey({ type: "func", name: val });
      else if (action === "constant") pressSciKey({ type: "constant", name: val });
      else if (action === "postfix") pressSciKey({ type: "postfix", op: val });
      else if (action === "negate") pressSciKey({ type: "negate" });
      else if (action === "backspace") pressSciKey({ type: "backspace" });
      else if (action === "clear_entry") pressSciKey({ type: "clear_entry" });
      else if (action === "clear") pressSciKey({ type: "clear" });
      else if (action === "equals") pressSciKey({ type: "equals" });
      else if (action === "mc") pressSciKey({ type: "mc" });
      else if (action === "mr") pressSciKey({ type: "mr" });
      else if (action === "ms") pressSciKey({ type: "ms" });
      else if (action === "m_plus") pressSciKey({ type: "m_plus" });
      else if (action === "m_minus") pressSciKey({ type: "m_minus" });
    });
  });

  copyBtn?.addEventListener("click", () => {
    if (!state.error) {
      copyToClipboard(state.display, copyBtn, t("action.copy"), t("action.copied"));
    }
  });

  copyStepsBtn?.addEventListener("click", () => {
    if (stepText) {
      copyToClipboard(stepText, copyStepsBtn, t("action.copySteps"), t("action.copied"));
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
      render(); refreshMode();
    },
    clearAll: () => {
      const workform = forms.get(activeKind());
      if (workform) workform.clear();
      else return pressSciKey({ type: "clear" });
    },
    restoreEntry: async (entry) => {
      if (forms.has(entry?.inputs?.workbench)) {
        const data = entry.inputs;
        if (["deg","rad","grad"].includes(data.angleUnit)) {
          await pressSciKey({type:"set_angle_unit",angle_unit:data.angleUnit});
        }
        if (runHosts.has(data.workbench)) setRunKind(data.workbench);
        else setMode(data.workbench);
        await forms.get(data.workbench).restore(data);
        return "card-scientific";
      }
      setRunKind("real");
      const expr = entry?.inputs?.expression || "";
      const unit = entry?.inputs?.angleUnit || "deg";
      if (expr) {
        await evaluateExpression(expr, unit);
      }
      return "card-scientific";
    },
  };
}
