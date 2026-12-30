/* Portable Calculator Tool — Main Application Bootstrap (M4-B v1.2.0)
 * - Zero-fetch static i18n (Desktop connect-src 'none' proof)
 * - 4 Mode Tabs: Standard | Scientific | Date | Percentage + Mini Pop-Out (Ctrl+Shift+M)
 * - Spacious Notebook-Inspired Desktop Sidebar Rail + Tool-Scoped History Default
 * - Sub-50ms Incremental IndexedDB History (2,000 unprotected + 2,000 protected caps)
 * - Coalesced ~800ms Auto-Save + Manual Save + Retention + BroadcastChannel live sync
 * - Two-Store Undo Toast, Shared Note Modal, JSON Bundle Export/Import & CSV Formula Defense
 */

import { bindDiagnostics } from "./diagnostics-ui.js";
import { engineCall, fullHistoryResult, historyPreview, historySnapshot, getEngineMeta, getEngineMode, getEngineHealth, initEngine } from "./engine.js";
import { savedWarnings } from "./tools/scientific-errors.js";
import { sameSavedRequest } from "./tools/history-request.js";
import { drawSignature, savedWorksheetSource, worksheetApproximate, worksheetPreview, worksheetRelation } from "./tools/worksheet.js";
import { drawGuideParagraph } from "./tools/worksheet-view.js";
import { graphInputs, graphWorkingLines, savedFunctionGraph } from "./tools/function-recall.js";
import { graphDiagnosticLabel } from "./tools/graph-answers.js";
import { connectDesktop } from "./desktop-session.js";
import { byId, copyToClipboard, downloadTextFile, el, installCompositionHandling, percentageText, trapTabKey } from "./dom.js";
import { platformCapabilities, observePlatform, unsupportedPlatform } from "./platform-capabilities.js";
import { offerMiniMigration } from "./mini-migration.js";
import { planInstrumentSession } from "./tools/instrument-session.js";
import { fitMiniTabs, fitScientificMini, isFittedScientificMini } from "./mini-windows.js";
import {
  LOCALE_META,
  applyI18nToDom,
  formatLocalTimeHHMM,
  getCurrentLocale,
  getDigitsMode,
  localizeDigits,
  loadI18n,
  normalizeLocale,
  setDigitsMode,
  setLocale,
  t,
  tp,
} from "./i18n.js";
import { applyTheme, initThemeSystem, normalizeThemePreference, onThemeChange } from "./theme.js";
import { initSpecimenView } from "./specimen.js";
import { ImportRefusal, importFailedText, importRefusedText } from "./import-reasons.js";
import {
  MAX_BUNDLE_IMPORT_BYTES,
  MAX_COUNTDOWNS,
  MAX_HISTORY_PROTECTED,
  MAX_HISTORY_UNPROTECTED,
  buildExportBundle,
  buildHistoryCsv,
  gaveNoVerdict,
  isProtectedEntry,
  normalizeRetentionDays,
  preflightExportBundle,
  pruneHistoryByRetention,
  validateImportBundle,
} from "./storage-core.js";
import {
  commitCountdownEdit,
  DEFAULT_COUNTDOWNS,
  DEFAULT_SETTINGS,
  DEFAULT_STATE,
  clearCorruptDoc,
  deleteHistoryRowsChecked,
  restoreDeletedHistory,
  exportGeometryFigures,
  getAllStoreStatuses,
  getLastHistoryError,
  getStoreStatus,
  importNeedsUndo,
  importCountdowns,
  importGeometryFigures,
  initializePortableSettings,
  loadAllNotesMap,
  projectLocalValues,
  readStoredCountdowns,
  readStoredSettings,
  recoverInterruptedImport,
  runImport,
  loadDoc,
  loadHistoryEntries,
  loadMemoryBank,
  loadNote,
  patchHistoryEntry,
  pruneExpiredHistoryEntries,
  putHistoryEntriesBatch,
  putHistoryEntry,
  readChangedHistory,
  readHistoryIds,
  saveDoc,
  saveMemoryBank,
  saveSettings,
  saveNote,
  saveNotes,
} from "./storage.js";
import { getMarkMeta } from "./marks.js";
import { createShortcutRegistry, isEditableTarget } from "./shortcuts.js";
import { initNoteModal } from "./notes-ui.js";
import { initStandardTool } from "./tools/standard.js";
import { initScientificTool } from "./tools/scientific.js";
import { initProgrammerTool } from "./tools/programmer.js";
import { initUnitsTool } from "./tools/units.js";
import { initDateTool } from "./tools/date.js";
import { initPercentTool } from "./tools/percent.js";
import { initModals } from "./modals.js";
import {
  applyContrastPref,
  applyTextScale,
  getA11yPrefs,
  initA11yPrefs,
  normalizeContrastPref,
  readContrastMirror,
  normalizeTextScale,
} from "./a11y-prefs.js";
import { initFindPalette, paletteFold } from "./palette.js";
import { mountIcon } from "./icons.js";
import { initHistoryDock } from "./history-dock.js";
import {
  FOCUS_PRESETS,
  applyWorkspacePrefsToDom,
  normalizeFocusProfile,
  normalizeHistoryDockMode,
  resolveVisibleTools,
  sciFinishChoice,
  sciStartChoice,
  sciStartEdits,
} from "./focus-profiles.js";

const FALLBACK_APP_VERSION = "3.0.0-beta.1";
const AUTO_SAVE_DEBOUNCE_MS = 800;
const HISTORY_PAGE_SIZE = 60;
const LS_MINI_BASIC_HIST = "pcalc:mini-basic-hist";
const LS_MINI_BASIC_W = "pcalc:mini-basic-w";
const LS_MINI_BASIC_H = "pcalc:mini-basic-h";
const LS_MINI_SCI_W = "pcalc:mini-sci-w";
const LS_MINI_SCI_H = "pcalc:mini-sci-h";
const MINI_BASIC_DEFAULT_W = 380;
const MINI_BASIC_WIDE_W = 655;
const MINI_BASIC_DEFAULT_H = 590;
const MINI_HIST_THRESHOLD = 540;
const RAW_I18N_KEY_RE =
  /\b(?:app|tool|nav|action|date|percent|history|notes|settings|about|calc|marks|shortcuts|label|rail|std|sci|prog|units|graph|specimen|plural|palette|a11y|focus|window|dock|manual)\.[a-zA-Z0-9_.]+\b/;

const STANDARD_NAV = [
  { href: "#card-standard", key: "nav.standard", calc: "standard", dot: "" },
  { href: "#stdMemoryPanel", key: "nav.stdMemory", calc: "stdMemory", dot: "rail-dot-secondary" },
  { href: "#historySection", key: "nav.history", calc: "history", dot: "rail-dot-milestone" },
];

const SCIENTIFIC_NAV = [
  { href: "#card-scientific", key: "nav.scientific", calc: "scientific", dot: "" },
  { href: "#sciMemoryPanel", key: "nav.sciMemory", calc: "sciMemory", dot: "rail-dot-secondary" },
  { href: "#historySection", key: "nav.history", calc: "history", dot: "rail-dot-milestone" },
];

const PROGRAMMER_NAV = [
  { href: "#card-programmer", key: "nav.progKeypad", calc: "programmer", dot: "" },
  { href: "#progBitPanel", key: "nav.progBits", calc: "progBits", dot: "rail-dot-secondary" },
  { href: "#historySection", key: "nav.history", calc: "history", dot: "rail-dot-milestone" },
];

const UNITS_NAV = [
  { href: "#card-units", key: "nav.unitLength", calc: "length", dot: "" },
  { href: "#card-units", key: "nav.unitMass", calc: "mass", dot: "rail-dot-secondary" },
  { href: "#card-units", key: "nav.unitTemperature", calc: "temperature", dot: "rail-dot-deadline" },
  { href: "#card-units", key: "nav.unitArea", calc: "area", dot: "rail-dot-milestone" },
  { href: "#card-units", key: "nav.unitVolume", calc: "volume", dot: "rail-dot-work" },
  { href: "#card-units", key: "nav.unitSpeed", calc: "speed", dot: "rail-dot-personal" },
  { href: "#card-units", key: "nav.unitTime", calc: "time", dot: "rail-dot-secondary" },
  { href: "#card-units", key: "nav.unitData", calc: "data", dot: "rail-dot-milestone" },
  { href: "#card-units", key: "nav.unitEnergy", calc: "energy", dot: "" },
  { href: "#card-units", key: "nav.unitPower", calc: "power", dot: "rail-dot-urgent" },
  { href: "#card-units", key: "nav.unitPressure", calc: "pressure", dot: "rail-dot-work" },
  { href: "#card-units", key: "nav.unitAngle", calc: "angle", dot: "rail-dot-personal" },
  { href: "#historySection", key: "nav.history", calc: "history", dot: "rail-dot-milestone" },
];

const GRAPHING_NAV = [
  { href: "#card-graph-plot", key: "nav.graphPlot", calc: "graph-plot", dot: "" },
  { href: "#graphFunctionsPanel", key: "nav.graphFunctions", calc: "graph-functions", dot: "rail-dot-secondary" },
  { href: "#card-graph-table", key: "nav.graphTable", calc: "graph-table", dot: "rail-dot-milestone" },
  { href: "#historySection", key: "nav.history", calc: "history", dot: "rail-dot-personal" },
];

const DATE_NAV = [
  { href: "#card-countdown", key: "nav.countdown", calc: "countdown", dot: "" },
  { href: "#card-between", key: "nav.between", calc: "between", dot: "rail-dot-secondary" },
  { href: "#card-add", key: "nav.add", calc: "add", dot: "rail-dot-milestone" },
  { href: "#card-business", key: "nav.business", calc: "business", dot: "rail-dot-work" },
  { href: "#card-age", key: "nav.age", calc: "age", dot: "rail-dot-personal" },
  { href: "#card-info", key: "nav.info", calc: "info", dot: "rail-dot-secondary" },
  { href: "#historySection", key: "nav.history", calc: "history", dot: "rail-dot-milestone" },
];

const PERCENT_NAV = [
  { href: "#card-change", key: "nav.change", calc: "change", dot: "" },
  { href: "#card-percent", key: "nav.percent", calc: "percent", dot: "rail-dot-secondary" },
  { href: "#card-what", key: "nav.what", calc: "what", dot: "rail-dot-milestone" },
  { href: "#card-discount", key: "nav.discount", calc: "discount", dot: "rail-dot-personal" },
  { href: "#card-base", key: "nav.base", calc: "base", dot: "rail-dot-work" },
  { href: "#card-markup", key: "nav.markup", calc: "markup", dot: "rail-dot-secondary" },
  { href: "#card-tax", key: "nav.tax", calc: "tax", dot: "" },
  { href: "#card-tip", key: "nav.tip", calc: "tip", dot: "rail-dot-milestone" },
  { href: "#historySection", key: "nav.history", calc: "history", dot: "rail-dot-milestone" },
];

const TOOL_LABEL_KEYS = {
  standard: "tool.standard",
  scientific: "tool.scientific",
  programmer: "tool.programmer",
  units: "tool.units",
  graphing: "tool.graphing",
  date: "tool.date",
  percent: "tool.percent",
};

const HISTORY_LABEL_KEYS = new Map(
  [...UNITS_NAV, ...DATE_NAV, ...PERCENT_NAV].map(({ calc, key }) => [calc, key])
);
const INSTRUMENT_LABEL_KEYS = {
  runmat: "sci.run", graph: "sci.graph", table: "sci.table", equation: "sci.equation",
  matrix: "sci.matrix", vector: "sci.matrix", stats: "sci.stat",
};

function historyLabel(entry) {
  const key = INSTRUMENT_LABEL_KEYS[historySnapshot(entry)?.mode] ||
    HISTORY_LABEL_KEYS.get(entry.calculator) || TOOL_LABEL_KEYS[entry.calculator];
  return key ? t(key) : entry.calculator;
}

const VALID_TOOLS = new Set(["standard", "scientific", "programmer", "units", "graphing", "date", "percent"]);

function makeEntryId() {
  return "h-" + Array.from(crypto.getRandomValues(new Uint32Array(4)), (word) =>
    word.toString(16).padStart(8, "0")).join("");
}

function showRescueView(reason) {
  window.pcalcOpening?.finish();
  delete document.documentElement.dataset.settingsPending;
  const rescue = byId("rescuePanel");
  const detail = byId("rescueDetail");
  const main = byId("mainWorkspace");
  if (detail) detail.textContent = String(reason || "WebAssembly engine unavailable.");
  if (rescue) rescue.classList.remove("hidden");
  if (main) main.classList.add("hidden");
  document.documentElement.dataset.engineReady = "error";
}

function visibleTool(tool, visible) {
  const tab = tool === "graphing" ? "scientific" : tool;
  return visible.includes(tab) ? tool : visible[0] || tool;
}

// Start the two background images before the first expensive layout.
// The single-file edition already carries them in its inline stylesheet.
function prepareInstrumentFinish(tool, settings) {
  if ((tool !== "scientific" && tool !== "graphing") || !document.querySelector("script[data-split-styles]") ||
      matchMedia("(forced-colors: active)").matches) return;
  const finish = sciFinishChoice(settings);
  const ready = ["shell", "caps"].map(part => {
    const image = new Image();
    image.src = "./materials/agy-" + finish + "-" + part + ".webp";
    return image.decode?.();
  });
  // Budget at most 40 ms alongside the progress frame. A missing or slow
  // decorative image must never hold a calculator behind the splash.
  return new Promise(resolve => {
    const guard = setTimeout(resolve, 40);
    const finishWait = () => { clearTimeout(guard); resolve(); };
    Promise.all(ready).then(finishWait, finishWait);
  });
}

// Leave the controls out of layout while painting the last progress stage.
// A suspended tab or WebView may withhold animation frames indefinitely.
async function prepareWorkspace(opening, tool, settings) {
  const finishReady = prepareInstrumentFinish(tool, settings);
  opening?.advance(5, true);
  if (opening?.visible() && !document.hidden && performance.now() >= 500) {
    await new Promise(resolve => {
      let afterFrame;
      const frame = requestAnimationFrame(() => { afterFrame = setTimeout(done, 0); });
      const fallback = setTimeout(done, 120);
      function done() {
        cancelAnimationFrame(frame);
        clearTimeout(afterFrame);
        clearTimeout(fallback);
        resolve();
      }
    });
  }
  if (finishReady) await finishReady;
  document.documentElement.removeAttribute("data-boot-wait");
}

async function detectLaunchContext() {
  const params = new URLSearchParams(window.location.search || "");
  let mini = params.get("mini") === "1" || params.get("mini") === "true";
  const rawView = (params.get("view") || "").trim().toLowerCase();
  let view = VALID_TOOLS.has(rawView) ? rawView : null;
  let theme = normalizeThemePreference(params.get("theme"));
  let lang = normalizeLocale(params.get("lang"));
  const rawDigits = (params.get("digits") || "").trim().toLowerCase();
  const digits = rawDigits === "arabic-indic" || rawDigits === "latin" ? rawDigits : null;
  const rawHist = (params.get("hist") || "").trim().toLowerCase();
  const miniHist =
    rawHist === "1" || rawHist === "true"
      ? true
      : rawHist === "0" || rawHist === "false"
        ? false
        : null;
  let scale = normalizeTextScale(params.get("scale"));
  let contrast = normalizeContrastPref(params.get("contrast"));
  const specimen =
    params.get("specimen") === "1" ||
    params.get("specimen") === "true" ||
    window.location.hash === "#/specimen";
  let alwaysOnTop = false;
  let desktopTray = false;

  const invoke = window.__TAURI__?.core?.invoke;
  if (typeof invoke === "function") {
    try {
      const cfg = await invoke("get_launch_config");
      if (cfg && typeof cfg === "object") {
        if (cfg.mini) mini = true;
        desktopTray = cfg.desktopTray === true;
        if (!view && typeof cfg.view === "string" && VALID_TOOLS.has(cfg.view)) {
          view = cfg.view;
        }
        // A promoted or secondary Mini gets its own explicit flags in
        // its route. The original process may have started hours earlier.
        if (!mini && !theme && typeof cfg.theme === "string") {
          const parsedTheme = normalizeThemePreference(cfg.theme);
          if (parsedTheme) theme = parsedTheme;
        }
        if (!mini && !lang && typeof cfg.lang === "string") {
          const parsedLang = normalizeLocale(cfg.lang);
          if (parsedLang) lang = parsedLang;
        }
        if (!scale && typeof cfg.scale === "string") scale = normalizeTextScale(cfg.scale);
        if (!contrast && typeof cfg.contrast === "string") contrast = normalizeContrastPref(cfg.contrast);
        if (typeof cfg.alwaysOnTop === "boolean") {
          alwaysOnTop = cfg.alwaysOnTop;
        }
      }
    } catch {
      // ignore if command unavailable
    }
  }
  const legacyMiniSlot = /^(?:[1-9]|[1-4]\d|50)$/.test(params.get("mini") || "");
  const rejectedMini = (mini || legacyMiniSlot) && platformCapabilities().miniWindows === "unavailable";
  if (rejectedMini) {
    const route = new URL(window.location.href);
    for (const key of ["mini", "slot", "hist"]) route.searchParams.delete(key);
    route.searchParams.set("view", "scientific");
    window.history.replaceState(window.history.state, "", route.href);
    mini = false;
    view = "scientific";
  }
  return { mini, rejectedMini: rejectedMini ? unsupportedPlatform() : null, view, theme, lang, digits, miniHist, scale, contrast, specimen, alwaysOnTop, desktopTray };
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
    const stdCheck = await engineCall("calc.standard.eval", {
      keys: ["2", "0", "0", "add", "1", "0", "percent", "equals"],
    });
    const sciCheck = await engineCall("calc.scientific.eval", {
      expression: "sin(30) + cos(90) + tan(45)",
      angleUnit: "deg",
    });
    const progCheck = await engineCall("prog.eval", {
      keys: [{ set_width: { width: "byte" } }, { set_radix: { radix: "hex" } }, "f", "f"],
    });
    const unitsCheck = await engineCall("units.convert", {
      category: "temperature",
      from: "C",
      to: "F",
      value: "100",
    });
    const graphCheck = await engineCall("graph.sample", {
      functions: [{ id: "f1", expression: "x^2 - 4", enabled: true }],
      xMin: -10,
      xMax: 10,
      yMin: -10,
      yMax: 10,
      pixelWidth: 200,
    });
    const bodyText = document.body?.innerText || "";
    const rawKeyMatch = bodyText.match(RAW_I18N_KEY_RE);
    const i18nClean = !rawKeyMatch;
    const ok =
      sentinel === "portable-calc-smoke-test" &&
      versions.ok === "true" &&
      versions.result?.api === 1 &&
      dateCheck.ok === "true" &&
      dateCheck.result?.totalDays === 365 &&
      pctCheck.ok === "true" &&
      pctCheck.result?.label === "20.00% increase" &&
      stdCheck.ok === "true" &&
      stdCheck.result?.display === "220" &&
      sciCheck.ok === "true" &&
      sciCheck.result?.value === "1.5" &&
      progCheck.ok === "true" &&
      progCheck.result?.readouts?.decSigned === "-1" &&
      unitsCheck.ok === "true" &&
      unitsCheck.result?.value === "212" &&
      graphCheck.ok === "true" &&
      graphCheck.result?.curves?.[0]?.roots?.length === 2 &&
      i18nClean;
    await invoke("report_smoke_result", {
      ok,
      detail: ok
        ? "app=" + versions.result.app + " date=365d pct=20.00% std=220 sci=1.5 prog=-1 units=212F graph=2r i18n=clean"
        : JSON.stringify({ versions, dateCheck, pctCheck, stdCheck, sciCheck, progCheck, unitsCheck, graphCheck, rawKeyMatch }),
    });
  } catch (err) {
    try {
      await invoke("report_smoke_result", { ok: false, detail: String(err) });
    } catch {
      // ignore
    }
  }
}

