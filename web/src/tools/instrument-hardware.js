import { el } from "../dom.js";
import { t } from "../i18n.js";
import { drawInstrumentGlyph } from "./instrument-glyphs.js";

export function instrumentGlyph(id) {
  return drawInstrumentGlyph(id);
}

// Each row follows the physical deck left to right. The lower D-pad lobe
// occupies the fourth station of the modifier row.
const instrumentRows = [
  ["on", "home", "prev", "up", "next", "page-up"],
  ["settings", "back", "left", "ok", "right", "page-down"],
  ["shift", "alpha", "variable", "down", "catalog", "tools"],
  ["var-x", "fraction", "radical", "power", "square", "exp"],
  ["comma", "sin", "cos", "tan", "open", "close"],
  ["7", "8", "9", "delete", "ac"],
  ["4", "5", "6", "times", "divide"],
  ["1", "2", "3", "plus", "minus"],
  ["0", "decimal", "exp10", "format", "exe"],
];

const instrumentLegends = {
  home: ["HOME"], settings: ["SETTINGS"], shift: ["SHIFT"], alpha: ["A-LOCK"],
  variable: ["VARIABLE"], catalog: ["CATALOG"], tools: ["TOOLS"],
  "var-x": ["→", "A"], fraction: ["@mixed-fraction", "B"], radical: ["ˣ√□", "C"],
  power: ["logₐ□", "D"], square: ["log", "E"], exp: ["ln", "F"],
  comma: [":", "G"], sin: ["sin⁻¹", "H"], cos: ["cos⁻¹", "I"],
  tan: ["tan⁻¹", "J"], open: ["=", "K"], close: ["", "L"],
  "7": ["π", "M"], "8": ["∠", "N"], "9": ["i", "O"], delete: ["INS"], ac: ["OFF"],
  "4": ["[", "P"], "5": ["]", "Q"], "6": ["", "R"], times: ["", "S"], divide: ["", "T"],
  "1": ["r", "U"], "2": ["θ", "V"], "3": ["", "W"], plus: ["° ′ ″", "X"], minus: ["(−)", "Y"],
  "0": ["@clip", "Z"], decimal: ["@paste", "␣"], exp10: ["@capture", '"'],
  format: ["@cycle", "Ans"], exe: ["≈"],
};

const instrumentButtonIds = {
  on: "sciOnKey", home: "sciHomeBtn", prev: "sciTabPrevKey", next: "sciTabNextKey",
  settings: "sciSetupKey", back: "sciBackKey", up: "sciCursorUp", left: "sciCursorLeft",
  ok: "sciCursorOK", right: "sciCursorRight", down: "sciCursorDown", shift: "sciShiftMirrorBtn",
  alpha: "sciAlphaBtn", variable: "sciVarBtn", catalog: "sciCatalogKey", tools: "sciToolsKey",
  format: "sciFormatKey", exe: "sciEqualsBtn",
};

const instrumentSpeech = {
  home: "sci.home", settings: "action.settings", left: "sci.cursorLeft", right: "sci.cursorRight",
  up: "sci.cursorUp", down: "sci.cursorDown", catalog: "sci.catalog", tools: "sci.tools",
  format: "sci.format", exe: "sci.evalBtn", ac: "action.clear",
};

const instrumentNames = {
  "var-x": "x, θ, T, y", fraction: "a / b", radical: "√x", power: "xʸ", square: "x²",
  exp: "eˣ", comma: ",", open: "(", close: ")", decimal: ".", exp10: "×10ˣ",
  delete: "⌫", times: "×", divide: "÷", plus: "+", minus: "−", prev: "|‹", next: "›|",
  back: "↩", "page-up": "Page Up", "page-down": "Page Down",
};

const instrumentShiftSpeech = {
  fraction: "sci.formatMixed",
  "0": "sci.keyCopy",
  decimal: "sci.keyPaste",
  exp10: "lcd.capture",
  format: "sci.format",
  delete: "sci.keyInsert",
  ac: "sci.keyOff",
  "var-x": "lcd.variables",
};

const instrumentShiftNames = {
  radical: "ˣ√□",
  power: "logₐ□",
  square: "log",
  exp: "ln",
  comma: ":",
  sin: "sin⁻¹",
  cos: "cos⁻¹",
  tan: "tan⁻¹",
  open: "=",
  "7": "π",
  "8": "∠",
  "9": "i",
  "4": "[",
  "5": "]",
  "1": "r",
  "2": "θ",
  plus: "° ′ ″",
  minus: "(−)",
  exe: "≈",
  alpha: "A-LOCK",
};

function resolveKeyLabel(id, modifier = "") {
  const speech = instrumentSpeech[id];
  const primary = speech ? t(speech) : instrumentNames[id] || id.toUpperCase();
  const [shiftLegend, alphaLegend] = instrumentLegends[id] || [];
  if (modifier === "shift") {
    if (instrumentShiftSpeech[id]) return t(instrumentShiftSpeech[id]);
    if (instrumentShiftNames[id]) return instrumentShiftNames[id];
    if (shiftLegend && !shiftLegend.startsWith("@")) return shiftLegend;
    return primary;
  }
  if (modifier === "alpha" || modifier === "a-lock") {
    if (id === "decimal") return t("sci.keySpace");
    if (alphaLegend) return alphaLegend;
    return primary;
  }
  return primary;
}

