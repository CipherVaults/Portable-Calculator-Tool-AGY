/* Portable Calculator Tool — Main Application Bootstrap (M3 v1.1.0)
 * - Sub-50ms Incremental IndexedDB History (2,000 unprotected + 2,000 protected caps)
 * - Coalesced ~800ms Auto-Save + Manual Save + Retention (30d/90d/1y/forever)
 * - Search, mode filter, pin/protect, Edit & Re-run (parentId lineage), Show Working (ref-anchored)
 * - Two-Store Undo Toast (entry + linked note), Shared Note Modal, JSON Bundle Export/Import & CSV Formula Defense
 * - Unified Conflict-Free Shortcut Registry (? / F1, 1/2, Alt+H, Alt+S, Ctrl+Z, Esc)
 */

import { engineCall, getEngineMeta, getEngineMode, initEngine } from "./engine.js";
import { byId, copyToClipboard, downloadTextFile, el } from "./dom.js";
import { applyI18nToDom, formatLocalTimeHHMM, loadI18n, t } from "./i18n.js";
import {
  MAX_HISTORY_PROTECTED,
  MAX_HISTORY_UNPROTECTED,
  buildExportBundle,
  buildHistoryCsv,
  enforceHistoryCaps,
  isProtectedEntry,
  pruneHistoryByRetention,
  validateImportBundle,
} from "./storage-core.js";
import {
  DEFAULT_COUNTDOWNS,
  DEFAULT_SETTINGS,
  DEFAULT_STATE,
  clearCorruptDoc,
  deleteHistoryEntriesBatch,
  deleteHistoryEntry,
  deleteNote,
  getAllStoreStatuses,
  getStoreStatus,
  loadAllNotesMap,
  loadDoc,
  loadHistoryEntries,
  loadNote,
  putHistoryEntriesBatch,
  putHistoryEntry,
  replaceAllHistoryEntries,
  saveDoc,
  saveNote,
} from "./storage.js";
import { getMarkMeta } from "./marks.js";
import { createShortcutRegistry } from "./shortcuts.js";
import { initNoteModal } from "./notes-ui.js";
import { initDateTool } from "./tools/date.js";
import { initPercentTool } from "./tools/percent.js";
import { initModals } from "./modals.js";

