import { keySoundDown, keySoundUp, keySoundShortcut } from "../key-sound.js";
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
  on: "sci.keyOn", home: "sci.home", prev: "sci.keyPrev", next: "sci.keyNext",
  up: "sci.cursorUp", down: "sci.cursorDown", left: "sci.cursorLeft", right: "sci.cursorRight",
  "page-up": "db.previous", "page-down": "db.next", back: "db.back", ok: "sci.keyOK",
  settings: "action.settings", shift: "sci.keyShift", alpha: "sci.keyAlpha", variable: "lcd.variables",
  catalog: "sci.catalog", tools: "sci.tools", fraction: "sci.keyFraction", radical: "access.sqrt",
  power: "sci.keyPower", square: "access.square", exp: "sci.keyExponential", comma: "sci.keyComma",
  sin: "sci.keySine", cos: "sci.keyCosine", tan: "sci.keyTangent",
  open: "sci.keyOpen", close: "sci.keyClose", delete: "sci.keyErase", ac: "action.clear",
  times: "access.multiply", divide: "access.divide", plus: "sci.keyAdd", minus: "access.subtract",
  decimal: "access.decimal", exp10: "sci.keyTen", format: "sci.format", exe: "sci.keyExecute",
};

const instrumentShiftSpeech = {
  alpha: "sci.keyLock", "var-x": "lcd.variables", fraction: "sci.formatMixed",
  radical: "sci.keyRootIndex", power: "sci.keyLogBase", square: "sci.keyLogTen", exp: "sci.keyLogNatural",
  comma: "sci.keyColon", sin: "sci.keyArcSin", cos: "sci.keyArcCos", tan: "sci.keyArcTan",
  open: "access.equals", "7": "sci.keyPi", "8": "units.cat.angle", "9": "sci.keyImaginary",
  delete: "sci.keyInsert", ac: "sci.keyOff", "4": "sci.keyLeftBracket", "5": "sci.keyRightBracket",
  "2": "sci.keyTheta", plus: "lcd.dms", minus: "sci.keyNegative", "0": "sci.keyClip",
  decimal: "sci.keyPaste", exp10: "math.copyScreen", exe: "sci.keyApprox",
};

// Keep legend artwork independent of speech. In particular, a screen reader
// can omit punctuation and read a superscript minus one as a reciprocal.
function resolveKeyLabel(id, modifier = "", context = {}) {
  if (context.menu) {
    if (id === "tools" && context.pinAction) return t("sci.tools") + " · " + context.pinAction;
    if (id === "prev" || id === "next") return t(id === "prev" ? "sci.cursorLeft" : "sci.cursorRight");
    if (id === "exe") return t("sci.keyConfirm");
  }
  if (id === "format" && modifier !== "alpha" && modifier !== "a-lock") {
    const toggle = modifier === "shift" ? !context.toggleFormat : context.toggleFormat;
    return toggle ? t("sci.exactToggle") : t("sci.format");
  }
  if (modifier === "shift") {
    if (id === "var-x" && context.assign) return t("sci.storeVariable");
    if (id === "1") return t("sci.keyVariable", { name: "r" });
    if (instrumentShiftSpeech[id]) return t(instrumentShiftSpeech[id]);
  }
  if (modifier === "alpha" || modifier === "a-lock") {
    if (id === "decimal") return t("sci.keySpace");
    if (id === "exp10") return t("sci.keyQuote");
    if (id === "format") return t("sci.keyAns");
    const letter = instrumentLegends[id]?.[1];
    if (letter) return t("sci.keyLetter", { letter });
  }
  if (id === "var-x") {
    const name = context.variable === "θ" ? t("sci.keyTheta") : context.variable || "x";
    return t("sci.keyVariable", { name });
  }
  return instrumentSpeech[id] ? t(instrumentSpeech[id]) : id;
}

