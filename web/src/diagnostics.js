// Diagnostics stay on this device. Accept only bounded, purpose-specific
// fields. Never serialize a thrown value, exception text, URL, request,
// result, document, browser agent string or arbitrary object property.
const diagnosticKey = "pcalc:diagnostics:v1";
const historyLimit = 12;
const recordLimit = 8192;
const incidentTypes = [
  "ui_error", "script_error", "load_error", "unhandled_rejection", "boot", "engine_start",
  "engine_exception", "worker_crashed", "worker_error", "engine_not_ready", "queue_full", "timeout",
  "discarded",
];
const diagnosticModules = [
  "inline", "main", "engine", "engine-worker", "storage", "storage-core", "i18n", "dom", "modals",
  "scientific", "standard", "programmer", "units", "percent", "date", "stat-lab", "instrument-graph",
  "instrument-hardware", "key-sound", "history-dock", "desktop-session", "diagnostics-ui",
];
const diagnosticFamilies = ["meta", "calc", "date", "graph", "graph3d", "geometry", "stats", "financial", "database",
  "prog", "units", "percent", "history", "countdowns", "notes", "settings"];
const safeWorkspace = ["standard", "scientific", "programmer", "units", "date", "percent"];
const safeMode = ["tauri", "worker", "worker-single", "wasm-single"];
const safeSurface = ["native_desktop", "browser_pwa", "single_file"];
const safeIssue = ["Error", "TypeError", "SyntaxError", "RangeError", "ReferenceError", "URIError",
  "SecurityError", "NotAllowedError", "QuotaExceededError", "DataError", "InvalidStateError", "AbortError"];
const safeDiagnostic = (value, options) => options.includes(value) ? value : "unknown";
const diagnosticInteger = (value, cap) => Number.isInteger(value) && value >= 0 && value <= cap ? value : 0;
const elapsedMs = value => Number.isFinite(value) ? Math.max(0, Math.min(3600000, Math.round(value))) : null;
const stampCode = value => typeof value === "string" && /^[0-9a-f]{16}$/.test(value) ? value : "unknown";

function incidentRecord(data) {
  if (!incidentTypes.includes(data?.kind)) return null;
  const area = safeDiagnostic(data.area, diagnosticModules);
  const item = {
    build: stampCode(data.build),
    kind: data.kind,
    phase: safeDiagnostic(data.phase, ["boot", "ready", "rescue"]),
    workspace: safeDiagnostic(data.workspace, safeWorkspace),
    window: safeDiagnostic(data.window, ["main", "mini"]),
    afterMs: elapsedMs(data.afterMs),
  };
  if (diagnosticFamilies.includes(data.family)) item.family = data.family;
  if (safeIssue.includes(data.type)) item.type = data.type;
  if (area !== "unknown") {
    item.area = area;
    item.line = diagnosticInteger(data.line, 1000000);
    item.column = diagnosticInteger(data.column, 1000000);
  }
  return item;
}

function nativeIncident(data) {
  if (!["starting", "running"].includes(data?.phase)) return null;
  const version = data.version;
  return {
    phase: data.phase,
    version: Array.isArray(version) && version.length === 3 ? version.map(n => diagnosticInteger(n, 65535)) : null,
    panic: data.panic ? {
      module: safeDiagnostic(data.panic.module, ["application", "store", "calculation", "window", "other"]),
      line: diagnosticInteger(data.panic.line, 1000000),
    } : null,
  };
}

function decodeDiagnosticRecord(raw) {
  if (raw == null) return { enabled: true, incidents: [] };
  if (typeof raw !== "string" || raw.length > recordLimit) return null;
  try {
    const state = JSON.parse(raw);
    if (state?.schemaVersion !== 1 || typeof state.enabled !== "boolean" || !Array.isArray(state.incidents)) return null;
    const incidents = state.enabled ? state.incidents.slice(-historyLimit).map(incidentRecord).filter(Boolean) : [];
    return { enabled: state.enabled, incidents };
  } catch {
    return null;
  }
}

function diagnosticTiming(samples) {
  const values = samples.slice().sort((a, b) => a - b);
  const n = values.length;
  const percentile = p => values[Math.ceil(n * p) - 1] ?? null;
  return { samples: n, medianMs: percentile(.5), p95Ms: percentile(.95), maxMs: percentile(1) };
}