function physicalKey(id, row, column, onKey) {
  const button = el("button", {
    type: "button",
    id: instrumentButtonIds[id],
    className: "instrument-key",
    dataset: { keyId: id, row: String(row), column: String(column) },
  });
  const speech = instrumentSpeech[id];
  const name = resolveKeyLabel(id, "");
  button.setAttribute("aria-label", name);
  if (speech) button.dataset.i18nAriaLabel = speech;
  if (id === "shift" || id === "alpha") button.setAttribute("aria-pressed", "false");

  const [shift, alpha] = instrumentLegends[id] || [];
  const legends = el("span", { className: "instrument-legend", attrs: { "aria-hidden": "true" } });
  const secondary = el("span", { className: "instrument-secondary" });
  if (shift?.startsWith("@")) secondary.append(instrumentGlyph(shift.slice(1)));
  else secondary.textContent = shift || "";
  legends.append(secondary, el("span", { className: "instrument-alpha", text: alpha || "" }));
  const cap = el("span", { className: "instrument-cap", attrs: { "aria-hidden": "true" } }, [instrumentGlyph(id)]);
  button.append(legends, cap);
  // Prevent a mouse pointer press from moving the LCD caret before its insertion
  // transaction, while letting touch taps release soft-keyboard focus cleanly.
  let lastPointerType = "";
  button.addEventListener("pointerdown", (event) => {
    lastPointerType = event.pointerType || "";
    if (event.pointerType === "mouse") event.preventDefault();
  });
  button.addEventListener("mousedown", (event) => {
    if (lastPointerType !== "touch") event.preventDefault();
  });
  button.addEventListener("keydown", () => {
    lastPointerType = "keyboard";
  });
  button.addEventListener("click", () => {
    const touch = lastPointerType === "touch";
    lastPointerType = "";
    onKey(id, { touch });
  });
  return button;
}

export function mountInstrumentHardware(card, onKey) {
  const keys = new Map();
  const deck = card.querySelector(".instrument-deck");
  const fragment = document.createDocumentFragment();
  instrumentRows.forEach((row, i) => row.forEach((id, j) => {
    const key = physicalKey(id, i, j, onKey);
    keys.set(id, key);
    fragment.append(key);
  }));
  deck.replaceChildren(fragment);
  let liveRegion = card.querySelector("#sciModifierLive");
  if (!liveRegion) {
    liveRegion = el("span", {
      id: "sciModifierLive",
      className: "sr-only",
      attrs: { role: "status", "aria-live": "polite", "aria-atomic": "true" },
    });
    card.append(liveRegion);
  }
  let currentModifier = "";
  function setModifier(nextModifier = "", { announce = true } = {}) {
    const mod = ["shift", "alpha", "a-lock"].includes(nextModifier) ? nextModifier : "";
    const changed = mod !== currentModifier;
    currentModifier = mod;
    for (const [id, button] of keys) {
      const label = resolveKeyLabel(id, mod);
      button.setAttribute("aria-label", label);
      if (mod) {
        delete button.dataset.i18nAriaLabel;
      } else if (instrumentSpeech[id]) {
        button.dataset.i18nAriaLabel = instrumentSpeech[id];
      }
    }
    if (announce && changed && liveRegion) {
      if (mod === "shift") liveRegion.textContent = t("sci.modShiftOn");
      else if (mod === "alpha") liveRegion.textContent = t("sci.modAlphaOn");
      else if (mod === "a-lock") liveRegion.textContent = t("sci.modAlphaLockOn");
      else liveRegion.textContent = t("sci.modCleared");
    }
  }
  const nav = document.getElementById("sciPhoneWorkspaces");
  const setExpanded = (expanded) => {
    document.body.classList.toggle("instrument-navigation-open", expanded);
    nav.setAttribute("aria-expanded", String(expanded));
  };
  nav.addEventListener("click", () => setExpanded(nav.getAttribute("aria-expanded") !== "true"));
  document.getElementById("mainToolTabs").addEventListener("click", () => setExpanded(false));
  const tool = card.closest(".tool-view");
  const zoom = document.getElementById("sciPhoneZoom");
  const restore = document.getElementById("sciRestoreFace");
  const enlarge = (expanded = true) => {
    tool.classList.toggle("instrument-enlarged", expanded);
    zoom.setAttribute("aria-pressed", String(expanded));
    if (expanded) restore.focus({preventScroll: true});
    else keys.get("settings").focus({preventScroll: true});
  };
  zoom.addEventListener("click", () => enlarge(!tool.classList.contains("instrument-enlarged")));
  restore.addEventListener("click", () => enlarge(false));
  return {
    lcd: card.querySelector("#sciLcd"),
    viewport: card.querySelector("#sciLcdViewport"),
    status: card.querySelector("#sciLcdStatus"),
    softbar: card.querySelector("#sciLcdSoftbar"),
    enlarge,
    setModifier,
    announce(text) {
      if (liveRegion) liveRegion.textContent = text || "";
    },
    press(id, down) { keys.get(id)?.classList.toggle("is-key-pressed", down); },
  };
}