async function registerServiceWorkerIfServed(save) {
  if (platformCapabilities().hostClass !== "browser_pwa" || !navigator.serviceWorker ||
      !["http:", "https:"].includes(location.protocol)) return;
  try {
    const workers = navigator.serviceWorker;
    const registration = await workers.register("./sw.js");
    const message = el("span", { text: t("platform.updateReady"), dataset: { i18n: "platform.updateReady" } });
    const button = el("button", { type: "button", className: "utility-btn", text: t("platform.saveReload"),
      dataset: { i18n: "platform.saveReload" } });
    const notice = el("section", { className: "settings-status", attrs: { role: "status" } }, [message, button]);
    let offered = null;
    let requested = null;
    const available = () => {
      const next = registration.waiting;
      // WebKit can briefly expose the first installation as waiting while
      // it takes control. An update must replace a distinct active worker.
      return next?.state === "installed" && registration.active?.state === "activated" &&
        workers.controller && workers.controller !== next && registration.active !== next ? next : null;
    };
    const offer = () => {
      const next = available();
      if (next === offered) return;
      offered = next;
      if (!next) {
        notice.remove();
        return;
      }
      message.dataset.i18n = "platform.updateReady";
      message.textContent = t("platform.updateReady");
      button.disabled = false;
      if (!notice.isConnected) byId("miniLaunchStatus").after(notice);
    };
    const watch = () => {
      registration.installing?.addEventListener("statechange", offer);
      offer();
    };
    registration.waiting?.addEventListener("statechange", offer);
    registration.addEventListener("updatefound", watch);
    watch();
    workers.addEventListener("controllerchange", () => {
      if (requested && workers.controller === requested) location.reload();
      else offer();
    });
    workers.addEventListener("message", event => {
      if (requested && event.source === requested && event.data === "pcalc-other-tabs") {
        requested = null;
        button.disabled = false;
        message.dataset.i18n = "platform.otherTabs";
        message.textContent = t("platform.otherTabs");
      }
    });
    button.addEventListener("click", async () => {
      const target = offered;
      if (!target || available() !== target) return offer();
      button.disabled = true;
      let saved = false;
      try { saved = await save(); } catch { /* Keep the current session. */ }
      if (target !== offered || available() !== target) return offer();
      if (!saved) {
        button.disabled = false;
        message.dataset.i18n = "platform.saveFailed";
        message.textContent = t("platform.saveFailed");
        return;
      }
      requested = target;
      target.postMessage("pcalc-activate-saved");
    });
  } catch { /* Offline use and file-based boot remain available. */ }
}

// The route a cold native Mini opens with, as built by the desktop shell.
const PROMOTED_MINI_ROUTE =
  /^\?mini=1&slot=(?:[1-9]|[1-4]\d|50)&view=(?:standard|scientific)(?:&[A-Za-z]+=[A-Za-z0-9-]+)*$/;

// A pre-warmed standby Mini parks here, hidden, before it reads any setting,
// history row or slot session. Promotion hands it the route a cold Mini would
// have opened with, so the rest of boot runs unchanged on current data.
async function awaitMiniPromotion() {
  const invoke = window.__TAURI__?.core?.invoke;
  if (typeof invoke !== "function" || !new URLSearchParams(window.location.search).has("standby")) return;
  let promotion;
  try {
    promotion = await invoke("mini_standby_wait");
  } catch {
    // Retired at shutdown: stay parked until the window closes.
    await new Promise(() => {});
  }
  if (!promotion || typeof promotion.route !== "string" || !PROMOTED_MINI_ROUTE.test(promotion.route)) return;
  window.history.replaceState(null, "", window.location.pathname + promotion.route);
  window.pcalcPrepaint?.();
  performance.mark("pcalc:mini-promoted");
}

// A frame callback can fire before WebView2 has composited any content.
// Wait for both the mounted layout and a contentful paint where supported.
// The timer also handles runtimes that suspend hidden-window frame callbacks.
function revealNativeWindow(opening = false) {
  const invoke = window.__TAURI__?.core?.invoke;
  if (typeof invoke !== "function") return;
  let sent = false;
  let layout = false;
  let painted = false;
  let observer;
  const ready = reason => {
    if (sent) return;
    sent = true;
    clearTimeout(timer);
    observer?.disconnect();
    if (opening) {
      if (window.pcalcOpening?.visible()) invoke("window_ready").catch(() => {});
      return;
    }
    performance.mark("pcalc:reveal-" + reason);
    if (document.body.classList.contains("is-mini-mode")) performance.mark("pcalc:mini-ready");
    invoke("window_ready").catch(() => {});
  };
  const canObserve = window.PerformanceObserver?.supportedEntryTypes?.includes("paint");
  // A new Windows profile can spend more than half a second compiling
  // shaders. A fully suspended host needs a short fallback instead.
  const timer = setTimeout(() => ready("timeout"),
    canObserve && document.visibilityState === "visible" ? 1200 : 250);
  if (canObserve) {
    observer = new PerformanceObserver(entries => {
      if (!entries.getEntriesByName("first-contentful-paint").length) return;
      painted = true;
      performance.mark("pcalc:content");
      if (layout) ready("paint");
    });
    observer.observe({ type: "paint", buffered: true });
  }
  document.body.getBoundingClientRect();
  document.fonts.ready.then(() => requestAnimationFrame(() => requestAnimationFrame(() => {
    layout = true;
    performance.mark("pcalc:layout");
    if (painted || !observer) ready("layout");
  })));
}