// Keep only the latest 64 engine round trips, in memory. Ordinary calculation
// errors and superseded graph requests are not application incidents.
export function createDiagnosticSession({ read, write, now, environment, native }) {
  let enabled = true, storage = "local", incidents = [], lastFault = -Infinity;
  let phase = "boot", start = 0, readyMs = null, lastNative = null, nativeStatus = native ? "pending" : "not_applicable";
  let mutedHere = false, generation = 0;
  const timings = [], longTasks = [];
  function pull() {
    let state;
    try { state = decodeDiagnosticRecord(read()); } catch { storage = "memory"; return; }
    if (state === null) {
      storage = "incompatible";
      enabled = false;
      incidents = [];
      timings.length = longTasks.length = 0;
      readyMs = null;
      return;
    }
    if (storage === "memory" && state.enabled) return;
    storage = "local";
    if (!state.enabled || mutedHere) {
      enabled = false;
      incidents = [];
      timings.length = longTasks.length = 0;
      readyMs = null;
      return;
    }
    incidents = state.incidents;
    enabled = true;
  }
  function save() {
    if (storage === "incompatible") return;
    try {
      const raw = JSON.stringify({ schemaVersion: 1, enabled, incidents });
      if (raw.length > recordLimit) throw new Error("diagnostics size");
      write(raw);
      storage = "local";
    } catch {
      storage = "memory";
    }
  }
  function fail(kind, location = {}) {
    if (!incidentTypes.includes(kind) || !enabled) return;
    try {
      const when = now();
      if (when - lastFault < 200) return;
      pull();
      if (!enabled) return;
      const env = environment();
      const row = incidentRecord({
        kind, build: env.build, phase, afterMs: when - start, workspace: env.workspace, window: env.window,
        family: location.family, area: location.area, type: location.type, line: location.line, column: location.column,
      });
      if (!row) return;
      lastFault = when;
      incidents.push(row);
      if (incidents.length > historyLimit) incidents.shift();
      save();
    } catch {
      // Logging must never start its own failure loop.
    }
  }
  async function refreshNative(action) {
    if (!native) return;
    const turn = ++generation;
    let timer;
    try {
      // A busy desktop bridge must not strand a user in the report panel.
      const data = await Promise.race([
        native(action),
        new Promise(resolve => { timer = setTimeout(() => resolve(null), 3000); }),
      ]);
      if (turn !== generation) return;
      if (typeof data?.enabled !== "boolean") throw new Error("diagnostics response");
      nativeStatus = data.enabled ? "on" : "off";
      lastNative = data.enabled ? nativeIncident(data.previous) : null;
      if (!data.enabled && enabled) {
        enabled = false;
        mutedHere = true;
        incidents = [];
        timings.length = longTasks.length = 0;
        readyMs = null;
        save();
      }
    } catch {
      if (turn === generation) {
        nativeStatus = "unavailable";
        lastNative = null;
      }
    } finally {
      clearTimeout(timer);
    }
  }
  async function update(action) {
    if (!["inspect", "clear", "enable", "disable"].includes(action)) return;
    pull();
    if (action !== "inspect") {
      if (storage === "incompatible") return;
      if (action !== "clear") {
        enabled = action === "enable";
        mutedHere = !enabled;
      }
      timings.length = longTasks.length = 0;
      incidents = [];
      lastNative = null;
      readyMs = null;
      lastFault = -Infinity;
      save();
    }
    await refreshNative(action);
  }
  function snapshot() {
    pull();
    const e = environment();
    return {
      schemaVersion: 1,
      product: "PCT",
      version: typeof e.version === "string" && /^\d{1,3}\.\d{1,3}\.\d{1,3}(?:-beta\.[1-9]\d{0,2})?$/.test(e.version) ? e.version : "unknown",
      build: stampCode(e.build),
      host: safeDiagnostic(e.host, safeSurface),
      os: safeDiagnostic(e.os, ["windows", "linux", "macos", "android", "ios"]),
      language: safeDiagnostic(e.language, ["en", "ar", "de", "es", "fr", "it", "ja", "ko", "pt-BR", "ru", "tr", "zh-Hans"]),
      layout: safeDiagnostic(e.layout, ["phone", "tablet", "desktop"]),
      window: safeDiagnostic(e.window, ["mini", "main"]),
      engine: safeDiagnostic(e.engine, safeMode),
      workerRestarts: diagnosticInteger(e.workerRestarts, 100000),
      protectedDocuments: diagnosticInteger(e.protectedDocuments, 10000),
      phase,
      enabled,
      storage,
      nativeStatus,
      lastDesktopInterruption: enabled ? lastNative : null,
      startupMs: enabled ? readyMs : null,
      engineRoundTrip: diagnosticTiming(enabled ? timings : []),
      longTasks: enabled && e.observing ? diagnosticTiming(longTasks) : null,
      incidents: enabled ? incidents.map(incidentRecord).filter(Boolean) : [],
    };
  }
  pull();
  return {
    update, snapshot, fail,
    active() { return enabled; },
    changed() {
      // Invalidate in-flight desktop replies and old previews. Read the
      // authoritative record again instead of consuming a storage event body.
      ++generation;
      lastNative = null;
      if (storage !== "memory") mutedHere = false;
      storage = "local";
      pull();
      if (!incidents.length) {
        timings.length = longTasks.length = 0;
        lastFault = -Infinity;
        readyMs = null;
      }
    },
    promote() { start = now(); },
    ready(success) {
      phase = success ? "ready" : "rescue";
      if (enabled) readyMs = elapsedMs(now() - start);
    },
    stall(ms) {
      if (!enabled || !Number.isFinite(ms) || ms < 50) return;
      longTasks.push(elapsedMs(ms));
      if (longTasks.length > 64) longTasks.shift();
    },
    measure(ms, failure, family) {
      if (!enabled || failure === "cancelled") return;
      if (Number.isFinite(ms) && ms >= 0) {
        timings.push(elapsedMs(ms));
        if (timings.length > 64) timings.shift();
      }
      if (failure) fail(failure, { family });
    },
  };
}

