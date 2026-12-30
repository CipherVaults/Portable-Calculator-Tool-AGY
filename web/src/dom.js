/* Portable Calculator Tool — Zero-Sink DOM Helpers
 * Strictly uses createElement, textContent, replaceChildren, classList, setAttribute.
 * Zero innerHTML, outerHTML, insertAdjacentHTML, document.write, or .style writes.
 */

import { getCurrentLocale, localizeDigits, onLocaleChange, t } from "./i18n.js";
import { ambiguousGrouping, formatLocaleScalarInput } from "./locale-number.js";

export function byId(id) {
  return document.getElementById(id);
}

// One set of controls survives changes of size and language. Keep each
// form mounted so drafts, calendars and saved countdowns stay in place.
export function bindModeTabs(strip, key, onSelect) {
  const tabs = [...strip.querySelectorAll('[role="tab"]')];
  const panels = tabs.map(tab => byId("card-" + tab.dataset[key]));

  function select(requested) {
    const match = tabs.find(tab => tab.dataset[key] === requested) || tabs[0];
    for (const [index, tab] of tabs.entries()) {
      const active = tab === match;
      tab.tabIndex = active ? 0 : -1;
      tab.classList.toggle("is-active", active);
      tab.setAttribute("aria-selected", String(active));
      panels[index].classList.toggle("is-active-mode", active);
    }
    onSelect?.(match.dataset[key]);
  }

  tabs.forEach((tab, index) => {
    const panel = panels[index];
    tab.id = strip.id + "-" + tab.dataset[key];
    tab.setAttribute("aria-controls", panel.id);
    panel.setAttribute("role", "tabpanel");
    panel.setAttribute("aria-labelledby", tab.id);
    tab.addEventListener("click", () => select(tab.dataset[key]));
    tab.addEventListener("keydown", event => {
      if (event.ctrlKey || event.altKey || event.metaKey || event.isComposing) return;
      const forward = document.documentElement.dir === "rtl" ? -1 : 1;
      let next;
      switch (event.key) {
        case "Home": next = 0; break;
        case "End": next = tabs.length - 1; break;
        case "ArrowLeft": next = index - forward; break;
        case "ArrowRight": next = index + forward; break;
        case "ArrowUp":
        case "ArrowDown": {
          // Read the actual row on demand, including when larger text reflows it.
          const columns = tabs.findIndex(item => item.offsetTop !== tabs[0].offsetTop);
          const step = columns > 0 ? columns : 1;
          next = index + (event.key === "ArrowUp" ? -step : step);
          if (next < 0) next = index + Math.floor((tabs.length - 1 - index) / step) * step;
          if (next >= tabs.length) next = index % step;
          break;
        }
        default: return;
      }
      event.preventDefault();
      const target = tabs[(next + tabs.length) % tabs.length];
      select(target.dataset[key]);
      target.focus();
    });
  });
  return select;
}

export function el(tag, opts = {}, children = []) {
  const node = document.createElement(tag);
  if (opts.className) node.className = opts.className;
  if (opts.id) node.id = opts.id;
  if (opts.text !== undefined) node.textContent = String(opts.text);
  if (opts.type) node.type = opts.type;
  if (opts.value !== undefined) node.value = String(opts.value);
  if (opts.htmlFor) node.htmlFor = opts.htmlFor;
  if (opts.href) node.setAttribute("href", opts.href);
  if (opts.attrs) {
    for (const [k, v] of Object.entries(opts.attrs)) {
      if (k.toLowerCase() === "style") continue;
      if (v !== null && v !== undefined) {
        node.setAttribute(k, String(v));
      }
    }
  }
  if (opts.dataset) {
    for (const [k, v] of Object.entries(opts.dataset)) {
      if (v !== null && v !== undefined) {
        node.dataset[k] = String(v);
      }
    }
  }
  const list = Array.isArray(children) ? children : [children];
  for (const child of list) {
    if (child === null || child === undefined || child === false) continue;
    if (typeof child === "string" || typeof child === "number") {
      node.appendChild(document.createTextNode(String(child)));
    } else {
      node.appendChild(child);
    }
  }
  return node;
}

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Visible keyboard-focusable descendants, in DOM order. */
export function focusableWithin(container) {
  if (!container) return [];
  return [...container.querySelectorAll(FOCUSABLE_SELECTOR)].filter(
    (node) => node.tabIndex >= 0 && !node.matches(":disabled") &&
      node.getClientRects().length > 0 && !node.closest(".hidden, [inert]")
  );
}

