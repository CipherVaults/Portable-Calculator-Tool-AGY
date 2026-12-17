/* Portable Calculator Tool — Programmer Calculator (M5 v1.3.0)
 * Powered 100% by Rust/WASM `prog.press`, `prog.eval`, and `prog.toggle_bit`.
 * Zero JS bitwise math; lossless 64-bit QWORD/DWORD/WORD/BYTE state via hex strings.
 */

import { keySoundShortcut } from "../key-sound.js";
import { engineCall } from "../engine.js";
import { byId, copyToClipboard, el, renderSingleLiveResult, renderTraceList } from "../dom.js";
import { calcErrorMessage, getCurrentLocale, localizeWordWidth, t } from "../i18n.js";

// Prefer breaks after grouping separators. WBR preserves the exact text
// for copy, replay and assistive technology, even in an RTL workspace.
function groupedDecimal(value) {
  const groups = String(value).split(",");
  const number = el("bdi", { className: "num-ltr" });
  groups.forEach((group, index) => {
    if (index) number.append(",", el("wbr"));
    number.append(group);
  });
  return number;
}

function programmerStep({ text }) {
  if (getCurrentLocale() === "en") return text;
  if (text === "RSH mode → Arithmetic (sign-extending)") return t("prog.arithShift");
  if (text === "RSH mode → Logical (zero-fill)") return t("prog.logicShift");
  const bit = /^Toggle bit (\d+) \(mask (0x[0-9A-F]+)\) in (.+)$/.exec(text);
  if (bit) return localizeWordWidth(bit[3]) + " · " + t("prog.toggleBit", { n: bit[1] }) + " · " + t("prog.mask") + " " + bit[2];
  const set = /^Set (\S+) \((\w+)\) in (.+)$/.exec(text);
  if (set) return localizeWordWidth(set[3]) + " · " + set[2] + " ← " + set[1];
  return localizeWordWidth(text)
    .replace(/^Word width → /, t("prog.width") + " → ")
    .replace(/\bmask (?=0x)/, t("prog.mask") + " ")
    .replace("(unsigned ", "(" + t("prog.unsignedPrefix") + " ")
    .replace(/^Carry flag toggled → /, t("prog.carry") + " → ")
    .replace(/^Carry flag: /, t("prog.carry") + " · ");
}

const WIDTH_BITS = {
  qword: 64,
  dword: 32,
  word: 16,
  byte: 8,
};

const RADIX_BASE = {
  hex: 16,
  dec: 10,
  oct: 8,
  bin: 2,
};

const DIGIT_VALUE = new Map([
  ["0", 0],
  ["1", 1],
  ["2", 2],
  ["3", 3],
  ["4", 4],
  ["5", 5],
  ["6", 6],
  ["7", 7],
  ["8", 8],
  ["9", 9],
  ["a", 10],
  ["b", 11],
  ["c", 12],
  ["d", 13],
  ["e", 14],
  ["f", 15],
]);

const PROG_KB_MAP = new Map([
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
  ["a", "a"],
  ["b", "b"],
  ["c", "c"],
  ["d", "d"],
  ["e", "e"],
  ["f", "f"],
  ["A", "a"],
  ["B", "b"],
  ["C", "c"],
  ["D", "d"],
  ["E", "e"],
  ["F", "f"],
  ["+", "add"],
  ["-", "sub"],
  ["*", "mul"],
  ["/", "div"],
  ["%", "mod"],
  ["&", "and"],
  ["|", "or"],
  ["^", "xor"],
  ["~", "not"],
  ["Enter", "equals"],
  ["=", "equals"],
  ["Backspace", "backspace"],
  ["Delete", "clear_entry"],
  ["Escape", "clear"],
]);

