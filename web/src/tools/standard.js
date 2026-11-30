/* Portable Calculator Tool — Standard Calculator (M4-B v1.2.0)
 * Powered 100% by M4-A Rust/WASM `calc.standard.press` and `calc.memory`.
 * Zero JS math; 34-digit IEEE-754 decimal precision; Windows Calculator % semantics.
 */

import { engineCall } from "../engine.js";
import { byId, copyToClipboard, el, renderSingleLiveResult, renderTraceList } from "../dom.js";
import { localizeDigits, t } from "../i18n.js";

function stdDefaultState() {
  return {
    entry: "0",
    display: "0",
    displayGrouped: "0",
    expression: "",
    accumulator: null,
    pendingOp: null,
    lastOp: null,
    lastRhs: null,
    awaitingOperand: false,
    justEvaluated: false,
    isTyping: false,
    steps: [],
    memory: { slots: [] },
    error: null,
  };
}

const STD_KEY_MAP = new Map([
  ["0", "0"],
  ["1", "1"],
  ["2", "2"],
  ["3", "3"],
  ["4", "4"],
  ["5", "5"],
  ["6", "6"],
  ["7", "7"],
  ["8", "8"],
  ["9", "9"],
  [".", "decimal"],
  ["+", "add"],
  ["-", "sub"],
  ["*", "mul"],
  ["/", "div"],
  ["%", "percent"],
  ["Enter", "equals"],
  ["=", "equals"],
  ["Backspace", "backspace"],
  ["Delete", "clear_entry"],
  ["Escape", "clear"],
]);

