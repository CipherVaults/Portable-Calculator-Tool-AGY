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

// Ink-bounds origins for asymmetrical glyphs, measured in their 24-unit
// viewBox. Only the cap uses this alignment; secondary legends retain theirs.
const capViewBoxes = {
  "var-x": "-3.69 0.07 24 24",
  square: "-1.51 -1.02 24 24",
  exp: "0.57 -1.02 24 24",
  comma: "-0.34 4.41 24 24",
  cos: "0.17 1.4 24 24",
  open: "0.98 -0.32 24 24",
  close: "-0.55 -0.62 24 24",
  decimal: "0.2 3.62 24 24",
  exp10: "0.69 0.82 24 24",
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
  exp10: "math.copyScreen",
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

function physicalKey(id, row, column) {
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
  const glyph = instrumentGlyph(id);
  if (capViewBoxes[id]) glyph.setAttribute("viewBox", capViewBoxes[id]);
  const cap = el("span", { className: "instrument-cap", attrs: { "aria-hidden": "true" } }, [glyph]);
  button.append(legends, cap);
  return button;
}

function connectKeypad(deck, onKey, lightKey) {
  const repeatKeys = new Set(["left", "right", "up", "down"]);
  let held = null;
  let timer = 0;
  let skipClick = null;
  let pointerKind = "";
  function release(suppressClick) {
    if (!held) return;
    clearTimeout(timer);
    held.button.classList.remove("is-pointer-down", "is-key-held");
    if (suppressClick || held.repeated) skipClick = held.button;
    held = null;
  }
  function repeat() {
    if (!held || held.button.disabled || document.hidden) {
      release(true);
      return;
    }
    held.button.classList.add("is-key-held");
    if (!repeatKeys.has(held.button.dataset.keyId)) return;
    held.repeated = true;
    onKey(held.button.dataset.keyId, { touch: held.touch });
    timer = window.setTimeout(repeat, 130);
  }
  deck.addEventListener("pointerdown", (event) => {
    const button = event.target.closest(".instrument-key");
    if (!button || button.disabled || !event.isPrimary || event.button !== 0) return;
    release(true);
    skipClick = null;
    pointerKind = event.pointerType;
    if (pointerKind === "mouse" || pointerKind === "touch") event.preventDefault();
    held = { button, pointerId: event.pointerId, touch: pointerKind === "touch", repeated: false };
    button.classList.add("is-pointer-down");
    timer = window.setTimeout(repeat, 450);
  });
  deck.addEventListener("mousedown", (event) => {
    if (pointerKind !== "touch") event.preventDefault();
  });
  // The first finger of a pinch may still be stationary over its key.
  document.addEventListener("pointerdown", (event) => {
    if (held?.touch && event.pointerType === "touch" && !event.isPrimary) release(true);
  }, true);
  function inside(button, event) {
    const box = button.getBoundingClientRect();
    return event.clientX >= box.left && event.clientX <= box.right &&
      event.clientY >= box.top && event.clientY <= box.bottom;
  }
  deck.addEventListener("pointermove", (event) => {
    if (held && event.pointerId === held.pointerId && !inside(held.button, event)) release(true);
  });
  deck.addEventListener("pointerout", (event) => {
    if (held && event.pointerId === held.pointerId && !held.button.contains(event.relatedTarget)) release(true);
  });
  // Chromium can suppress the click on a fresh tap following a cancelled
  // swipe. Commit once on a valid touch release, even when no click follows.
  deck.addEventListener("pointerup", (event) => {
    if (!held || event.pointerId !== held.pointerId) return;
    const { button, repeated, touch } = held;
    const valid = !button.disabled && !document.hidden && inside(button, event);
    release(touch || !valid);
    if (touch && valid && !repeated) onKey(button.dataset.keyId, { touch: true });
  });
  for (const type of ["pointercancel", "lostpointercapture"]) {
    deck.addEventListener(type, (event) => {
      if (event.pointerId === held?.pointerId) release(true);
    });
  }
  window.addEventListener("blur", () => release(true));
  document.addEventListener("visibilitychange", () => { if (document.hidden) release(true); });
  // Preserve native button activation. Space activates on release. Enter
  // activates on keydown and may move focus back to the expression.
  let spaceKey = null;
  function releaseSpace() {
    spaceKey?.classList.remove("is-key-pressed");
    spaceKey = null;
  }
  deck.addEventListener("keydown", (event) => {
    pointerKind = "";
    if (event.key !== "Enter" && event.key !== " ") return;
    event.stopPropagation();
    const button = event.target.closest(".instrument-key");
    if (!button || button.disabled || event.isComposing) return;
    if (event.repeat) {
      if (event.key === "Enter") event.preventDefault();
      return;
    }
    if (event.key === " ") spaceKey = button;
    lightKey(button, event.key === " ");
  });
  deck.addEventListener("keyup", event => { if (event.key === " ") releaseSpace(); });
  deck.addEventListener("focusout", releaseSpace);
  window.addEventListener("blur", releaseSpace);
  deck.addEventListener("click", (event) => {
    const button = event.target.closest(".instrument-key");
    if (!button || button.disabled) return;
    // Keyboard and accessibility-generated clicks have zero detail.
    const pointerClick = event.detail > 0;
    if (!pointerClick || (event.pointerType !== "touch" && skipClick !== button)) {
      onKey(button.dataset.keyId, { touch: false });
    }
    pointerKind = "";
    skipClick = null;
  });
}

export function mountInstrumentHardware(card, onKey) {
  const keys = new Map();
  const deck = card.querySelector(".instrument-deck");
  const fragment = document.createDocumentFragment();
  instrumentRows.forEach((row, i) => row.forEach((id, j) => {
    const key = physicalKey(id, i, j);
    keys.set(id, key);
    fragment.append(key);
  }));
  deck.replaceChildren(fragment);
  const flashes = new WeakMap();
  function lightKey(button, held = false) {
    if (!button) return;
    // A rapid second stroke owns the release time of this cap alone.
    clearTimeout(flashes.get(button));
    button.classList.add("is-key-pressed");
    if (!held) flashes.set(button, window.setTimeout(() => {
      button.classList.remove("is-key-pressed");
      flashes.delete(button);
    }, 110));
  }
  connectKeypad(deck, onKey, lightKey);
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
  function setModifier(nextModifier = "", { announce = true, assign = false } = {}) {
    const mod = ["shift", "alpha", "a-lock"].includes(nextModifier) ? nextModifier : "";
    const changed = mod !== currentModifier;
    currentModifier = mod;
    for (const [id, button] of keys) {
      const label = assign && id === "var-x" && mod === "shift" ? t("sci.storeVariable") : resolveKeyLabel(id, mod);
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
  nav.addEventListener("click", () => {
    const opening = nav.getAttribute("aria-expanded") !== "true";
    setExpanded(opening);
    // The picker also opens navigation before stepping onto Scientific.
    // Preserve its focus and scroll position during that transition.
    if (!opening || !nav.getClientRects().length) return;
    const target = [
      document.getElementById("phoneWorkspace"),
      document.querySelector('#mainToolTabs [aria-selected="true"]'),
      ...document.querySelectorAll("#mainToolTabs [data-tool-tab]"),
    ].find(control => control?.getClientRects().length);
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
  });
  document.getElementById("mainToolTabs").addEventListener("click", () => setExpanded(false));
  const tool = card.closest(".tool-view");
  const zoom = document.getElementById("sciPhoneZoom");
  const restore = document.getElementById("sciRestoreFace");
  const slot = card.closest(".instrument-slot");
  const lcd = card.querySelector("#sciLcd");
  document.getElementById("sciShowDisplay").addEventListener("click", () => {
    lcd.focus({ preventScroll: true });
    // Scroll the instrument first. Only move the page if part of the
    // display would still be outside the viewport.
    slot.scrollTop += lcd.getBoundingClientRect().top - slot.getBoundingClientRect().top - 3;
    const box = lcd.getBoundingClientRect();
    if (box.top < 0 || box.bottom > window.innerHeight) {
      lcd.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
    }
  });
  const enlarge = (expanded = true) => {
    tool.classList.toggle("instrument-enlarged", expanded);
    zoom.setAttribute("aria-pressed", String(expanded));
    // A short phone may scroll the whole page in standard mode. A large
    // keypad scrolls inside its own slot. Start each layout at the display.
    slot.scrollTop = 0;
    const target = expanded ? restore : keys.get("settings");
    target.focus({ preventScroll: true });
    if (slot.getBoundingClientRect().top < 0) {
      slot.scrollIntoView({ block: "start", inline: "nearest", behavior: "instant" });
    }
  };
  zoom.addEventListener("click", () => enlarge(!tool.classList.contains("instrument-enlarged")));
  restore.addEventListener("click", () => enlarge(false));
  return {
    lcd,
    viewport: card.querySelector("#sciLcdViewport"),
    status: card.querySelector("#sciLcdStatus"),
    softbar: card.querySelector("#sciLcdSoftbar"),
    enlarge,
    enlarged: () => tool.classList.contains("instrument-enlarged"),
    setModifier,
    announce(text) {
      if (liveRegion) liveRegion.textContent = text || "";
    },
    flash(id) { lightKey(keys.get(id)); },
  };
}