function physicalKey(id, row, column) {
  const button = el("button", {
    type: "button",
    id: instrumentButtonIds[id],
    className: "instrument-key",
    dataset: { keyId: id, row: String(row), column: String(column) },
  });
  button.setAttribute("aria-label", resolveKeyLabel(id));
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

const HOLD_DELAY = 450;
const ARROW_REPEAT = 130;
const DELETE_REPEAT = 100;

function connectKeypad(deck, onKey, lightKey, eraseTarget) {
  const repeatKeys = new Set(["left", "right", "up", "down"]);
  let held = null;
  let timer = 0;
  let skipClick = null;
  let pointerKind = "";
  function release(suppressClick, valid = false) {
    if (!held) return;
    clearTimeout(timer);
    keySoundUp(held.pointerId, valid);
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
    if (held.passive) return;
    if (held.canErase) return repeatErase();
    if (!repeatKeys.has(held.button.dataset.keyId)) return;
    held.repeated = true;
    onKey(held.button.dataset.keyId, { touch: held.touch });
    timer = window.setTimeout(repeat, ARROW_REPEAT);
  }
  // A held DEL continues only from the place it left: same field, text, caret or selection, and
  // focus. Anything else that moves one of them, like Ctrl+A, an arrow key or an entry opened
  // from History, ends the hold for good. So do a menu, a dialog, a modifier and an empty field.
  function erasePlace(field) {
    return [field, field.value, field.selectionStart, field.selectionEnd, document.activeElement];
  }
  function sameErasePlace(field) {
    if (!held.place) return !field;
    return field && erasePlace(field).every((part, i) => part === held.place[i]);
  }
  function repeatErase() {
    const target = eraseTarget();
    if (!target?.repeat || !sameErasePlace(target.field)) {
      held.repeated = true;
      return;
    }
    // After a stall the finger may already be up. Let that arrive first, and never catch up.
    const late = performance.now() - held.due > DELETE_REPEAT;
    if (late && !held.waited) held.waited = true;
    else {
      held.waited = false;
      // From here on, letting go adds nothing.
      held.repeated = true;
      onKey("delete", { touch: held.touch });
      if (!held) return;
      // A search box is rebuilt around its text after each edit, so follow it there.
      const next = target.field.isConnected ? target.field : eraseTarget()?.field;
      if (!next) return;
      const place = erasePlace(next);
      if (place.slice(1, 4).every((part, i) => part === held.place[i + 1])) return;
      held.place = place;
    }
    held.due = performance.now() + DELETE_REPEAT;
    timer = window.setTimeout(repeat, DELETE_REPEAT);
  }
  deck.addEventListener("pointerdown", (event) => {
    const button = event.target.closest(".instrument-key");
    if (!button || button.disabled || !event.isPrimary || event.button !== 0) return;
    release(true);
    skipClick = null;
    pointerKind = event.pointerType;
    if (pointerKind === "mouse" || pointerKind === "touch") event.preventDefault();
    // If another input wakes the LCD during a hold, releasing the old key
    // must not type a digit into the newly opened worksheet.
    const target = button.dataset.keyId === "delete" ? eraseTarget() : null;
    held = { button, pointerId: event.pointerId, touch: pointerKind === "touch", repeated: false,
      passive: button.hasAttribute("aria-disabled"), due: performance.now() + HOLD_DELAY, waited: false,
      canErase: target?.repeat, place: target && erasePlace(target.field) };
    lightKey(button, "pointer");
    keySoundDown(button, event);
    timer = window.setTimeout(repeat, HOLD_DELAY);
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
    if (!held || event.pointerId !== held.pointerId) return;
    // While a second mouse button is down, letting go of the first one is only a move.
    const chord = event.pointerType === "mouse" && event.buttons !== 1;
    if (chord || !inside(held.button, event)) release(true);
  });
  deck.addEventListener("pointerout", (event) => {
    if (held && event.pointerId === held.pointerId && !held.button.contains(event.relatedTarget)) release(true);
  });
  // Chromium can suppress the click on a fresh tap following a cancelled
  // swipe. Commit once on a valid touch release, even when no click follows.
  deck.addEventListener("pointerup", (event) => {
    if (!held || event.pointerId !== held.pointerId) return;
    const { button, repeated, touch, passive } = held;
    // A selection or a different entry can arrive before the first repeat tick.
    // Never apply the pending tap to the new target, including the following mouse click.
    const changed = !repeated && button.dataset.keyId === "delete" && !sameErasePlace(eraseTarget()?.field);
    const valid = !changed && !button.disabled && !document.hidden && inside(button, event);
    release(touch || !valid || passive, valid);
    if (touch && valid && !repeated && !passive) onKey(button.dataset.keyId, { touch: true });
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
    keySoundShortcut(button, event);
    if (event.repeat) {
      if (event.key === "Enter") event.preventDefault();
      return;
    }
    if (event.key === " ") spaceKey = button;
    lightKey(button, event.key === " " ? "space" : "flash");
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

// eraseTarget identifies the current text field and whether DEL may repeat there.
export function mountInstrumentHardware(card, onKey, eraseTarget = () => null) {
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
  function clearCue(button) {
    clearTimeout(flashes.get(button));
    flashes.delete(button);
    button.classList.remove("is-key-pressed");
  }
  function lightKey(button, source = "flash") {
    if (!button) return;
    const id = button.dataset.keyId;
    // A pointer holds the Page cap at one end. Keyboard shortcuts still act,
    // but cannot pivot it through the finger or leave both ends depressed.
    if (id === "page-up" || id === "page-down") {
      const opposite = keys.get(id === "page-up" ? "page-down" : "page-up");
      if (opposite.classList.contains("is-pointer-down")) return;
      clearCue(opposite);
    }
    if (source === "pointer") {
      button.classList.add("is-pointer-down");
      return;
    }
    // A rapid second stroke owns the release time of this cap alone.
    clearTimeout(flashes.get(button));
    flashes.delete(button);
    button.classList.add("is-key-pressed");
    if (source === "flash") flashes.set(button, window.setTimeout(() => clearCue(button), 110));
  }
  connectKeypad(deck, onKey, lightKey, eraseTarget);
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
  function setModifier(nextModifier = "", context = {}) {
    const mod = ["shift", "alpha", "a-lock"].includes(nextModifier) ? nextModifier : "";
    const changed = mod !== currentModifier;
    currentModifier = mod;
    for (const [id, button] of keys) {
      const key = resolveKeyLabel(id, mod, context);
      const item = context.shortcut?.(id);
      const label = item ? t("sci.keyShortcut", { key, item }) : key;
      if (label !== button.getAttribute("aria-label")) button.setAttribute("aria-label", label);
      // OFF disconnects the command, not the moving cap or its two sounds.
      // Keep only ON in the tab order and expose the unavailable commands.
      const inactive = Boolean(context.sleeping) && id !== "on";
      if (inactive !== button.hasAttribute("aria-disabled")) {
        if (inactive) {
          button.setAttribute("aria-disabled", "true");
          button.tabIndex = -1;
        } else {
          button.removeAttribute("aria-disabled");
          button.removeAttribute("tabindex");
        }
      }
    }
    if (context.announce !== false && changed && liveRegion) {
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
    if (card.dataset.lcdPower === "off") {
      keys.get("on").focus();
      return;
    }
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
    const target = expanded ? restore : keys.get(card.dataset.lcdPower === "off" ? "on" : "settings");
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
    flash(id, event) {
      const button = keys.get(id);
      lightKey(button);
      keySoundShortcut(button, event);
    },
  };
}