// While a native input method owns a candidate, its arrows, Enter and Escape
// belong to the candidate list. Leave the browser default untouched. Hold
// draft input outside the calculator until the native edit is confirmed.
export function installCompositionHandling(doc = document) {
  const pending = new WeakMap();
  const waiting = new Set();
  const recent = new WeakMap();
  const field = target => target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement;

  // An accepted composition may still be waiting for a final native input.
  // Finish that edit before EXE, a shortcut or a tap can observe the value.
  // A late fallback must never invalidate an answer that is already in flight.
  function publish(node, edit) {
    if (pending.get(node) !== edit || edit.active) return;
    pending.delete(node);
    waiting.delete(node);
    if (!node.isConnected || node.value === edit.original) return;
    const input = new InputEvent("input", {
      bubbles: true, inputType: "insertFromComposition", data: edit.data,
    });
    edit.published = node.value;
    edit.event = input;
    recent.set(node, edit);
    node.dispatchEvent(input);
  }
  function finishAccepted() {
    for (const node of waiting) publish(node, pending.get(node));
  }
  doc.addEventListener("keydown", event => {
    if (event.isComposing || event.keyCode === 229 || pending.get(event.target)?.active) {
      event.stopImmediatePropagation();
      return;
    }
    finishAccepted();
  }, true);
  for (const type of ["pointerdown", "pointerup", "click", "focusout"])
    doc.addEventListener(type, finishAccepted, true);
  doc.addEventListener("compositionstart", event => {
    const node = event.target;
    if (!field(node)) return;
    finishAccepted();
    recent.delete(node);
    pending.set(node, { active: true, original: node.value });
  }, true);
  doc.addEventListener("beforeinput", event => {
    if (pending.has(event.target)) event.stopImmediatePropagation();
  }, true);
  doc.addEventListener("input", event => {
    const node = event.target;
    const edit = pending.get(node);
    if (!edit) {
      const previous = recent.get(node);
      if (previous && previous.event !== event) {
        recent.delete(node);
        if (node.value === previous.published && /composition/i.test(event.inputType))
          event.stopImmediatePropagation();
      }
      return;
    }
    if (!edit.active) {
      pending.delete(node);
      waiting.delete(node);
    }
    if (edit.active || node.value === edit.original) event.stopImmediatePropagation();
  }, true);
  doc.addEventListener("compositionend", event => {
    const node = event.target;
    const edit = pending.get(node);
    if (!edit) return;
    edit.active = false;
    edit.data = event.data;
    waiting.add(node);
    // Prefer a native commit when it arrives first. Otherwise publish
    // exactly once, even if the last native input still had isComposing.
    setTimeout(() => {
      publish(node, edit);
      if (recent.get(node) === edit) recent.delete(node);
    }, 0);
  }, true);
}

/** Keydown handler body for a modal: keeps Tab / Shift+Tab inside `container`. */
export function trapTabKey(container, ev) {
  if (ev.key !== "Tab" || ev.ctrlKey || ev.altKey || ev.metaKey) return false;
  const items = focusableWithin(container);
  if (items.length === 0) {
    ev.preventDefault();
    return true;
  }
  const first = items[0];
  const last = items[items.length - 1];
  const active = document.activeElement;
  const inside = container.contains(active);
  if (ev.shiftKey && (!inside || active === first)) {
    ev.preventDefault();
    last.focus();
    return true;
  }
  if (!ev.shiftKey && (!inside || active === last)) {
    ev.preventDefault();
    first.focus();
    return true;
  }
  return false;
}

const DOM_RENDER_CACHE = new WeakMap();

export function clear(node) {
  if (node) {
    DOM_RENDER_CACHE.delete(node);
    node.replaceChildren();
  }
}

export function setText(node, text) {
  if (node) node.textContent = String(text);
}

