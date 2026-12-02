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

function physicalKey(id, row, column, onKey) {
  const button = el("button", {
    type: "button",
    id: instrumentButtonIds[id],
    className: "instrument-key",
    dataset: { keyId: id, row: String(row), column: String(column) },
  });
  const speech = instrumentSpeech[id];
  const name = speech ? t(speech) : instrumentNames[id] || id.toUpperCase();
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
  // Prevent a pointer press from moving the LCD caret before its insertion
  // transaction. Keyboard tabbing into the deck retains normal focus.
  button.addEventListener("mousedown", (event) => event.preventDefault());
  button.addEventListener("click", () => onKey(id));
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
    viewport: card.querySelector("#sciLcdViewport"),
    status: card.querySelector("#sciLcdStatus"),
    softbar: card.querySelector("#sciLcdSoftbar"),
    enlarge,
    press(id, down) { keys.get(id)?.classList.toggle("is-key-pressed", down); },
  };
}
