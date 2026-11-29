/* Portable Calculator Tool — Main Application Bootstrap */

import { engineCall, getEngineMeta, getEngineMode, initEngine } from "./engine.js";
import { byId, copyToClipboard, el } from "./dom.js";
import { applyI18nToDom, formatLocalTimeHHMM, loadI18n, t } from "./i18n.js";
import {
  DEFAULT_COUNTDOWNS,
  DEFAULT_HISTORY,
  DEFAULT_SETTINGS,
  DEFAULT_STATE,
  loadDoc,
  saveDoc,
} from "./storage.js";
import { initDateTool } from "./tools/date.js";
import { initPercentTool } from "./tools/percent.js";
import { initModals } from "./modals.js";

const MAX_HISTORY = 500;

const DATE_NAV = [
  { href: "#card-countdown", key: "nav.countdown", calc: "countdown" },
  { href: "#card-between", key: "nav.between", calc: "between" },
  { href: "#card-add", key: "nav.add", calc: "add" },
  { href: "#card-business", key: "nav.business", calc: "business" },
  { href: "#card-age", key: "nav.age", calc: "age" },
  { href: "#card-info", key: "nav.info", calc: "info" },
  { href: "#historySection", key: "nav.history", calc: "history" },
];

const PERCENT_NAV = [
  { href: "#card-change", key: "nav.change", calc: "change" },
  { href: "#card-percent", key: "nav.percent", calc: "percent" },
  { href: "#card-what", key: "nav.what", calc: "what" },
  { href: "#card-discount", key: "nav.discount", calc: "discount" },
  { href: "#card-base", key: "nav.base", calc: "base" },
  { href: "#card-markup", key: "nav.markup", calc: "markup" },
  { href: "#card-tax", key: "nav.tax", calc: "tax" },
  { href: "#card-tip", key: "nav.tip", calc: "tip" },
  { href: "#historySection", key: "nav.history", calc: "history" },
];

const CALC_LABELS = {
  countdown: "countdown",
  between: "date diff",
  add: "add / sub",
  business: "business",
  age: "age",
  info: "date info",
  change: "% change",
  percent: "% of total",
  what: "x% of y",
  discount: "discount",
  base: "reverse %",
  markup: "markup",
  tax: "tax / vat",
  tip: "tip & split",
};

function makeEntryId() {
  return "h-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 7);
}

function showRescueView(reason) {
  const rescue = byId("rescuePanel");
  const detail = byId("rescueDetail");
  const main = byId("mainWorkspace");
  if (detail) detail.textContent = String(reason || "WebAssembly engine unavailable.");
  if (rescue) rescue.classList.remove("hidden");
  if (main) main.classList.add("hidden");
  document.documentElement.dataset.engineReady = "error";
}

async function runTauriSmokeTestIfRequested() {
  const invoke = window.__TAURI__?.core?.invoke;
  if (typeof invoke !== "function") return;
  try {
    const sentinel = await invoke("is_smoke_test");
    if (!sentinel) return;
    const versions = await engineCall("meta.versions", {});
    const dateCheck = await engineCall("date.days_between", {
      startDate: "2024-01-01",
      endDate: "2024-12-31",
      includeEndDay: false,
    });
    const pctCheck = await engineCall("percent.change", {
      originalValue: 150,
      newValue: 180,
    });
    const ok =
      sentinel === "portable-calc-smoke-test" &&
      versions.ok === "true" &&
      versions.result?.api === 1 &&
      dateCheck.ok === "true" &&
      dateCheck.result?.totalDays === 365 &&
      pctCheck.ok === "true" &&
      pctCheck.result?.label === "20.00% increase";
    await invoke("report_smoke_result", {
      ok,
      detail: ok
        ? "app=" + versions.result.app + " date=365d pct=20.00%"
        : JSON.stringify({ versions, dateCheck, pctCheck }),
    });
  } catch (err) {
    try {
      await invoke("report_smoke_result", { ok: false, detail: String(err) });
    } catch {
      // ignore
    }
  }
}

function registerServiceWorkerIfServed() {
  if (window.__TAURI__) return;
  if (window.location.protocol !== "https:" && window.location.protocol !== "http:") return;
  if (!("serviceWorker" in navigator)) return;
  if (document.getElementById("pcalc-wasm-b64")) return;
  navigator.serviceWorker.register("./sw.js").catch(() => {
    // Non-fatal on restricted environments
  });
}