// A line ending in "e-" can look like the end of the answer. Keep the
// exponent, percent sign and a few preceding digits on the same line.
// The text stays intact for selection, speech, History and copying.
function keepRateSuffix(node) {
  const text = node.textContent;
  const tail = /[0-9٠-٩]{4}(?:[eE][+\-−]?[0-9٠-٩]+)?[%٪]$/.exec(text);
  if (tail && tail.index >= 6) {
    node.replaceChildren(text.slice(0, tail.index), el("span", { className: "pct-tail", text: tail[0] }));
  }
  return node;
}

// A translated sentence is not one LTR formula. Keep each numeric token,
// its sign and its percent symbol together without adding control characters
// to history, clipboard text or accessible names.
export function percentageText(node) {
  const text = node.textContent;
  if (node.firstElementChild) return node;
  if (node.classList.contains("pct-number") ||
      !/[\p{Script=Arabic}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}٪]/u.test(text)) {
    return keepRateSuffix(node);
  }
  node.dir = "auto";
  node.classList.remove("num-ltr");
  node.classList.add("pct-phrase");
  const tokens = /[<≥≤>]?[-+−]?[0-9٠-٩]+(?:[.,٫][0-9٠-٩]+)?(?:[eE][+-]?[0-9٠-٩]+)?[%٪]?/g;
  const parts = [];
  let end = 0;
  for (const match of text.matchAll(tokens)) {
    if (match.index > end) parts.push(text.slice(end, match.index));
    parts.push(keepRateSuffix(el("bdi", { className: "pct-number", text: match[0], attrs: { dir: "ltr" } })));
    end = match.index + match[0].length;
  }
  if (end === 0) return node;
  if (end < text.length) parts.push(text.slice(end));
  node.replaceChildren(...parts);
  return node;
}

export function renderInlineResult(container, primaryText, subLines = [], warningText = null) {
  if (!container) return;
  if (!primaryText) {
    const sig = "empty";
    const prev = DOM_RENDER_CACHE.get(container);
    if (prev && prev.sig === sig && container.firstChild === prev.first) return;
    const primary = el("div", { className: "result-primary" }, [
      el("span", { className: "result-prefix", text: "=", attrs: { "aria-hidden": "true" } }),
      el("span", { className: "result-value", text: "—" }),
    ]);
    container.replaceChildren(primary);
    DOM_RENDER_CACHE.set(container, { sig, first: primary });
    return;
  }
  const primaryDisplay = localizeDigits(primaryText);
  const subDisplays = [];
  for (const line of subLines) {
    if (line) subDisplays.push(localizeDigits(line));
  }
  const warnDisplay = warningText ? String(warningText) : "";
  const sig = "val\0" + primaryDisplay + "\0" + subDisplays.join("\0") + "\0" + warnDisplay;
  const prev = DOM_RENDER_CACHE.get(container);
  if (prev && prev.sig === sig && container.firstChild === prev.first) return;
  const primary = el("div", { className: "result-primary" }, [
    el("span", { className: "result-prefix", text: "=", attrs: { "aria-hidden": "true" } }),
    el("span", { className: "result-value num-ltr", text: primaryDisplay }),
  ]);
  const nodes = [primary];
  for (const line of subDisplays) {
    nodes.push(el("span", { className: "result-sub num-ltr", text: line }));
  }
  if (warnDisplay) {
    nodes.push(el("span", { className: "result-warning", text: warnDisplay }));
  }
  container.replaceChildren(...nodes);
  DOM_RENDER_CACHE.set(container, { sig, first: primary });
}

export function renderErrorResult(container, message) {
  if (!container) return;
  DOM_RENDER_CACHE.delete(container);
  container.replaceChildren(el("span", { className: "error-text", text: message }));
}

export function renderTraceList(listEl, lines, isHint = false) {
  if (!listEl) return;
  const sig = (isHint ? "H\0" : "T\0") + lines.length + "\0" + lines.join("\0");
  const prev = DOM_RENDER_CACHE.get(listEl);
  if (prev && prev.sig === sig && listEl.firstChild === prev.first) return;
  const items = lines.map((line) =>
    el("li", {
      className: isHint ? "trace-hint" : "num-ltr",
      text: line,
    })
  );
  listEl.replaceChildren(...items);
  DOM_RENDER_CACHE.set(listEl, { sig, first: items[0] ?? null });
}