let activeDiagnosticSession;
export function reportWorkerStop() {
  activeDiagnosticSession?.fail("worker_crashed");
}
export function timeEngineCall() {
  return activeDiagnosticSession?.active() ? performance.now() : null;
}
export function finishEngineCall(start, failure, op) {
  if (start == null || !activeDiagnosticSession) return;
  const family = failure && typeof op === "string" ? op.slice(0, 24).split(".")[0] : null;
  activeDiagnosticSession.measure(performance.now() - start, failure, family);
}

function diagnosticOs(agent) {
  if (/Android/.test(agent)) return "android";
  if (/Windows/.test(agent)) return "windows";
  if (/iPhone|iPad|iPod/.test(agent)) return "ios";
  if (/Macintosh/.test(agent)) return "macos";
  if (/Linux/.test(agent)) return "linux";
  return "unknown";
}

function issueType(error) {
  try {
    return safeDiagnostic(error?.name, safeIssue);
  } catch {
    return "unknown";
  }
}

// Keep a basename only when it exactly matches a shipped module. Inline
// script filenames such as the user's local HTML path never enter the record.
function scriptSite(event) {
  const source = typeof event.filename === "string" ? event.filename : "";
  const match = /\/src\/(?:tools\/)?([a-z-]+)\.js$/.exec(source);
  return { type: issueType(event.error), area: source === window.location.href ? "inline" : match?.[1], line: event.lineno, column: event.colno };
}

export function installDiagnostics(environment, onChange) {
  const native = environment().host === "native_desktop"
    ? action => window.__TAURI__.core.invoke("desktop_diagnostics", { action }) : null;
  let observing = false;
  const session = createDiagnosticSession({
    read: () => localStorage.getItem(diagnosticKey),
    write: raw => localStorage.setItem(diagnosticKey, raw),
    now: () => performance.now(),
    environment: () => ({
      ...environment(), observing,
      build: document.querySelector('meta[name="pct-build"]')?.content,
      language: document.documentElement.lang,
      workspace: document.documentElement.dataset.activeTool,
      window: document.body.classList.contains("is-mini-mode") ? "mini" : "main",
      os: diagnosticOs(navigator.userAgent),
    }),
    native,
  });
  activeDiagnosticSession = session;
  window.addEventListener("error", event => {
    if (event.target !== window) {
      if (["IMG", "LINK", "SCRIPT"].includes(event.target?.tagName)) session.fail("load_error");
      return;
    }
    session.fail(event.error ? "ui_error" : "script_error", scriptSite(event));
  }, true);
  window.addEventListener("unhandledrejection", event => {
    session.fail("unhandled_rejection", { type: issueType(event.reason) });
  });
  window.addEventListener("storage", event => {
    if (event.key != null && event.key !== diagnosticKey) return;
    session.changed();
    onChange();
  });
  try {
    if (window.PerformanceObserver?.supportedEntryTypes?.includes("longtask")) {
      const observer = new PerformanceObserver(list => {
        if (document.hidden || !session.active()) return;
        for (const entry of list.getEntries()) session.stall(entry.duration);
      });
      observer.observe({ type: "longtask" });
      observing = true;
    }
  } catch { /* Timing support is optional. */ }
  if (performance.getEntriesByName?.("pcalc:mini-promoted", "mark")?.length) session.promote();
  if (document.wasDiscarded) session.fail("discarded");
  return session;
}
