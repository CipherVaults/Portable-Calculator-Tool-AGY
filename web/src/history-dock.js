/* Portable Calculator Tool — ArtCraft Contextual Dynamic Right Dock
 * Supports contextual primary panels per workspace matching ArtCraft renders:
 * - Standard / Percentage: History | Memory (N)
 * - Date (DCT): Countdowns (N) | History
 * - Units: All Units (N) | History
 * - Programmer: 64-Bit Toggle Matrix | History & Memory
 * - Scientific Pro (Desktop Option A): defers inline space to Scientific Graph & Table Workbench unless opened via History & Memory tab or Ctrl+H
 * Zero runtime .style writes; pure data-attributes and CSS classes.
 */

import { byId, el, trapTabKey } from "./dom.js";
import { localizeDigits, t } from "./i18n.js";
import { platformCapabilities } from "./platform-capabilities.js";

const WIDTH_STEPS = ["md", "lg", "sm"];
const LS_DOCK_SIZE_KEY = "pcalc:v1:dockSize";

const CONTEXT_TOOLS = new Set(["date", "units", "programmer"]);

export function initHistoryDock({
  isMiniMode,
  initialMiniOpen = null,
  getSettings,
  getActiveTool,
  getMemoryBank,
  onMemoryAction,
  onToggleDockChanged,
  onUserToggleDock,
}) {
  const dockEl = byId("rightHistoryDock");
  const toggleBtn = byId("historyDockToggleBtn");
  const miniHistoryBtn = byId("miniHistoryBtn");
  const closeDrawerBtn = byId("dockCloseBtn");
  const widthCycleBtn = byId("dockWidthCycleBtn");
  const tabContextBtn = byId("dockTabContextBtn");
  const tabHistoryBtn = byId("dockTabHistoryBtn");
  const tabMemoryBtn = byId("dockTabMemoryBtn");
  const tabMemoryCountEl = byId("dockTabMemoryCount");
  const contextPane = byId("dockContextPane");
  const historyPane = byId("historySection");
  const memoryPane = byId("dockMemoryPane");
  const memoryButton = byId("stdMemDrawerBtn");
  const memoryListEl = byId("dockMemoryList");
  const memoryCountEl = byId("dockMemoryCount");
  const dockBackdrop = byId("dockDrawerBackdrop");
  const workspaceShell = document.querySelector(".workspace-shell");

  const slotCountdowns = byId("dockContextCountdowns");
  const savedCountdownsBtn = byId("cdPhoneSavedBtn");
  const slotUnits = byId("dockContextUnits");
  const slotProg = byId("dockContextProgrammer");

  let activeTab = "history";
  let lastTool = null;
  let dctSubmode = "countdown";
  let userOverride = null;
  let drawerOpener = null;
  let wasDrawerOpen = false;
  // A restored calculation must be reachable immediately. Dismissing a
  // temporary overlay does not set a new preference for a wide layout.
  let dismissedAfterRestore = false;
  if (isMiniMode && initialMiniOpen === true) {
    userOverride = true;
  } else if (isMiniMode && initialMiniOpen === false && window.innerWidth >= 540) {
    userOverride = false;
  }
  let sizeIndex = 0;
  let contextLabelOverrides = {
    date: null,
    units: null,
    programmer: null,
  };

  try {
    const savedSize = window.localStorage.getItem(LS_DOCK_SIZE_KEY);
    const idx = WIDTH_STEPS.indexOf(savedSize);
    if (idx >= 0) sizeIndex = idx;
  } catch {
    // ignore
  }

  function currentSize() {
    return WIDTH_STEPS[sizeIndex] || "md";
  }

  function isNarrowViewport() {
    if (isMiniMode) {
      return window.innerWidth < 540;
    }
    return platformCapabilities().layoutClass === "phone" || window.innerWidth < 960;
  }

  function hasContextPanel(tool) {
    return !isMiniMode && CONTEXT_TOOLS.has(tool);
  }

  function computeEffectiveOpen() {
    if (dismissedAfterRestore && userOverride === null && isDrawerMode()) return false;
    if (!isMiniMode && userOverride === null && platformCapabilities().layoutClass === "phone") return false;
    const settings = typeof getSettings === "function" ? getSettings() : {};
    const tool = typeof getActiveTool === "function" ? getActiveTool() : "standard";
    const mode = settings?.historyDock || "auto";
    const isStudentFocus = settings?.focusProfile === "student";

    if (isMiniMode) {
      if (tool !== "standard") {
        return userOverride === true;
      }
      if (userOverride !== null) {
        return userOverride;
      }
      return !isNarrowViewport();
    }
    if (userOverride !== null) {
      return userOverride;
    }
    // Scientific Pro desktop hosts its own full-width Graph & Table Workbench (ArtCraft 02A)
    if (tool === "scientific" && !isStudentFocus) {
      return false;
    }
    if (mode === "hidden") return false;
    if (isStudentFocus && mode === "auto") return false;
    if (mode === "open") return true;
    return !isNarrowViewport();
  }

  function isDrawerMode() {
    const settings = typeof getSettings === "function" ? getSettings() : {};
    const tool = typeof getActiveTool === "function" ? getActiveTool() : "standard";
    if (isMiniMode) return isNarrowViewport();
    return (
      isNarrowViewport() ||
      settings?.focusProfile === "student" ||
      settings?.historyDock === "hidden" ||
      tool === "scientific"
    );
  }

  function defaultContextTitle(tool) {
    if (tool === "date") return contextLabelOverrides.date || t("rail.savedCountdowns");
    if (tool === "units") return contextLabelOverrides.units || t("units.allStripTitle");
    if (tool === "programmer") return contextLabelOverrides.programmer || t("prog.bitToggleTitle");
    return "";
  }

  function syncContextualTabs(tool) {
    const showCtx = hasContextPanel(tool);
    if (tabContextBtn) {
      tabContextBtn.classList.toggle("hidden", !showCtx);
      if (showCtx) {
        tabContextBtn.textContent = defaultContextTitle(tool);
      }
    }
    if (tabMemoryBtn) {
      // Match ArtCraft: Standard / Percentage / Scientific show History | Memory; contextual workspaces keep Memory clean or in Standard/Sci
      const hideMemoryTab = !isMiniMode && (tool === "date" || tool === "units");
      tabMemoryBtn.classList.toggle("hidden", hideMemoryTab);
    }
    slotCountdowns?.classList.toggle("hidden", tool !== "date");
    slotUnits?.classList.toggle("hidden", tool !== "units");
    slotProg?.classList.toggle("hidden", tool !== "programmer");

    if (tool !== lastTool) {
      lastTool = tool;
      if (tool === "scientific") {
        userOverride = null;
      }
      if (showCtx) {
        activeTab = tool === "date" && dctSubmode !== "countdown" ? "history" : "context";
      } else if (activeTab === "context") {
        activeTab = "history";
      }
    }
    if (!showCtx && activeTab === "context") {
      activeTab = "history";
    }
    if (activeTab === "memory" && tabMemoryBtn?.classList.contains("hidden")) {
      activeTab = "history";
    }
    applyTabVisibility();
  }

  function applyTabVisibility() {
    const isCtx = activeTab === "context";
    const isHist = activeTab === "history";
    const isMem = activeTab === "memory";

    tabContextBtn?.classList.toggle("active", isCtx);
    tabContextBtn?.setAttribute("aria-selected", String(isCtx));
    tabContextBtn?.setAttribute("tabindex", isCtx ? "0" : "-1");
    tabHistoryBtn?.classList.toggle("active", isHist);
    tabHistoryBtn?.setAttribute("aria-selected", String(isHist));
    tabHistoryBtn?.setAttribute("tabindex", isHist ? "0" : "-1");
    tabMemoryBtn?.classList.toggle("active", isMem);
    tabMemoryBtn?.setAttribute("aria-selected", String(isMem));
    tabMemoryBtn?.setAttribute("tabindex", isMem ? "0" : "-1");

    contextPane?.classList.toggle("hidden", !isCtx);
    historyPane?.classList.toggle("hidden", !isHist);
    memoryPane?.classList.toggle("hidden", !isMem);
    memoryButton?.setAttribute("aria-expanded", String(isMem && computeEffectiveOpen()));
    savedCountdownsBtn?.setAttribute("aria-expanded", String(isCtx && lastTool === "date" && computeEffectiveOpen()));

    if (isMem) renderDockMemory();
  }

  function syncDockState() {
    if (!dockEl) return;
    const tool = typeof getActiveTool === "function" ? getActiveTool() : "standard";
    syncContextualTabs(tool);
    if (userOverride !== null || !isDrawerMode()) dismissedAfterRestore = false;

    const open = computeEffectiveOpen();
    const drawer = open && isDrawerMode();
    const size = tool === "programmer" && !isMiniMode && currentSize() === "md" ? "lg" : currentSize();

    dockEl.dataset.dockSize = size;
    dockEl.dataset.dockOpen = String(open);
    dockEl.dataset.dockDrawer = String(drawer);
    byId("phoneHistoryBtn")?.setAttribute("aria-expanded", String(open));
    dockEl.dataset.dockTool = tool;
    dockEl.classList.toggle("hidden", !open);
    dockEl.classList.toggle("is-drawer", drawer);

    if (workspaceShell) {
      workspaceShell.dataset.dockOpen = String(open && !drawer);
      workspaceShell.dataset.dockSize = size;
      workspaceShell.dataset.dockTool = tool;
    }
    if (dockBackdrop) {
      dockBackdrop.classList.toggle("hidden", !drawer);
    }
    if (toggleBtn) {
      toggleBtn.setAttribute("aria-expanded", String(open));
      toggleBtn.classList.toggle("active", open);
    }
    if (miniHistoryBtn) {
      miniHistoryBtn.setAttribute("aria-pressed", String(open));
      miniHistoryBtn.setAttribute("aria-expanded", String(open));
      miniHistoryBtn.classList.toggle("active", open);
    }
    if (drawer) {
      if (!wasDrawerOpen) dockEl.scrollTop = 0;
      dockEl.setAttribute("role", "dialog");
      dockEl.setAttribute("aria-modal", "true");
      if (!wasDrawerOpen && !dockEl.contains(document.activeElement)) {
        dockEl.querySelector('[role="tab"][aria-selected="true"]')?.focus({ preventScroll: true });
      }
    } else {
      dockEl.removeAttribute("role");
      dockEl.removeAttribute("aria-modal");
    }
    wasDrawerOpen = drawer;
    if (widthCycleBtn) {
      widthCycleBtn.dataset.dockSize = size;
    }

    if (typeof onToggleDockChanged === "function") {
      onToggleDockChanged(open, drawer);
    }
  }

  function setDockTab(nextTab) {
    const tool = typeof getActiveTool === "function" ? getActiveTool() : "standard";
    if (nextTab === "context" && hasContextPanel(tool)) {
      activeTab = "context";
    } else if (nextTab === "memory") {
      activeTab = "memory";
    } else {
      activeTab = "history";
    }
    applyTabVisibility();
  }

  function setDctSubmode(mode) {
    dctSubmode = mode || "countdown";
    const tool = typeof getActiveTool === "function" ? getActiveTool() : "standard";
    if (tool === "date" && hasContextPanel("date")) {
      activeTab = dctSubmode === "countdown" ? "context" : "history";
      applyTabVisibility();
    }
  }

  function setMiniOpenState(open) {
    if (!isMiniMode) return;
    userOverride = open ? true : window.innerWidth >= 540 ? false : null;
    syncDockState();
  }

  function setContextLabel(tool, label) {
    if (!CONTEXT_TOOLS.has(tool)) return;
    contextLabelOverrides[tool] = label || null;
    const active = typeof getActiveTool === "function" ? getActiveTool() : "standard";
    if (active === tool && tabContextBtn) {
      tabContextBtn.textContent = defaultContextTitle(tool);
    }
  }

  function renderDockMemory() {
    const bank = typeof getMemoryBank === "function" ? getMemoryBank() : { slots: [] };
    const slots = Array.isArray(bank?.slots) ? bank.slots : [];
    if (memoryCountEl) {
      memoryCountEl.textContent = localizeDigits("(" + slots.length + " / 20)");
    }
    if (tabMemoryCountEl) {
      tabMemoryCountEl.textContent = slots.length > 0 ? localizeDigits("(" + slots.length + ")") : "";
    }
    if (!memoryListEl) return;
    const focused = memoryListEl.contains(document.activeElement) ? document.activeElement : null;
    const row = focused?.closest(".mem-slot-row");
    const index = row ? [...memoryListEl.children].indexOf(row) : -1;
    const action = row ? [...row.querySelectorAll(".mem-slot-btn")].indexOf(focused) : -1;
    if (slots.length === 0) {
      memoryListEl.replaceChildren(
        el("div", { className: "mem-empty", text: t("std.memoryEmpty") })
      );
      if (focused) tabMemoryBtn?.focus();
      return;
    }
    const rows = slots.map((slot, idx) => {
      const recallBtn = el("button", {
        type: "button",
        className: "mem-slot-btn",
        text: t("std.slotRecall"),
        attrs: { "aria-label": t("std.recallSlot", { n: idx + 1 }) },
      });
      recallBtn.addEventListener("click", () => onMemoryAction?.("mr", idx));

      const plusBtn = el("button", {
        type: "button",
        className: "mem-slot-btn",
        text: t("std.slotAdd"),
        attrs: { "aria-label": t("std.addSlot", { n: idx + 1 }) },
      });
      plusBtn.addEventListener("click", () => onMemoryAction?.("m_plus", idx));

      const minusBtn = el("button", {
        type: "button",
        className: "mem-slot-btn",
        text: t("std.slotSub"),
        attrs: { "aria-label": t("std.subtractSlot", { n: idx + 1 }) },
      });
      minusBtn.addEventListener("click", () => onMemoryAction?.("m_minus", idx));

      const clearBtn = el("button", {
        type: "button",
        className: "mem-slot-btn",
        text: t("std.slotClear"),
        attrs: { "aria-label": t("std.clearSlot", { n: idx + 1 }) },
      });
      clearBtn.addEventListener("click", () => onMemoryAction?.("mc", idx));

      return el("div", { className: "mem-slot-row" }, [
        el("span", { className: "mem-slot-idx num-ltr", text: "M" + localizeDigits(idx + 1) }),
        el("span", { className: "mem-slot-val num-ltr", text: localizeDigits(slot.display || slot.value) }),
        el("div", { className: "mem-slot-actions" }, [recallBtn, plusBtn, minusBtn, clearBtn]),
      ]);
    });
    memoryListEl.replaceChildren(...rows);
    if (index >= 0 && action >= 0) {
      const replacement = rows[Math.min(index, rows.length - 1)];
      replacement.querySelectorAll(".mem-slot-btn")[action]?.focus({ preventScroll: true });
    }
  }

  function restoreDrawerFocus() {
    const phoneButton = byId("phoneHistoryBtn");
    const fallback = isMiniMode ? miniHistoryBtn : phoneButton?.getClientRects().length ? phoneButton : toggleBtn;
    const target =
      drawerOpener &&
      drawerOpener !== document.body &&
      drawerOpener.isConnected &&
      !dockEl?.contains(drawerOpener) &&
      drawerOpener.getClientRects?.().length > 0
        ? drawerOpener
        : fallback;
    drawerOpener = null;
    if (target && typeof target.focus === "function" && target.getClientRects?.().length > 0) {
      target.focus({ preventScroll: true });
    }
  }

  function toggleDock(forceState, { silent = false, restoreFocus = true, opener = document.activeElement } = {}) {
    const currentlyOpen = computeEffectiveOpen();
    const next = typeof forceState === "boolean" ? forceState : !currentlyOpen;
    const tool = typeof getActiveTool === "function" ? getActiveTool() : "standard";
    const closingDrawer = wasDrawerOpen && !next;
    if (!currentlyOpen && next && isDrawerMode()) {
      drawerOpener = opener instanceof HTMLElement ? opener : null;
    }
    userOverride = next;
    syncDockState();
    if (!silent && typeof onUserToggleDock === "function") {
      onUserToggleDock(next, tool);
    }
    if (next && activeTab === "history") {
      byId("historySearch")?.focus();
    } else if (closingDrawer && restoreFocus) {
      restoreDrawerFocus();
    }
    return next;
  }

  function openHistoryAndFocus() {
    if (!computeEffectiveOpen() && isDrawerMode()) {
      drawerOpener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    }
    userOverride = true;
    setDockTab("history");
    syncDockState();
    byId("historySearch")?.focus();
  }

  function openMemoryTab() {
    if (!computeEffectiveOpen() && isDrawerMode()) {
      drawerOpener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    }
    userOverride = true;
    setDockTab("memory");
    syncDockState();
    tabMemoryBtn?.focus();
  }

  dockEl?.addEventListener("keydown", event => {
    if (dockEl.classList.contains("is-drawer")) trapTabKey(dockEl, event);
  });

  function dismissForRestore() {
    if (!wasDrawerOpen) return;
    // The destination takes focus. Do not bounce through the opener or
    // resize a Mini as though the user had changed its dock preference.
    drawerOpener = null;
    userOverride = null;
    dismissedAfterRestore = true;
    syncDockState();
  }

  function closeDrawerIfOpen() {
    if (dockEl && dockEl.classList.contains("is-drawer") && !dockEl.classList.contains("hidden")) {
      toggleDock(false, { restoreFocus: true });
      return true;
    }
    return false;
  }

  const dockTabs = [
    [tabContextBtn, "context"],
    [tabHistoryBtn, "history"],
    [tabMemoryBtn, "memory"],
  ];
  const dockTablist = tabHistoryBtn?.closest('[role="tablist"]');
  dockTablist?.addEventListener("keydown", (ev) => {
    const visibleTabs = dockTabs.filter(([btn]) => btn && !btn.classList.contains("hidden"));
    if (visibleTabs.length < 2) return;
    const idx = visibleTabs.findIndex(([btn]) => btn === document.activeElement);
    if (idx < 0) return;
    const rtl = document.documentElement.dir === "rtl";
    let nextIdx = -1;
    if (ev.key === "ArrowRight") nextIdx = (idx + (rtl ? -1 : 1) + visibleTabs.length) % visibleTabs.length;
    else if (ev.key === "ArrowLeft") nextIdx = (idx + (rtl ? 1 : -1) + visibleTabs.length) % visibleTabs.length;
    else if (ev.key === "Home") nextIdx = 0;
    else if (ev.key === "End") nextIdx = visibleTabs.length - 1;
    if (nextIdx >= 0) {
      ev.preventDefault();
      const [targetBtn, targetTab] = visibleTabs[nextIdx];
      setDockTab(targetTab);
      targetBtn.focus();
    }
  });

  savedCountdownsBtn?.addEventListener("click", () => {
    setDockTab("context");
    // Tapping a button in Safari need not focus it. Return here on Escape.
    toggleDock(true, { silent: true, opener: savedCountdownsBtn });
  });
  toggleBtn?.addEventListener("click", () => toggleDock());
  closeDrawerBtn?.addEventListener("click", () => toggleDock(false));
  dockBackdrop?.addEventListener("click", () => toggleDock(false));
  tabContextBtn?.addEventListener("click", () => setDockTab("context"));
  tabHistoryBtn?.addEventListener("click", () => setDockTab("history"));
  tabMemoryBtn?.addEventListener("click", () => setDockTab("memory"));

  widthCycleBtn?.addEventListener("click", () => {
    sizeIndex = (sizeIndex + 1) % WIDTH_STEPS.length;
    try {
      window.localStorage.setItem(LS_DOCK_SIZE_KEY, currentSize());
    } catch {
      // ignore
    }
    syncDockState();
  });

  let lastNarrow = isNarrowViewport();
  window.addEventListener("resize", () => {
    const narrow = isNarrowViewport();
    if (narrow === lastNarrow) return;
    lastNarrow = narrow;
    if (isMiniMode) userOverride = null;
    syncDockState();
  });

  setDockTab("history");
  syncDockState();

  return {
    sync: syncDockState,
    resetOverride: () => {
      dismissedAfterRestore = false;
      userOverride = null;
      syncDockState();
    },
    toggle: toggleDock,
    openHistory: openHistoryAndFocus,
    openMemory: openMemoryTab,
    setTab: setDockTab,
    setDctSubmode,
    setMiniOpenState,
    setContextLabel,
    closeDrawerIfOpen,
    dismissForRestore,
    renderMemory: renderDockMemory,
    isOpen: () => computeEffectiveOpen(),
  };
}
