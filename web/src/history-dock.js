/* Portable Calculator Tool — Dynamic Resizable Right Dock (History | Memory)
 * Windows 11-inspired right side dock with:
 * - Discrete width presets (sm / md / lg) via data-dock-size (ZERO runtime .style writes)
 * - Auto-collapse to top-right clock toggle on narrow viewports (<960px main, <540px mini)
 * - Student Focus (Option B) distraction-free drawer behavior
 * - Live History | Memory tab switching synced with shared 20-slot Memory Bank
 */

import { byId, el } from "./dom.js";
import { t } from "./i18n.js";

const WIDTH_STEPS = ["md", "lg", "sm"];
const LS_DOCK_SIZE_KEY = "pcalc:v1:dockSize";

export function initHistoryDock({
  isMiniMode,
  getSettings,
  getActiveTool,
  getMemoryBank,
  onMemoryAction,
  onToggleDockChanged,
}) {
  const dockEl = byId("rightHistoryDock");
  const toggleBtn = byId("historyDockToggleBtn");
  const miniHistoryBtn = byId("miniHistoryBtn");
  const closeDrawerBtn = byId("dockCloseBtn");
  const widthCycleBtn = byId("dockWidthCycleBtn");
  const tabHistoryBtn = byId("dockTabHistoryBtn");
  const tabMemoryBtn = byId("dockTabMemoryBtn");
  const historyPane = byId("historySection");
  const memoryPane = byId("dockMemoryPane");
  const memoryListEl = byId("dockMemoryList");
  const memoryCountEl = byId("dockMemoryCount");
  const dockBackdrop = byId("dockDrawerBackdrop");
  const workspaceShell = document.querySelector(".workspace-shell");

  let activeTab = "history";
  let userOverride = null; // null = follow preference/viewport, true = forced open, false = forced closed
  let sizeIndex = 0;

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
    return window.innerWidth < 960;
  }

  function computeEffectiveOpen() {
    const settings = typeof getSettings === "function" ? getSettings() : {};
    const tool = typeof getActiveTool === "function" ? getActiveTool() : "standard";
    const mode = settings?.historyDock || "auto";
    const isStudentFocus = settings?.focusProfile === "student";

    if (userOverride !== null) {
      return userOverride;
    }
    if (isMiniMode) {
      // Basic Mini automatically unfolds History when widened >= 540px; Sci Pro Mini stays compact unless toggled
      return tool === "standard" && !isNarrowViewport();
    }
    if (mode === "hidden") return false;
    if (isStudentFocus && mode === "auto") return false;
    if (mode === "open") return true;
    return !isNarrowViewport();
  }

  function isDrawerMode() {
    const settings = typeof getSettings === "function" ? getSettings() : {};
    if (isMiniMode) return isNarrowViewport();
    return isNarrowViewport() || settings?.focusProfile === "student" || settings?.historyDock === "hidden";
  }

  function syncDockState() {
    if (!dockEl) return;
    const open = computeEffectiveOpen();
    const drawer = open && isDrawerMode();
    const size = currentSize();

    dockEl.dataset.dockSize = size;
    dockEl.dataset.dockOpen = String(open);
    dockEl.dataset.dockDrawer = String(drawer);
    dockEl.classList.toggle("hidden", !open);
    dockEl.classList.toggle("is-drawer", drawer);

    if (workspaceShell) {
      workspaceShell.dataset.dockOpen = String(open && !drawer);
      workspaceShell.dataset.dockSize = size;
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
      miniHistoryBtn.classList.toggle("active", open);
    }
    if (widthCycleBtn) {
      widthCycleBtn.dataset.dockSize = size;
    }

    if (typeof onToggleDockChanged === "function") {
      onToggleDockChanged(open, drawer);
    }
  }

  function setDockTab(nextTab) {
    activeTab = nextTab === "memory" ? "memory" : "history";
    const isHist = activeTab === "history";
    tabHistoryBtn?.classList.toggle("active", isHist);
    tabHistoryBtn?.setAttribute("aria-selected", String(isHist));
    tabMemoryBtn?.classList.toggle("active", !isHist);
    tabMemoryBtn?.setAttribute("aria-selected", String(!isHist));
    historyPane?.classList.toggle("hidden", !isHist);
    memoryPane?.classList.toggle("hidden", isHist);
    if (!isHist) renderDockMemory();
  }

  function renderDockMemory() {
    const bank = typeof getMemoryBank === "function" ? getMemoryBank() : { slots: [] };
    const slots = Array.isArray(bank?.slots) ? bank.slots : [];
    if (memoryCountEl) {
      memoryCountEl.textContent = "(" + slots.length + " / 20)";
    }
    if (!memoryListEl) return;
    if (slots.length === 0) {
      memoryListEl.replaceChildren(
        el("div", { className: "mem-empty", text: t("std.memoryEmpty") })
      );
      return;
    }
    const rows = slots.map((slot, idx) => {
      const recallBtn = el("button", {
        type: "button",
        className: "mem-slot-btn",
        text: t("std.slotRecall"),
        attrs: { "aria-label": "Recall memory slot " + (idx + 1) },
      });
      recallBtn.addEventListener("click", () => onMemoryAction?.("mr", idx));

      const plusBtn = el("button", {
        type: "button",
        className: "mem-slot-btn",
        text: t("std.slotAdd"),
        attrs: { "aria-label": "Add to memory slot " + (idx + 1) },
      });
      plusBtn.addEventListener("click", () => onMemoryAction?.("m_plus", idx));

      const minusBtn = el("button", {
        type: "button",
        className: "mem-slot-btn",
        text: t("std.slotSub"),
        attrs: { "aria-label": "Subtract from memory slot " + (idx + 1) },
      });
      minusBtn.addEventListener("click", () => onMemoryAction?.("m_minus", idx));

      const clearBtn = el("button", {
        type: "button",
        className: "mem-slot-btn",
        text: t("std.slotClear"),
        attrs: { "aria-label": "Clear memory slot " + (idx + 1) },
      });
      clearBtn.addEventListener("click", () => onMemoryAction?.("mc", idx));

      return el("div", { className: "mem-slot-row" }, [
        el("span", { className: "mem-slot-idx num-ltr", text: "M" + (idx + 1) }),
        el("span", { className: "mem-slot-val num-ltr", text: slot.display || slot.value }),
        el("div", { className: "mem-slot-actions" }, [recallBtn, plusBtn, minusBtn, clearBtn]),
      ]);
    });
    memoryListEl.replaceChildren(...rows);
  }

  function toggleDock(forceState) {
    const currentlyOpen = computeEffectiveOpen();
    const next = typeof forceState === "boolean" ? forceState : !currentlyOpen;
    userOverride = next;
    syncDockState();
    if (next && activeTab === "history") {
      byId("historySearch")?.focus();
    }
    return next;
  }

  function openHistoryAndFocus() {
    userOverride = true;
    setDockTab("history");
    syncDockState();
    byId("historySearch")?.focus();
  }

  function openMemoryTab() {
    userOverride = true;
    setDockTab("memory");
    syncDockState();
  }

  function closeDrawerIfOpen() {
    if (dockEl && dockEl.classList.contains("is-drawer") && !dockEl.classList.contains("hidden")) {
      userOverride = false;
      syncDockState();
      return true;
    }
    return false;
  }

  toggleBtn?.addEventListener("click", () => toggleDock());
  closeDrawerBtn?.addEventListener("click", () => toggleDock(false));
  dockBackdrop?.addEventListener("click", () => toggleDock(false));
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

  window.addEventListener("resize", () => {
    if (isMiniMode && window.innerWidth >= 540 && userOverride === false) {
      userOverride = null;
    }
    syncDockState();
  });

  setDockTab("history");
  syncDockState();

  return {
    sync: syncDockState,
    resetOverride: () => {
      userOverride = null;
      syncDockState();
    },
    toggle: toggleDock,
    openHistory: openHistoryAndFocus,
    openMemory: openMemoryTab,
    closeDrawerIfOpen,
    renderMemory: renderDockMemory,
    isOpen: () => computeEffectiveOpen(),
  };
}