let diagnosticPanel;
async function boot() {
  installCompositionHandling();
  observePlatform();
  const nativeWindows = platformCapabilities().miniWindows === "available";
  for (const template of document.querySelectorAll("template[data-native-controls]")) {
    if (nativeWindows) template.replaceWith(template.content);
    else template.remove();
  }
  await awaitMiniPromotion();
  const opening = window.pcalcOpening;
  const showProgress = () => revealNativeWindow(true);
  if (nativeWindows) {
    if (opening?.visible()) showProgress();
    else window.addEventListener("pcalc-opening-visible", showProgress, { once: true });
  }
  opening?.advance(2);
  if (window.pcalcStyles && !await window.pcalcStyles) {
    window.pcalcStartupHelp();
    if (nativeWindows) revealNativeWindow();
    return;
  }
  const shell = document.getElementById("pctPendingShell");
  if (shell) {
    // Without prepaint there is no stylesheet watcher. Wait for a pending
    // print-media sheet, then require both styles before exposing controls.
    if (!window.pcalcStyles) {
      const launchStyle = document.querySelector('link[rel="stylesheet"][href="./styles/launch.css"]');
      const workspace = document.querySelector("link[data-workspace-style]");
      // A failed request may leave a sheet object whose rules cannot be read.
      function styled() {
        try {
          return Boolean(launchStyle?.sheet?.cssRules.length && workspace?.sheet?.cssRules.length);
        } catch {
          return false;
        }
      }
      if (!styled() && document.readyState !== "complete") {
        await new Promise(resolve => window.addEventListener("load", resolve, { once: true }));
      }
      if (!styled()) {
        document.documentElement.dataset.engineReady = "error";
        const retry = document.querySelector("#pctFirstWait [data-script-retry]");
        retry.setAttribute("visibility", "visible");
        retry.querySelector("a").focus();
        if (nativeWindows) revealNativeWindow();
        return;
      }
      workspace.media = "all";
    }
    shell.replaceWith(...shell.childNodes);
  }
  // A parked Mini has no session. Start measuring only on promotion.
  try {
    diagnosticPanel = bindDiagnostics(() => {
      const capabilities = platformCapabilities();
      return {
        host: capabilities.hostClass, layout: capabilities.layoutClass,
        engine: getEngineMode(), workerRestarts: getEngineHealth().restartCount,
        version: getEngineMeta()?.app || FALLBACK_APP_VERSION,
        protectedDocuments: getAllStoreStatuses().filter(status => status.readOnly).length,
      };
    });
  } catch {
    // A reporting failure cannot prevent calculation.
    byId("diagnosticSection")?.setAttribute("hidden", "");
  }
  const launch = await detectLaunchContext();
  for (const template of document.querySelectorAll("template[data-desktop-session]")) {
    if (launch.desktopTray) template.replaceWith(template.content);
    else template.remove();
  }
  initThemeSystem(launch.theme || null, { persistLocal: !launch.theme });
  initA11yPrefs({ scale: launch.scale, contrast: launch.contrast });
  await loadI18n(launch.lang || null, launch.digits || null, { persistLocal: false });
  applyI18nToDom(document);
  document.title = t("app.pageTitle");
  const paintedLocale = document.documentElement.lang;
  const paintedDigits = document.documentElement.dataset.digits;

  const isMiniMode = Boolean(launch.mini);
  let miniPinned = Boolean(launch.alwaysOnTop);
  let specimenOpen = Boolean(launch.specimen) && !isMiniMode;
  document.body.classList.toggle("is-mini-mode", isMiniMode);
  document.body.classList.toggle("is-tauri-desktop", Boolean(window.__TAURI__));
  document.documentElement.dataset.surface = isMiniMode ? "mini" : "main";

  // The shell glyphs follow CSS tokens. Keep the current maximize/restore glyph on theme changes.
  mountIcon(byId("paletteBtnIcon"), "find", 23);
  mountIcon(byId("settingsBtnIcon"), "gear", 15);
  mountIcon(byId("manualTopIcon"), "manual", 14);
  mountIcon(byId("dockToggleIcon"), "clock", 15);
  mountIcon(byId("miniPinIcon"), "pin", 14);
  mountIcon(byId("miniHistoryIcon"), "clock", 14);
  mountIcon(byId("clearHistoryTrashIcon"), "trash", 15);
  mountIcon(byId("winMinGlyph"), "winMin", 11);
  mountIcon(byId("winMaxGlyph"), "winMax", 11);
  mountIcon(byId("winCloseGlyph"), "winClose", 11);
  mountIcon(byId("miniWinMinGlyph"), "winMin", 10);
  mountIcon(byId("miniWinMaxGlyph"), "winMax", 10);
  mountIcon(byId("miniWinCloseGlyph"), "winClose", 10);

  // Wire custom frameless desktop window chrome (decorations: false on Tauri)
  (function wireFramelessChrome() {
    const invoke = window.__TAURI__?.core?.invoke;
    if (typeof invoke !== "function") return;
    const minBtn = byId("winMinBtn");
    const maxBtn = byId("winMaxBtn");
    const closeBtn = byId("winCloseBtn");
    const miniMinBtn = byId("miniWinMinBtn");
    const miniMaxBtn = byId("miniWinMaxBtn");
    const miniCloseBtn = byId("miniWinCloseBtn");
    const syncMaxGlyph = async () => {
      try {
        const maximized = Boolean(await invoke("window_is_maximized"));
        mountIcon(byId("winMaxGlyph"), maximized ? "winRestore" : "winMax", 11);
        mountIcon(byId("miniWinMaxGlyph"), maximized ? "winRestore" : "winMax", 10);
      } catch {
        // ignore
      }
    };
    minBtn?.addEventListener("click", () => { invoke("window_minimize").catch(() => {}); });
    miniMinBtn?.addEventListener("click", () => { invoke("window_minimize").catch(() => {}); });
    maxBtn?.addEventListener("click", async () => {
      try {
        const maximized = Boolean(await invoke("window_toggle_maximize"));
        mountIcon(byId("winMaxGlyph"), maximized ? "winRestore" : "winMax", 11);
      } catch {
        // ignore
      }
    });
    miniMaxBtn?.addEventListener("click", async () => {
      try {
        const maximized = Boolean(await invoke("window_toggle_maximize"));
        mountIcon(byId("miniWinMaxGlyph"), maximized ? "winRestore" : "winMax", 10);
      } catch {
        // ignore
      }
    });
    closeBtn?.addEventListener("click", () => { invoke("window_close").catch(() => {}); });
    miniCloseBtn?.addEventListener("click", () => {
      invoke(isMiniMode ? "close_mini_window" : "window_close").catch(() => {});
    });
    for (const regionId of ["desktopTitlebar", "miniHeaderBar"]) {
      const region = byId(regionId);
      if (!region) continue;
      region.addEventListener("mousedown", (ev) => {
        if (ev.button !== 0) return;
        if (ev.target.closest("button, a, input, select, textarea, [role='tab']")) return;
        if (ev.detail === 2) {
          invoke("window_toggle_maximize").then(syncMaxGlyph).catch(() => {});
          return;
        }
        invoke("window_start_dragging").catch(() => {});
      });
    }
    let captionTimer;
    window.addEventListener("resize", () => {
      clearTimeout(captionTimer);
      captionTimer = setTimeout(syncMaxGlyph, 120);
    });
    syncMaxGlyph();
  })();
  function showMiniLaunchStatus(error) {
    delete document.documentElement.dataset.settingsPending;
    const status = byId("miniLaunchStatus");
    const reason = String(error?.message || error);
    const key = { mini_limit: "mini.limit", mini_locks: "mini.lockSupport" }[reason];
    status.textContent = t(key || "mini.unavailable");
    status.classList.remove("hidden");
  }
  if (launch.rejectedMini || history.state?.importedMini) {
    const notice = byId("miniLaunchStatus");
    notice.dataset.i18n = launch.rejectedMini ? "platform.miniRoute" : "platform.miniImported";
    notice.textContent = t(notice.dataset.i18n);
    if (history.state?.importedMini) history.replaceState({ ...history.state, importedMini: false }, "");
    notice.classList.remove("hidden");
  }

  try {
    opening?.advance(3);
    await initEngine();
  } catch (err) {
    showRescueView(t("diagnostic.boot"));
    diagnosticPanel?.rescue("engine_start");
    if (nativeWindows) revealNativeWindow();
    await runTauriSmokeTestIfRequested();
    return;
  }

  opening?.advance(4);
  const importRecovery = await recoverInterruptedImport();
  let [settings, state, countdownsDoc, histLoad] = await Promise.all([
    initializePortableSettings(readContrastMirror()),
    loadDoc("state", DEFAULT_STATE),
    loadDoc("countdowns", DEFAULT_COUNTDOWNS),
    loadHistoryEntries(),
  ]);
  // Track writes already underway when a Windows close request arrives.
  // Only the originating window should commit its pending work.
  const pendingWrites = new Set();
  function trackWrite(operation) {
    if (launch.desktopTray) {
      pendingWrites.add(operation);
      const done = () => pendingWrites.delete(operation);
      operation.then(done, done);
    }
    return operation;
  }

  function writeSettings(fields) {
    return trackWrite(commitSettings(fields));
  }
  async function commitSettings(fields) {
    const saved = await saveSettings(fields);
    if (!saved) return false;
    for (const key of Object.keys(fields)) settings[key] = saved[key];
    // An older read cannot undo this window's successful edit. If a read
    // is in progress, repeat it to include other fields changed by a peer.
    if (displayReading) reconcileDisplayPreferences();
    return true;
  }
  const settingsStatus = getStoreStatus("settings");
  const hasDurableContrast = settingsStatus.status === "ok" && settingsStatus.schemaVersion === 2;
  applyContrastPref(launch.contrast || (hasDurableContrast ? settings.contrast : readContrastMirror()) || "high", {
    persistLocal: !launch.contrast && hasDurableContrast,
  });
  let activeTool = isMiniMode
    ? (launch.view || settings.miniDefaultMode) === "scientific" ? "scientific" : "standard"
    : launch.view || (VALID_TOOLS.has(state.lastRoute) ? state.lastRoute : "date");
  const firstTool = isMiniMode ? activeTool : visibleTool(activeTool, resolveVisibleTools(settings));
  await prepareWorkspace(opening, firstTool, settings);
  // Delay the native surface until the requested view has mounted.
  if (!nativeWindows) delete document.documentElement.dataset.settingsPending;
  let historyEntries = histLoad.entries;

  if (!settings.dateCalendar) settings.dateCalendar = structuredClone(DEFAULT_SETTINGS.dateCalendar);
  if (!settings.cardLayouts) settings.cardLayouts = structuredClone(DEFAULT_SETTINGS.cardLayouts);
  if (!settings.historyMode) settings.historyMode = "auto";
  if (!settings.theme) settings.theme = "terminal";
  if (!settings.language) settings.language = "en";
  if (!settings.digits) settings.digits = "latin";
  if (!settings.miniDefaultMode) settings.miniDefaultMode = "standard";
  settings.focusProfile = normalizeFocusProfile(settings.focusProfile);
  settings.historyDock = normalizeHistoryDockMode(settings.historyDock);
  if (!Array.isArray(settings.visibleTools)) settings.visibleTools = [];
  if (typeof settings.tactileKeys !== "boolean") settings.tactileKeys = true;
  if (typeof settings.confirmCountdownEdit !== "boolean") settings.confirmCountdownEdit = true;
  if (!Array.isArray(countdownsDoc.items)) countdownsDoc.items = [];

  applyWorkspacePrefsToDom(settings, { persistLocal: true });

  // Apply persisted theme/language/digits unless explicitly overridden by CLI/query flag
  if (!launch.theme) {
    applyTheme(settings.theme, { persistLocal: true });
  }
  if (!launch.lang) {
    setLocale(settings.language, { persistLocal: true });
  }
  if (!launch.digits) {
    setDigitsMode(settings.digits, { persistLocal: true });
  }
  if (paintedLocale !== document.documentElement.lang || paintedDigits !== document.documentElement.dataset.digits) {
    applyI18nToDom(document);
    document.title = t("app.pageTitle");
  }

  // Apply retention policy on boot (only unprotected entries; never if read-only)
  // Not while an unfinished import still waits to be undone, here or in another
  // window. The period stored now can be the shorter one of that import.
  // Only a period that Settings offers prunes; any other stored value keeps history ("Forever").
  const retentionDays = normalizeRetentionDays(settings.historyRetentionDays);
  // The rows deleted here. Other windows are told once the sync channel below is open.
  let cleanedAtStartup = [];
  if (!getStoreStatus("history").readOnly && retentionDays && importRecovery !== "busy" && importRecovery !== "pending" && importRecovery !== "unknown") {
    const pruned = pruneHistoryByRetention(historyEntries, retentionDays);
    if (pruned.prunedIds.length > 0) {
      // Another window may keep, change or remove one of these rows first. Delete only rows
      // that still qualify when the write commits, then show what storage holds.
      const { deletedIds } = await pruneExpiredHistoryEntries(pruned.prunedIds, retentionDays);
      cleanedAtStartup = deletedIds;
      const reloaded = await loadHistoryEntries().catch(() => null);
      const removed = new Set(deletedIds);
      // A failed read must not empty the list: keep the rows read before, less those removed.
      historyEntries = !reloaded || reloaded.status.status === "unreadable"
        ? historyEntries.filter((row) => !removed.has(row.id))
        : reloaded.entries;
    }
  }

  let sharedMemoryBank = loadMemoryBank();
  let scientificTool = null;
  let historyVisibleLimit = HISTORY_PAGE_SIZE;
  const expandedWorkingIds = new Set();
  const pendingParentByCard = new Map();
  let latestRestore = 0;
  const autoSaveTimers = new Map();
  let pendingUndo = null;
  let undoHideTimer = null;

  // Cross-window live history sync (Web/PWA BroadcastChannel)
  let syncChannel = null;
  let historyRefresh = Promise.resolve();
  function mergeChangedRows(ids, rows) {
    const replaced = new Set(ids);
    historyEntries = historyEntries.filter((row) => !replaced.has(row.id));
    for (const row of rows) {
      // A clock change or a concurrent save can put a new row behind the newest row.
      const index = historyEntries.findIndex((item) => item.timestampMs <= row.timestampMs);
      historyEntries.splice(index < 0 ? historyEntries.length : index, 0, row);
    }
    renderHistory(true);
  }
  // removedIds: rows this window has just deleted, which stay out of the list even when the
  // read fails (as after the clean-up at start-up).
  async function refreshHistory(ids, removedIds = []) {
    if (ids && !window.__TAURI__ && !getStoreStatus("history").readOnly) {
      try {
        mergeChangedRows(ids, await readChangedHistory(ids));
        return;
      } catch {
        // Recheck store status with the normal load path after a failed read.
      }
    }
    const wasReadOnly = getStoreStatus("history").readOnly;
    const reloaded = await loadHistoryEntries();
    // Redraw the banner also when a read succeeds again, so that it stops saying otherwise.
    if (reloaded.status.readOnly || wasReadOnly) renderStoreSafetyBanner();
    // One failed read must not empty the list, or a backup made from it.
    if (reloaded.status.status === "unreadable" && historyEntries.length > 0) {
      if (removedIds?.length > 0) {
        const removed = new Set(removedIds);
        historyEntries = historyEntries.filter((row) => !removed.has(row.id));
        renderHistory();
      }
      return;
    }
    historyEntries = reloaded.entries;
    renderHistory();
  }
  function reloadSharedHistory(ids, removedIds = []) {
    historyRefresh = historyRefresh.then(() => refreshHistory(ids, removedIds), () => refreshHistory(ids, removedIds));
    return historyRefresh;
  }
  // Read History again before deleting from it by hand. A failed read deletes nothing and says so.
  async function freshHistoryList() {
    await reloadSharedHistory();
    if (!getStoreStatus("history").readOnly) return true;
    showImportStatus(t("store.historyWriteFailed"), true);
    return false;
  }
  // A delete by hand that wrote nothing: a note that cannot be read says so; then show storage.
  function deleteRefused(unconfirmedRows = [], kind = "delete") {
    // The save's answer was lost and History couldn't be read back: the rows may be gone. Offer
    // Undo for them (it puts back only what a finished read shows missing); no count, no notice
    // to other windows.
    if (unconfirmedRows?.length) {
      showImportStatus(t("store.historyWriteFailed"), true);
      showUndoToast({ kind, entries: unconfirmedRows, notes: [], label: t("store.historyWriteFailed") });
      return reloadSharedHistory();
    }
    if (getLastHistoryError() === "note_read_only") showImportStatus(t("note.errorReadOnly"), true);
    // A save whose answer was lost and could not be read back: say that it may not have worked.
    else if (getLastHistoryError() === "unconfirmed") showImportStatus(t("store.historyWriteFailed"), true);
    return reloadSharedHistory();
  }
  // A browser window can miss a change message: it has no BroadcastChannel, or its tab was
  // frozen. When it is shown or focused again, compare the stored row ids with the list (a read
  // of the keys only) and read everything again only if they differ or the last read failed.
  async function checkStoredHistory() {
    const status = getStoreStatus("history");
    if (status.status === "unreadable") return refreshHistory();
    if (status.readOnly) return;
    let storedIds;
    try {
      storedIds = await readHistoryIds();
    } catch {
      return refreshHistory();
    }
    const shown = new Set(historyEntries.map((row) => row.id));
    if (storedIds.length !== historyEntries.length || storedIds.some((id) => !shown.has(id))) await refreshHistory();
  }
  function catchUpHistory() {
    historyRefresh = historyRefresh.then(checkStoredHistory, checkStoredHistory);
    return historyRefresh;
  }
  if (typeof BroadcastChannel === "function") {
    try {
      syncChannel = new BroadcastChannel("pcalc-sync-v1");
      syncChannel.addEventListener("message", async (ev) => {
        if (ev.data?.type === "mini_default" && ["standard", "scientific"].includes(ev.data.mode)) {
          settings.miniDefaultMode = ev.data.mode;
          const miniSel = byId("settingsMiniModeSelect");
          if (miniSel) miniSel.value = ev.data.mode;
          document.querySelectorAll("#settingsMiniModeToggle [data-mini-mode-choice]").forEach((btn) => {
            const on = btn.dataset.miniModeChoice === ev.data.mode;
            btn.classList.toggle("active", on);
            btn.setAttribute("aria-pressed", String(on));
          });
        }
        if (ev.data && ev.data.type === "history_updated") {
          const ids = ev.data.ids;
          await reloadSharedHistory(Array.isArray(ids) && ids.length <= 64 && ids.every((id) => typeof id === "string") ? ids : null);
        }
        if (ev.data && ev.data.type === "memory_updated" && ev.data.bank) {
          setSharedMemoryBank(ev.data.bank, { persist: false, broadcast: false });
        }
      });
    } catch {
      syncChannel = null;
    }
  }

  function notifyHistorySync(ids) {
    try {
      syncChannel?.postMessage({ type: "history_updated", ids });
    } catch {
      // ignore
    }
  }
  // The clean-up at start-up ran before the channel was open.
  if (cleanedAtStartup.length > 0) notifyHistorySync(cleanedAtStartup);

  // Reload on focus as well, including if the other desktop window closed before broadcasting.
  if (window.__TAURI__) {
    window.addEventListener("focus", async () => {
      await reloadSharedHistory();
    });
  }
  // A browser window catches up when it is shown or focused again (see checkStoredHistory).
  if (!window.__TAURI__) {
    const catchUpWhenShown = () => {
      if (document.visibilityState !== "hidden") catchUpHistory();
    };
    window.addEventListener("focus", catchUpWhenShown);
    document.addEventListener("visibilitychange", catchUpWhenShown);
  }

  // Always-visible precision terminal App Footer
  const meta = getEngineMeta();
  const mode = getEngineMode();
  function updateFooterText() {
    const f = byId("appFooter");
    if (f && meta) {
      const label = mode === "tauri" ? "v" + meta.app + " · Native Rust" : "v" + meta.app + " · WASM";
      f.textContent = t("app.footer", { version: label });
    }
  }
  updateFooterText();

  // Store safety banner (read-only-on-doubt / newer schema / corrupt recovery)
  const storeBanner = byId("storeSafetyBanner");
  let importNotice = { undone: "import.interrupted", pending: "import.undoPending", unknown: "import.storageUnavailable" }[importRecovery];
  function renderStoreSafetyBanner() {
    if (!storeBanner) return;
    const issues = getAllStoreStatuses().filter((s) => s.readOnly);
    if (issues.length === 0 && !importNotice) {
      storeBanner.classList.add("hidden");
      storeBanner.replaceChildren();
      return;
    }
    const items = issues.map((st) => {
      const text =
        st.status === "newer"
          ? t("store.newerNotice", { name: st.name, version: String(st.schemaVersion || "?") })
          : st.backup
            ? t("store.corruptNotice", { name: st.name, backup: st.backup })
            : t("store.unreadableNotice", { name: st.name });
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
              await reloadSharedHistory();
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
    if (importNotice) {
      const closeBtn = el("button", { type: "button", className: "calc-btn", text: t("window.close") });
      closeBtn.addEventListener("click", () => {
        importNotice = null;
        renderStoreSafetyBanner();
      });
      items.unshift(el("div", { className: "store-banner-row" }, [
        el("span", { className: "store-banner-text", text: t(importNotice) }), closeBtn,
      ]));
    }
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
    // History may be unreadable only for now: read it again, and keep the offer if it still is.
    if (getStoreStatus("history").readOnly) await reloadSharedHistory();
    if (getStoreStatus("history").readOnly) {
      showUndoToast(snap);
      return false;
    }

    // Puts back only what is still missing: an entry brought back meanwhile (an import) keeps its
    // own row and note. Pressing Undo again after a failure is safe.
    const result = await restoreDeletedHistory(snap.entries || [], snap.notes || []);
    if (!result.ok) {
      showImportStatus(t("store.historyWriteFailed"), true);
      // Only what is still missing stays on offer.
      const left = new Set(result.leftIds ?? (snap.entries || []).map((entry) => entry.id));
      showUndoToast({
        ...snap,
        entries: (snap.entries || []).filter((entry) => left.has(entry.id)),
        notes: (snap.notes || []).filter((noteDoc) => left.has(noteDoc.id)),
      });
      await reloadSharedHistory();
      return false;
    }
    await reloadSharedHistory();
    notifyHistorySync();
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
  const historyScopeBadge = byId("historyScopeBadge");
  const historyAutoBadge = byId("historyAutoBadge");
  const historySearch = byId("historySearch");
  const historyModeFilter = byId("historyModeFilter");
  const historyFilter = byId("historyFilter");
  const historyImportStatus = byId("historyImportStatus");
  const importFileInput = byId("importFileInput");
  const scopeThisBtn = byId("historyScopeThisBtn");
  const scopeAllBtn = byId("historyScopeAllBtn");
  const scopePinnedBtn = byId("historyScopePinnedBtn");

  // Default to tool-scoped history ("current" = This tool)
  if (historyModeFilter) historyModeFilter.value = "current";

  function syncHistoryModeBadge() {
    if (!historyAutoBadge) return;
    const isAuto = settings.historyMode !== "manual";
    historyAutoBadge.textContent = isAuto ? t("history.modeAutoBadge") : t("history.modeManualBadge");
    historyAutoBadge.classList.toggle("is-auto", isAuto);
  }

  function syncHistoryScopeButtons() {
    const scope = historyModeFilter?.value || "current";
    if (scopeThisBtn) {
      const on = scope === "current";
      scopeThisBtn.classList.toggle("active", on);
      scopeThisBtn.setAttribute("aria-pressed", String(on));
    }
    if (scopeAllBtn) {
      const on = scope === "all";
      scopeAllBtn.classList.toggle("active", on);
      scopeAllBtn.setAttribute("aria-pressed", String(on));
    }
    if (scopePinnedBtn) {
      const on = scope === "pinned";
      scopePinnedBtn.classList.toggle("active", on);
      scopePinnedBtn.setAttribute("aria-pressed", String(on));
    }
    if (historyScopeBadge) {
      if (scope === "current") {
        historyScopeBadge.textContent = t(TOOL_LABEL_KEYS[activeTool] || "tool.date");
      } else if (scope === "all") {
        historyScopeBadge.textContent = t("history.scopeAllTools");
      } else if (scope === "pinned") {
        historyScopeBadge.textContent = t("history.scopePinned");
      } else {
        historyScopeBadge.textContent = t(TOOL_LABEL_KEYS[scope] || "tool.date");
      }
    }
  }

  function setHistoryScope(nextScope) {
    if (!historyModeFilter) return;
    historyModeFilter.value = nextScope;
    historyVisibleLimit = HISTORY_PAGE_SIZE;
    syncHistoryScopeButtons();
    syncHistoryFilterOptions();
    renderHistory();
  }

  scopeThisBtn?.addEventListener("click", () => setHistoryScope("current"));
  scopeAllBtn?.addEventListener("click", () => setHistoryScope("all"));
  scopePinnedBtn?.addEventListener("click", () => setHistoryScope("pinned"));

  function syncHistoryFilterOptions() {
    const rawScope = historyModeFilter?.value || "current";
    const effectiveScope = rawScope === "current" ? activeTool : rawScope;
    const opts = [el("option", { value: "all", text: t("label.allCalculators") })];
    let items = [];
    if (effectiveScope === "date") {
      items = DATE_NAV;
    } else if (effectiveScope === "percent") {
      items = PERCENT_NAV;
    } else if (effectiveScope === "standard") {
      items = [{ calc: "standard", key: "tool.standard" }];
    } else if (effectiveScope === "scientific") {
      items = [{ calc: "scientific", key: "tool.scientific" }, { calc: "graphing", key: "tool.graphing" }];
    } else if (effectiveScope === "programmer") {
      items = [{ calc: "programmer", key: "tool.programmer" }];
    } else if (effectiveScope === "units") {
      items = UNITS_NAV.filter((x) => x.calc !== "history");
    } else if (effectiveScope === "graphing") {
      items = [{ calc: "graphing", key: "tool.graphing" }];
    } else {
      items = [
        { calc: "standard", key: "tool.standard" },
        { calc: "scientific", key: "tool.scientific" },
        { calc: "programmer", key: "tool.programmer" },
        ...UNITS_NAV.filter((x) => x.calc !== "history"),
        { calc: "graphing", key: "tool.graphing" },
        ...DATE_NAV.filter((x) => x.calc !== "history"),
        ...PERCENT_NAV.filter((x) => x.calc !== "history"),
      ];
    }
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
      const header = card.querySelector(".calc-card-header");
      if (header) header.insertAdjacentElement("afterend", banner);
      else if (parentEntry.tool === "percent") card.prepend(banner);
    }
    const cancelBtn = el("button", {
      type: "button",
      className: "link-btn",
      text: t("action.cancel"),
    });
    const cardKey = parentEntry.tool + ":" + parentEntry.calculator;
    const link = pendingParentByCard.get(cardKey);
    cancelBtn.addEventListener("click", () => {
      if (link) link.entry = null;
      if (pendingParentByCard.get(cardKey) === link) pendingParentByCard.delete(cardKey);
      banner.remove();
    });
    banner.replaceChildren(
      el("span", {
        className: "lineage-text",
        text: t("history.rerunBanner", { expr: historyFormula(parentEntry) }),
      }),
      cancelBtn
    );
  }

  // Keep saved records intact. Display the same unambiguous spelling
  // that Calculate will restore, including in the working steps.
  function historyFormula(entry, line = entry.expression) {
    if (entry.tool !== "scientific") return line;
    const input = historySnapshot(entry)?.inputs || entry.inputs;
    return input?.expression ? savedWorksheetSource(line, input) : line;
  }
  function renderWorkingPanel(entry) {
    const ref = entry.ref && typeof entry.ref === "object" ? entry.ref : null;
    const snapshot = historySnapshot(entry);
    const input = snapshot?.inputs || entry.inputs;
    const graph = entry.tool === "scientific" && savedFunctionGraph(input);
    // Older rows used an equals sign for a sampled point or showed the
    // previous scalar Ans for list results. Rebuild from the snapshot alone.
    const special = entry.tool === "scientific" && snapshot?.mode === "runmat" &&
      typeof input?.special === "string" && input.special;
    const lines = graph ? graphWorkingLines(graph, input.expression, snapshot?.result ?? entry.result,
      graphInputs(input.expression, input.angleUnit, input.ans, input.capsule?.bindingsSnapshot)) :
      special ? [(input.expression || entry.expression) + worksheetRelation(input.capsule) + worksheetPreview(special)] :
      snapshot?.steps?.length ? snapshot.steps :
      Array.isArray(ref?.traceLines) && ref.traceLines.length > 0
        ? ref.traceLines
        : [entry.expression + " → " + entry.result];
    const listItems = entry.tool === "units" && unitsTool
      ? unitsTool.traceRows(lines, entry.inputs).map(row => el("li", {}, [row]))
      : lines.map((line, index) => {
        if (graph) return el("li", { text: localizeDigits(line), attrs: { dir: "auto" } });
        if (entry.tool === "graphing" && index >= 2) {
          const label = graphDiagnosticLabel(String(line), t);
          if (label !== line) return el("li", { text: label, attrs: { dir: "auto" } });
        }
        const item = el("li", { className: "num-ltr", text: historyFormula(entry, String(line)) });
        return entry.tool === "percent" ? percentageText(item) : item;
      });
    const metaNodes = [];
    if (graph || entry.tool === "percent") {
      const copy = el("button", { type: "button", className: "utility-btn", text: t("action.copySteps") });
      const status = el("span", { attrs: { role: "status" } });
      copy.addEventListener("click", async () => {
        const text = (graph ? [...lines, ...savedWarnings(input.capsule)] : lines).join("\n");
        const ok = await copyToClipboard(text);
        status.textContent = ok ? t("action.copied") : t("sci.copyFailed");
        if (ok) window.setTimeout(() => { status.textContent = ""; }, 1800);
      });
      metaNodes.push(el("div", { className: "working-copy" }, [copy, status]));
    }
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

  let visibleHistoryRows = new Map();
  let matchingHistoryEntries = [];
  let historyProtectedCount = 0;
  let historyUnprotectedCount = 0;
  let historyRenderedFilter = null;
  let historyMoreBtn = null;
  let historyMoreRemaining = 0;
  function canRestoreHistoryEntry(entry) {
    return !isMiniMode || ["standard", "scientific", "graphing"].includes(entry.tool);
  }

  function focusRestoredCard(card) {
    card.classList.remove("card-collapsed");
    card.scrollIntoView({ block: "nearest" });
    const editor = Array.from(card.querySelectorAll("input:not([disabled]), textarea:not([disabled]), select:not([disabled])"))
      .find((field) => field.getClientRects().length > 0);
    if (!editor) card.tabIndex = -1;
    (editor || card).focus({ preventScroll: true });
    card.classList.add("card-restored");
    window.setTimeout(() => card.classList.remove("card-restored"), 900);
  }

  // Shared by the History row "restore" button and the Find palette.
  async function restoreHistoryEntry(entry, recalculate = false) {
    if (!canRestoreHistoryEntry(entry)) return null;
    const request = ++latestRestore;
    if (entry.tool !== activeTool) {
      setActiveTool(entry.tool, true);
    }
    const cardKey = entry.tool + ":" + entry.calculator;
    const previousParent = pendingParentByCard.get(cardKey);
    const link = { entry };
    pendingParentByCard.set(cardKey, link);
    let cardId = null;
    if (entry.tool === "date") cardId = await dateTool.restoreEntry(entry);
    else if (entry.tool === "percent") cardId = await percentTool.restoreEntry(entry);
    else if (entry.tool === "standard") cardId = await standardTool.restoreEntry(entry);
    else if (entry.tool === "scientific") cardId = await scientificTool.restoreEntry(entry, recalculate);
    else if (entry.tool === "programmer") cardId = await programmerTool.restoreEntry(entry);
    else if (entry.tool === "units") cardId = await unitsTool.restoreEntry(entry);
    else if (entry.tool === "graphing") {
      const input = historySnapshot(entry)?.inputs || entry.inputs || {};
      const graphApp = ["polar","parametric"].includes(input.plotType) ? "projected" : "graph";
      scientificTool.setMode(input.instrumentApp || graphApp);
      await graphingTool.restoreEntry(entry, { recalculate, angleUnit: scientificTool.settings().angleUnit });
      if (input.capsule && !recalculate) scientificTool.showOriginal(entry);
      cardId = "card-scientific";
    }
    if (cardId === false) {
      if (pendingParentByCard.get(cardKey) !== link) return null;
      // Matrix could not preserve a draft. Expose the refusal without
      // linking the next calculation to a row that never opened.
      if (previousParent) pendingParentByCard.set(cardKey, previousParent);
      else pendingParentByCard.delete(cardKey);
      if (request === latestRestore) {
        historyDock?.dismissForRestore();
        document.getElementById("sci-matrix-full")?.focus();
      }
      return null;
    }
    // Recalculate can save the answer and consume its parent before returning.
    // Only a newer restore should take over the drawer and keyboard focus.
    if (cardId && request === latestRestore) {
      if (pendingParentByCard.get(cardKey) === link) setCardLineageIndicator(cardId, entry);
      const card = byId(cardId);
      // A drawer can cover the entire workspace. Only dismiss it once
      // the restored card exists and its tool is still the visible one.
      if (card && !card.closest(".tool-view.hidden")) {
        historyDock?.dismissForRestore();
        focusRestoredCard(card);
      }
    }
    return cardId;
  }

  // Bring a History row into view and flash it (used after a palette restore).
  function highlightHistoryRow(entryId) {
    const row = historyList?.querySelector('[data-entry-id="' + CSS.escape(String(entryId)) + '"]');
    if (!row) return false;
    row.classList.add("is-highlighted");
    window.setTimeout(() => row.classList.remove("is-highlighted"), 1600);
    return true;
  }

  function historyHaystack(entry) {
    const raw = entry.expression || "";
    const display = /\bRanNorm#/i.test(raw) ? historyFormula(entry) : raw;
    return (
      raw.toLowerCase() + (display !== raw ? " " + display.toLowerCase() : "") +
      " " +
      (entry.result || "").toLowerCase() +
      " " +
      historyLabel(entry).toLowerCase() +
      " " +
      (entry.note?.headline || "").toLowerCase()
    );
  }

  function currentHistoryFilter() {
    const rawModeFilter = historyModeFilter?.value || "current";
    return {
      modeFilter: rawModeFilter === "current" ? activeTool : rawModeFilter,
      calcFilter: historyFilter.value || "all",
      query: (historySearch?.value || "").trim().toLowerCase(),
    };
  }

  function entryMatchesHistoryFilter(entry, filter, isProtected) {
    if (filter.modeFilter === "pinned") {
      if (!isProtected) return false;
    } else if (filter.modeFilter !== "all") {
      if (entry.tool !== filter.modeFilter && !(entry.tool === "graphing" && filter.modeFilter === "scientific")) {
        return false;
      }
    }
    if (filter.calcFilter !== "all" && entry.calculator !== filter.calcFilter) return false;
    if (filter.query && !historyHaystack(entry).includes(filter.query)) return false;
    return true;
  }

  function updateHistoryHeaderCounts(matchedLength) {
    historyCount.textContent = t("label.historyCountCap", {
      total: historyEntries.length,
      prot: historyProtectedCount,
      maxProt: MAX_HISTORY_PROTECTED,
      unprot: historyUnprotectedCount,
      maxUnprot: MAX_HISTORY_UNPROTECTED,
    });
    const dockStatusEl = byId("dockHistoryStatusText");
    if (dockStatusEl) {
      const modeBadgeText = settings.historyMode !== "manual" ? t("history.modeAutoBadge") : t("history.modeManualBadge");
      dockStatusEl.textContent = modeBadgeText + " · " + matchedLength + " / " + historyEntries.length;
    }
    if (historySection) {
      historySection.dataset.totalEntries = String(historyEntries.length);
    }
  }

  function ensureHistoryMoreButton(remaining) {
    if (remaining <= 0) {
      if (historyMoreBtn) {
        historyMoreBtn.remove();
        historyMoreBtn = null;
        historyMoreRemaining = 0;
      }
      return null;
    }
    if (!historyMoreBtn) {
      historyMoreBtn = el("button", {
        type: "button",
        className: "history-load-more",
        text: t("history.loadMore", { count: remaining }),
      });
      historyMoreBtn.addEventListener("click", () => {
        historyVisibleLimit += HISTORY_PAGE_SIZE;
        renderHistory(true);
      });
      historyMoreRemaining = remaining;
    } else if (historyMoreRemaining !== remaining) {
      historyMoreBtn.textContent = t("history.loadMore", { count: remaining });
      historyMoreRemaining = remaining;
    }
    return historyMoreBtn;
  }

  function buildHistoryRow(entry, isLatest) {
    const isExpanded = expandedWorkingIds.has(entry.id);
    const isProtected = isProtectedEntry(entry);
    const markMeta = getMarkMeta(entry.mark);

    const pinBtn = el("button", {
      type: "button",
      className: entry.pinned ? "hcard-star-btn is-pinned" : "hcard-star-btn",
      text: entry.pinned ? "★" : "☆",
      attrs: {
        "aria-pressed": String(Boolean(entry.pinned)),
        "aria-label": entry.pinned ? t("action.unpin") : t("action.pin"),
        title: entry.pinned ? t("action.unpin") : t("action.pin"),
      },
    });
    pinBtn.addEventListener("click", async () => {
      if (getStoreStatus("history").readOnly) return;
      const nextPinned = !entry.pinned;
      if (!await patchHistoryEntry(entry.id, { pinned: nextPinned })) {
        if (getLastHistoryError() === "protected_cap_reached") {
          showImportStatus(t("history.protectedCapReached", { max: MAX_HISTORY_PROTECTED }), true);
          return;
        }
        return reloadSharedHistory();
      }
      await reloadSharedHistory();
      notifyHistorySync();
    });

    const workingBtn = el("button", {
      type: "button",
      className: isExpanded ? "hcard-icon-btn is-active" : "hcard-icon-btn",
      text: "≡",
      attrs: {
        "aria-expanded": String(isExpanded),
        "aria-label": t("action.showWorking"),
        title: t("action.showWorking"),
      },
    });
    workingBtn.addEventListener("click", () => {
      if (expandedWorkingIds.has(entry.id)) expandedWorkingIds.delete(entry.id);
      else expandedWorkingIds.add(entry.id);
      renderHistory();
    });

    const input = historySnapshot(entry)?.inputs || entry.inputs;
    const capsule = input?.capsule;
    const graph = entry.tool === "scientific" && savedFunctionGraph(input);
    const restoreBtn = el("button", {
      type: "button",
      className: "hcard-replay-btn",
      text: capsule ? t("math.restore") : t("action.restore"),
      attrs: {
        "aria-label": capsule ? t("math.restore") : t("action.editRerunAria", { calc: historyLabel(entry) }),
        title: capsule ? t("math.restore") : t("action.editRerun"),
      },
    });
    restoreBtn.disabled = !canRestoreHistoryEntry(entry);
    restoreBtn.addEventListener("click", () => restoreHistoryEntry(entry));

    const replay = capsule ? el("button", { type: "button", className: "hcard-replay-btn", text: graph ? t("graph.recalculateCurrent") : t("math.recalculate"),
      attrs: { title: graph ? t("graph.recalculateCurrent") : t("action.editRerun") } }) : null;
    replay?.addEventListener("click", () => restoreHistoryEntry(entry, true));
    const noteBtn = el("button", {
      type: "button",
      className: entry.note ? "hcard-icon-btn has-note" : "hcard-icon-btn",
      text: "✎",
      dataset: { noteEntry: entry.id },
      attrs: {
        "aria-label": entry.note ? t("action.editNote") : t("action.addNote"),
        title: entry.note ? t("action.editNote") : t("action.addNote"),
      },
    });
    noteBtn.addEventListener("click", (ev) => {
      noteModal.openNoteEditor({
        targetType: "history",
        relatedTrigger: () => Array.from(historyList.querySelectorAll("[data-note-entry]"))
          .find(button => button.dataset.noteEntry === entry.id),
        id: entry.id,
        targetTitle: historyLabel(entry),
        targetValue: historyFormula(entry),
        existingLink: entry.note,
        trigger: ev.currentTarget,
        onCommitted: async () => {
          await reloadSharedHistory();
          notifyHistorySync();
        },
      });
    });

    const copyBtn = el("button", {
      type: "button",
      className: "hcard-icon-btn copy-btn",
      text: "⧉",
      attrs: {
        "aria-label": t("action.copy"),
        title: t("action.copy"),
      },
    });
    copyBtn.addEventListener("click", () => {
      const value = fullHistoryResult(entry);
      const warnings = savedWarnings(capsule, value);
      copyToClipboard([value, ...warnings].join("\n"), copyBtn, "⧉", "✓");
    });

    const delBtn = el("button", {
      type: "button",
      className: "hcard-icon-btn hcard-del-btn",
      text: "×",
      attrs: {
        "aria-label": t("action.deleteHistoryItem"),
        title: t("action.deleteHistoryItem"),
      },
    });
    delBtn.addEventListener("click", async () => {
      if (getStoreStatus("history").readOnly) return;
      // The row as storage holds it now: another window may have noted, marked or pinned it.
      const fresh = await freshHistoryList();
      if (!fresh) return;
      if (!historyEntries.some((x) => x.id === entry.id)) return;
      // The row and its note go together; Undo gets them exactly as they were removed.
      const { ok, rows, notes: notesSnap, unconfirmedRows } = await deleteHistoryRowsChecked([entry.id]);
      if (!ok) return deleteRefused(unconfirmedRows, "delete");
      expandedWorkingIds.delete(entry.id);
      await reloadSharedHistory(null, rows.map((row) => row.id));
      if (rows.length === 0) return;
      notifyHistorySync();
      showUndoToast({
        kind: "delete",
        entries: rows,
        notes: notesSnap,
        label: notesSnap.length > 0 ? t("undo.deletedWithNote") : t("undo.deletedEntry"),
      });
    });

    const headTags = [
      el("span", { className: "history-calc", text: historyLabel(entry) }),
    ];
    if (markMeta) {
      headTags.push(
        el("span", {
          className: "history-mark " + markMeta.className,
          text: markMeta.glyph,
          attrs: { title: t(markMeta.labelKey) },
        })
      );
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
      headTags.push(lineageBtn);
    }

    const formula = historyFormula(entry);
    const guide = entry.tool === "scientific" && input?.expression ? drawSignature(formula) : "";
    const expression = el("div", { className: "history-inputs num-ltr", text: formula });
    // A labeled probability already keeps its relation beside the value.
    // Do not prefix it again or turn a strict upper bound into an estimate.
    const labeledProbability = input?.workbench === "distribution" && /\) (?:≈|=|<) /.test(entry.result);
    const approximate = entry.tool === "scientific" && !labeledProbability && worksheetApproximate(capsule, graph);
    const result = el("div", { className: "history-result num-ltr", text: (approximate ? "≈ " : "") + historyPreview(entry) });
    if (entry.tool === "percent") {
      percentageText(expression);
      percentageText(result);
    }
    const rowBody = [
      el("div", { className: "history-card-head" }, [
        el("div", { className: "history-card-tags" }, headTags),
        pinBtn,
      ]),
      el("div", { className: "history-card-body" }, [
        expression,
        result,
        ...(guide ? [el("div", { className: "sheet-draw-hint" }, [
          el("bdi", { text: localizeDigits(guide), attrs: { dir: "ltr" } }),
          drawGuideParagraph(formula, input.capsule?.nextSeries),
        ])] : []),
        ...savedWarnings(capsule, entry.result).map(warning => el("div", { text: warning })),
      ]),
      el("div", { className: "history-card-foot" }, [
        el("span", { className: "history-time num-ltr", text: formatLocalTimeHHMM(entry.timestampMs) }),
        el("div", { className: "history-row-actions" }, [workingBtn, noteBtn, copyBtn, delBtn, restoreBtn, replay]),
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

    const rowClasses = ["history-item"];
    if (isProtected) rowClasses.push("is-protected");
    if (isLatest) rowClasses.push("is-latest");
    if (isExpanded) rowClasses.push("is-expanded");

    return el(
      "div",
      {
        className: rowClasses.join(" "),
        dataset: { entryId: entry.id },
      },
      rowBody
    );
  }

  function prependNewHistoryEntry(entry) {
    // A refresh that ran while this row was being saved may already show it.
    if (historyEntries.some((row) => row.id === entry.id)) {
      mergeChangedRows([entry.id], [entry]);
      return;
    }
    const filter = currentHistoryFilter();
    const filterStable =
      historyRenderedFilter &&
      historyRenderedFilter.modeFilter === filter.modeFilter &&
      historyRenderedFilter.calcFilter === filter.calcFilter &&
      historyRenderedFilter.query === filter.query;
    const isNewest = historyEntries.length === 0 || (historyEntries[0].timestampMs || 0) <= (entry.timestampMs || 0);
    if (!filterStable || !isNewest) {
      mergeChangedRows([entry.id], [entry]);
      return;
    }

    historyEntries.unshift(entry);
    scientificTool?.onHistoryUpdated();
    const isProtected = isProtectedEntry(entry);
    if (isProtected) historyProtectedCount += 1;
    else historyUnprotectedCount += 1;

    if (!entryMatchesHistoryFilter(entry, filter, isProtected)) {
      updateHistoryHeaderCounts(matchingHistoryEntries.length);
      return;
    }

    const prevFirst = matchingHistoryEntries.length > 0 ? visibleHistoryRows.get(matchingHistoryEntries[0]) : null;
    matchingHistoryEntries.unshift(entry);
    updateHistoryHeaderCounts(matchingHistoryEntries.length);

    if (prevFirst) prevFirst.classList.remove("is-latest");
    const row = buildHistoryRow(entry, true);
    visibleHistoryRows.set(entry, row);

    if (matchingHistoryEntries.length === 1) {
      historyList.replaceChildren(row);
    } else {
      historyList.insertBefore(row, historyList.firstChild);
      if (visibleHistoryRows.size > historyVisibleLimit) {
        const droppedEntry = matchingHistoryEntries[historyVisibleLimit];
        const droppedRow = visibleHistoryRows.get(droppedEntry);
        if (droppedRow) {
          droppedRow.remove();
          visibleHistoryRows.delete(droppedEntry);
        }
      }
    }

    const remaining = matchingHistoryEntries.length - Math.min(matchingHistoryEntries.length, historyVisibleLimit);
    const moreBtn = ensureHistoryMoreButton(remaining);
    if (moreBtn && moreBtn.parentNode !== historyList) {
      historyList.appendChild(moreBtn);
    }
  }

  function renderHistory(reuseRows = false) {
    scientificTool?.onHistoryUpdated();
    const filter = currentHistoryFilter();
    historyRenderedFilter = filter;
    if (!reuseRows) {
      historyMoreBtn = null;
      historyMoreRemaining = 0;
    }

    syncHistoryScopeButtons();

    let protectedTotal = 0;
    let unprotectedTotal = 0;
    const matched = [];
    for (const e of historyEntries) {
      const isProtected = isProtectedEntry(e);
      if (isProtected) protectedTotal += 1;
      else unprotectedTotal += 1;
      if (entryMatchesHistoryFilter(e, filter, isProtected)) {
        matched.push(e);
      }
    }

    historyProtectedCount = protectedTotal;
    historyUnprotectedCount = unprotectedTotal;
    matchingHistoryEntries = matched;
    updateHistoryHeaderCounts(matched.length);

    if (matched.length === 0) {
      visibleHistoryRows.clear();
      historyMoreBtn = null;
      historyMoreRemaining = 0;
      historyList.replaceChildren(
        el("div", {
          className: "history-empty",
          text: historyEntries.length === 0 ? t("label.historyEmpty") : t("label.historyNoMatch"),
        })
      );
      return;
    }

    const slice = matched.slice(0, historyVisibleLimit);
    const nextVisibleRows = new Map();
    const rows = slice.map((entry, idx) => {
      // Saving one calculation leaves the other visible entries and their controls intact.
      const previous = reuseRows && visibleHistoryRows.get(entry);
      if (previous) {
        previous.classList.toggle("is-latest", idx === 0);
        nextVisibleRows.set(entry, previous);
        return previous;
      }
      const row = buildHistoryRow(entry, idx === 0);
      nextVisibleRows.set(entry, row);
      return row;
    });
    visibleHistoryRows = nextVisibleRows;

    const remaining = matched.length - slice.length;
    const moreBtn = ensureHistoryMoreButton(remaining);
    if (moreBtn) rows.push(moreBtn);

    if (reuseRows) {
      let next = historyList.firstChild;
      for (const row of rows) {
        if (row === next) next = next.nextSibling;
        else historyList.insertBefore(row, next);
      }
      while (next) {
        const stale = next;
        next = next.nextSibling;
        stale.remove();
      }
    } else {
      historyList.replaceChildren(...rows);
    }
  }

  function recordHistory(fields) {
    return trackWrite(commitHistory(fields));
  }
  async function commitHistory({
    tool,
    calculator,
    expression,
    result,
    inputs,
    instrumentState = null,
    ref = null,
    mark = null,
    savedBy = "manual",
    surface = isMiniMode ? "mini" : "main",
    // A Date answer can arrive after another History row has been reopened.
    parentLink = pendingParentByCard.get(tool + ":" + calculator),
    // Clear can also arrive after a Date answer starts validation, before the store sees it.
    wasCleared = null,
  }) {
    if (getStoreStatus("history").readOnly) return null;
    const t0 = performance.now();
    const cardKey = tool + ":" + calculator;
    const parentEntry = parentLink?.entry || null;

    const rawExpr = String(expression);
    const rawRes = String(result);
    const entry = {
      id: makeEntryId(),
      tool,
      calculator,
      expression: rawExpr.length <= 512 ? rawExpr : Array.from(rawExpr).slice(0, 512).join(""),
      result: rawRes.length <= 512 ? rawRes : Array.from(rawRes).slice(0, 512).join(""),
      timestampMs: Date.now(),
      pinned: false,
      mark: mark || null,
      savedBy: savedBy === "auto" ? "auto" : "manual",
      surface: surface === "mini" ? "mini" : "main",
      parentId: parentEntry ? parentEntry.id : null,
      note: null,
      ref: instrumentState ? null : ref || null,
      inputs: instrumentState ? null : inputs || null,
      ...(instrumentState ? { [getEngineMeta().historySnapshotField]: instrumentState } : {}),
    };

    const check = await engineCall("history.validate_entry", entry);
    if (wasCleared?.()) return null;
    if (check.ok !== "true") {
      showImportStatus(t("store.historyWriteFailed"), true);
      return null;
    }
    if (instrumentState) entry[getEngineMeta().historySnapshotField] = historySnapshot(check.result);

    const latest = historyEntries[0];
    if (
      latest &&
      latest.tool === entry.tool &&
      latest.calculator === entry.calculator &&
      latest.expression === entry.expression &&
      latest.result === entry.result &&
      fullHistoryResult(latest) === fullHistoryResult(entry) &&
      sameSavedRequest(latest, entry) &&
      JSON.stringify(historySnapshot(latest) || null) === JSON.stringify(historySnapshot(entry) || null) &&
      !entry.parentId
    ) {
      return latest;
    }

    const evictedIds = [];
    if (!await putHistoryEntry(entry, evictedIds)) {
      if (getLastHistoryError() === "protected_cap_reached") {
        showImportStatus(t("history.protectedCapReached", { max: MAX_HISTORY_PROTECTED }), true);
      } else {
        showImportStatus(t("store.historyWriteFailed"), true);
      }
      await reloadSharedHistory();
      return null;
    }
    if (window.__TAURI__) {
      // Native compare-and-save enforces caps against both windows' committed rows.
      await reloadSharedHistory();
    } else {
      await historyRefresh;
      if (evictedIds.length === 0) {
        prependNewHistoryEntry(entry);
      } else {
        mergeChangedRows([entry.id, ...evictedIds], evictedIds.includes(entry.id) ? [] : [entry]);
      }
    }
    if (parentEntry) {
      // A refused write must leave the link in place for a retry.
      parentLink.entry = null;
      if (pendingParentByCard.get(cardKey) === parentLink) {
        pendingParentByCard.delete(cardKey);
        setCardLineageIndicator("card-" + calculator, null);
      }
    }
    notifyHistorySync([entry.id, ...evictedIds]);

    const elapsedMs = Math.round((performance.now() - t0) * 100) / 100;
    if (historySection) {
      historySection.dataset.lastRecordMs = String(elapsedMs);
      historySection.dataset.totalEntries = String(historyEntries.length);
    }
    return entry;
  }

  function cancelAutoSave(cardKey) {
    const timer = autoSaveTimers.get(cardKey)?.timer;
    if (timer) {
      window.clearTimeout(timer);
      autoSaveTimers.delete(cardKey);
    }
    return Boolean(timer);
  }

  function scheduleAutoSave(cardKey, payload) {
    if (settings.historyMode !== "auto" || getStoreStatus("history").readOnly) return;
    cancelAutoSave(cardKey);
    // Reopening a row while an earlier save waits must not link that earlier
    // calculation to the newly opened row. Date already captured its own link.
    const parentLink = Object.hasOwn(payload, "parentLink") ? payload.parentLink : pendingParentByCard.get(cardKey) ?? null;
    const commit = () => {
      autoSaveTimers.delete(cardKey);
      return recordHistory({ ...payload, parentLink, savedBy: "auto" });
    };
    const timer = window.setTimeout(commit, AUTO_SAVE_DEBOUNCE_MS);
    autoSaveTimers.set(cardKey, { timer, commit });
  }

  historySearch?.addEventListener("input", () => {
    historyVisibleLimit = HISTORY_PAGE_SIZE;
    renderHistory();
  });
  historyModeFilter?.addEventListener("change", () => {
    historyVisibleLimit = HISTORY_PAGE_SIZE;
    syncHistoryScopeButtons();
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

  // Stands where the result of an import will appear, until that is known.
  function showImportRunning() {
    const lines = [historyImportStatus, byId("settingsImportStatus")].filter(Boolean).map((status) => {
      status.classList.add("hidden");
      const line = el("div", { className: status.className, attrs: { role: "status" } });
      line.classList.remove("hidden", "is-error");
      status.before(line);
      line.textContent = t("import.running");
      return line;
    });
    return () => lines.forEach((line) => line.remove());
  }

  const sessionPersistBanner = byId("sessionPersistBanner");
  const sessionPersistText = byId("sessionPersistText");
  const sessionPersistExportBtn = byId("sessionPersistExportBtn");
  let lastSessionPersistInfo = { state: "saved", reason: null };

  function renderSessionPersistBanner(info = lastSessionPersistInfo) {
    const next = info || { state: "saved", reason: null };
    document.documentElement.dataset.sessionState = next.state;
    // Moving focus out of Calculate can queue a save between pointerdown
    // and click. Leave Export in place until a retry has an actual outcome.
    if (lastSessionPersistInfo.state === "quota-error" && (next.state === "unsaved" || next.state === "saving")) return;
    lastSessionPersistInfo = next;
    if (!sessionPersistBanner || !sessionPersistText) return;
    // "unsaved" is normal while a save waits, but not when the session cannot be stored at all.
    const degraded = ["quota-error", "conflict", "read-only"].includes(lastSessionPersistInfo.state) ||
      ["invalid_document", "capture_failed"].includes(lastSessionPersistInfo.reason);
    sessionPersistBanner.dataset.state = lastSessionPersistInfo.state;
    sessionPersistBanner.classList.toggle("hidden", !degraded);
    if (!degraded) {
      sessionPersistText.textContent = "";
      return;
    }
    let msgKey = "persist.readOnly";
    if (lastSessionPersistInfo.state === "quota-error") {
      msgKey = lastSessionPersistInfo.reason === "oversize" ? "persist.oversize" : "persist.quotaError";
    } else if (lastSessionPersistInfo.state === "conflict") {
      msgKey = "persist.conflict";
    } else if (lastSessionPersistInfo.reason === "newer_schema") {
      msgKey = "persist.newerSchema";
    }
    sessionPersistText.textContent = t(msgKey);
  }
  sessionPersistExportBtn?.addEventListener("click", () => handleExportJson());

  // Names the parts a backup could not include, in the reader's language.
  function missingFromBackup(notes, figures, countdowns, storedSettings, listFiles) {
    const locked = (name) => getStoreStatus(name).readOnly;
    const storedLists = Object.entries(scientificTool?.snapshotProjectStorage?.().rawLists ?? {});
    const session = scientificTool?.getPersistState?.();
    return [
      !storedSettings && t("action.settings"),
      locked("history") && t("nav.history"),
      (locked("countdowns") || !countdowns) && t("nav.countdown"),
      notes.unreadable > 0 && t("note.modalTitle"),
      figures.unreadable > 0 && t("geo.app"),
      session?.readOnly && ["corrupt", "newer_schema"].includes(session.reason) && t("tool.scientific"),
      storedLists.some(([number, raw]) => raw !== null && !listFiles[number]) && t("lab.lists"),
    ].filter(Boolean).join(", ");
  }

  async function handleExportJson() {
    // Another window may have saved since this one last read the stores.
    await reloadSharedHistory();
    const [notes, storedCountdowns, storedSettings] = await Promise.all([
      loadAllNotesMap(), readStoredCountdowns(), readStoredSettings().catch(() => null),
    ]);
    const figures = exportGeometryFigures();
    const project = {
      projectVersion: 1,
      memoryBank: { slots: sharedMemoryBank.slots.map((s) => ({ ...s })) },
      scientificSession: scientificTool?.captureProjectSession?.() ?? null,
      statListFiles: scientificTool?.exportStatListFiles?.() ?? {},
      geometryFigures: figures.figures,
    };
    const bundle = buildExportBundle({
      appVersion: meta?.app || FALLBACK_APP_VERSION,
      // Defaults in place of an unreadable record would replace good settings
      // when this backup is imported.
      settings: storedSettings,
      countdowns: storedCountdowns || countdownsDoc,
      historyEntries,
      notes: [...notes.map.values()],
      project,
    });
    const preflight = preflightExportBundle(bundle, MAX_BUNDLE_IMPORT_BYTES, scientificTool?.getPersistState?.().nextRevision);
    if (!preflight.ok && !preflight.recoveryOnly) {
      showImportStatus(
        t("export.errorTooLarge", {
          maxMb: Math.round(preflight.maxBytes / (1024 * 1024)),
        }),
        true,
      );
      return;
    }
    const stamp = new Date().toISOString().slice(0, 10);
    downloadTextFile(
      (preflight.recoveryOnly ? "portable-calculator-recovery-" : "portable-calculator-bundle-") + stamp + ".json",
      preflight.json,
      "application/json;charset=utf-8"
    );
    const missing = missingFromBackup(notes, figures, storedCountdowns, storedSettings, project.statListFiles);
    if (preflight.recoveryOnly) {
      const warning = t("export.sessionRecovery");
      if (sessionPersistText && !sessionPersistBanner?.classList.contains("hidden")) sessionPersistText.textContent = warning;
      return showImportStatus(missing ? warning + " " + t("export.incomplete", { names: missing }) : warning, true);
    }
    if (missing) return showImportStatus(t("export.incomplete", { names: missing }), true);
    showImportStatus(
      t("export.jsonDone", {
        history: bundle.counts.history,
        countdowns: bundle.counts.countdowns,
        notes: bundle.counts.notes,
      })
    );
  }

  async function handleExportCsv() {
    await reloadSharedHistory();
    const notes = await loadAllNotesMap();
    const csv = buildHistoryCsv(historyEntries, notes.map, getEngineMeta().historySnapshotField);
    const stamp = new Date().toISOString().slice(0, 10);
    downloadTextFile("portable-calculator-history-" + stamp + ".csv", csv, "text/csv;charset=utf-8");
    const missing = [
      getStoreStatus("history").readOnly && t("nav.history"),
      notes.unreadable > 0 && t("note.modalTitle"),
    ].filter(Boolean).join(", ");
    showImportStatus(missing ? t("export.incomplete", { names: missing }) : t("export.csvDone", { count: historyEntries.length }), Boolean(missing));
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
    const finished = showImportRunning();
    try {
      await importBundleFile(file);
    } finally {
      finished();
    }
  });

  async function importBundleFile(file) {
    if (file.size > MAX_BUNDLE_IMPORT_BYTES) {
      showImportStatus(t("import.errorTooLarge"), true);
      return;
    }
    let validated;
    try {
      validated = await validateImportBundle(await file.text(), engineCall, scientificTool?.getPersistState?.().nextRevision);
    } catch {
      // The file can no longer be read, or the engine is gone.
      validated = { ok: false, unchecked: true };
    }
    if (!validated.ok) {
      showImportStatus(importRefusedText(validated), true);
      return;
    }
    const b = validated.bundle;

    // -----------------------------------------------------------------------
    // UX-06: Preflight ALL merged state & store writability BEFORE mutating!
    // -----------------------------------------------------------------------
    let nextSettings = null;
    if (b.settings) {
      if (getStoreStatus("settings").readOnly) {
        showImportStatus(t("import.errorFailed", { reason: t("action.settings") }), true);
        return;
      }
      nextSettings =
        b.settings.schemaVersion === 1
          ? { ...b.settings, schemaVersion: 2, contrast: settings.contrast || "high" }
          : { ...b.settings };
      const settingsCheck = await engineCall("settings.validate", nextSettings);
      if (settingsCheck.ok !== "true") {
        showImportStatus(importRefusedText({ part: "settings", unchecked: gaveNoVerdict(settingsCheck) }), true);
        return;
      }
      nextSettings = settingsCheck.result.doc;
    }

    let nextCountdowns = null;
    if (b.countdowns?.items.length) {
      if (getStoreStatus("countdowns").readOnly) {
        showImportStatus(t("import.errorFailed", { reason: t("nav.countdown") }), true);
        return;
      }
      const mergedCd = new Map((countdownsDoc.items || []).map((it) => [it.id, it]));
      for (const it of b.countdowns.items || []) mergedCd.set(it.id, it);
      nextCountdowns = { schemaVersion: 1, items: [...mergedCd.values()] };
      if (nextCountdowns.items.length > MAX_COUNTDOWNS) {
        showImportStatus(t("import.errorFailed", { reason: t("nav.countdown") }), true);
        return;
      }
      const cdCheck = await engineCall("countdowns.validate", nextCountdowns);
      if (cdCheck.ok !== "true") {
        showImportStatus(importRefusedText({ part: "countdowns", unchecked: gaveNoVerdict(cdCheck) }), true);
        return;
      }
      nextCountdowns = cdCheck.result.doc;
    }

    if (b.historyEntries.length > 0) {
      if (getStoreStatus("history").readOnly) {
        showImportStatus(t("import.errorFailed", { reason: t("store.historyWriteFailed") }), true);
        return;
      }
      const mergedHist = new Map(historyEntries.map((row) => [row.id, row]));
      const prevProtected = historyEntries.reduce((n, row) => n + Number(isProtectedEntry(row)), 0);
      for (const row of b.historyEntries) mergedHist.set(row.id, row);
      const nextProtected = [...mergedHist.values()].reduce((n, row) => n + Number(isProtectedEntry(row)), 0);
      if (nextProtected > MAX_HISTORY_PROTECTED && nextProtected > prevProtected) {
        showImportStatus(t("history.protectedCapReached", { max: MAX_HISTORY_PROTECTED }), true);
        return;
      }
    }

    // A pending autosave must not land during the import. Saving it first also
    // shows below whether another window holds a newer session.
    scientificTool?.flushSession?.();
    // SA3-07: a Scientific session saved by a newer app version (or a newer
    // generation from another window) stays read-only; never overwrite it.
    const touchesSession =
      Boolean(b.project?.scientificSession) || Object.keys(b.project?.statListFiles || {}).length > 0;
    if (touchesSession) {
      const sessionState = scientificTool?.getPersistState?.();
      // Awaited checks or a pending autosave can advance the revision.
      if (b.project.scientificSession) {
        const plan = planInstrumentSession(b.project.scientificSession, sessionState?.nextRevision);
        if (!plan.ok) {
          showImportStatus(importRefusedText(plan), true);
          return;
        }
      }
      if (!scientificTool?.canImportProject?.()) {
        const current = scientificTool?.getPersistState?.();
        const reasonKey = current?.reason === "newer_schema" ? "persist.newerSchema"
          : current?.state === "conflict" ? "persist.conflict" : "persist.readOnly";
        showImportStatus(t("import.errorFailed", { reason: t(reasonKey) }), true);
        return;
      }
    }

    // -----------------------------------------------------------------------
    // Staged commit. runImport stores what each touched item held first, and
    // puts it back after any failure or at the next start after a crash.
    // -----------------------------------------------------------------------
    const prevProjectSnap = scientificTool?.snapshotProjectStorage?.() || null;
    const outcome = await runImport({
      settings: nextSettings,
      countdowns: nextCountdowns ? b.countdowns.items : [],
      notes: b.notes,
      history: b.historyEntries,
      local: projectLocalValues(b.project, prevProjectSnap?.key),
    }, async (history, expectedLocal) => {
      if (nextSettings && !await saveDoc("settings", nextSettings, { replace: true })) {
        throw new ImportRefusal(t("action.settings"));
      }
      if (nextCountdowns) {
        const saved = await importCountdowns(b.countdowns.items);
        if (!saved.document) throw new ImportRefusal(t("nav.countdown"));
        nextCountdowns = saved.document;
      }
      if (!await saveNotes(b.notes)) throw new ImportRefusal(t("note.errorSaveFailed"));
      if (history.length > 0 && !await putHistoryEntriesBatch(history, [], b.notes)) {
        throw new ImportRefusal(
          getLastHistoryError() === "protected_cap_reached"
            ? t("history.protectedCapReached", { max: MAX_HISTORY_PROTECTED })
            : t("store.historyWriteFailed"),
        );
      }
      if (b.project) {
        if (b.project.geometryFigures && !importGeometryFigures(b.project.geometryFigures, expectedLocal)) {
          throw new ImportRefusal(t("geo.app"));
        }
        if (b.project.memoryBank && !saveMemoryBank(b.project.memoryBank, expectedLocal)) {
          throw new ImportRefusal(t("rail.memoryStatus"));
        }
        if (b.project.scientificSession || b.project.statListFiles) {
          const okProj = scientificTool?.applyImportedProject?.({
            scientificSession: b.project.scientificSession,
            statListFiles: b.project.statListFiles,
          }, expectedLocal);
          if (okProj === false) throw new ImportRefusal(t("tool.scientific"));
        }
      }
    });
    if (!outcome.ok) {
      scientificTool?.sessionRestored?.(prevProjectSnap);
      // Storage may not answer now. Say so first.
      if (!outcome.undone) showImportStatus(t("import.undoPending"), true);
      await reloadSharedHistory();
      if (outcome.undone) showImportStatus(importFailedText(outcome.error), true);
      return;
    }

    // Commit succeeded across every store — now synchronize live UI state
    if (nextSettings) {
      settings = nextSettings;
      if (!launch.contrast) applyContrastPref(settings.contrast);
      applyTheme(settings.theme, { persistLocal: true });
      launch.lang = launch.digits = launch.theme = null;
      setLocale(settings.language, { persistLocal: true });
      setDigitsMode(settings.digits, { persistLocal: true });
      notifyLocaleChange();
      refreshLocalizedUi();
      modals.syncSettingsUi();
      syncConfirmCdCheckbox();
    }
    if (nextCountdowns) {
      countdownsDoc = nextCountdowns;
      dateTool.onCountdownsReplaced();
    }
    if (b.project?.memoryBank) {
      setSharedMemoryBank(b.project.memoryBank, { persist: false, broadcast: true });
    }
    if (b.historyEntries.length > 0) {
      await reloadSharedHistory();
      notifyHistorySync();
    }
    const done = t("import.done", {
      history: validated.counts.history - outcome.leftOut,
      countdowns: validated.counts.countdowns,
      notes: validated.counts.notes,
    });
    if (outcome.leftOut === 0) return showImportStatus(done);
    showImportStatus(done + " " + t("import.historyFull", { count: outcome.leftOut, max: MAX_HISTORY_UNPROTECTED }), true);
  }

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

    // The rows are those this window showed under its filter when the user confirmed; an entry
    // they could not see is never deleted. Another window may have pinned, noted or removed one
    // since, so read History again: it can only take rows off this list (pinned since, gone, or no
    // longer in the filter), and it supplies the copies and notes for Undo. A row pinned after
    // this read still stays: the write checks it again.
    const pinnedScope = historyModeFilter.value === "pinned";
    const shown = new Set(matchingHistoryEntries.filter((entry) => pinnedScope || !entry.pinned).map((entry) => entry.id));
    if (shown.size === 0) return;
    if (!await freshHistoryList()) return;
    const targets = matchingHistoryEntries.filter((entry) => shown.has(entry.id) && (pinnedScope || !entry.pinned));

    if (targets.length === 0) return;

    const { ok, rows, notes: notesSnap, unconfirmedRows } = await deleteHistoryRowsChecked(targets.map((e) => e.id), { keepPinned: !pinnedScope });
    if (!ok) return deleteRefused(unconfirmedRows, "clear");
    await reloadSharedHistory(null, rows.map((row) => row.id));
    if (rows.length === 0) return;
    notifyHistorySync();

    showUndoToast({
      kind: "clear",
      entries: rows,
      notes: notesSnap,
      label: t("undo.clearedCount", { count: rows.length, notes: notesSnap.length }),
    });
  });

  // Card Collapse & Accessible Reorder per Tool (Date & Percentage)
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
    await writeSettings({ cardLayouts: layouts => ({ ...layouts, [tool]: { order, collapsed } }) });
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
        renderNavigation();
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

  function updateRailMemoryStat() {
    const stat = byId("railMemoryStat");
    if (stat) {
      const count = Array.isArray(sharedMemoryBank?.slots) ? sharedMemoryBank.slots.length : 0;
      stat.textContent = tp("plural.slots", count);
    }
  }

  // Sync both the Desktop Left Notebook Rail AND the Mobile/Tablet Horizontal Quick-Jump Bar
  function renderNavigation() {
    const nav = byId("quickNav");
    const railList = byId("railNavList");
    const railCdBlock = byId("railCountdownsBlock");
    const railMemBlock = byId("railMemoryBlock");
    const railGraphBlock = byId("railGraphPresetsBlock");

    let defs = DATE_NAV;
    if (activeTool === "percent") defs = PERCENT_NAV;
    else if (activeTool === "standard") defs = STANDARD_NAV;
    else if (activeTool === "scientific") {
      defs = ["graph", "table"].includes(scientificMode) ? GRAPHING_NAV : SCIENTIFIC_NAV;
      if (scientificMode !== "run") defs = defs.filter((item) => item.calc !== "sciMemory");
    }
    else if (activeTool === "programmer") defs = PROGRAMMER_NAV;
    else if (activeTool === "units") defs = UNITS_NAV;

    let sorted = [...defs];
    if (activeTool === "date" || activeTool === "percent") {
      const container = byId(activeTool === "date" ? "dateCardsContainer" : "percentCardsContainer");
      const domOrder = [...container.querySelectorAll(".calc-section")].map((c) => c.dataset.calc);
      sorted.sort((a, b) => {
        if (a.calc === "history") return 1;
        if (b.calc === "history") return -1;
        return domOrder.indexOf(a.calc) - domOrder.indexOf(b.calc);
      });
    }

    function onNavItemClick(ev, item) {
      if (activeTool === "scientific" && item.calc.startsWith("graph-")) {
        scientificTool.setMode(item.calc === "graph-table" ? "table" : "graph");
      }
      if (activeTool === "units" && item.calc !== "history") {
        ev.preventDefault();
        unitsTool?.selectCategory(item.calc);
        return;
      }
      if (item.calc !== "history" && (activeTool === "date" || activeTool === "percent")) {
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
    }

    const activeUnitCat = activeTool === "units" ? unitsTool?.getActiveCategory?.() : null;

    if (nav) {
      const links = sorted.map((item) => {
        const isActive = activeTool === "units" && item.calc === activeUnitCat;
        const link = el("a", {
          className: isActive ? "quick-link is-active" : "quick-link",
          href: item.href,
          text: t(item.key),
          dataset: { calc: item.calc },
        });
        link.addEventListener("click", (ev) => onNavItemClick(ev, item));
        return link;
      });
      nav.replaceChildren(...links);
    }

    if (railList) {
      const railItems = sorted.map((item) => {
        const isActive = activeTool === "units" && item.calc === activeUnitCat;
        const dot = el("span", {
          className: item.dot ? "rail-dot " + item.dot : "rail-dot",
          attrs: { "aria-hidden": "true" },
        });
        const a = el(
          "a",
          {
            className: isActive ? "rail-nav-link is-active" : "rail-nav-link",
            href: item.href,
            dataset: { calc: item.calc },
          },
          [dot, el("span", { text: t(item.key) })]
        );
        a.addEventListener("click", (ev) => onNavItemClick(ev, item));
        return el("li", {}, [a]);
      });
      railList.replaceChildren(...railItems);
    }

    railCdBlock?.classList.toggle("hidden", activeTool !== "date");
    railMemBlock?.classList.toggle("hidden", activeTool !== "standard" && !(activeTool === "scientific" && scientificMode === "run"));
    railGraphBlock?.classList.toggle("hidden", activeTool !== "scientific" || scientificMode !== "graph");
    updateRailMemoryStat();
  }

  function setActiveTool(nextTool, persist = true, { keepSpecimen = false } = {}) {
    if (!keepSpecimen) specimenOpen = false;
    const routed = nextTool === "graphing" ? "scientific" : nextTool;
    const normalized = VALID_TOOLS.has(routed) ? routed : "date";
    activeTool = isMiniMode && normalized !== "standard" && normalized !== "scientific" ? "standard" : normalized;

    if (specimenOpen || activeTool !== "scientific") scientificTool?.onDeactivated?.();
    const specimenViewEl = byId("tool-specimen");
    const views = {
      standard: [byId("tool-standard"), byId("tabStandardBtn")],
      scientific: [byId("tool-scientific"), byId("tabScientificBtn")],
      programmer: [byId("tool-programmer"), byId("tabProgrammerBtn")],
      units: [byId("tool-units"), byId("tabUnitsBtn")],
      date: [byId("tool-date"), byId("tabDateBtn")],
      percent: [byId("tool-percent"), byId("tabPercentBtn")],
    };

    for (const [key, [viewEl, tabEl]] of Object.entries(views)) {
      const active = !specimenOpen && key === activeTool;
      viewEl?.classList.toggle("hidden", !active);
      tabEl?.classList.toggle("active", active);
      tabEl?.setAttribute("aria-selected", String(active));
    }
    specimenViewEl?.classList.toggle("hidden", !specimenOpen);
    byId("rightHistoryDock")?.classList.toggle("is-specimen-hidden", specimenOpen);
    if (specimenOpen) {
      specimenView?.render();
    } else if (activeTool === "scientific") {
      if (nextTool === "graphing") scientificTool?.setMode("graph");
      else scientificTool?.onActivated?.();
    }

    const miniStdBtn = byId("miniTabStandardBtn");
    const miniSciBtn = byId("miniTabScientificBtn");
    miniStdBtn?.classList.toggle("active", activeTool === "standard");
    miniStdBtn?.setAttribute("aria-selected", String(activeTool === "standard"));
    miniSciBtn?.classList.toggle("active", activeTool === "scientific");
    miniSciBtn?.setAttribute("aria-selected", String(activeTool === "scientific"));
    if (miniStdBtn) miniStdBtn.tabIndex = activeTool === "standard" ? 0 : -1;
    if (miniSciBtn) miniSciBtn.tabIndex = activeTool === "scientific" ? 0 : -1;

    document.documentElement.dataset.activeTool = activeTool;
    syncPhoneWorkspace();
    const workspaceMenu = byId("sciPhoneWorkspaces");
    if (activeTool !== "scientific" && workspaceMenu.getAttribute("aria-expanded") === "true") {
      workspaceMenu.click();
    }
    historyDock?.sync();

    renderNavigation();
    syncHistoryFilterOptions();
    renderHistory();

    if (persist && !isMiniMode) {
      state.lastRoute = activeTool;
      saveDoc("state", state);
    }
  }

  // Only pass explicit session overrides. Ordinary Minis share the saved preferences.
  async function launchMiniPopout(newWindow = false, modeOverride = null) {
    if (!nativeWindows) return unsupportedPlatform();
    const { theme, lang } = launch;
    const view = modeOverride === "scientific" || modeOverride === "standard" ? modeOverride : null;
    const invoke = window.__TAURI__?.core?.invoke;
    byId("miniLaunchStatus").classList.add("hidden");
    try {
      await invoke(newWindow ? "open_new_mini_window" : "open_mini_window", { theme, lang, view });
      return { ok: true };
    } catch (error) {
      showMiniLaunchStatus(error);
    }
  }

  // Mini Pop-Out Geometry & History State Persistence (Tauri Settings + Web localStorage)
  function readMiniLsInt(key, min, max) {
    try {
      const raw = Number.parseInt(window.localStorage.getItem(key) || "", 10);
      return Number.isFinite(raw) && raw >= min && raw <= max ? raw : null;
    } catch {
      return null;
    }
  }

  function readMiniLsBool(key) {
    try {
      const raw = window.localStorage.getItem(key);
      if (raw === "1" || raw === "true") return true;
      if (raw === "0" || raw === "false") return false;
    } catch {
      // ignore
    }
    return null;
  }

  function writeMiniLs(key, value) {
    try {
      window.localStorage.setItem(key, String(value));
    } catch {
      // ignore
    }
  }

  function clampMiniDim(val, min, max) {
    const n = Math.round(Number(val));
    if (!Number.isFinite(n)) return null;
    return Math.max(min, Math.min(max, n));
  }

  const launchQueryParams = new URLSearchParams(window.location.search || "");
  let isAutomatedMiniSession = launchQueryParams.has("qa") || launchQueryParams.has("smoke");
  if (isMiniMode && window.__TAURI__?.core?.invoke) {
    try {
      if (await window.__TAURI__.core.invoke("is_smoke_test")) {
        isAutomatedMiniSession = true;
      }
    } catch {
      // ignore
    }
  }

  const initialMiniBasicHist =
    launch.miniHist !== null
      ? launch.miniHist
      : typeof settings.miniBasicHistoryOpen === "boolean"
        ? settings.miniBasicHistoryOpen
        : readMiniLsBool(LS_MINI_BASIC_HIST) === true;

  let miniBasicHistoryPref = Boolean(initialMiniBasicHist);
  let lastBasicNarrowW =
    !miniBasicHistoryPref &&
    Number.isFinite(settings.miniBasicWidth) &&
    settings.miniBasicWidth < MINI_HIST_THRESHOLD
      ? settings.miniBasicWidth
      : readMiniLsInt(LS_MINI_BASIC_W, 290, MINI_HIST_THRESHOLD - 1) || MINI_BASIC_DEFAULT_W;
  let lastBasicWideW =
    miniBasicHistoryPref &&
    Number.isFinite(settings.miniBasicWidth) &&
    settings.miniBasicWidth >= MINI_HIST_THRESHOLD
      ? settings.miniBasicWidth
      : readMiniLsInt(LS_MINI_BASIC_W, MINI_HIST_THRESHOLD, 1600) || MINI_BASIC_WIDE_W;
  let suppressMiniResizeUntil = Date.now() + 450;
  let miniResizePersistTimer = null;

  function persistMiniGeometry({ tool, width, height, historyOpen }) {
    if (!isMiniMode || isAutomatedMiniSession) return;
    const w = width !== undefined && width !== null ? clampMiniDim(width, tool === "scientific" ? 208 : 290, 1600) : null;
    const h = height !== undefined && height !== null ? clampMiniDim(height, tool === "scientific" ? 400 : 480, 1400) : null;
    const fields = {};
    if (tool === "standard") {
      if (w !== null) {
        writeMiniLs(LS_MINI_BASIC_W, w);
        fields.miniBasicWidth = w;
        if (w >= MINI_HIST_THRESHOLD) lastBasicWideW = w;
        else lastBasicNarrowW = w;
      }
      if (h !== null) {
        writeMiniLs(LS_MINI_BASIC_H, h);
        fields.miniBasicHeight = h;
      }
      if (typeof historyOpen === "boolean") {
        miniBasicHistoryPref = historyOpen;
        writeMiniLs(LS_MINI_BASIC_HIST, historyOpen ? "1" : "0");
        fields.miniBasicHistoryOpen = historyOpen;
      }
    } else if (tool === "scientific") {
      if (w !== null) {
        writeMiniLs(LS_MINI_SCI_W, w);
        fields.miniSciWidth = w;
      }
      if (h !== null) {
        writeMiniLs(LS_MINI_SCI_H, h);
        fields.miniSciHeight = h;
      }
    }
    if (Object.keys(fields).length && !getStoreStatus("settings").readOnly) {
      writeSettings(fields);
    }
  }

  function requestMiniResize(payload) {
    const invoke = window.__TAURI__?.core?.invoke;
    if (!isMiniMode) return;
    suppressMiniResizeUntil = Date.now() + 450;
    if (typeof invoke === "function") {
      invoke("window_resize_mini", payload).catch(() => {});
    } else if (window.opener) {
      const desired = payload.mode === "scientific" ? fitScientificMini(payload.width, payload.height) : payload;
      window.resizeBy(desired.width - window.innerWidth, desired.height - window.innerHeight);
    }
  }

  if (isMiniMode) {
    window.addEventListener("resize", () => {
      if (miniResizePersistTimer) window.clearTimeout(miniResizePersistTimer);
      miniResizePersistTimer = window.setTimeout(async () => {
        miniResizePersistTimer = null;
        if (Date.now() < suppressMiniResizeUntil) return;
        const w = Math.round(window.innerWidth);
        const h = Math.round(window.innerHeight);
        if (w < 208 || h < 400) return;
        if (activeTool === "standard") {
          const histOpen = historyDock ? historyDock.isOpen() : w >= MINI_HIST_THRESHOLD;
          persistMiniGeometry({ tool: "standard", width: w, height: h, historyOpen: histOpen });
        } else if (activeTool === "scientific") {
          // Native corner drags deliver many intermediate rectangles. Render
          // the inscribed face throughout and normalize the settled client once.
          const invoke = window.__TAURI__?.core?.invoke;
          if (invoke && await invoke("window_is_maximized").catch(() => false)) return;
          if (activeTool !== "scientific" || w !== window.innerWidth || h !== window.innerHeight) return;
          if ((invoke || window.opener) && !isFittedScientificMini(w, h)) {
            if (invoke) await invoke("window_resize_mini", { mode: "scientific-drag", width: w, height: h }).catch(() => {});
            else {
              const desired = fitScientificMini(w, h, true);
              window.resizeBy(desired.width - w, desired.height - h);
            }
            return;
          }
          persistMiniGeometry({ tool: "scientific", width: w, height: h });
        }
      }, Math.max(300, suppressMiniResizeUntil - Date.now() + 1));
    });
  }

  byId("miniPopoutBtn")?.addEventListener("click", () => launchMiniPopout());
  byId("miniNewBtn")?.addEventListener("click", () => launchMiniPopout(true));
  byId("miniHistoryBtn")?.addEventListener("click", () => {
    historyDock?.toggle();
  });
  byId("miniTabStandardBtn")?.addEventListener("click", () => {
    setActiveTool("standard", false);
    if (isMiniMode) {
      const wantHist = miniBasicHistoryPref;
      const savedW = settings.miniBasicWidth || readMiniLsInt(LS_MINI_BASIC_W, 290, 1600);
      const savedH =
        settings.miniBasicHeight || readMiniLsInt(LS_MINI_BASIC_H, 480, 1400) || MINI_BASIC_DEFAULT_H;
      const targetW = wantHist
        ? Math.max(MINI_BASIC_WIDE_W, savedW && savedW >= MINI_HIST_THRESHOLD ? savedW : lastBasicWideW)
        : savedW && savedW < MINI_HIST_THRESHOLD
          ? savedW
          : lastBasicNarrowW;
      historyDock?.setMiniOpenState(wantHist);
      requestMiniResize({
        mode: wantHist ? "standard-wide" : "standard",
        width: targetW,
        height: savedH,
      });
    }
  });
  byId("miniTabScientificBtn")?.addEventListener("click", () => {
    setActiveTool("scientific", false);
    if (isMiniMode) {
      const savedW = settings.miniSciWidth || readMiniLsInt(LS_MINI_SCI_W, 208, 1600);
      const savedH = settings.miniSciHeight || readMiniLsInt(LS_MINI_SCI_H, 400, 1400);
      if (savedW && savedH) {
        requestMiniResize({ mode: "scientific", width: savedW, height: savedH });
      } else {
        requestMiniResize({ mode: "scientific" });
      }
    }
  });

  const miniPinBtn = byId("miniPinBtn");
  function syncMiniPinBtn() {
    if (!miniPinBtn) return;
    if (!window.__TAURI__) {
      miniPinBtn.classList.add("hidden");
      return;
    }
    miniPinBtn.setAttribute("aria-pressed", String(miniPinned));
  }
  syncMiniPinBtn();

  miniPinBtn?.addEventListener("click", async () => {
    const invoke = window.__TAURI__?.core?.invoke;
    if (typeof invoke !== "function") return;
    miniPinBtn.disabled = true;
    try {
      miniPinned = Boolean(await invoke("set_always_on_top", { onTop: !miniPinned }));
      syncMiniPinBtn();
    } finally {
      miniPinBtn.disabled = false;
    }
  });

  byId("miniFullAppBtn")?.addEventListener("click", async () => {
    const invoke = window.__TAURI__?.core?.invoke;
    if (typeof invoke === "function") {
      try {
        await invoke("open_main_window");
      } catch {
        // ignore
      }
      return;
    }
    return unsupportedPlatform();
  });

  byId("tabStandardBtn")?.addEventListener("click", () => { specimenOpen = false; setActiveTool("standard"); });
  byId("tabScientificBtn")?.addEventListener("click", () => { specimenOpen = false; setActiveTool("scientific"); });
  byId("tabProgrammerBtn")?.addEventListener("click", () => { specimenOpen = false; setActiveTool("programmer"); });
  byId("tabUnitsBtn")?.addEventListener("click", () => { specimenOpen = false; setActiveTool("units"); });
  byId("tabDateBtn")?.addEventListener("click", () => { specimenOpen = false; setActiveTool("date"); });
  byId("tabPercentBtn")?.addEventListener("click", () => { specimenOpen = false; setActiveTool("percent"); });

  // Unified Shortcut Registry (single source of truth for bindings + cheat-sheet modal)
  const shortcuts = createShortcutRegistry();

  let specimenView = null;
  let standardTool = null;
  let programmerTool = null;
  let unitsTool = null;
  let graphingTool = null;
  let scientificMode = "run";
  let dateToolRef = null;
  let historyDock = null;

  function applyFocusProfileTabs(persistLocal = true) {
    applyWorkspacePrefsToDom(settings, { persistLocal });
    const profile = normalizeFocusProfile(settings.focusProfile);
    const visible = resolveVisibleTools(settings);
    const visibleSet = new Set(visible);
    const chipLabel = byId("focusProfileChipLabel");
    if (chipLabel) {
      chipLabel.textContent = t(FOCUS_PRESETS[profile]?.labelKey || "focus.profileAll");
    }
    if (!isMiniMode) {
      const phoneOptions = [];
      document.querySelectorAll("#mainToolTabs [data-tool-tab]").forEach((tab) => {
        const toolId = tab.dataset.toolTab;
        const hidden = !visibleSet.has(toolId);
        tab.classList.toggle("hidden", hidden);
        if (!hidden) {
          const option = new Option(tab.textContent, toolId);
          option.dataset.i18n = tab.dataset.i18n;
          phoneOptions.push(option);
        }
      });
      byId("phoneWorkspace").replaceChildren(...phoneOptions);
      syncPhoneWorkspace();
      const nextTool = visibleTool(activeTool, visible);
      if (nextTool !== activeTool) setActiveTool(nextTool, false);
    }
  }

  function syncPhoneWorkspace() {
    const picker = byId("phoneWorkspace");
    if (isMiniMode || !picker.options.length) return;
    // Handoffs, history and shortcuts can open a tool outside a focus preset.
    // Reflect that destination without changing the saved list of visible tools.
    picker.querySelector("option:disabled")?.remove();
    picker.value = activeTool;
    if (!picker.value) {
      const tab = document.querySelector('#mainToolTabs [aria-selected="true"]');
      if (!tab) return;
      const current = new Option(tab.textContent, activeTool);
      current.disabled = true;
      picker.add(current);
      picker.value = activeTool;
    }
  }

  function focusWorkspaceControl() {
    const controls = [
      byId("phoneWorkspace"),
      document.querySelector('#mainToolTabs [aria-selected="true"]'),
      byId("sciPhoneWorkspaces"),
      byId("mainWorkspace"),
    ];
    controls.find(control => control?.getClientRects().length)?.focus();
  }

  const workspacePicker = byId("phoneWorkspace");
  let steppingWorkspace = false;
  workspacePicker.addEventListener("keydown", event => {
    steppingWorkspace = !event.altKey && ["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key);
  });
  workspacePicker.addEventListener("pointerdown", () => { steppingWorkspace = false; });
  workspacePicker.addEventListener("blur", () => { steppingWorkspace = false; });
  workspacePicker.addEventListener("change", () => {
    // Native selects commit each arrow-key step. Do not hide the control
    // midway through a keyboard trip from Standard to Programmer.
    const menu = byId("sciPhoneWorkspaces");
    if (steppingWorkspace && workspacePicker.value === "scientific" && menu.getAttribute("aria-expanded") !== "true") {
      menu.click();
    }
    setActiveTool(workspacePicker.value);
    if (!workspacePicker.getClientRects().length) focusWorkspaceControl();
  });

  // Transfer focus only when a breakpoint removes the user's current control.
  // A focused editor, an open dialog or an ordinary click must win the race.
  document.addEventListener("focusout", event => {
    const old = event.target;
    if (isMiniMode || event.relatedTarget || old.getClientRects().length) return;
    const switches = "#phoneWorkspace, #mainToolTabs [data-tool-tab], #sciPhoneWorkspaces, #phoneUnitCategory, #unitsCatPills [data-unit-cat], #cdPhoneSavedBtn, #cdSavedSelect";
    if (!old.matches(switches)) return;
    requestAnimationFrame(() => {
      if (document.activeElement !== document.body || old.getClientRects().length) return;
      if (old.matches("#cdPhoneSavedBtn, #cdSavedSelect")) {
        if (activeTool === "date") dateTool.focusCountdownPicker();
      } else if (old.matches("#phoneUnitCategory, [data-unit-cat]") && activeTool === "units") {
        unitsTool.focusCategory();
      } else {
        focusWorkspaceControl();
      }
    });
  });

  byId("focusProfileChipBtn")?.addEventListener("click", () => {
    modals.openSettings();
  });

  function moveTab(ev) {
    const visibleTabs = [...ev.currentTarget.querySelectorAll('[role="tab"]')].filter(
      (btn) => !btn.classList.contains("hidden"),
    );
    if (visibleTabs.length < 2) return;
    const idx = visibleTabs.indexOf(document.activeElement);
    if (idx < 0) return;
    const rtl = document.documentElement.dir === "rtl";
    let nextIdx = -1;
    if (ev.key === "ArrowRight") nextIdx = (idx + (rtl ? -1 : 1) + visibleTabs.length) % visibleTabs.length;
    else if (ev.key === "ArrowLeft") nextIdx = (idx + (rtl ? 1 : -1) + visibleTabs.length) % visibleTabs.length;
    else if (ev.key === "Home") nextIdx = 0;
    else if (ev.key === "End") nextIdx = visibleTabs.length - 1;
    if (nextIdx >= 0) {
      ev.preventDefault();
      const target = visibleTabs[nextIdx];
      if (target !== document.activeElement) target.click();
      target.focus();
    }
  }
  byId("mainToolTabs")?.addEventListener("keydown", moveTab);
  document.querySelector(".mini-mode-tabs")?.addEventListener("keydown", moveTab);

  function refreshLocalizedUi(persistLocal = true) {
    applyI18nToDom(document);
    document.title = t("app.pageTitle");
    updateFooterText();
    renderSessionPersistBanner();
    syncHistoryModeBadge();
    applyFocusProfileTabs(persistLocal);
    renderNavigation();
    syncHistoryFilterOptions();
    renderHistory();
    noteModal.relabel();
    diagnosticPanel?.refresh();
    standardTool?.onLocaleChanged?.();
    scientificTool?.onLocaleChanged?.();

    unitsTool?.onLocaleChanged?.();
    programmerTool?.onLocaleChanged();
    percentTool.onLocaleChanged();
    historyDock?.renderMemory();
    dateToolRef?.onSettingsChanged?.();
    if (specimenOpen) specimenView?.render();
  }

  async function handleSelectTheme(nextTheme) {
    if (!await writeSettings({ theme: nextTheme })) return;
    launch.theme = null;
    applyTheme(nextTheme, { persistLocal: true });
    if (specimenOpen) specimenView?.render();
  }

  async function handleSelectLocale(nextLocale) {
    const norm = normalizeLocale(nextLocale) || "en";
    if (!await writeSettings({ language: norm })) return;
    launch.lang = null;
    setLocale(norm, { persistLocal: true });
    notifyLocaleChange();
    refreshLocalizedUi();
  }

  async function handleSelectDigits(nextDigits) {
    if (!await writeSettings({ digits: nextDigits })) return;
    launch.digits = null;
    setDigitsMode(nextDigits, { persistLocal: true });
    notifyLocaleChange();
    refreshLocalizedUi();
  }

  function handleSelectScale(nextScale) {
    applyTextScale(nextScale, { persistLocal: true });
  }

  async function handleSelectContrast(nextContrast) {
    const pref = normalizeContrastPref(nextContrast);
    if (!pref) return;
    if (await writeSettings({ contrast: pref })) {
      launch.contrast = null;
      applyContrastPref(pref);
    }
    modals.syncSettingsUi();
  }

  // Notifications only request a fresh read. The portable store is authoritative,
  // even when signals arrive out of order or localStorage has been disabled.
  let displayRead = 0;
  let displayReading = false;
  function notifyLocaleChange() {
    try { syncChannel?.postMessage({ type: "locale_changed" }); }
    catch { /* The storage event and window activation are fallbacks. */ }
  }

  async function reconcileDisplayPreferences() {
    const ticket = ++displayRead;
    displayReading = true;
    const latest = await loadDoc("settings", DEFAULT_SETTINGS);
    if (ticket !== displayRead) return;
    displayReading = false;
    if (getStoreStatus("settings").status !== "ok") return;
    if (!launch.contrast && latest.schemaVersion === 2) {
      settings.contrast = latest.contrast;
      applyContrastPref(latest.contrast, { persistLocal: false });
    }
    const previousStart = sciStartChoice(settings);
    settings.sciFinish = latest.sciFinish;
    settings.tactileKeys = latest.tactileKeys !== false;
    settings.cardLayouts = latest.cardLayouts ?? structuredClone(DEFAULT_SETTINGS.cardLayouts);
    if (!launch.theme) {
      settings.theme = latest.theme;
      applyTheme(latest.theme, { persistLocal: false });
    }
    settings.language = normalizeLocale(latest.language) || "en";
    settings.digits = latest.digits === "arabic-indic" ? "arabic-indic" : "latin";
    const languageChanged = !launch.lang && getCurrentLocale() !== settings.language;
    const digitsChanged = !launch.digits && getDigitsMode() !== settings.digits;
    if (languageChanged) setLocale(settings.language, { persistLocal: false });
    if (digitsChanged) setDigitsMode(settings.digits, { persistLocal: false });
    if (languageChanged || digitsChanged) refreshLocalizedUi(false);
    else applyWorkspacePrefsToDom(settings, { persistLocal: false });
    if (previousStart !== sciStartChoice(settings)) scientificTool?.onStartChanged();
    modals.syncSettingsUi();
  }

  // Text size is local to this device. Other keys mirror saved preferences.
  const displayKeys = new Set(["pcalc:v1:launcher", "pcalc:v1:contrast", "pcalc:v1:sciFinish", "pcalc:v1:theme",
    "pcalc:v1:tactileKeys", "pcalc:v1:lang", "pcalc:v1:digits"]);
  window.addEventListener("storage", (ev) => {
    if (ev.key === "pcalc:v1:scale") applyTextScale(ev.newValue, { persistLocal: false });
    else if (displayKeys.has(ev.key)) reconcileDisplayPreferences();
  });
  if (window.__TAURI__) {
    window.addEventListener("focus", () => {
      reconcileDisplayPreferences();
      try {
        const savedScale = normalizeTextScale(localStorage.getItem("pcalc:v1:scale"));
        if (savedScale && !launch.scale) applyTextScale(savedScale, { persistLocal: false });
      } catch {
        // storage may be disabled
      }
    });
  }

  function openOfflineManual() {
    const theme = document.documentElement.dataset.theme || "terminal";
    const lang = document.documentElement.lang || "en";
    const { contrast, scale } = getA11yPrefs();
    const prefs = { theme, lang, contrast, scale };
    if (byId("pcalc-manual-template")) {
      window.dispatchEvent(new CustomEvent("pcalc-open-manual", { detail: prefs }));
      return;
    }
    const invoke = window.__TAURI__?.core?.invoke;
    if (typeof invoke === "function") {
      if (typeof BroadcastChannel === "function") {
        const channel = new BroadcastChannel("pcalc-manual-open");
        channel.postMessage(prefs);
        channel.close();
      }
      invoke("open_manual_window", prefs).catch(() => {});
      return;
    }
    const qs = new URLSearchParams(prefs).toString();
    window.open("./manual/index.html?" + qs, "_blank", "noopener");
  }

  byId("manualTopBtn")?.addEventListener("click", () => {
    openOfflineManual();
  });

  function openSpecimenView() {
    if (isMiniMode) return;
    specimenOpen = true;
    if (window.location.hash !== "#/specimen") {
      try {
        window.history.replaceState(null, "", "#/specimen");
      } catch {
        // ignore on restricted origins
      }
    }
    setActiveTool(activeTool, false, { keepSpecimen: true });
  }

  function closeSpecimenView() {
    specimenOpen = false;
    if (window.location.hash === "#/specimen") {
      try {
        window.history.replaceState(null, "", window.location.pathname + window.location.search);
      } catch {
        // ignore
      }
    }
    setActiveTool(activeTool, false);
  }

  specimenView = initSpecimenView({
    onSelectTheme: handleSelectTheme,
    onSelectLocale: handleSelectLocale,
    onSelectDigits: handleSelectDigits,
    onCloseSpecimen: closeSpecimenView,
  });

  onThemeChange(() => {
    if (specimenOpen) specimenView?.render();
  });

  window.addEventListener("hashchange", () => {
    if (isMiniMode) return;
    const want = window.location.hash === "#/specimen";
    if (want !== specimenOpen) {
      specimenOpen = want;
      setActiveTool(activeTool, false, { keepSpecimen: want });
    }
  });

  // Initialize Modals & Tools
  const postResultMode = () => settings.cardLayouts?.scientific?.postResultMode === "edit" ? "edit" : "answer";
  // This preference belongs to the calculator, including the Scientific Mini.
  // A write from the LCD must not reset the workspace or reopen a modal.
  async function saveStartScreen(value) {
    const edits = sciStartEdits(value);
    if (!edits || !await writeSettings(edits)) return false;
    try { syncChannel?.postMessage({ type: "scientific_start_changed" }); }
    catch { /* The window activation read still sees the committed value. */ }
    modals.syncSettingsUi();
    scientificTool?.onStartChanged();
    return true;
  }
  const modals = initModals({
    saveStartScreen,
    getSettings: () => settings,
    updateSettings: async (edits, { soundOnly = false } = {}) => {
      if (soundOnly) {
        if (!await writeSettings(edits)) return false;
        syncChannel?.postMessage({ type: "key_sound_changed" });
        return true;
      }
      const prevRetention = settings.historyRetentionDays;
      const previousMode = settings.miniDefaultMode;
      const previousContinuation = postResultMode();
      if (!await writeSettings(edits)) return false;
      if (previousContinuation !== postResultMode()) {
        syncChannel?.postMessage({ type: "scientific_continuation_changed" });
      }
      if (previousMode !== settings.miniDefaultMode) {
        syncChannel?.postMessage({ type: "mini_default", mode: settings.miniDefaultMode });
      }
      syncHistoryModeBadge();
      applyFocusProfileTabs();
      syncMiniModeSegButtons();
      syncConfirmCdCheckbox();
      historyDock?.resetOverride();
      // The next start cleans up by the new period, once that import is undone.
      if (prevRetention !== settings.historyRetentionDays && await importNeedsUndo()) {
        dateTool.onSettingsChanged();
        return true;
      }
      const nextRetention = normalizeRetentionDays(settings.historyRetentionDays);
      let cleaned = [];
      if (
        prevRetention !== settings.historyRetentionDays &&
        nextRetention &&
        !getStoreStatus("history").readOnly
      ) {
        const pruned = pruneHistoryByRetention(historyEntries, nextRetention);
        if (pruned.prunedIds.length > 0) {
          // Delete only rows that still qualify when the write commits, then show what storage
          // holds. If that read fails, the deleted rows still leave the list, as at start-up.
          cleaned = (await pruneExpiredHistoryEntries(pruned.prunedIds, nextRetention)).deletedIds;
          await reloadSharedHistory(null, cleaned);
        }
      }
      // Other windows drop these rows too.
      if (cleaned.length > 0) notifyHistorySync(cleaned);
      dateTool.onSettingsChanged();
      return true;
    },
    resetCardLayouts: async () => {
      if (!await writeSettings({
        cardLayouts: (layouts) => ({
          ...DEFAULT_SETTINGS.cardLayouts,
          ...(layouts?.scientific ? { scientific: layouts.scientific } : {}),
          ...(layouts?.appearance ? { appearance: layouts.appearance } : {}),
        }),
      })) return false;
      applyCardLayout("date");
      applyCardLayout("percent");
      renderNavigation();
      return true;
    },
    getActiveTool: () => activeTool,
    getShortcutBindings: () => shortcuts.listBindings(),
    onExportJson: handleExportJson,
    onExportCsv: handleExportCsv,
    onTriggerImport: triggerImportJson,
    getInstrumentSettings: () => scientificTool?.settings(),
    onOpenInstrumentSettings: () => {
      setActiveTool("scientific");
      byId("card-scientific").querySelector('[data-key-id="settings"]')?.click();
    },
    onClearHistory: () => {
      historyDock?.openHistory();
      clearHistoryBtn.click();
      byId("cancelClearHistoryBtn").focus();
    },
    onSelectTheme: handleSelectTheme,
    onSelectLocale: handleSelectLocale,
    onSelectDigits: handleSelectDigits,
    onSelectContrast: handleSelectContrast,
    onSelectScale: handleSelectScale,
    onOpenSpecimen: openSpecimenView,
    onOpenManual: openOfflineManual,
  });

  // Bidirectional sync between visible Settings Mini Mode segmented toggle & #settingsMiniModeSelect
  function syncMiniModeSegButtons() {
    const sel = byId("settingsMiniModeSelect");
    const modeVal = (sel?.value || settings.miniDefaultMode) === "scientific" ? "scientific" : "standard";
    document.querySelectorAll("#settingsMiniModeToggle [data-mini-mode-choice]").forEach((btn) => {
      const on = btn.dataset.miniModeChoice === modeVal;
      btn.classList.toggle("active", on);
      btn.setAttribute("aria-pressed", String(on));
    });
  }
  document.querySelectorAll("#settingsMiniModeToggle [data-mini-mode-choice]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const sel = byId("settingsMiniModeSelect");
      if (!sel) return;
      sel.value = btn.dataset.miniModeChoice === "scientific" ? "scientific" : "standard";
      sel.dispatchEvent(new Event("change", { bubbles: true }));
      syncMiniModeSegButtons();
    });
  });
  // A Mini may already be open. Read the committed preference from the store
  // so a delayed notification cannot restore an older choice.
  syncChannel?.addEventListener("message", (ev) => {
    if (["scientific_continuation_changed", "scientific_start_changed", "locale_changed", "key_sound_changed"].includes(ev.data?.type)) reconcileDisplayPreferences();
  });
  byId("settingsMiniModeSelect")?.addEventListener("change", syncMiniModeSegButtons);
  byId("settingsBtn")?.addEventListener("click", syncMiniModeSegButtons);
  byId("focusProfileChipBtn")?.addEventListener("click", syncMiniModeSegButtons);
  syncMiniModeSegButtons();

  function syncConfirmCdCheckbox() {
    const cb = byId("settingsConfirmCdCheckbox");
    if (cb) cb.checked = settings.confirmCountdownEdit !== false;
  }
  byId("settingsConfirmCdCheckbox")?.addEventListener("change", async (ev) => {
    await writeSettings({ confirmCountdownEdit: Boolean(ev.target.checked) });
    syncConfirmCdCheckbox();
  });
  byId("settingsBtn")?.addEventListener("click", syncConfirmCdCheckbox);
  byId("focusProfileChipBtn")?.addEventListener("click", syncConfirmCdCheckbox);
  syncConfirmCdCheckbox();

  // Register conflict-free shortcuts: Alt+1..6 & Ctrl+K switch workspaces (bare 1..6 NEVER hijack calculator typing!)
  if (isMiniMode) {
    shortcuts.register({
      id: "close-mini", chords: "mod+w", displayKeys: ["Ctrl+W"], labelKey: "mini.close",
      category: "navigation", allowInInput: true,
      handler: () => {
        const invoke = window.__TAURI__?.core?.invoke;
        if (invoke) invoke("close_mini_window").catch(showMiniLaunchStatus);
        else window.close();
        return true;
      },
    });
  }
  let findPalette = null;
  shortcuts.register({
    id: "find-palette",
    chords: "mod+k",
    displayKeys: ["Ctrl+K", "⌘K"],
    labelKey: "shortcut.openPalette",
    category: "general",
    allowInInput: true,
    handler: () => {
      if (!findPalette) return false;
      if (findPalette.isOpen()) {
        findPalette.close();
        return true;
      }
      if (noteModal.closeIfOpen(() => findPalette.open())) return true;
      modals.closeAnyModal();
      findPalette.open();
      return true;
    },
  });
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
  const modeShortcuts = [
    ["standard", "shortcut.switchStandard"], ["scientific", "shortcut.switchScientific"],
    ["programmer", "shortcut.switchProgrammer"], ["units", "shortcut.switchUnits"],
    ["date", "shortcut.switchDate"], ["percent", "shortcut.switchPercent"],
  ];
  modeShortcuts.forEach(([mode, labelKey], index) => {
    const digit = String(index + 1);
    shortcuts.register({
      id: "tool-" + mode,
      chords: ["alt+" + digit],
      displayKeys: ["Alt+" + digit],
      labelKey,
      category: "navigation",
      allowInInput: true,
      handler: () => {
        if (isMiniMode && mode !== "standard" && mode !== "scientific") return false;
        setActiveTool(mode);
        if (!isMiniMode && (document.activeElement === document.body || !document.activeElement?.getClientRects().length)) {
          focusWorkspaceControl();
        }
        return true;
      },
    });
  });
  if (nativeWindows) shortcuts.register({
    id: "open-mini",
    chords: "mod+shift+m",
    displayKeys: ["Ctrl+Shift+M"],
    labelKey: "shortcut.openMini",
    category: "navigation",
    allowInInput: true,
    handler: () => {
      launchMiniPopout(isMiniMode);
      return true;
    },
  });
  shortcuts.register({
    id: "toggle-history-dock",
    chords: "mod+h",
    displayKeys: ["Ctrl+H"],
    labelKey: "shortcut.toggleDock",
    category: "navigation",
    allowInInput: true,
    handler: () => {
      historyDock?.toggle();
      return true;
    },
  });
  shortcuts.register({
    id: "jump-history",
    chords: "alt+h",
    displayKeys: ["Alt+H"],
    labelKey: "shortcut.jumpHistory",
    category: "navigation",
    allowInInput: true,
    handler: () => {
      historyDock?.openHistory();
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
      if (findPalette?.closeIfOpen()) return true;
      if (noteModal.closeIfOpen()) return true;
      if (modals.closeAnyModal()) return true;
      if (historyDock?.closeDrawerIfOpen()) return true;
      const menus = document.querySelectorAll(".card-move-menu");
      if (menus.length > 0) {
        menus.forEach((m) => m.remove());
        return true;
      }
      return false;
    },
  });
  shortcuts.attach(document);

  function setSharedMemoryBank(nextBank, { persist = true, broadcast = true } = {}) {
    if (nextBank && Array.isArray(nextBank.slots)) {
      sharedMemoryBank = { slots: nextBank.slots.slice(0, 20).map((s) => ({ ...s })) };
    } else {
      sharedMemoryBank = { slots: [] };
    }
    if (persist) {
      saveMemoryBank(sharedMemoryBank);
    }
    if (broadcast) {
      try {
        syncChannel?.postMessage({ type: "memory_updated", bank: sharedMemoryBank });
      } catch {
        // ignore
      }
    }
    standardTool?.onMemoryUpdated();
    scientificTool?.onMemoryUpdated();
    historyDock?.renderMemory();
    updateRailMemoryStat();
  }

  const workspaceShellEl = document.querySelector(".workspace-shell");
  const rightDockEl = byId("rightHistoryDock");
  if (workspaceShellEl && rightDockEl && !workspaceShellEl.querySelector(".dock-splitter")) {
    const dockSplitter = el(
      "div",
      { className: "workbench-splitter dock-splitter", attrs: { "aria-hidden": "true" } },
      [el("span"), el("span"), el("span")]
    );
    workspaceShellEl.insertBefore(dockSplitter, rightDockEl);
  }

  historyDock = initHistoryDock({
    isMiniMode,
    initialMiniOpen: isMiniMode && activeTool === "standard" ? initialMiniBasicHist : null,
    getSettings: () => settings,
    getActiveTool: () => activeTool,
    getMemoryBank: () => sharedMemoryBank,
    onMemoryAction: (action, slotIdx) => {
      standardTool?.runMemorySlotAction(action, slotIdx);
    },
    onUserToggleDock: (nextOpen, tool) => {
      if (!isMiniMode || tool !== "standard") return;
      const curH =
        clampMiniDim(window.innerHeight, 480, 1400) ||
        settings.miniBasicHeight ||
        readMiniLsInt(LS_MINI_BASIC_H, 480, 1400) ||
        MINI_BASIC_DEFAULT_H;
      const targetW = nextOpen
        ? Math.max(MINI_BASIC_WIDE_W, lastBasicWideW || MINI_BASIC_WIDE_W)
        : Math.min(MINI_HIST_THRESHOLD - 20, lastBasicNarrowW || MINI_BASIC_DEFAULT_W);
      persistMiniGeometry({
        tool: "standard",
        width: targetW,
        height: curH,
        historyOpen: nextOpen,
      });
      requestMiniResize({
        mode: nextOpen ? "standard-wide" : "standard",
        width: targetW,
        height: curH,
      });
    },
  });

  const percentTool = initPercentTool({
    recordHistory,
    scheduleAutoSave,
    cancelAutoSave,
    handoffToStandard: async (val) => {
      setActiveTool("standard");
      await standardTool.setInitialValue(val);
    },
    handoffToScientific: async (val) => {
      setActiveTool("scientific");
      await scientificTool.insertValue(val);
    },
  });

  const dateTool = initDateTool({
    getSettings: () => settings,
    getCountdowns: () => countdownsDoc,
    adoptCountdowns: doc => { countdownsDoc = doc; },
    saveCountdowns: async edit => {
      const result = await commitCountdownEdit(edit);
      if (result.document) countdownsDoc = result.document;
      return result;
    },
    recordHistory,
    scheduleAutoSave,
    cancelAutoSave,
    currentHistoryFilter,
    getParentLink: calculator => pendingParentByCard.get("date:" + calculator) || null,
    openSettings: modals.openSettings,
    openNoteEditor: options => noteModal.openNoteEditor({
      ...options,
      onCommitted(doc) {
        countdownsDoc = doc;
        options.onCommitted();
      },
    }),
    onOpenCountdown: () => historyDock?.dismissForRestore(),
    onCountdownsChanged: (count) => {
      historyDock?.setContextLabel("date", t("nav.countdown") + " (" + localizeDigits(String(count)) + ")");
    },
    onModeChanged: (mode) => {
      historyDock?.setDctSubmode(mode);
    },
    onUpdateConfirmPref: async (enabled) => {
      await writeSettings({ confirmCountdownEdit: Boolean(enabled) });
      syncConfirmCdCheckbox();
    },
  });
  dateToolRef = dateTool;

  standardTool = initStandardTool({
    getMemoryBank: () => sharedMemoryBank,
    setMemoryBank: setSharedMemoryBank,
    recordHistory,
    isToolActive: () => activeTool === "standard",
    openMemoryDock: () => historyDock?.openMemory(),
    handoffToPercent: async (val) => {
      setActiveTool("percent");
      await percentTool.acceptHandoffValue(val);
    },
    handoffToScientific: async (val) => {
      setActiveTool("scientific");
      await scientificTool.insertValue(val);
    },
    surface: isMiniMode ? "mini" : "main",
  });

  scientificTool = initScientificTool({
    onLaunchFromCompanion: returnToInstrument,
    getPostResultMode: postResultMode,
    openTool:isMiniMode ? undefined : (_tool,entry)=>restoreHistoryEntry(entry),
    getHistory: () => historyEntries,
    onSubmodeChanged: (mode) => {
      scientificMode = mode;

      renderNavigation();
    },
    onPersistStateChange: (info) => renderSessionPersistBanner(info),
    getStartScreen: () => sciStartChoice(settings),
    saveStartScreen,
    onOpenHistoryDock: () => historyDock?.openHistory(),
    isToolActive: () => activeTool === "scientific",
    getMemoryBank: () => sharedMemoryBank,
    setMemoryBank: setSharedMemoryBank,
    recordHistory,
    handoffToPercent: async (val) => {
      setActiveTool("percent");
      await percentTool.acceptHandoffValue(val);
    },
    handoffToStandard: async (val) => {
      setActiveTool("standard");
      await standardTool.setInitialValue(val);
    },
    surface: isMiniMode ? "mini" : "main",
  });

  programmerTool = initProgrammerTool({
    recordHistory,
    isToolActive: () => activeTool === "programmer",
    handoffToStandard: async (val) => {
      setActiveTool("standard");
      await standardTool.setInitialValue(val);
    },
    handoffToScientific: async (val) => {
      setActiveTool("scientific");
      await scientificTool.insertValue(val);
    },
    surface: isMiniMode ? "mini" : "main",
  });

  unitsTool = initUnitsTool({
    recordHistory,
    scheduleAutoSave,
    cancelAutoSave,
    handoffToStandard: async (val) => {
      setActiveTool("standard");
      await standardTool.setInitialValue(val);
    },
    handoffToPercent: async (val) => {
      setActiveTool("percent");
      await percentTool.acceptHandoffValue(val);
    },
    handoffToScientific: async (val) => {
      setActiveTool("scientific");
      await scientificTool.insertValue(val);
    },
    onCategorySelected: (_catId, catName, unitCount) => {
      if (catName && unitCount) {
        historyDock?.setContextLabel("units", catName + " · " + t("units.unitCount", { n: unitCount }));
      }
      if (activeTool === "units") {
        renderNavigation();
      }
    },
    surface: isMiniMode ? "mini" : "main",
  });

  graphingTool = scientificTool.graph;

  // ---------------------------------------------------------------------
  // Find palette (Ctrl+K / Cmd+K): modes, sub-modes, cards, actions, History & Notes
  // ---------------------------------------------------------------------
  const MODE_TABS = {
    standard: ["tabStandardBtn", "miniTabStandardBtn", "tool.standard", "1"],
    scientific: ["tabScientificBtn", "miniTabScientificBtn", "tool.scientific", "2"],
    programmer: ["tabProgrammerBtn", null, "tool.programmer", "3"],
    units: ["tabUnitsBtn", null, "tool.units", "4"],
    date: ["tabDateBtn", null, "tool.date", "5"],
    percent: ["tabPercentBtn", null, "tool.percent", "6"],
  };
  const INSTRUMENT_SUBMODES = ["run", "graph", "table", "equation", "matrix", "stat"];
  const INSTRUMENT_SUBMODE_KEYS = {
    run: "sci.run", graph: "sci.graph", table: "sci.table", equation: "sci.equation", matrix: "sci.matrix", stat: "sci.stat",
  };

  function switchModeFromPalette(mode) {
    specimenOpen = false;
    setActiveTool(mode, !isMiniMode);
    if (isMiniMode) byId(MODE_TABS[mode]?.[1])?.focus();
    else focusWorkspaceControl();
  }

  function revealCard(tool, calc) {
    specimenOpen = false;
    setActiveTool(tool);
    if (tool === "date") dateTool.setActiveMode(calc);
    else if (tool === "percent") percentTool.setActiveMode(calc);
    const card = byId("card-" + calc);
    if (!card) return;
    if (card.classList.contains("card-collapsed")) {
      card.classList.remove("card-collapsed");
      const btn = card.querySelector(".collapse-btn");
      if (btn) {
        btn.setAttribute("aria-expanded", "true");
        btn.textContent = t("action.collapse");
      }
      saveCardLayout(tool);
    }
    focusRestoredCard(card);
  }

  function buildPaletteItems() {
    const items = [];
    const full = !isMiniMode;
    const gMode = t("palette.groupModes");
    const gSci = t("tool.scientific");
    const gGraph = t("palette.groupGraphPresets");
    const gUnits = t("tool.units");
    const gDate = t("tool.date");
    const gPct = t("tool.percent");
    const gAct = t("palette.groupActions");

    for (const [mode, [, , key, digit]] of Object.entries(MODE_TABS)) {
      if (!full && mode !== "standard" && mode !== "scientific") continue;
      items.push({
        id: "mode-" + mode, kind: "mode", group: gMode, label: t(key), keywords: [mode, "mode"],
        shortcut: "Alt+" + digit, run: () => switchModeFromPalette(mode),
      });
    }
    INSTRUMENT_SUBMODES.forEach((sub, i) => {
      items.push({
        id: "instrument-" + sub, kind: "mode", group: gSci, label: "F" + (i + 1) + " · " + t(INSTRUMENT_SUBMODE_KEYS[sub]),
        hint: gSci, keywords: ["scientific", "f" + (i + 1), sub], shortcut: "Alt+F" + (i + 1),
        run: () => {
          switchModeFromPalette("scientific");
          scientificTool.setMode(sub);
          byId("sciHomeBtn")?.focus();
        },
      });
    });
    for (const preset of graphingTool.getPresets()) {
      items.push({
        id: "graph-" + preset.id, kind: "mode", group: gGraph, label: preset.label, ltr: true,
        keywords: ["graph", "plot", "preset", preset.id],
        run: () => {
          switchModeFromPalette("scientific");
          scientificTool.setMode("graph");
          graphingTool.applyPresetById(preset.id);
          byId("sciHomeBtn")?.focus();
        },
      });
    }
    if (full) {
      for (const item of UNITS_NAV) {
        if (item.calc === "history") continue;
        items.push({
          id: "units-" + item.calc, kind: "card", group: gUnits, label: t("units.cat." + item.calc),
          keywords: ["unit", "convert", item.calc],
          run: async () => {
            switchModeFromPalette("units");
            await unitsTool.selectCategory(item.calc);
            unitsTool.focusCategory();
          },
        });
      }
      for (const [tool, defs, group] of [["date", DATE_NAV, gDate], ["percent", PERCENT_NAV, gPct]]) {
        for (const item of defs) {
          if (item.calc === "history") continue;
          items.push({
            id: tool + "-" + item.calc, kind: "card", group, label: t(item.key), keywords: [tool, item.calc, "card"],
            run: () => revealCard(tool, item.calc),
          });
        }
      }
    }

    if (nativeWindows) items.push(
      {
        id: "action-mini-basic", kind: "action", group: gAct, label: t("palette.actionMiniBasic"),
        keywords: ["mini", "pop-out", "basic", "window"], run: () => launchMiniPopout(true, "standard"),
      },
      {
        id: "action-mini-scientific", kind: "action", group: gAct, label: t("palette.actionMiniScientific"),
        keywords: ["mini", "pop-out", "scientific", "pro", "window"], run: () => launchMiniPopout(true, "scientific"),
      }
    );
    for (const [theme, key] of [
      ["terminal", "modal.settings.themeTerminal"], ["daylight", "modal.settings.themeDaylight"],
      ["retro", "modal.settings.themeRetro"], ["system", "modal.settings.themeSystem"],
    ]) {
      items.push({
        id: "theme-" + theme, kind: "action", group: gAct, label: t("palette.actionTheme", { name: t(key) }),
        keywords: ["theme", theme],
        run: async () => {
          await handleSelectTheme(theme);
          modals.syncSettingsUi();
        },
      });
    }
    const highOn = getA11yPrefs().contrast === "more";
    items.push({
      id: "action-contrast", kind: "action", group: gAct, label: t("palette.actionContrast"),
      hint: highOn ? t("palette.stateOn") : t("palette.stateOff"), keywords: ["contrast", "aaa", "high", "accessibility"],
      run: () => {
        handleSelectContrast(highOn ? "normal" : "more");
        modals.syncSettingsUi();
      },
    });
    for (const size of ["100", "115", "130", "150"]) {
      items.push({
        id: "scale-" + size, kind: "action", group: gAct, label: t("palette.actionTextSize", { size: size + "%" }),
        keywords: ["text", "size", "zoom", "scale", size],
        run: () => {
          handleSelectScale(size);
          modals.syncSettingsUi();
        },
      });
    }
    for (const loc of LOCALE_META) {
      items.push({
        id: "lang-" + loc.code, kind: "action", group: gAct, label: t("palette.actionLanguage", { name: loc.nativeName }),
        keywords: ["language", "lang", loc.code], run: () => handleSelectLocale(loc.code),
      });
    }
    items.push(
      {
        id: "action-settings", kind: "action", group: gAct, label: t("palette.actionSettings"),
        keywords: ["settings", "preferences"], shortcut: "Alt+S", run: () => modals.openSettings(),
      },
      {
        id: "action-shortcuts", kind: "action", group: gAct, label: t("palette.actionShortcuts"),
        keywords: ["keyboard", "shortcuts", "help"], shortcut: "F1", run: () => modals.openShortcuts(),
      },
      {
        id: "action-manual", kind: "action", group: gAct, label: t("palette.actionManual"),
        keywords: ["manual", "guide", "help", "documentation", "pdf"], run: () => openOfflineManual(),
      },
      {
        id: "action-diagnostics", kind: "action", group: gAct, label: t("diagnostic.title"),
        keywords: ["diagnostics", "report", "crash", "bug", "performance"], run: () => modals.openSettings("diagnostics"),
      },
      {
        id: "action-about", kind: "action", group: gAct, label: t("palette.actionAbout"),
        keywords: ["about", "version"], run: () => modals.openAbout(),
      },
      {
        id: "action-history", kind: "action", group: gAct, label: t("palette.actionHistory"),
        keywords: ["history", "search", "notes"], shortcut: "Alt+H",
        run: () => {
          historySection?.scrollIntoView({ block: "start" });
          historySearch?.focus();
        },
      },
      {
        id: "action-export-json", kind: "action", group: gAct, label: t("palette.actionExportJson"),
        keywords: ["export", "json", "backup"], run: () => handleExportJson(),
      },
      {
        id: "action-export-csv", kind: "action", group: gAct, label: t("palette.actionExportCsv"),
        keywords: ["export", "csv", "spreadsheet"], run: () => handleExportCsv(),
      },
      {
        id: "action-clear-all", kind: "action", group: gAct, label: t("palette.actionClearAll"),
        keywords: ["clear", "reset"], run: () => byId("clearAllBtn")?.click(),
      }
    );
    return items;
  }

  function searchHistoryForPalette(foldedQuery, limit) {
    const out = [];
    const group = t("palette.groupHistory");
    for (const entry of historyEntries) {
      if (out.length >= limit) break;
      if (!canRestoreHistoryEntry(entry)) continue;
      if (!paletteFold(historyHaystack(entry)).includes(foldedQuery)) continue;
      const headline = entry.note?.headline;
      out.push({
        id: "history-" + entry.id, kind: "history", group, ltr: true,
        label: (historyFormula(entry) || "") + " → " + (entry.result || ""),
        hint: historyLabel(entry) + " · " + formatLocalTimeHHMM(entry.timestampMs) + (headline ? " · ✎ " + headline : ""),
        keywords: [headline || ""],
        run: async () => {
          await restoreHistoryEntry(entry);
          highlightHistoryRow(entry.id);
        },
      });
    }
    return out;
  }

  findPalette = initFindPalette({ getItems: buildPaletteItems, searchHistory: searchHistoryForPalette });
  byId("paletteBtn")?.addEventListener("click", (ev) => {
    modals.closeAnyModal();
    findPalette.open(ev.currentTarget);
  });
  byId("skipToMainLink")?.addEventListener("click", (ev) => {
    ev.preventDefault();
    byId("mainWorkspace")?.focus();
  });

  byId("clearAllBtn").addEventListener("click", () => {
    if (activeTool === "standard") standardTool.clearAll();
    else if (activeTool === "scientific" && ["graph", "table"].includes(scientificMode)) graphingTool.clearAll();
    else if (activeTool === "scientific") scientificTool.clearAll();
    else if (activeTool === "programmer") programmerTool.clearAll();
    else if (activeTool === "units") unitsTool.clearAll();
    else if (activeTool === "date") dateTool.clearAll();
    else percentTool.clearAll();
  });

  wireCardControls("date");
  wireCardControls("percent");
  applyCardLayout("date");
  applyCardLayout("percent");
  syncHistoryModeBadge();
  applyFocusProfileTabs();
  setActiveTool(activeTool, false, { keepSpecimen: specimenOpen });
  if (isMiniMode) fitMiniTabs(byId("miniHeaderBar"));
  modals.syncAboutUi();
  renderStoreSafetyBanner();

  window.removeEventListener("pcalc-opening-visible", showProgress);
  if (!nativeWindows) opening?.finish();
  document.documentElement.dataset.engineReady = "true";
  document.documentElement.dataset.engineMode = mode;
  diagnosticPanel?.ready();

  const openCompanion = byId("phoneCompanionBtn");
  const back = byId("phoneInstrumentBtn");
  const layout = byId("sciWorkbenchLayout");
  const companionPanel = byId("sciRightWorkbench");
  const showSheet = (on, moveFocus = true) => {
    layout.dataset.companionSheet = String(on);
    const compact = platformCapabilities().companionSplit === "unavailable";
    openCompanion.setAttribute("aria-expanded", String(compact && on));
    if (compact && on) {
      companionPanel.setAttribute("role", "dialog");
      companionPanel.setAttribute("aria-modal", "true");
    } else {
      companionPanel.removeAttribute("role");
      companionPanel.removeAttribute("aria-modal");
    }
    if (moveFocus && compact) (on ? back : openCompanion).focus();
  };
  openCompanion.addEventListener("click", () => {
    if (platformCapabilities().companionSplit === "available") return;
    if (!history.state?.companion) history.pushState({ ...history.state, companion: true }, "");
    showSheet(true);
  });
  const closeSheet = () => {
    showSheet(false);
    if (history.state?.companion) history.back();
  };
  let returningToInstrument = false;
  function focusInstrument(afterHistory = false, preferred = null) {
    const lcd = byId("sciLcd");
    const input = lcd.contains(preferred) ? preferred : byId("sciExprInput");
    const target = input?.getClientRects().length && !input.closest("[inert]") ? input : byId("sciHomeBtn");
    target?.focus({ preventScroll: true });
    const reveal = () => {
      if (activeTool !== "scientific" || layout.dataset.companionSheet === "true" || !lcd.getClientRects().length) return;
      lcd.scrollIntoView({ block: "nearest", inline: "nearest" });
    };
    // Browser scroll restoration finishes after popstate. Reveal the LCD
    // only for an explicit launch, leaving ordinary Back at its old position.
    if (afterHistory) requestAnimationFrame(reveal);
    else reveal();
  }
  function returnToInstrument(preferred = null) {
    if (companionPanel.getAttribute("aria-modal") === "true") {
      showSheet(false, false);
      if (history.state?.companion) {
        returningToInstrument = { preferred };
        // Focus the requested field while the tap can still invoke a keyboard.
        preferred?.focus({ preventScroll: true });
        history.back();
        return;
      }
    }
    focusInstrument(false, preferred);
  }
  back.addEventListener("click", closeSheet);
  window.addEventListener("popstate", () => {
    const active = activeTool === "scientific";
    showSheet(Boolean(history.state?.companion), active && !returningToInstrument);
    if (returningToInstrument && active) focusInstrument(true, returningToInstrument.preferred);
    returningToInstrument = false;
  });
  window.addEventListener("resize", () => {
    showSheet(layout.dataset.companionSheet === "true" || companionPanel.contains(document.activeElement), false);
  });
  companionPanel.addEventListener("keydown", event => {
    if (companionPanel.getAttribute("aria-modal") !== "true" || trapTabKey(companionPanel, event)) return;
    if (event.key === "Escape") {
      event.preventDefault(); event.stopPropagation(); closeSheet();
    }
  });
  byId("phoneSettingsBtn").addEventListener("click", () => modals.openSettings());
  byId("phoneHistoryBtn").addEventListener("click", () => historyDock.openHistory());
  if (history.state?.companion) showSheet(true, false);
  if (!nativeWindows) offerMiniMigration(scientificTool, () => setActiveTool("scientific"));
  async function flushPending() {
    const writes = [...pendingWrites];
    let saved = scientificTool.flushSession();
    for (const pending of [...autoSaveTimers.values()]) {
      window.clearTimeout(pending.timer);
      if (!await pending.commit()) saved = false;
    }
    const results = await Promise.allSettled(writes);
    return saved && results.every(result => result.status === "fulfilled" && result.value);
  }
  registerServiceWorkerIfServed(async () => await flushPending() && saveDoc("state", state));
  if (launch.desktopTray) {
    await connectDesktop({ flush: flushPending, noteOpen: () => noteModal.isOpen() });
  }
  if (nativeWindows) opening?.finish();
  delete document.documentElement.dataset.settingsPending;
  if (nativeWindows) revealNativeWindow();
  await runTauriSmokeTestIfRequested();
}

boot().catch((err) => {
  // A partial startup still needs a usable, private report path.
  if (!diagnosticPanel && document.documentElement.hasAttribute("data-settings-pending")) {
    window.pcalcStartupHelp?.();
  }
  window.pcalcOpening?.finish();
  delete document.documentElement.dataset.settingsPending;
  if (diagnosticPanel) {
    showRescueView(t("diagnostic.boot"));
    diagnosticPanel.rescue("boot");
  }
  revealNativeWindow();
  throw err;
});