function progDefaultState() {
  return {
    width: "qword",
    radix: "dec",
    shiftMode: "arithmetic",
    carry: false,
    rawHex: "0",
    display: "0",
    expression: "",
    readouts: {
      hex: "0",
      hexRaw: "0",
      decSigned: "0",
      decSignedGrouped: "0",
      decUnsigned: "0",
      decUnsignedGrouped: "0",
      oct: "0",
      octRaw: "0",
      bin: "0000",
      binRaw: "0",
    },
    bits: new Array(64).fill(0),
    accumulatorHex: null,
    pendingOp: null,
    lastOp: null,
    lastRhsHex: null,
    awaitingOperand: false,
    justEvaluated: false,
    steps: [],
    error: null,
  };
}

export function initProgrammerTool({
  recordHistory,
  isToolActive,
  handoffToStandard,
  handoffToScientific,
  surface = "main",
}) {
  let state = progDefaultState();
  let stepText = "";
  let busyChain = Promise.resolve();
  let pending = 0;
  let inputRadix = state.radix;
  let requestError = null;
  const card = byId("card-programmer");

  const exprLineEl = byId("progExprLine");
  const displayEl = byId("progDisplay");
  const errorEl = byId("progError");
  const traceEl = byId("progTrace");
  const liveResultEl = byId("progLiveResult");
  const copyBtn = byId("progCopyBtn");
  const copyStepsBtn = byId("progCopyStepsBtn");
  const carryBtn = byId("progCarryBtn");
  const bitGridEl = byId("progBitGrid");
  const bitPanelEl = byId("progBitPanel");
  const dockProgHost = byId("dockProgHost");
  const bitSummaryEl = byId("progBitSummary");
  const toStdBtn = byId("progToStdBtn");
  const toSciBtn = byId("progToSciBtn");

  const hexValEl = byId("progValHex");
  const decValEl = byId("progValDec");
  const decUnsignedEl = byId("progValDecUnsigned");
  const octValEl = byId("progValOct");
  const binValEl = byId("progValBin");

  const bitButtons = new Array(64);
  const nibbleHexLabels = new Array(16);
  const nibbleCards = new Array(16);

  function buildBitToggleGrid() {
    if (!bitGridEl) return;
    const nibbles = [];
    // 16 nibbles from MSB (63..60) down to LSB (3..0)
    for (let nibble = 15; nibble >= 0; nibble -= 1) {
      const hi = nibble * 4 + 3;
      const lo = nibble * 4;
      const cells = [];
      for (let bitIdx = hi; bitIdx >= lo; bitIdx -= 1) {
        const btn = el("button", {
          type: "button",
          className: "prog-bit-btn num-ltr",
          text: "0",
          dataset: { bitIndex: String(bitIdx) },
          attrs: {
            "aria-label": t("prog.toggleBit", { n: bitIdx }),
            "aria-pressed": "false",
          },
        });
        btn.addEventListener("click", () => toggleBit(bitIdx));
        bitButtons[bitIdx] = btn;
        cells.push(btn);
      }
      const hexSpan = el("span", { className: "prog-nibble-hex num-ltr", text: "0x0" });
      nibbleHexLabels[nibble] = hexSpan;
      const card = el("div", { className: "prog-nibble", dataset: { nibbleHi: String(hi) } }, [
        el("div", { className: "prog-nibble-bits" }, cells),
        el("div", { className: "prog-nibble-foot" }, [
          el("span", { className: "prog-nibble-idx num-ltr", text: hi + ".." + lo }),
          hexSpan,
        ]),
      ]);
      nibbleCards[nibble] = card;
      nibbles.push(card);
    }
    bitGridEl.replaceChildren(...nibbles);
  }

  function renderDisplaySizeClass(text) {
    if (!displayEl) return;
    const len = String(text || "").length;
    displayEl.classList.toggle("is-long", len > 16 && len <= 28);
    displayEl.classList.toggle("is-xlong", len > 28);
  }

  function updateDigits() {
    const base = RADIX_BASE[inputRadix] || 10;
    document.querySelectorAll("#tool-programmer [data-prog-key]").forEach((btn) => {
      const k = btn.dataset.progKey;
      if (DIGIT_VALUE.has(k)) {
        const val = DIGIT_VALUE.get(k);
        const allowed = val < base;
        btn.disabled = !allowed;
        btn.classList.toggle("is-disabled-digit", !allowed);
      }
    });
  }

  function render() {
    const r = state.readouts || progDefaultState().readouts;
    const widthBits = WIDTH_BITS[state.width] || 64;
    const error = requestError || state.error;

    if (exprLineEl) exprLineEl.textContent = state.expression || "\u00A0";
    if (displayEl) {
      const shown = error ? t("calc.error") : state.display || "0";
      displayEl.textContent = shown;
      displayEl.classList.toggle("is-error", Boolean(error));
      renderDisplaySizeClass(shown);
    }
    if (errorEl) {
      if (error) {
        errorEl.textContent = calcErrorMessage(error);
        errorEl.classList.remove("hidden");
      } else {
        errorEl.textContent = "";
        errorEl.classList.add("hidden");
      }
    }

    // Simultaneous HEX / DEC / OCT / BIN readout rows
    if (hexValEl) hexValEl.textContent = r.hex;
    if (decValEl) decValEl.replaceChildren(groupedDecimal(r.decSignedGrouped));
    if (decUnsignedEl) {
      const showUnsigned = r.decSigned !== r.decUnsigned;
      if (showUnsigned) {
        decUnsignedEl.replaceChildren(t("prog.unsignedPrefix") + " ", groupedDecimal(r.decUnsignedGrouped));
      } else decUnsignedEl.replaceChildren();
      decUnsignedEl.classList.toggle("hidden", !showUnsigned);
    }
    if (octValEl) octValEl.textContent = r.oct;
    if (binValEl) binValEl.textContent = r.bin;

    document.querySelectorAll("#tool-programmer [data-prog-radix]").forEach((row) => {
      const active = row.dataset.progRadix === state.radix;
      row.classList.toggle("is-active", active);
      row.setAttribute("aria-pressed", String(active));
    });

    // Word width & shift mode toggles
    document.querySelectorAll("#tool-programmer [data-prog-width]").forEach((btn) => {
      const active = btn.dataset.progWidth === state.width;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-pressed", String(active));
    });

    document.querySelectorAll("#tool-programmer [data-prog-shift-mode]").forEach((btn) => {
      const active = btn.dataset.progShiftMode === state.shiftMode;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-pressed", String(active));
    });

    // Carry flag indicator
    if (carryBtn) {
      const cf = Boolean(state.carry);
      carryBtn.textContent = "CF = " + (cf ? "1" : "0");
      carryBtn.classList.toggle("is-carry-set", cf);
      carryBtn.setAttribute("aria-pressed", String(cf));
    }

    // 64-bit Bit-Toggle Keypad
    const bits = Array.isArray(state.bits) && state.bits.length === 64 ? state.bits : new Array(64).fill(0);
    for (let i = 0; i < 64; i += 1) {
      const btn = bitButtons[i];
      if (!btn) continue;
      const inRange = i < widthBits;
      const isSet = inRange && bits[i] === 1;
      btn.disabled = !inRange;
      btn.textContent = isSet ? "1" : "0";
      btn.classList.toggle("is-set", isSet);
      btn.classList.toggle("is-masked", !inRange);
      btn.setAttribute("aria-pressed", String(isSet));
    }
    for (let nibble = 0; nibble < 16; nibble += 1) {
      const hi = nibble * 4 + 3;
      const inRange = hi < widthBits;
      let val = 0;
      if (inRange) {
        val =
          ((bits[nibble * 4 + 3] ? 8 : 0) |
            (bits[nibble * 4 + 2] ? 4 : 0) |
            (bits[nibble * 4 + 1] ? 2 : 0) |
            (bits[nibble * 4] ? 1 : 0));
      }
      const hexLbl = nibbleHexLabels[nibble];
      if (hexLbl) {
        hexLbl.textContent = "0x" + val.toString(16).toUpperCase();
        hexLbl.classList.toggle("is-nonzero", val > 0);
      }
      const nib = nibbleCards[nibble];
      if (nib) {
        nib.classList.toggle("is-masked-nibble", !inRange);
        nib.classList.toggle("has-active-bits", inRange && val > 0);
      }
    }
    if (bitSummaryEl) {
      bitSummaryEl.textContent =
        String(state.width || "qword").toUpperCase() +
        " · " +
        t("prog.bitCount", { n: widthBits }) +
        " · 0x" +
        r.hexRaw;
    }

    // LIVE FORMULA trace
    const steps = Array.isArray(state.steps) ? state.steps : [];
    if (!error && steps.length > 0) {
      const lines = steps.map(programmerStep);
      renderTraceList(traceEl, lines);
      stepText = lines.join("\n");
      if (copyStepsBtn) copyStepsBtn.disabled = false;
    } else {
      renderTraceList(traceEl, [t("prog.hint")], true);
      stepText = "";
      if (copyStepsBtn) copyStepsBtn.disabled = true;
    }

    const hasValid = !error;
    const summaryText = hasValid
      ? "0x" + r.hexRaw + " · DEC " + r.decSignedGrouped
      : "—";
    renderSingleLiveResult(liveResultEl, summaryText);
    if (copyBtn) copyBtn.disabled = !hasValid;
    if (toStdBtn) toStdBtn.disabled = !hasValid;
    if (toSciBtn) toSciBtn.disabled = !hasValid;
  }

  // A key, bit change or read has a position in the same input stream. A slow
  // Worker must never turn "7, F, Copy, 0" into a copy of either 7 or 7F0.
  function submit(op, payload, keyPayload) {
    pending += 1;
    if (pending === 1) card?.setAttribute("aria-busy", "true");
    const next = busyChain.then(async () => {
      const resp = await engineCall(op, { state, ...payload });
      requestError = resp.ok === "true" ? null : resp.error || {};
      if (!requestError) state = resp.result;
      render();
      if (requestError) return;

      if (keyPayload === "equals" && !state.error && state.expression) {
        const r = state.readouts;
        const traceLines =
          Array.isArray(state.steps) && state.steps.length > 0
            ? state.steps.map(programmerStep)
            : [state.expression + " " + state.display];
        await recordHistory({
          tool: "programmer",
          calculator: "programmer",
          expression:
            "[" +
            String(state.width || "qword").toUpperCase() +
            " " +
            String(state.radix || "dec").toUpperCase() +
            "] " +
            state.expression.replace(/\s*=\s*$/, ""),
          result: "0x" + r.hexRaw + " (" + r.decSigned + ")",
          inputs: {
            width: state.width,
            radix: state.radix,
            rawHex: state.rawHex,
            decSigned: r.decSigned,
          },
          ref: { traceLines },
          savedBy: "manual",
          surface,
        });
      }
    });
    busyChain = next.catch(() => {
      requestError = {};
      render();
    }).finally(() => {
      pending -= 1;
      if (pending === 0) {
        if (inputRadix !== state.radix) {
          inputRadix = state.radix;
          updateDigits();
        }
        card?.removeAttribute("aria-busy");
      }
    });
    return busyChain;
  }

  function pressKey(keyPayload) {
    const radix = keyPayload?.set_radix?.radix;
    if (radix) {
      // The next physical or onscreen key belongs to the requested base,
      // even while the last value is still on the display.
      inputRadix = radix;
      updateDigits();
    }
    return submit("prog.press", { key: keyPayload }, keyPayload);
  }

  function toggleBit(index) {
    return submit("prog.toggle_bit", { index });
  }

  function afterInput(action) {
    return () => {
      const perform = () => {
        if (isToolActive() && !requestError && !state.error) action();
      };
      // Preserve direct clipboard activation on the normal, idle path.
      if (pending) busyChain.then(perform);
      else perform();
    };
  }

  buildBitToggleGrid();

  // Bind radix rows
  document.querySelectorAll("#tool-programmer [data-prog-radix]").forEach((row) => {
    row.addEventListener("click", () => {
      const radix = row.dataset.progRadix;
      if (radix) pressKey({ set_radix: { radix } });
    });
  });

  // Bind word width toggle
  document.querySelectorAll("#tool-programmer [data-prog-width]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const width = btn.dataset.progWidth;
      if (width) pressKey({ set_width: { width } });
    });
  });

  // Bind shift mode toggle
  document.querySelectorAll("#tool-programmer [data-prog-shift-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const mode = btn.dataset.progShiftMode;
      if (mode) pressKey({ set_shift_mode: { mode } });
    });
  });

  carryBtn?.addEventListener("click", () => pressKey("toggle_carry"));

  // Bind keypad & bitwise operator buttons BEFORE promoting bit panel to Right Dock
  document.querySelectorAll("#tool-programmer [data-prog-key]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const k = btn.dataset.progKey;
      if (k) pressKey(k);
    });
  });

  // Promote 64-Bit Toggle Matrix + Quick Presets into Right Dock on Desktop (ArtCraft 06B)
  if (surface !== "mini" && bitPanelEl && dockProgHost) {
    dockProgHost.replaceChildren(bitPanelEl);
  }

  copyBtn?.addEventListener("click", afterInput(() => {
    const r = state.readouts;
    const text =
      state.radix === "hex"
        ? "0x" + r.hexRaw
        : state.radix === "oct"
          ? "0o" + r.octRaw
          : state.radix === "bin"
            ? "0b" + r.binRaw
            : r.decSigned;
    copyToClipboard(text, copyBtn, t("action.copy"), t("action.copied"));
  }));

  copyStepsBtn?.addEventListener("click", afterInput(() => {
    if (stepText) copyToClipboard(stepText, copyStepsBtn, t("action.copySteps"), t("action.copied"));
  }));

  toStdBtn?.addEventListener("click", afterInput(() => handoffToStandard?.(state.readouts.decSigned)));
  toSciBtn?.addEventListener("click", afterInput(() => handoffToScientific?.(state.readouts.decSigned)));

  // Keyboard support when Programmer mode is active + tactile 2px keycap depression
  const progFlashTimers = new Map();
  function flashProgKeycap(key, event) {
    const btn = document.querySelector('#tool-programmer [data-prog-key="' + key + '"]');
    if (!btn) return;
    keySoundShortcut(btn, event);
    btn.classList.add("is-key-pressed");
    const prev = progFlashTimers.get(btn);
    if (prev) window.clearTimeout(prev);
    progFlashTimers.set(
      btn,
      window.setTimeout(() => {
        btn.classList.remove("is-key-pressed");
        progFlashTimers.delete(btn);
      }, 115)
    );
  }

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
    const control = target?.closest?.("button:not(.calc-key), a, [role=tab]");
    if (ev.key === "Enter" && control) return;
    const mapped = PROG_KB_MAP.get(ev.key);
    if (!mapped) return;
    if (DIGIT_VALUE.has(mapped)) {
      const base = RADIX_BASE[inputRadix] || 10;
      if (DIGIT_VALUE.get(mapped) >= base) return;
    }
    ev.preventDefault();
    // Once typing resumes, the next Enter belongs to the calculation.
    if (control) displayEl?.focus({ preventScroll: true });
    flashProgKeycap(mapped, ev);
    pressKey(mapped);
  });

  updateDigits();
  render();

  return {
    pressKey,
    toggleBit,
    onLocaleChanged() {
      for (const bit of bitGridEl.querySelectorAll("[data-bit-index]")) {
        bit.setAttribute("aria-label", t("prog.toggleBit", { n: Number(bit.dataset.bitIndex) }));
      }
      render();
    },
    clearAll: () => pressKey("clear"),
    restoreEntry: async (entry) => {
      const inp = entry?.inputs || {};
      await pressKey("clear");
      if (inp.width) await pressKey({ set_width: { width: inp.width } });
      if (inp.radix) await pressKey({ set_radix: { radix: inp.radix } });
      if (inp.rawHex) {
        await pressKey({ set_value: { value: String(inp.rawHex), radix: "hex" } });
      }
      return "card-programmer";
    },
  };
}
