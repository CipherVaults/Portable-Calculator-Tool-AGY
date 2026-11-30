/* Portable Calculator Tool — Scientific Calculator (M4-B v1.2.0)
 * Powered 100% by M4-A Rust/WASM `calc.scientific.eval`, `calc.scientific.press`, and `calc.memory`.
 * Zero JS math; 34-digit decimal arithmetic; DEG / RAD / GRAD; inline byte-span error reporting.
 */

import { engineCall } from "../engine.js";
import { byId, copyToClipboard, el, renderSingleLiveResult, renderTraceList } from "../dom.js";
import { localizeDigits, t } from "../i18n.js";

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
  surface = "main",
}) {
  let state = sciDefaultState();
  let secondMode = false;
  let stepText = "";
  let busyChain = Promise.resolve();

  const exprInput = byId("sciExprInput");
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
    document.querySelectorAll("#tool-scientific [data-sci-angle]").forEach((btn) => {
      const active = btn.dataset.sciAngle === state.angleUnit;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-pressed", String(active));
    });
  }

  function renderMemoryPanel() {
    const bank = getMemoryBank();
    const slots = Array.isArray(bank?.slots) ? bank.slots : [];
    const hasMem = slots.length > 0;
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
        state.expression = exprInput.value;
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
    state.expression = exprInput.value;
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
      if (unit) pressSciKey({ type: "set_angle_unit", angle_unit: unit });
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

  render();

  return {
    pressSciKey,
    evaluateExpression,
    insertValue: async (val) => {
      await pressSciKey({ type: "insert", text: String(val ?? "") });
      exprInput?.focus();
    },
    getCurrentValue: () => (state.error ? null : state.display),
    onMemoryUpdated: () => {
      syncSharedMemoryIntoState();
      renderMemoryPanel();
    },
    onLocaleChanged: () => render(),
    clearAll: () => pressSciKey({ type: "clear" }),
    restoreEntry: async (entry) => {
      const expr = entry?.inputs?.expression || "";
      const unit = entry?.inputs?.angleUnit || "deg";
      if (expr) {
        await evaluateExpression(expr, unit);
      }
      return "card-scientific";
    },
  };
}