const AUTO_SAVE_DEBOUNCE_MS = 800;
const HISTORY_PAGE_SIZE = 60;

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
  let countdownsDoc = await loadDoc("countdowns", DEFAULT_COUNTDOWNS);
  const histLoad = await loadHistoryEntries();
  let historyEntries = histLoad.entries;

  if (!settings.dateCalendar) settings.dateCalendar = structuredClone(DEFAULT_SETTINGS.dateCalendar);
  if (!settings.cardLayouts) settings.cardLayouts = structuredClone(DEFAULT_SETTINGS.cardLayouts);
  if (!settings.historyMode) settings.historyMode = "auto";
  if (!Array.isArray(countdownsDoc.items)) countdownsDoc.items = [];

  // Apply retention policy on boot (only unprotected entries; never if read-only)
  if (!getStoreStatus("history").readOnly && settings.historyRetentionDays) {
    const pruned = pruneHistoryByRetention(historyEntries, settings.historyRetentionDays);
    if (pruned.prunedIds.length > 0) {
      historyEntries = pruned.kept;
      await deleteHistoryEntriesBatch(pruned.prunedIds);
    }
  }

  let activeTool = state.lastRoute === "percent" ? "percent" : "date";
  let historyVisibleLimit = HISTORY_PAGE_SIZE;
  const expandedWorkingIds = new Set();
  const pendingParentByCard = new Map();
  const autoSaveTimers = new Map();
  let pendingUndo = null;
  let undoHideTimer = null;

  // Footer version line
  const meta = getEngineMeta();
  const mode = getEngineMode();
  const footer = byId("appFooter");
  if (footer && meta) {
    const label = mode === "tauri" ? "Desktop v" + meta.app : "v" + meta.app + " · WASM";
    footer.textContent = t("app.footer", { version: label });
  }

  // Store safety banner (read-only-on-doubt / newer schema / corrupt recovery)
  const storeBanner = byId("storeSafetyBanner");
  function renderStoreSafetyBanner() {
    if (!storeBanner) return;
    const issues = getAllStoreStatuses().filter((s) => s.readOnly);
    if (issues.length === 0) {
      storeBanner.classList.add("hidden");
      storeBanner.replaceChildren();
      return;
    }
    const items = issues.map((st) => {
      const text =
        st.status === "newer"
          ? t("store.newerNotice", { name: st.name, version: String(st.schemaVersion || "?") })
          : t("store.corruptNotice", { name: st.name, backup: st.backup || "backup" });
      const rowChildren = [el("span", { className: "store-banner-text", text })];
      if (st.status === "corrupt") {
        const freshBtn = el("button", {
          type: "button",
          className: "calc-btn",
          text: t("store.startFresh"),
        });
        freshBtn.addEventListener("click", async () => {
          const res = await clearCorruptDoc(st.name);
          if (res.ok) {
            if (st.name === "history") {
              historyEntries = [];
              renderHistory();
            } else if (st.name === "countdowns") {
              countdownsDoc = structuredClone(DEFAULT_COUNTDOWNS);
              dateTool.onCountdownsReplaced();
            }
            renderStoreSafetyBanner();
          }
        });
        rowChildren.push(freshBtn);
      }
      return el("div", { className: "store-banner-row" }, rowChildren);
    });
    storeBanner.replaceChildren(...items);
    storeBanner.classList.remove("hidden");
  }

  // Two-Store Undo Toast
  const undoToast = byId("undoToast");
  const undoToastMsg = byId("undoToastMsg");
  const undoToastBtn = byId("undoToastBtn");
  const undoToastDismissBtn = byId("undoToastDismissBtn");

  function hideUndoToast() {
    if (undoHideTimer) {
      window.clearTimeout(undoHideTimer);
      undoHideTimer = null;
    }
    pendingUndo = null;
    if (undoToast) undoToast.classList.add("hidden");
  }

  function showUndoToast(payload) {
    if (undoHideTimer) window.clearTimeout(undoHideTimer);
    pendingUndo = payload;
    if (undoToastMsg) undoToastMsg.textContent = payload.label;
    if (undoToast) undoToast.classList.remove("hidden");
    undoHideTimer = window.setTimeout(() => {
      hideUndoToast();
    }, 12000);
  }

  async function executePendingUndo() {
    if (!pendingUndo) return false;
    const snap = pendingUndo;
    hideUndoToast();
    if (getStoreStatus("history").readOnly) return false;

    // 1. Restore linked notes into separate `notes` store
    for (const noteDoc of snap.notes || []) {
      await saveNote(noteDoc);
    }
    // 2. Restore history entries into `history_entries` store
    const byIdMap = new Map(historyEntries.map((e) => [e.id, e]));
    for (const entry of snap.entries || []) {
      byIdMap.set(entry.id, entry);
    }
    historyEntries = [...byIdMap.values()].sort((a, b) => (b.timestampMs || 0) - (a.timestampMs || 0));
    await putHistoryEntriesBatch(snap.entries || []);
    renderHistory();
    return true;
  }

  undoToastBtn?.addEventListener("click", () => {
    executePendingUndo();
  });
  undoToastDismissBtn?.addEventListener("click", hideUndoToast);

  // Shared Note Modal
  const noteModal = initNoteModal();

  // History DOM elements
  const historySection = byId("historySection");
  const historyList = byId("historyList");
  const historyCount = byId("historyCount");
  const historyAutoBadge = byId("historyAutoBadge");
  const historySearch = byId("historySearch");
  const historyModeFilter = byId("historyModeFilter");
  const historyFilter = byId("historyFilter");
  const historyImportStatus = byId("historyImportStatus");
  const importFileInput = byId("importFileInput");

  function syncHistoryModeBadge() {
    if (!historyAutoBadge) return;
    const isAuto = settings.historyMode !== "manual";
    historyAutoBadge.textContent = isAuto ? t("history.modeAutoBadge") : t("history.modeManualBadge");
    historyAutoBadge.classList.toggle("is-auto", isAuto);
  }

  function syncHistoryFilterOptions() {
    const scope = historyModeFilter?.value || "all";
    const opts = [el("option", { value: "all", text: t("label.allCalculators") })];
    const items =
      scope === "date"
        ? DATE_NAV
        : scope === "percent"
          ? PERCENT_NAV
          : [...DATE_NAV.filter((x) => x.calc !== "history"), ...PERCENT_NAV];
    for (const item of items) {
      if (item.calc === "history") continue;
      opts.push(el("option", { value: item.calc, text: t(item.key) }));
    }
    historyFilter.replaceChildren(...opts);
    historyFilter.value = "all";
  }

  function setCardLineageIndicator(cardId, parentEntry) {
    const card = byId(cardId);
    if (!card) return;
    let banner = card.querySelector(".card-lineage-banner");
    if (!parentEntry) {
      if (banner) banner.remove();
      return;
    }
    if (!banner) {
      banner = el("div", { className: "card-lineage-banner" });
      card.querySelector(".calc-card-header")?.insertAdjacentElement("afterend", banner);
    }
    const cancelBtn = el("button", {
      type: "button",
      className: "link-btn",
      text: t("action.cancel"),
    });
    const cardKey = parentEntry.tool + ":" + parentEntry.calculator;
    cancelBtn.addEventListener("click", () => {
      pendingParentByCard.delete(cardKey);
      banner.remove();
    });
    banner.replaceChildren(
      el("span", {
        className: "lineage-text",
        text: t("history.rerunBanner", { expr: parentEntry.expression }),
      }),
      cancelBtn
    );
  }

  function renderWorkingPanel(entry) {
    const ref = entry.ref && typeof entry.ref === "object" ? entry.ref : null;
    const lines = Array.isArray(ref?.traceLines) && ref.traceLines.length > 0 ? ref.traceLines : [entry.expression + " → " + entry.result];
    const listItems = lines.map((line) => el("li", { className: "num-ltr", text: String(line) }));
    const metaNodes = [];
    if (ref?.clockAnchor) {
      const a = ref.clockAnchor;
      const anchorText = a.nowDate
        ? a.nowDate + " " + (a.nowTime || "") + " (UTC" + (a.utcOffsetMinutes >= 0 ? "+" : "") + a.utcOffsetMinutes + "m)"
        : a.asOfDate
          ? "as of " + a.asOfDate
          : a.today
            ? "ref today " + a.today
            : JSON.stringify(a);
      metaNodes.push(
        el("div", {
          className: "working-anchor num-ltr",
          text: t("history.workingAnchor", { anchor: anchorText }),
        })
      );
    }
    if (ref?.calendarSummary) {
      metaNodes.push(
        el("div", {
          className: "working-anchor",
          text: t("history.workingCalendar", { cal: ref.calendarSummary }),
        })
      );
    }
    return el("div", { className: "history-working-panel" }, [
      el("div", { className: "working-panel-title", text: t("history.workingTitle") }),
      el("ul", { className: "working-steps-list" }, listItems),
      ...metaNodes,
    ]);
  }

  function renderHistory() {
    const modeFilter = historyModeFilter?.value || "all";
    const calcFilter = historyFilter.value || "all";
    const query = (historySearch?.value || "").trim().toLowerCase();

    let protectedTotal = 0;
    let unprotectedTotal = 0;
    const matched = [];
    for (const e of historyEntries) {
      if (isProtectedEntry(e)) protectedTotal += 1;
      else unprotectedTotal += 1;

      if (modeFilter === "date" && e.tool !== "date") continue;
      if (modeFilter === "percent" && e.tool !== "percent") continue;
      if (modeFilter === "pinned" && !isProtectedEntry(e)) continue;
      if (calcFilter !== "all" && e.calculator !== calcFilter) continue;
      if (query) {
        const hay =
          (e.expression || "").toLowerCase() +
          " " +
          (e.result || "").toLowerCase() +
          " " +
          (CALC_LABELS[e.calculator] || e.calculator || "").toLowerCase() +
          " " +
          (e.note?.headline || "").toLowerCase();
        if (!hay.includes(query)) continue;
      }
      matched.push(e);
    }

    historyCount.textContent = t("label.historyCountCap", {
      total: historyEntries.length,
      prot: protectedTotal,
      maxProt: MAX_HISTORY_PROTECTED,
      unprot: unprotectedTotal,
      maxUnprot: MAX_HISTORY_UNPROTECTED,
    });
    if (historySection) {
      historySection.dataset.totalEntries = String(historyEntries.length);
    }

    if (matched.length === 0) {
      historyList.replaceChildren(
        el("div", {
          className: "history-empty",
          text: historyEntries.length === 0 ? t("label.historyEmpty") : t("label.historyNoMatch"),
        })
      );
      return;
    }

    const slice = matched.slice(0, historyVisibleLimit);
    const rows = slice.map((entry) => {
      const isExpanded = expandedWorkingIds.has(entry.id);
      const isProtected = isProtectedEntry(entry);
      const markMeta = getMarkMeta(entry.mark);

      const pinBtn = el("button", {
        type: "button",
        className: entry.pinned ? "reset-btn is-pinned" : "reset-btn",
        text: entry.pinned ? "★" : "☆",
        attrs: {
          "aria-pressed": String(Boolean(entry.pinned)),
          "aria-label": entry.pinned ? t("action.unpin") : t("action.pin"),
          title: entry.pinned ? t("action.unpin") : t("action.pin"),
        },
      });
      pinBtn.addEventListener("click", async () => {
        if (getStoreStatus("history").readOnly) return;
        entry.pinned = !entry.pinned;
        await putHistoryEntry(entry);
        renderHistory();
      });

      const workingBtn = el("button", {
        type: "button",
        className: isExpanded ? "reset-btn is-active" : "reset-btn",
        text: t("action.working"),
        attrs: {
          "aria-expanded": String(isExpanded),
          "aria-label": t("action.showWorking"),
        },
      });
      workingBtn.addEventListener("click", () => {
        if (expandedWorkingIds.has(entry.id)) expandedWorkingIds.delete(entry.id);
        else expandedWorkingIds.add(entry.id);
        renderHistory();
      });

      const restoreBtn = el("button", {
        type: "button",
        className: "reset-btn",
        text: t("action.restore"),
        attrs: {
          "aria-label": t("action.editRerunAria", { calc: CALC_LABELS[entry.calculator] || entry.calculator }),
          title: t("action.editRerun"),
        },
      });
      restoreBtn.addEventListener("click", async () => {
        if (entry.tool !== activeTool) {
          setActiveTool(entry.tool, true);
        }
        const cardKey = entry.tool + ":" + entry.calculator;
        pendingParentByCard.set(cardKey, entry);
        const cardId =
          entry.tool === "date"
            ? await dateTool.restoreEntry(entry)
            : await percentTool.restoreEntry(entry);
        if (cardId) {
          setCardLineageIndicator(cardId, entry);
          const card = byId(cardId);
          if (card) {
            card.classList.remove("card-collapsed");
            card.scrollIntoView({ block: "nearest" });
            card.classList.add("card-restored");
            window.setTimeout(() => card.classList.remove("card-restored"), 900);
          }
        }
      });

      const noteBtn = el("button", {
        type: "button",
        className: entry.note ? "reset-btn has-note" : "reset-btn",
        text: entry.note ? t("action.noteAttached") : t("action.note"),
        attrs: { "aria-label": entry.note ? t("action.editNote") : t("action.addNote") },
      });
      noteBtn.addEventListener("click", (ev) => {
        noteModal.openNoteEditor({
          targetType: "history",
          id: entry.id,
          targetTitle: (CALC_LABELS[entry.calculator] || entry.calculator) + " · " + entry.expression,
          existingLink: entry.note,
          trigger: ev.currentTarget,
          onSaved: async (_id, link) => {
            entry.note = link;
            await putHistoryEntry(entry);
            renderHistory();
          },
          onDeleted: async () => {
            entry.note = null;
            await putHistoryEntry(entry);
            renderHistory();
          },
        });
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
        attrs: { "aria-label": t("action.deleteHistoryItem") },
      });
      delBtn.addEventListener("click", async () => {
        if (getStoreStatus("history").readOnly) return;
        const notesSnap = [];
        if (entry.note) {
          const fullNote = await loadNote(entry.id);
          if (fullNote && !fullNote._readOnly) notesSnap.push(fullNote);
          await deleteNote(entry.id);
        }
        historyEntries = historyEntries.filter((x) => x.id !== entry.id);
        expandedWorkingIds.delete(entry.id);
        await deleteHistoryEntry(entry.id);
        renderHistory();
        showUndoToast({
          kind: "delete",
          entries: [entry],
          notes: notesSnap,
          label:
            notesSnap.length > 0
              ? t("undo.deletedWithNote")
              : t("undo.deletedEntry"),
        });
      });

      const mainChildren = [
        el("span", { className: "history-time num-ltr", text: formatLocalTimeHHMM(entry.timestampMs) }),
        el("span", { className: "history-calc", text: CALC_LABELS[entry.calculator] || entry.calculator }),
      ];
      if (markMeta) {
        mainChildren.push(
          el("span", {
            className: "history-mark " + markMeta.className,
            text: markMeta.glyph,
            attrs: { title: t(markMeta.labelKey) },
          })
        );
      }
      if (entry.savedBy === "auto") {
        mainChildren.push(el("span", { className: "history-tag", text: t("history.autoTag") }));
      }
      if (entry.parentId) {
        const lineageBtn = el("button", {
          type: "button",
          className: "history-lineage-badge",
          text: t("history.rerunBadge"),
          attrs: { title: t("history.jumpParent") },
        });
        lineageBtn.addEventListener("click", () => {
          const parentRow = historyList.querySelector('[data-entry-id="' + entry.parentId + '"]');
          if (parentRow) {
            parentRow.scrollIntoView({ block: "nearest" });
            parentRow.classList.add("is-highlighted");
            window.setTimeout(() => parentRow.classList.remove("is-highlighted"), 1000);
          }
        });
        mainChildren.push(lineageBtn);
      }
      mainChildren.push(
        el("span", { className: "history-inputs num-ltr", text: entry.expression }),
        el("span", { className: "history-arrow", text: "→", attrs: { "aria-hidden": "true" } }),
        el("span", { className: "history-result num-ltr", text: entry.result })
      );

      const rowBody = [
        el("div", { className: "history-row-top" }, [
          el("div", { className: "history-main" }, mainChildren),
          el("div", { className: "history-row-actions" }, [pinBtn, workingBtn, restoreBtn, noteBtn, copyBtn, delBtn]),
        ]),
      ];

      if (entry.note && entry.note.headline) {
        const noteLine = el("button", {
          type: "button",
          className: "history-note-chip",
          text: t("note.chipPrefix") + " " + entry.note.headline + (entry.note.hasBody ? " · …" : ""),
        });
        noteLine.addEventListener("click", (ev) => {
          noteBtn.click(ev);
        });
        rowBody.push(noteLine);
      }

      if (isExpanded) {
        rowBody.push(renderWorkingPanel(entry));
      }

      return el(
        "div",
        {
          className: isProtected ? "history-item is-protected" : "history-item",
          dataset: { entryId: entry.id },
        },
        rowBody
      );
    });

    if (matched.length > slice.length) {
      const remaining = matched.length - slice.length;
      const moreBtn = el("button", {
        type: "button",
        className: "history-load-more",
        text: t("history.loadMore", { count: remaining }),
      });
      moreBtn.addEventListener("click", () => {
        historyVisibleLimit += HISTORY_PAGE_SIZE;
        renderHistory();
      });
      rows.push(moreBtn);
    }

    historyList.replaceChildren(...rows);
  }

  async function recordHistory({ tool, calculator, expression, result, inputs, ref = null, mark = null, savedBy = "manual" }) {
    if (getStoreStatus("history").readOnly) return null;
    const t0 = performance.now();
    const cardKey = tool + ":" + calculator;
    const parentEntry = pendingParentByCard.get(cardKey) || null;

    const entry = {
      id: makeEntryId(),
      tool,
      calculator,
      expression: String(expression).slice(0, 512),
      result: String(result).slice(0, 512),
      timestampMs: Date.now(),
      pinned: false,
      mark: mark || null,
      savedBy: savedBy === "auto" ? "auto" : "manual",
      surface: "main",
      parentId: parentEntry ? parentEntry.id : null,
      note: null,
      ref: ref || null,
      inputs: inputs || null,
    };

    const check = await engineCall("history.validate_entry", entry);
    if (check.ok !== "true") return null;

    const latest = historyEntries[0];
    if (
      latest &&
      latest.tool === entry.tool &&
      latest.calculator === entry.calculator &&
      latest.expression === entry.expression &&
      latest.result === entry.result &&
      !entry.parentId
    ) {
      return latest;
    }

    if (parentEntry) {
      pendingParentByCard.delete(cardKey);
      setCardLineageIndicator("card-" + calculator, null);
    }

    historyEntries.unshift(entry);
    const capped = enforceHistoryCaps(historyEntries);
    historyEntries = capped.kept;

    await putHistoryEntry(entry);
    if (capped.evictedIds.length > 0) {
      await deleteHistoryEntriesBatch(capped.evictedIds);
    }
    renderHistory();

    const elapsedMs = Math.round((performance.now() - t0) * 100) / 100;
    if (historySection) {
      historySection.dataset.lastRecordMs = String(elapsedMs);
      historySection.dataset.totalEntries = String(historyEntries.length);
    }
    return entry;
  }

  function cancelAutoSave(cardKey) {
    const timer = autoSaveTimers.get(cardKey);
    if (timer) {
      window.clearTimeout(timer);
      autoSaveTimers.delete(cardKey);
    }
  }

  function scheduleAutoSave(cardKey, payload) {
    if (settings.historyMode !== "auto" || getStoreStatus("history").readOnly) return;
    cancelAutoSave(cardKey);
    const timer = window.setTimeout(() => {
      autoSaveTimers.delete(cardKey);
      recordHistory({ ...payload, savedBy: "auto" });
    }, AUTO_SAVE_DEBOUNCE_MS);
    autoSaveTimers.set(cardKey, timer);
  }

  historySearch?.addEventListener("input", () => {
    historyVisibleLimit = HISTORY_PAGE_SIZE;
    renderHistory();
  });
  historyModeFilter?.addEventListener("change", () => {
    historyVisibleLimit = HISTORY_PAGE_SIZE;
    syncHistoryFilterOptions();
    renderHistory();
  });
  historyFilter.addEventListener("change", () => {
    historyVisibleLimit = HISTORY_PAGE_SIZE;
    renderHistory();
  });

  // Export JSON Bundle, Export CSV (with formula defense), Import JSON Bundle (atomic validation)
  function showImportStatus(msg, isError = false) {
    if (!historyImportStatus) return;
    historyImportStatus.textContent = msg;
    historyImportStatus.classList.remove("hidden");
    historyImportStatus.classList.toggle("is-error", isError);
    const settingsStatus = byId("settingsImportStatus");
    if (settingsStatus) {
      settingsStatus.textContent = msg;
      settingsStatus.classList.remove("hidden");
      settingsStatus.classList.toggle("is-error", isError);
    }
  }

  async function handleExportJson() {
    const notesMap = await loadAllNotesMap();
    const bundle = buildExportBundle({
      appVersion: meta?.app || "1.1.0",
      settings,
      countdowns: countdownsDoc,
      historyEntries,
      notes: [...notesMap.values()],
    });
    const stamp = new Date().toISOString().slice(0, 10);
    downloadTextFile(
      "portable-calculator-bundle-" + stamp + ".json",
      JSON.stringify(bundle, null, 2) + "\n",
      "application/json;charset=utf-8"
    );
    showImportStatus(
      t("export.jsonDone", {
        history: bundle.counts.history,
        countdowns: bundle.counts.countdowns,
        notes: bundle.counts.notes,
      })
    );
  }

  async function handleExportCsv() {
    const notesMap = await loadAllNotesMap();
    const csv = buildHistoryCsv(historyEntries, notesMap);
    const stamp = new Date().toISOString().slice(0, 10);
    downloadTextFile(
      "portable-calculator-history-" + stamp + ".csv",
      csv,
      "text/csv;charset=utf-8"
    );
    showImportStatus(t("export.csvDone", { count: historyEntries.length }));
  }

  function triggerImportJson() {
    if (importFileInput) {
      importFileInput.value = "";
      importFileInput.click();
    }
  }

  importFileInput?.addEventListener("change", async () => {
    const file = importFileInput.files?.[0];
    if (!file) return;
    if (file.size > 16 * 1024 * 1024) {
      showImportStatus(t("import.errorTooLarge"), true);
      return;
    }
    const text = await file.text();
    const validated = await validateImportBundle(text, engineCall);
    if (!validated.ok) {
      showImportStatus(t("import.errorFailed", { reason: validated.message }), true);
      return;
    }
    const b = validated.bundle;
    // Atomic apply after complete pre-validation
    if (b.settings && !getStoreStatus("settings").readOnly) {
      settings = b.settings;
      await saveDoc("settings", settings);
      dateTool.onSettingsChanged();
      syncHistoryModeBadge();
      modals.syncSettingsUi();
    }
    if (b.countdowns && !getStoreStatus("countdowns").readOnly) {
      const mergedCd = new Map((countdownsDoc.items || []).map((it) => [it.id, it]));
      for (const it of b.countdowns.items || []) mergedCd.set(it.id, it);
      countdownsDoc = { schemaVersion: 1, items: [...mergedCd.values()].slice(0, 200) };
      await saveDoc("countdowns", countdownsDoc);
      dateTool.onCountdownsReplaced();
    }
    if (b.notes.length > 0) {
      for (const noteDoc of b.notes) {
        await saveNote(noteDoc);
      }
    }
    if (b.historyEntries.length > 0 && !getStoreStatus("history").readOnly) {
      const mergedHist = new Map(historyEntries.map((e) => [e.id, e]));
      for (const e of b.historyEntries) mergedHist.set(e.id, e);
      const capped = enforceHistoryCaps([...mergedHist.values()]);
      historyEntries = capped.kept;
      await replaceAllHistoryEntries(historyEntries);
      renderHistory();
    }
    showImportStatus(
      t("import.done", {
        history: validated.counts.history,
        countdowns: validated.counts.countdowns,
        notes: validated.counts.notes,
      })
    );
  });

  byId("exportJsonBtn")?.addEventListener("click", handleExportJson);
  byId("exportCsvBtn")?.addEventListener("click", handleExportCsv);
  byId("importJsonBtn")?.addEventListener("click", triggerImportJson);

  // Two-step clear history confirm (with Two-Store Undo!)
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
    clearHistoryConfirm.classList.add("hidden");
    clearHistoryBtn.classList.remove("hidden");
    if (getStoreStatus("history").readOnly) return;

    const scope = historyModeFilter?.value || "all";
    const toDelete = historyEntries.filter((e) => {
      if (scope === "date") return e.tool === "date" && !e.pinned;
      if (scope === "percent") return e.tool === "percent" && !e.pinned;
      if (scope === "pinned") return isProtectedEntry(e);
      return !e.pinned;
    });
    // If every entry is pinned and user explicitly confirmed clear, clear matching scope completely
    const targets =
      toDelete.length > 0
        ? toDelete
        : historyEntries.filter((e) => (scope === "date" || scope === "percent" ? e.tool === scope : true));

    if (targets.length === 0) return;

    const notesSnap = [];
    for (const e of targets) {
      if (e.note) {
        const fullNote = await loadNote(e.id);
        if (fullNote && !fullNote._readOnly) notesSnap.push(fullNote);
        await deleteNote(e.id);
      }
    }
    const dropSet = new Set(targets.map((e) => e.id));
    historyEntries = historyEntries.filter((e) => !dropSet.has(e.id));
    await deleteHistoryEntriesBatch([...dropSet]);
    renderHistory();

    showUndoToast({
      kind: "clear",
      entries: targets,
      notes: notesSnap,
      label: t("undo.clearedCount", { count: targets.length, notes: notesSnap.length }),
    });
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

  // Unified Shortcut Registry (single source of truth for bindings + cheat-sheet modal)
  const shortcuts = createShortcutRegistry();

  // Initialize Modals & Tools
  const modals = initModals({
    getSettings: () => settings,
    updateSettings: async (next) => {
      const prevRetention = settings.historyRetentionDays;
      settings = next;
      await saveDoc("settings", settings);
      syncHistoryModeBadge();
      if (prevRetention !== settings.historyRetentionDays && settings.historyRetentionDays && !getStoreStatus("history").readOnly) {
        const pruned = pruneHistoryByRetention(historyEntries, settings.historyRetentionDays);
        if (pruned.prunedIds.length > 0) {
          historyEntries = pruned.kept;
          await deleteHistoryEntriesBatch(pruned.prunedIds);
          renderHistory();
        }
      }
      dateTool.onSettingsChanged();
    },
    resetCardLayouts: async () => {
      settings.cardLayouts = structuredClone(DEFAULT_SETTINGS.cardLayouts);
      await saveDoc("settings", settings);
      applyCardLayout("date");
      applyCardLayout("percent");
      renderQuickNav();
    },
    getShortcutBindings: () => shortcuts.listBindings(),
    onExportJson: handleExportJson,
    onExportCsv: handleExportCsv,
    onTriggerImport: triggerImportJson,
  });

  // Register all conflict-free shortcuts
  shortcuts.register({
    id: "shortcuts-help",
    chords: ["?", "f1"],
    displayKeys: ["?", "F1"],
    labelKey: "shortcut.openHelp",
    category: "general",
    allowInInput: false,
    handler: () => {
      modals.openShortcuts();
    },
  });
  shortcuts.register({
    id: "tool-date",
    chords: "1",
    displayKeys: ["1"],
    labelKey: "shortcut.switchDate",
    category: "navigation",
    allowInInput: false,
    handler: () => setActiveTool("date"),
  });
  shortcuts.register({
    id: "tool-percent",
    chords: "2",
    displayKeys: ["2"],
    labelKey: "shortcut.switchPercent",
    category: "navigation",
    allowInInput: false,
    handler: () => setActiveTool("percent"),
  });
  shortcuts.register({
    id: "jump-history",
    chords: "alt+h",
    displayKeys: ["Alt+H"],
    labelKey: "shortcut.jumpHistory",
    category: "navigation",
    allowInInput: true,
    handler: () => {
      historySection?.scrollIntoView({ block: "start" });
      historySearch?.focus();
    },
  });
  shortcuts.register({
    id: "open-settings",
    chords: "alt+s",
    displayKeys: ["Alt+S"],
    labelKey: "shortcut.openSettings",
    category: "general",
    allowInInput: true,
    handler: () => modals.openSettings(),
  });
  shortcuts.register({
    id: "undo-history",
    chords: "mod+z",
    displayKeys: ["Ctrl+Z"],
    labelKey: "shortcut.undoDelete",
    category: "history",
    allowInInput: false,
    handler: () => {
      if (!pendingUndo) return false;
      executePendingUndo();
      return true;
    },
  });
  shortcuts.register({
    id: "close-overlay",
    chords: "escape",
    displayKeys: ["Esc"],
    labelKey: "shortcut.closeModal",
    category: "general",
    allowInInput: true,
    handler: () => {
      if (noteModal.closeIfOpen()) return true;
      if (modals.closeAnyModal()) return true;
      const menus = document.querySelectorAll(".card-move-menu");
      if (menus.length > 0) {
        menus.forEach((m) => m.remove());
        return true;
      }
      return false;
    },
  });
  shortcuts.attach(document);

  const dateTool = initDateTool({
    getSettings: () => settings,
    getCountdowns: () => countdownsDoc,
    saveCountdowns: async (nextDoc) => {
      countdownsDoc = nextDoc;
      await saveDoc("countdowns", countdownsDoc);
    },
    recordHistory,
    scheduleAutoSave,
    cancelAutoSave,
    openSettings: modals.openSettings,
    openNoteEditor: noteModal.openNoteEditor,
  });

  const percentTool = initPercentTool({
    recordHistory,
    scheduleAutoSave,
    cancelAutoSave,
  });

  byId("clearAllBtn").addEventListener("click", () => {
    if (activeTool === "date") dateTool.clearAll();
    else percentTool.clearAll();
  });

  wireCardControls("date");
  wireCardControls("percent");
  applyCardLayout("date");
  applyCardLayout("percent");
  syncHistoryModeBadge();
  setActiveTool(activeTool, false);
  modals.syncAboutUi();
  renderStoreSafetyBanner();

  document.documentElement.dataset.engineReady = "true";
  document.documentElement.dataset.engineMode = mode;

  registerServiceWorkerIfServed();
  await runTauriSmokeTestIfRequested();
}

boot();
