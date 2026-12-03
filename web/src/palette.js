/* Portable Calculator Tool — Ctrl+K / Cmd+K Find Palette
 * A keyboard-first command and jump list over modes, Scientific Pro sub-modes, unit categories,
 * Date and Percentage cards, graph presets, quick actions, and live History & Notes matches.
 * ARIA combobox + listbox with aria-activedescendant, focus trap, and focus restore on close.
 * Zero DOM sinks and zero .style writes: nodes are built with el() / textContent only.
 */

import { byId, el, trapTabKey } from "./dom.js";
import { t } from "./i18n.js";

const PALETTE_MAX_RESULTS = 60;
const PALETTE_COMBINING_MARKS = /[̀-ͯ]/g;

/** Case- and accent-insensitive comparison form. */
export function paletteFold(text) {
  return String(text ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(PALETTE_COMBINING_MARKS, "")
    .trim();
}

/** Rank `hay` for `query` (both folded): prefix > word start > substring > all tokens > subsequence. */
export function paletteScore(query, hay) {
  if (!query) return 1;
  if (!hay) return 0;
  const idx = hay.indexOf(query);
  if (idx === 0) return 1000 - Math.min(hay.length, 200);
  if (idx > 0) {
    const before = hay[idx - 1];
    const atWord = before === " " || before === "·" || before === "›" || before === ":" ||
      before === "/" || before === "(" || before === "-" || before === "_";
    return (atWord ? 800 : 600) - Math.min(idx, 200);
  }
  const tokens = query.split(/\s+/).filter(Boolean);
  if (tokens.length > 1 && tokens.every((tk) => hay.includes(tk))) return 450;
  let qi = 0;
  let gaps = 0;
  let last = -1;
  for (let i = 0; i < hay.length && qi < query.length; i++) {
    if (hay[i] === query[qi]) {
      if (last >= 0) gaps += i - last - 1;
      last = i;
      qi += 1;
    }
  }
  // Loose subsequences ("stng" -> "settings") only; scattered letters across words do not match.
  if (query.length >= 2 && qi === query.length && gaps <= Math.max(2, query.length - 1)) return 300 - gaps * 20;
  return 0;
}

/**
 * @param {object} opts
 * @param {() => Array<object>} opts.getItems  static items: { id, group, label, hint?, keywords?, shortcut?, run }
 * @param {(query: string, limit: number) => Array<object>} opts.searchHistory  live History & Notes items
 */
export function initFindPalette({ getItems, searchHistory }) {
  const modal = byId("paletteModal");
  const card = modal?.querySelector(".palette-card");
  const input = byId("paletteInput");
  const list = byId("paletteList");
  const status = byId("paletteStatus");
  const closeBtn = byId("closePaletteXBtn");
  if (!modal || !input || !list) {
    return { open() {}, close() { return false; }, toggle() {}, isOpen: () => false, closeIfOpen: () => false };
  }

  let opener = null;
  let staticItems = [];
  let results = [];
  let activeIndex = -1;
  let running = false;

  function isOpen() {
    return !modal.classList.contains("hidden");
  }

  function rank(query) {
    const folded = paletteFold(query);
    const scored = [];
    for (const item of staticItems) {
      const labelScore = paletteScore(folded, item.labelFold);
      const keyScore = paletteScore(folded, item.keyFold);
      const score = Math.max(labelScore, keyScore > 0 ? keyScore - 150 : 0);
      if (score > 0) scored.push({ item, score });
    }
    if (folded && typeof searchHistory === "function") {
      for (const item of searchHistory(folded, 8)) {
        scored.push({ item: prepare(item), score: 350 });
      }
    }
    if (folded) scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, PALETTE_MAX_RESULTS).map((s) => s.item);
  }

  function prepare(item) {
    return {
      ...item,
      labelFold: paletteFold(item.label),
      keyFold: paletteFold([item.group, item.hint, ...(item.keywords || [])].filter(Boolean).join(" ")),
    };
  }

  function optionId(index) {
    return "palette-opt-" + index;
  }

  function setActive(index, { scroll = true } = {}) {
    const options = list.querySelectorAll('[role="option"]');
    if (options.length === 0) {
      activeIndex = -1;
      input.removeAttribute("aria-activedescendant");
      return;
    }
    activeIndex = (index + options.length) % options.length;
    options.forEach((node, i) => {
      const on = i === activeIndex;
      node.classList.toggle("is-active", on);
      node.setAttribute("aria-selected", String(on));
    });
    const active = options[activeIndex];
    input.setAttribute("aria-activedescendant", active.id);
    if (scroll) active.scrollIntoView({ block: "nearest" });
  }

  function render() {
    results = rank(input.value);
    if (results.length === 0) {
      list.replaceChildren(el("li", { className: "palette-empty", text: t("palette.empty"), attrs: { role: "presentation" } }));
      activeIndex = -1;
      input.removeAttribute("aria-activedescendant");
      if (status) status.textContent = t("palette.empty");
      return;
    }
    const nodes = results.map((item, index) => {
      const kids = [
        el("span", { className: "palette-opt-label" + (item.ltr ? " num-ltr" : ""), text: item.label }),
        el("span", { className: "palette-opt-hint", text: item.hint ? item.group + " · " + item.hint : item.group }),
      ];
      if (item.shortcut) kids.push(el("kbd", { className: "kbd-pill palette-opt-kbd", text: item.shortcut }));
      const node = el(
        "li",
        {
          id: optionId(index),
          className: "palette-opt palette-kind-" + (item.kind || "action"),
          attrs: { role: "option", "aria-selected": "false" },
          dataset: { paletteId: item.id },
        },
        kids
      );
      node.addEventListener("mousedown", (ev) => ev.preventDefault());
      node.addEventListener("click", () => runItem(index));
      node.addEventListener("mousemove", () => {
        if (activeIndex !== index) setActive(index, { scroll: false });
      });
      return node;
    });
    list.replaceChildren(...nodes);
    setActive(0);
    if (status) status.textContent = t("palette.resultCount", { count: results.length });
  }

  function open(trigger = null) {
    if (isOpen()) {
      input.focus();
      input.select();
      return;
    }
    const fromNode = trigger || document.activeElement;
    opener = fromNode && fromNode !== document.body ? fromNode : null;
    staticItems = (typeof getItems === "function" ? getItems() : []).map(prepare);
    input.value = "";
    modal.classList.remove("hidden");
    render();
    input.focus();
  }

  function close({ restoreFocus = true } = {}) {
    if (!isOpen()) return false;
    modal.classList.add("hidden");
    list.replaceChildren();
    input.removeAttribute("aria-activedescendant");
    const back = opener;
    opener = null;
    if (restoreFocus && back && back.isConnected && typeof back.focus === "function") {
      back.focus({ preventScroll: true });
    }
    return true;
  }

  async function runItem(index) {
    const item = results[index];
    if (!item || running) return;
    running = true;
    try {
      close();
      await item.run();
    } finally {
      running = false;
    }
  }

  input.addEventListener("input", render);
  input.addEventListener("keydown", (ev) => {
    if (ev.key === "ArrowDown") {
      ev.preventDefault();
      setActive(activeIndex + 1);
    } else if (ev.key === "ArrowUp") {
      ev.preventDefault();
      setActive(activeIndex - 1);
    } else if (ev.key === "PageDown") {
      ev.preventDefault();
      setActive(Math.min(activeIndex + 8, results.length - 1));
    } else if (ev.key === "PageUp") {
      ev.preventDefault();
      setActive(Math.max(activeIndex - 8, 0));
    } else if (ev.key === "Enter") {
      ev.preventDefault();
      if (activeIndex >= 0) runItem(activeIndex);
    } else if (ev.key === "Escape") {
      ev.preventDefault();
      ev.stopPropagation();
      close();
    }
  });
  modal.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape") {
      ev.preventDefault();
      ev.stopPropagation();
      close();
      return;
    }
    trapTabKey(card || modal, ev);
  });
  modal.addEventListener("click", (ev) => {
    if (ev.target === modal) close();
  });
  closeBtn?.addEventListener("click", () => close());

  return {
    open,
    close,
    toggle(trigger = null) {
      if (isOpen()) close();
      else open(trigger);
    },
    isOpen,
    closeIfOpen: () => close(),
  };
}