async function boot() {
  await loadI18n();
  applyI18nToDom(document);
  document.title = t("app.pageTitle");

  try {
    await initEngine();
  } catch (err) {
    showRescueView(err instanceof Error ? err.message : String(err));
    await runTauriSmokeTestIfRequested();
    return;
  }

  let settings = await loadDoc("settings", DEFAULT_SETTINGS);
  let state = await loadDoc("state", DEFAULT_STATE);
  let historyDoc = await loadDoc("history", DEFAULT_HISTORY);
  let countdownsDoc = await loadDoc("countdowns", DEFAULT_COUNTDOWNS);

  if (!settings.dateCalendar) settings.dateCalendar = structuredClone(DEFAULT_SETTINGS.dateCalendar);
  if (!settings.cardLayouts) settings.cardLayouts = structuredClone(DEFAULT_SETTINGS.cardLayouts);
  if (!Array.isArray(historyDoc.entries)) historyDoc.entries = [];
  if (!Array.isArray(countdownsDoc.items)) countdownsDoc.items = [];

  let activeTool = state.lastRoute === "percent" ? "percent" : "date";

  // Footer version line
  const meta = getEngineMeta();
  const mode = getEngineMode();
  const footer = byId("appFooter");
  if (footer && meta) {
    const label = mode === "tauri" ? "Desktop v" + meta.app : "v" + meta.app + " · WASM";
    footer.textContent = t("app.footer", { version: label });
  }

  // History helpers
  const historyList = byId("historyList");
  const historyCount = byId("historyCount");
  const historyFilter = byId("historyFilter");

  function syncHistoryFilterOptions() {
    const items = activeTool === "date" ? DATE_NAV : PERCENT_NAV;
    const opts = [el("option", { value: "all", text: t("label.allCalculators") })];
    for (const item of items) {
      if (item.calc === "history") continue;
      opts.push(el("option", { value: item.calc, text: t(item.key) }));
    }
    historyFilter.replaceChildren(...opts);
    historyFilter.value = "all";
  }

  function renderHistory() {
    const filter = historyFilter.value || "all";
    const entries = historyDoc.entries.filter((e) => {
      if (e.tool !== activeTool) return false;
      return filter === "all" || e.calculator === filter;
    });
    const toolTotal = historyDoc.entries.filter((e) => e.tool === activeTool).length;
    historyCount.textContent = t("label.historyCount", { count: toolTotal, max: MAX_HISTORY });

    if (entries.length === 0) {
      historyList.replaceChildren(
        el("div", { className: "history-empty", text: t("label.historyEmpty") })
      );
      return;
    }

    const rows = entries.map((entry) => {
      const restoreBtn = el("button", {
        type: "button",
        className: "reset-btn",
        text: t("action.restore"),
        attrs: { "aria-label": "Restore calculation into " + (CALC_LABELS[entry.calculator] || entry.calculator) },
      });
      restoreBtn.addEventListener("click", async () => {
        const cardId =
          entry.tool === "date"
            ? await dateTool.restoreEntry(entry)
            : await percentTool.restoreEntry(entry);
        if (cardId) {
          const card = byId(cardId);
          if (card) {
            card.classList.remove("card-collapsed");
            card.scrollIntoView({ block: "nearest" });
            card.classList.add("card-restored");
            window.setTimeout(() => card.classList.remove("card-restored"), 900);
          }
        }
      });

      const copyBtn = el("button", {
        type: "button",
        className: "copy-btn",
        text: t("action.copy"),
      });
      copyBtn.addEventListener("click", () =>
        copyToClipboard(entry.result, copyBtn, t("action.copy"), t("action.copied"))
      );

      const delBtn = el("button", {
        type: "button",
        className: "reset-btn",
        text: t("action.delete"),
        attrs: { "aria-label": "Delete history item" },
      });
      delBtn.addEventListener("click", async () => {
        historyDoc.entries = historyDoc.entries.filter((x) => x.id !== entry.id);
        await saveDoc("history", historyDoc);
        renderHistory();
      });

      return el("div", { className: "history-item" }, [
        el("div", { className: "history-main" }, [
          el("span", { className: "history-time num-ltr", text: formatLocalTimeHHMM(entry.timestampMs) }),
          el("span", { className: "history-calc", text: CALC_LABELS[entry.calculator] || entry.calculator }),
          el("span", { className: "history-inputs num-ltr", text: entry.expression }),
          el("span", { className: "history-arrow", text: "→", attrs: { "aria-hidden": "true" } }),
          el("span", { className: "history-result num-ltr", text: entry.result }),
        ]),
        el("div", { className: "history-row-actions" }, [restoreBtn, copyBtn, delBtn]),
      ]);
    });
    historyList.replaceChildren(...rows);
  }

  async function recordHistory({ tool, calculator, expression, result, inputs }) {
    const entry = {
      id: makeEntryId(),
      tool,
      calculator,
      expression: String(expression).slice(0, 512),
      result: String(result).slice(0, 512),
      timestampMs: Date.now(),
      pinned: false,
      mark: null,
      savedBy: "manual",
      surface: "main",
      parentId: null,
      note: null,
      ref: null,
      inputs: inputs || null,
    };
    const check = await engineCall("history.validate_entry", entry);
    if (check.ok !== "true") return;
    const latest = historyDoc.entries[0];
    if (
      latest &&
      latest.tool === entry.tool &&
      latest.calculator === entry.calculator &&
      latest.expression === entry.expression &&
      latest.result === entry.result
    ) {
      return;
    }
    historyDoc.entries = [entry, ...historyDoc.entries].slice(0, MAX_HISTORY);
    await saveDoc("history", historyDoc);
    renderHistory();
  }

  historyFilter.addEventListener("change", renderHistory);

  // Two-step clear history confirm
  const clearHistoryBtn = byId("clearHistoryBtn");
  const clearHistoryConfirm = byId("clearHistoryConfirm");
  clearHistoryBtn.addEventListener("click", () => {
    clearHistoryBtn.classList.add("hidden");
    clearHistoryConfirm.classList.remove("hidden");
  });
  byId("cancelClearHistoryBtn").addEventListener("click", () => {
    clearHistoryConfirm.classList.add("hidden");
    clearHistoryBtn.classList.remove("hidden");
  });
  byId("confirmClearHistoryBtn").addEventListener("click", async () => {
    historyDoc.entries = historyDoc.entries.filter((e) => e.tool !== activeTool);
    await saveDoc("history", historyDoc);
    clearHistoryConfirm.classList.add("hidden");
    clearHistoryBtn.classList.remove("hidden");
    renderHistory();
  });

  // Card Collapse & Accessible Reorder per Tool
  function applyCardLayout(tool) {
    const container = byId(tool === "date" ? "dateCardsContainer" : "percentCardsContainer");
    if (!container) return;
    const layout = settings.cardLayouts?.[tool];
    if (!layout) return;
    if (Array.isArray(layout.order)) {
      for (const calc of layout.order) {
        const card = container.querySelector('[data-calc="' + calc + '"]');
        if (card) container.appendChild(card);
      }
    }
    const collapsedSet = new Set(Array.isArray(layout.collapsed) ? layout.collapsed : []);
    container.querySelectorAll(".calc-section").forEach((card) => {
      const calc = card.dataset.calc;
      const isCollapsed = collapsedSet.has(calc);
      card.classList.toggle("card-collapsed", isCollapsed);
      const btn = card.querySelector(".collapse-btn");
      if (btn) {
        btn.setAttribute("aria-expanded", String(!isCollapsed));
        btn.textContent = isCollapsed ? t("action.expand") : t("action.collapse");
      }
    });
  }

  async function saveCardLayout(tool) {
    const container = byId(tool === "date" ? "dateCardsContainer" : "percentCardsContainer");
    if (!container) return;
    const cards = [...container.querySelectorAll(".calc-section")];
    const order = cards.map((c) => c.dataset.calc);
    const collapsed = cards.filter((c) => c.classList.contains("card-collapsed")).map((c) => c.dataset.calc);
    settings.cardLayouts = settings.cardLayouts || {};
    settings.cardLayouts[tool] = { order, collapsed };
    await saveDoc("settings", settings);
  }

  function wireCardControls(tool) {
    const container = byId(tool === "date" ? "dateCardsContainer" : "percentCardsContainer");
    if (!container) return;
    const liveStatus = byId("layoutLiveStatus");

    container.querySelectorAll(".calc-section").forEach((card) => {
      const collapseBtn = card.querySelector(".collapse-btn");
      if (collapseBtn) {
        collapseBtn.addEventListener("click", async () => {
          const next = !card.classList.contains("card-collapsed");
          card.classList.toggle("card-collapsed", next);
          collapseBtn.setAttribute("aria-expanded", String(!next));
          collapseBtn.textContent = next ? t("action.expand") : t("action.collapse");
          await saveCardLayout(tool);
        });
      }

      const handle = card.querySelector(".drag-handle");
      if (!handle) return;

      async function moveCard(delta) {
        const siblings = [...container.querySelectorAll(".calc-section")];
        const idx = siblings.indexOf(card);
        const targetIdx = idx + delta;
        if (targetIdx < 0 || targetIdx >= siblings.length) return;
        if (delta < 0) container.insertBefore(card, siblings[targetIdx]);
        else container.insertBefore(card, siblings[targetIdx].nextSibling);
        await saveCardLayout(tool);
        renderQuickNav();
        const title = card.querySelector(".section-title")?.textContent || card.dataset.calc;
        if (liveStatus) liveStatus.textContent = t("status.cardMoved", { card: title });
      }

      handle.addEventListener("keydown", (ev) => {
        if (ev.key === "ArrowUp") {
          ev.preventDefault();
          moveCard(-1);
        } else if (ev.key === "ArrowDown") {
          ev.preventDefault();
          moveCard(1);
        }
      });

      handle.addEventListener("click", () => {
        let menu = card.querySelector(".card-move-menu");
        if (menu) {
          menu.remove();
          return;
        }
        const upBtn = el("button", { type: "button", className: "card-move-btn", text: t("action.moveUp") });
        const downBtn = el("button", { type: "button", className: "card-move-btn", text: t("action.moveDown") });
        const doneBtn = el("button", { type: "button", className: "card-move-btn", text: t("action.done") });
        upBtn.addEventListener("click", () => moveCard(-1));
        downBtn.addEventListener("click", () => moveCard(1));
        doneBtn.addEventListener("click", () => {
          menu.remove();
          handle.focus();
        });
        menu = el("div", { className: "card-move-menu" }, [upBtn, downBtn, doneBtn]);
        card.querySelector(".calc-card-header").insertAdjacentElement("afterend", menu);
      });
    });
  }

  // Quick-jump bar synced to active tool and card order
  function renderQuickNav() {
    const nav = byId("quickNav");
    const defs = activeTool === "date" ? DATE_NAV : PERCENT_NAV;
    const container = byId(activeTool === "date" ? "dateCardsContainer" : "percentCardsContainer");
    const domOrder = [...container.querySelectorAll(".calc-section")].map((c) => c.dataset.calc);
    const sorted = [...defs].sort((a, b) => {
      if (a.calc === "history") return 1;
      if (b.calc === "history") return -1;
      return domOrder.indexOf(a.calc) - domOrder.indexOf(b.calc);
    });
    const links = sorted.map((item) => {
      const link = el("a", {
        className: "quick-link",
        href: item.href,
        text: t(item.key),
        dataset: { calc: item.calc },
      });
      link.addEventListener("click", () => {
        if (item.calc !== "history") {
          const targetCard = byId("card-" + item.calc);
          if (targetCard && targetCard.classList.contains("card-collapsed")) {
            targetCard.classList.remove("card-collapsed");
            const btn = targetCard.querySelector(".collapse-btn");
            if (btn) {
              btn.setAttribute("aria-expanded", "true");
              btn.textContent = t("action.collapse");
            }
            saveCardLayout(activeTool);
          }
        }
      });
      return link;
    });
    nav.replaceChildren(...links);
  }

  function setActiveTool(nextTool, persist = true) {
    activeTool = nextTool === "percent" ? "percent" : "date";
    const dateView = byId("tool-date");
    const percentView = byId("tool-percent");
    const dateTab = byId("tabDateBtn");
    const percentTab = byId("tabPercentBtn");

    dateView.classList.toggle("hidden", activeTool !== "date");
    percentView.classList.toggle("hidden", activeTool !== "percent");
    dateTab.classList.toggle("active", activeTool === "date");
    dateTab.setAttribute("aria-selected", String(activeTool === "date"));
    percentTab.classList.toggle("active", activeTool === "percent");
    percentTab.setAttribute("aria-selected", String(activeTool === "percent"));

    renderQuickNav();
    syncHistoryFilterOptions();
    renderHistory();

    if (persist) {
      state.lastRoute = activeTool;
      saveDoc("state", state);
    }
  }

  byId("tabDateBtn").addEventListener("click", () => setActiveTool("date"));
  byId("tabPercentBtn").addEventListener("click", () => setActiveTool("percent"));

  // Initialize Modals & Tools
  const modals = initModals({
    getSettings: () => settings,
    updateSettings: async (next) => {
      settings = next;
      await saveDoc("settings", settings);
      dateTool.onSettingsChanged();
    },
    resetCardLayouts: async () => {
      settings.cardLayouts = structuredClone(DEFAULT_SETTINGS.cardLayouts);
      await saveDoc("settings", settings);
      applyCardLayout("date");
      applyCardLayout("percent");
      renderQuickNav();
    },
  });

  const dateTool = initDateTool({
    getSettings: () => settings,
    getCountdowns: () => countdownsDoc,
    saveCountdowns: async (nextDoc) => {
      countdownsDoc = nextDoc;
      await saveDoc("countdowns", countdownsDoc);
    },
    recordHistory,
    openSettings: modals.openSettings,
  });

  const percentTool = initPercentTool({ recordHistory });

  byId("clearAllBtn").addEventListener("click", () => {
    if (activeTool === "date") dateTool.clearAll();
    else percentTool.clearAll();
  });

  wireCardControls("date");
  wireCardControls("percent");
  applyCardLayout("date");
  applyCardLayout("percent");
  setActiveTool(activeTool, false);
  modals.syncAboutUi();

  document.documentElement.dataset.engineReady = "true";
  document.documentElement.dataset.engineMode = mode;

  registerServiceWorkerIfServed();
  await runTauriSmokeTestIfRequested();
}

boot();