export function initStandardTool({
  getMemoryBank,
  setMemoryBank,
  recordHistory,
  isToolActive,
  handoffToPercent,
  handoffToScientific,
  surface = "main",
}) {
  let state = stdDefaultState();
  let stepText = "";
  let memoryDrawerOpen = false;
  let busyChain = Promise.resolve();

  const exprLineEl = byId("stdExprLine");
  const displayEl = byId("stdDisplay");
  const errorEl = byId("stdError");
  const traceEl = byId("stdTrace");
  const liveResultEl = byId("stdLiveResult");
  const copyBtn = byId("stdCopyBtn");
  const copyStepsBtn = byId("stdCopyStepsBtn");
  const memDrawerBtn = byId("stdMemDrawerBtn");
  const memListEl = byId("stdMemoryList");
  const memCountEl = byId("stdMemoryCount");
  const memDrawerWrap = byId("stdMemoryPanel");
  const toPercentBtn = byId("stdToPercentBtn");
  const toSciBtn = byId("stdToSciBtn");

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

  function renderMemoryPanel() {
    const bank = getMemoryBank();
    const slots = Array.isArray(bank?.slots) ? bank.slots : [];
    const hasMem = slots.length > 0;

    if (memCountEl) memCountEl.textContent = "(" + slots.length + " / 20)";
    if (memDrawerBtn) {
      memDrawerBtn.textContent = t("std.memoryDrawer", { count: slots.length });
      memDrawerBtn.setAttribute("aria-expanded", String(memoryDrawerOpen));
    }
    const mcBtn = byId("stdMemMc");
    const mrBtn = byId("stdMemMr");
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
        attrs: { "aria-label": "Recall memory slot " + (idx + 1) },
      });
      recallBtn.addEventListener("click", () => runMemorySlotAction("mr", idx));

      const plusBtn = el("button", {
        type: "button",
        className: "mem-slot-btn",
        text: t("std.slotAdd"),
        attrs: { "aria-label": "Add current value to memory slot " + (idx + 1) },
      });
      plusBtn.addEventListener("click", () => runMemorySlotAction("m_plus", idx));

      const minusBtn = el("button", {
        type: "button",
        className: "mem-slot-btn",
        text: t("std.slotSub"),
        attrs: { "aria-label": "Subtract current value from memory slot " + (idx + 1) },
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
    const shown = state.displayGrouped || state.display || "0";
    if (exprLineEl) exprLineEl.textContent = state.expression ? localizeDigits(state.expression) : "\u00A0";
    if (displayEl) {
      displayEl.textContent = localizeDigits(shown);
      displayEl.classList.toggle("is-error", Boolean(state.error));
      renderDisplaySizeClass(shown);
    }
    if (errorEl) {
      if (state.error) {
        errorEl.textContent = state.error.message || state.error.code || "Error";
        errorEl.classList.remove("hidden");
      } else {
        errorEl.textContent = "";
        errorEl.classList.add("hidden");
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
      renderTraceList(traceEl, [t("std.hint")], true);
      stepText = "";
      if (copyStepsBtn) copyStepsBtn.disabled = true;
    }

    const hasValidValue = !state.error && state.display !== "Error";
    renderSingleLiveResult(liveResultEl, hasValidValue ? shown : "—");
    if (copyBtn) copyBtn.disabled = !hasValidValue;
    if (toPercentBtn) toPercentBtn.disabled = !hasValidValue;
    if (toSciBtn) toSciBtn.disabled = !hasValidValue;

    renderMemoryPanel();
  }

  async function runMemorySlotAction(action, slotIdx) {
    syncSharedMemoryIntoState();
    const value = state.error ? "0" : state.display || state.entry || "0";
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
      state.entry = res.recalled;
      state.display = res.recalled;
      state.displayGrouped = res.recalledDisplay || res.recalled;
      state.awaitingOperand = false;
      state.isTyping = false;
      state.error = null;
    }
    render();
  }

  function pressKey(key) {
    busyChain = busyChain.then(async () => {
      syncSharedMemoryIntoState();
      const resp = await engineCall("calc.standard.press", { state, key });
      if (resp.ok !== "true") {
        if (errorEl) {
          errorEl.textContent = resp.error?.message || "Calculation error.";
          errorEl.classList.remove("hidden");
        }
        return;
      }
      state = resp.result;
      setMemoryBank(state.memory);
      render();

      if (key === "equals" && !state.error && state.expression) {
        const traceLines = Array.isArray(state.steps) && state.steps.length > 0
          ? state.steps.map((s) => s.text)
          : [state.expression + " " + state.display];
        await recordHistory({
          tool: "standard",
          calculator: "standard",
          expression: state.expression.replace(/\s*=\s*$/, ""),
          result: state.displayGrouped || state.display,
          inputs: {
            canonical: state.display,
            expression: state.expression,
          },
          ref: { traceLines },
          savedBy: "manual",
          surface,
        });
      }
    });
    return busyChain;
  }

  async function setInitialValue(canonicalStr) {
    const clean = String(canonicalStr ?? "").trim();
    if (!clean) return;
    await pressKey("clear");
    const neg = clean.startsWith("-");
    const body = neg ? clean.slice(1) : clean;
    for (const ch of body) {
      if (ch >= "0" && ch <= "9") await pressKey(ch);
      else if (ch === ".") await pressKey("decimal");
    }
    if (neg) await pressKey("negate");
  }

  // Bind all keypad & memory toolbar buttons
  document.querySelectorAll("#tool-standard [data-std-key]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const k = btn.dataset.stdKey;
      if (k) pressKey(k);
    });
  });

  memDrawerBtn?.addEventListener("click", () => {
    memoryDrawerOpen = !memoryDrawerOpen;
    memDrawerWrap?.classList.toggle("is-expanded", memoryDrawerOpen);
    renderMemoryPanel();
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

  toSciBtn?.addEventListener("click", () => {
    if (!state.error && typeof handoffToScientific === "function") {
      handoffToScientific(state.display);
    }
  });

  // Keyboard support when Standard calculator is active and no input/modal is focused
  document.addEventListener("keydown", (ev) => {
    if (!isToolActive()) return;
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
    const mapped = STD_KEY_MAP.get(ev.key);
    if (!mapped) return;
    ev.preventDefault();
    pressKey(mapped);
  });

  render();

  return {
    pressKey,
    setInitialValue,
    getCurrentValue: () => (state.error ? null : state.display),
    onMemoryUpdated: () => {
      syncSharedMemoryIntoState();
      renderMemoryPanel();
    },
    onLocaleChanged: () => render(),
    clearAll: () => pressKey("clear"),
    restoreEntry: async (entry) => {
      const val = entry?.inputs?.canonical || entry?.result || "";
      if (val) {
        await setInitialValue(String(val).replace(/,/g, ""));
      }
      return "card-standard";
    },
  };
}