export function renderSingleLiveResult(node, text) {
  if (!node) return;
  const display = text ? localizeDigits(text) : "—";
  const prev = DOM_RENDER_CACHE.get(node);
  if (prev && prev.sig === display && node.firstChild === prev.first) return;
  const arrow = el("span", { className: "live-result-arrow", text: "→", attrs: { "aria-hidden": "true" } });
  node.replaceChildren(arrow, el("span", { className: "num-ltr", text: display }));
  DOM_RENDER_CACHE.set(node, { sig: display, first: arrow });
}

/**
 * Field-level inline error bound via aria-describedby, preserving typed input value.
 */
export function setFieldError(inputEl, message) {
  if (!inputEl || !inputEl.id) return;
  const errId = inputEl.id + "-error";
  let errEl = document.getElementById(errId);
  if (!errEl) {
    errEl = el("div", {
      id: errId,
      className: "field-error",
      attrs: { role: "alert" },
    });
    const row = inputEl.closest(".input-row") || inputEl.parentElement;
    if (row) row.appendChild(errEl);
  }
  errEl.textContent = String(message || "");
  errEl.classList.remove("hidden");
  inputEl.classList.add("is-invalid");
  inputEl.setAttribute("aria-invalid", "true");
  inputEl.setAttribute("aria-describedby", errId);
}

export function clearFieldError(inputEl) {
  if (!inputEl || !inputEl.id) return;
  const errId = inputEl.id + "-error";
  const errEl = document.getElementById(errId);
  if (errEl) {
    errEl.textContent = "";
    errEl.classList.add("hidden");
  }
  inputEl.classList.remove("is-invalid");
  inputEl.removeAttribute("aria-invalid");
  if (inputEl.getAttribute("aria-describedby") === errId) {
    inputEl.removeAttribute("aria-describedby");
  }
}

export function clearCardFieldErrors(cardEl) {
  if (!cardEl) return;
  cardEl.querySelectorAll("input, select, textarea").forEach((inp) => clearFieldError(inp));
}

/**
 * Toggles the leading minus sign on a numeric or signed-text input and dispatches 'input'.
 */
export function toggleInputSign(inputEl) {
  if (!inputEl) return;
  const raw = String(inputEl.value ?? "").trim();
  if (!raw) {
    inputEl.value = "-";
  } else if (raw === "-") {
    inputEl.value = "";
  } else if (raw.startsWith("-")) {
    inputEl.value = raw.slice(1);
  } else if (raw.startsWith("+")) {
    inputEl.value = "-" + raw.slice(1);
  } else {
    inputEl.value = "-" + raw;
  }
  inputEl.dispatchEvent(new Event("input", { bubbles: true }));
  inputEl.focus();
}

// Spreadsheet readers can fall back to the system code page without this hint.
// Keep it at the download boundary so the raw CSV, clipboard and JSON stay unchanged.
export function downloadTextFile(filename, content, mimeType = "application/json;charset=utf-8") {
  const csv = /^text\/csv\s*(?:;|$)/i.test(mimeType);
  const parts = csv && !content.startsWith("\uFEFF") ? ["\uFEFF", content] : [content];
  const blob = new Blob(parts, { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = el("a", {
    href: url,
    className: "sr-only",
    attrs: { download: filename },
  });
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function copyToClipboard(text, btn, defaultLabel, copiedLabel) {
  if (!text) return false;
  let ok = false;
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      await navigator.clipboard.writeText(text);
      ok = true;
    }
  } catch {
    ok = false;
  }
  if (!ok) {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "true");
    ta.className = "sr-only";
    document.body.appendChild(ta);
    ta.select();
    try {
      ok = document.execCommand("copy");
    } catch {
      ok = false;
    }
    ta.remove();
  }
  if (ok && btn) {
    btn.classList.add("copied");
    btn.textContent = copiedLabel;
    window.setTimeout(() => {
      btn.classList.remove("copied");
      btn.textContent = defaultLabel;
    }, 1200);
  }
  return ok;
}

