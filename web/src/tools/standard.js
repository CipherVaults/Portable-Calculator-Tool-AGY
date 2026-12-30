/* Portable Calculator Tool — Standard Calculator (M4-B v1.2.0)
 * Powered 100% by M4-A Rust/WASM `calc.standard.press` and `calc.memory`.
 * Zero JS math; 34-digit IEEE-754 decimal precision; Windows Calculator % semantics.
 */

import { keySoundShortcut } from "../key-sound.js";
import { engineCall } from "../engine.js";
import { byId, copyToClipboard } from "../dom.js";
import { calcErrorMessage, getCurrentLocale, localizeDigits, t } from "../i18n.js";
import { unambiguousDecimalText } from "../locale-number.js";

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
  openMemoryDock,
  surface = "main",
}) {
  let state = stdDefaultState();
  let busyChain = Promise.resolve();
  const keyFlashTimers = new Map();

  const exprLineEl = byId("stdExprLine");
  const displayEl = byId("stdDisplay");
  const errorEl = byId("stdError");
  const copyBtn = byId("stdCopyBtn");
  const memDrawerBtn = byId("stdMemDrawerBtn");
  const toPercentBtn = byId("stdToPercentBtn");
  const toSciBtn = byId("stdToSciBtn");

  function flashKeycap(key, event) {
    const btn = document.querySelector('#tool-standard [data-std-key="' + key + '"]');
    if (!btn) return;
    keySoundShortcut(btn, event);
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

    if (memDrawerBtn) {
      byId("stdMemoryCount").textContent = hasMem ? localizeDigits(String(slots.length)) : "";
      memDrawerBtn.setAttribute("aria-label", t("std.memoryDrawer", { count: localizeDigits(slots.length) }));
    }
    const mcBtn = byId("stdMemMc");
    const mrBtn = byId("stdMemMr");
    if (mcBtn) mcBtn.disabled = !hasMem;
    if (mrBtn) mrBtn.disabled = !hasMem;
  }

  function render() {
    const shown = state.error ? t("calc.error") : state.displayGrouped || state.display || "0";
    const expression = getCurrentLocale() === "en" ? state.expression : state.expression?.replace(/^negate\(/, "−(");
    if (exprLineEl) exprLineEl.textContent = expression ? localizeDigits(expression) : "\u00A0";
    if (displayEl) {
      displayEl.textContent = localizeDigits(shown);
      displayEl.classList.toggle("is-error", Boolean(state.error));
      renderDisplaySizeClass(shown);
    }
    if (errorEl) {
      if (state.error) {
        errorEl.textContent = calcErrorMessage(state.error);
        errorEl.classList.remove("hidden");
      } else {
        errorEl.textContent = "";
        errorEl.classList.add("hidden");
      }
    }

    const hasValidValue = !state.error && state.display !== "Error";
    if (copyBtn) copyBtn.disabled = !hasValidValue;
    if (toPercentBtn) toPercentBtn.disabled = !hasValidValue;
    if (toSciBtn) toSciBtn.disabled = !hasValidValue;

    renderMemoryPanel();
  }

  function runMemorySlotAction(action, slotIdx) {
    // A late response from an earlier press must never replace the next sum.
    // Read the bank only when this turn on the keypad queue begins.
    busyChain = busyChain.then(() => applyMemorySlotAction(action, slotIdx));
    return busyChain;
  }

  async function applyMemorySlotAction(action, slotIdx) {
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
    if (action !== "mr") setMemoryBank(res.memory);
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
          errorEl.textContent = calcErrorMessage(resp.error);
          errorEl.classList.remove("hidden");
        }
        return;
      }
      state = resp.result;
      // Digits, recall and equals are read-only. Republishing their snapshots
      // would overwrite a newer memory change from another window.
      if (["mc", "ms", "m_plus", "m_minus"].includes(key)) setMemoryBank(state.memory);
      render();

      if (key === "equals" && !state.error && state.expression) {
        const traceLines = Array.isArray(state.steps) && state.steps.length > 0
          ? state.steps.map((s) => getCurrentLocale() === "en" ? s.text : s.text.replace("% of ", "% × "))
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
    if (/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)[eE][+-]?\d+$/.test(clean)) {
      // A standard keypad has no exponent key. Let its reducer parse the whole
      // transferred operand so that, for example, "1e-12" cannot become "112".
      busyChain = busyChain.then(async () => {
        const response = await engineCall("calc.standard.press", { state: { entry: clean }, key: "equals" });
        if (response.ok !== "true") return;
        state = response.result;
        state.expression = "";
        syncSharedMemoryIntoState();
        render();
      });
      return busyChain;
    }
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
    if (typeof openMemoryDock === "function") {
      openMemoryDock();
    }
  });

  copyBtn?.addEventListener("click", () => {
    if (!state.error) {
      copyToClipboard(unambiguousDecimalText(state.display), copyBtn, t("action.copy"), t("action.copied"));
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
    if (!isToolActive() || ev.defaultPrevented) return;
    if (ev.ctrlKey || ev.metaKey || ev.altKey || ev.isComposing) return;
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
    if (document.querySelector(".modal-backdrop:not(.hidden), .right-dock.is-drawer")) return;
    // Enter activates the focused toolbar or drawer control. On the
    // calculator keypad it retains the familiar equals shortcut.
    const control = target?.closest?.("button:not(.calc-key), a, [role=tab]");
    if (ev.key === "Enter" && control) return;
    const mapped = STD_KEY_MAP.get(ev.key);
    if (!mapped) return;
    ev.preventDefault();
    // Once typing resumes, the next Enter belongs to the calculation.
    if (control) displayEl?.focus({ preventScroll: true });
    flashKeycap(mapped, ev);
    pressKey(mapped);
  });

  render();

  return {
    pressKey,
    runMemorySlotAction,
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