// The calculator's decimal key and the numeric keypad both mean a
// decimal separator. Ordinary punctuation and pasted text keep the
// field's own grammar, including valid thousands groups.
const localizedDecimalFields = new WeakSet();

export function decimalKeyText(input) {
  return localizedDecimalFields.has(input) ? formatLocaleScalarInput(".") : ".";
}

export function isNumpadDecimal(event) {
  return event.code === "NumpadDecimal" && [".", ",", "٫"].includes(event.key);
}

export function bindDecimalInput(input, localized = true, options) {
  if (localized) {
    localizedDecimalFields.add(input);
    describeGroupedInput(input, options);
  }
  input.addEventListener("keydown", insertNumpadDecimal);
}

export function insertNumpadDecimal(event, beforeInsert) {
  const input = event.currentTarget;
  if (!isNumpadDecimal(event) || event.defaultPrevented || event.isComposing || event.ctrlKey ||
      event.metaKey || event.altKey || input.readOnly || input.disabled || input.selectionStart === null) return;
  const decimal = decimalKeyText(input);
  if (event.key === decimal && !beforeInsert) return;
  event.preventDefault();
  const { selectionStart: start, selectionEnd: end, maxLength } = input;
  if (maxLength >= 0 && input.value.length - (end - start) + decimal.length > maxLength) return;
  beforeInsert?.(input);
  input.setRangeText(decimal, start, end, "end");
  input.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: decimal }));
}

// Keep a single description beside the number being edited. The input
// text, selection, validation and stored locale stay under the form's control.
const groupingFields = new WeakMap();
let groupingHint = null;
const groupingId = "decimal-reading";

function describeGrouping(input, show) {
  const ids = new Set((input.getAttribute("aria-describedby") || "").split(/\s+/).filter(Boolean));
  if (show) ids.add(groupingId);
  else ids.delete(groupingId);
  if (ids.size) input.setAttribute("aria-describedby", [...ids].join(" "));
  else input.removeAttribute("aria-describedby");
}

function clearGroupingHint() {
  if (!groupingHint) return;
  groupingHint.input.ownerDocument.removeEventListener("click", checkGroupingAfterAction);
  describeGrouping(groupingHint.input, false);
  groupingHint.note.remove();
  groupingHint = null;
}

// Buttons such as Units presets and Reset can set a field directly,
// without an input event. Retire the old description after the action.
function checkGroupingAfterAction() {
  const input = groupingHint?.input;
  if (input && (!input.isConnected || input.value !== groupingHint.value)) refreshGroupingHint(input);
}

function refreshGroupingHint(input) {
  if (groupingHint && groupingHint.input !== input) clearGroupingHint();
  const { locale = getCurrentLocale, list = false } = groupingFields.get(input);
  if (!input.isConnected || input.disabled || input.readOnly) return clearGroupingHint();
  const examples = ambiguousGrouping(input.value, locale(), list);
  if (!examples.length) return clearGroupingHint();
  const lines = examples.slice(0, 3).map(example =>
    (list && (examples.length > 1 || example.index > 1) ? "[" + example.index + "] " : "") +
      t("number.groupedInput", example));
  if (examples.length > lines.length) lines.push("… (+" + (examples.length - lines.length) + ")");
  const message = lines.join(" ");
  if (!groupingHint?.note.isConnected) {
    const anchor = input.closest("label, .sci-matrix-input-row, .pct-big-input-wrap") || input;
    const note = el("small", { id: groupingId, className: "decimal-reading",
      attrs: { role: "status", "aria-atomic": "true" } });
    anchor.after(note);
    groupingHint = { input, note };
    input.ownerDocument.addEventListener("click", checkGroupingAfterAction);
  }
  groupingHint.value = input.value;
  const { note } = groupingHint;
  describeGrouping(input, true);
  // Publish once, after the live region exists, and drop stale edits.
  if (groupingHint.message === message) return;
  groupingHint.message = message;
  requestAnimationFrame(() => {
    if (groupingHint?.note !== note || groupingHint.message !== message) return;
    note.textContent = message;
    // Reveal the reading inside the LCD without moving the keypad or
    // scrolling the number itself off screen on a narrow phone.
    const lcd = note.closest(".lcd-content");
    if (!lcd || input !== document.activeElement) return;
    const box = lcd.getBoundingClientRect();
    const below = Math.ceil(note.getBoundingClientRect().bottom - box.bottom);
    const room = Math.floor(input.getBoundingClientRect().top - box.top);
    if (below > 0 && room > 0) lcd.scrollTop += Math.min(room, below + 2);
  });
}

function scheduleGroupingHint(event) {
  if (event.isComposing) return;
  const input = event.currentTarget;
  queueMicrotask(() => refreshGroupingHint(input));
}

export function describeGroupedInput(input, options = {}) {
  groupingFields.set(input, options);
  input.addEventListener("focus", scheduleGroupingHint);
  input.addEventListener("input", scheduleGroupingHint);
  input.addEventListener("change", scheduleGroupingHint);
}

onLocaleChange(() => {
  const input = groupingHint?.input;
  if (!input) return;
  clearGroupingHint();
  queueMicrotask(() => refreshGroupingHint(input));
});

// The document composition handler may still need to publish the final
// native edit. Keep the field's original locale until that edit has run.
// A newer composition or a form reset invalidates the pending callback.
export function trackDraftComposition(root, active, keyFor, refresh) {
  root.addEventListener("compositionstart", event => active.set(keyFor(event.target), event));
  root.addEventListener("compositionend", event => {
    const key = keyFor(event.target);
    const started = active.get(key);
    if (!started) return;
    setTimeout(() => {
      if (active.get(key) !== started) return;
      active.delete(key);
      refresh();
    }, 0);
  });
}

// Retain the user's selection when changed punctuation needs a new spelling.
// Keep the end anchored if normalization adds or removes grouping characters.
export function updateDraftText(input, raw) {
  if (input.value === raw) return;
  const { selectionStart, selectionEnd, selectionDirection, value } = input;
  input.value = raw;
  if (document.activeElement === input && selectionStart !== null) {
    const offset = n => n === value.length ? raw.length : Math.min(n, raw.length);
    input.setSelectionRange(offset(selectionStart), offset(selectionEnd), selectionDirection);
  }
}

// Keep the active native editor, open groups and scroll positions. A
// language change does not change which controls belong to the panel.
export function relabelControls(node, translated) {
  if (node.nodeName !== translated.nodeName) return false;
  if (node.nodeType === Node.TEXT_NODE) {
    if (node.data !== translated.data) node.data = translated.data;
    return true;
  }
  for (const name of ["aria-label", "title", "placeholder", "dir"]) {
    if (translated.hasAttribute(name)) node.setAttribute(name, translated.getAttribute(name));
  }
  if (node.matches("input, textarea")) return true;
  if (node.childNodes.length !== translated.childNodes.length) return false;
  for (let i = 0; i < node.childNodes.length; i++)
    if (!relabelControls(node.childNodes[i], translated.childNodes[i])) return false;
  return true;
}

// A click may be retargeted to the common ancestor of down and up.
// Releasing a slider, a scroll or a text selection outside the card can
// therefore look like a backdrop click. Require a short, deliberate tap.
export function onBackdropDismiss(backdrop, dismiss) {
  if (!backdrop) return;
  let start = null;
  function reset() { start = null; }
  backdrop.addEventListener("pointerdown", event => {
    start = event.target === backdrop && event.isPrimary && event.button === 0
      ? { id: event.pointerId, x: event.clientX, y: event.clientY, released: false } : null;
  }, true);
  function check(event) {
    if (!start || event.pointerId !== start.id) return;
    if (event.target !== backdrop || Math.hypot(event.clientX - start.x, event.clientY - start.y) > 8) {
      reset();
    } else if (event.type === "pointerup") {
      start.released = document.elementFromPoint(event.clientX, event.clientY) === backdrop;
    }
  }
  backdrop.addEventListener("pointermove", check, true);
  backdrop.addEventListener("pointerup", check, true);
  backdrop.addEventListener("pointercancel", reset, true);
  backdrop.addEventListener("dragstart", reset, true);
  backdrop.addEventListener("click", event => {
    // Assistive activation may have no pointing device or down/up pair.
    const deliberate = start?.released || (!event.detail && !event.pointerType);
    reset();
    if (event.target === backdrop && deliberate) dismiss();
  });
}
