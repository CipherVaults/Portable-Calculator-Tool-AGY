/* Portable Calculator Tool — Local Persistence (Tauri pcalc-store | IndexedDB / localStorage) */

const DB_NAME = "portable-calculator-tool-v1";
const STORE_NAME = "docs";
const LS_PREFIX = "pcalc:v1:";

export const DEFAULT_CALENDAR = Object.freeze({
  weekend: [6, 7],
  preset: "none",
  hijriOffsetDays: 0,
  hijriOverrides: [],
  excludedHolidays: { us: [], uk: [], eg: [] },
  customHolidays: [],
  observedMode: "observed",
  schemaVersion: 1,
});

export const DEFAULT_SETTINGS = Object.freeze({
  schemaVersion: 1,
  theme: "terminal",
  language: "en",
  digits: "latin",
  historyMode: "auto",
  historyRetentionDays: null,
  dateCalendar: {
    ...DEFAULT_CALENDAR,
    firstDayOfWeek: "monday",
  },
  cardLayouts: {
    date: { order: ["countdown", "between", "add", "business", "age", "info"], collapsed: [] },
    percent: { order: ["change", "percent", "what", "discount", "base", "markup", "tax", "tip"], collapsed: [] },
  },
});

export const DEFAULT_STATE = Object.freeze({
  schemaVersion: 1,
  lastRoute: "date",
  sidebarOpen: false,
  historyOpen: true,
  toolStates: {},
});

export const DEFAULT_HISTORY = Object.freeze({
  schemaVersion: 1,
  entries: [],
});

export const DEFAULT_COUNTDOWNS = Object.freeze({
  schemaVersion: 1,
  items: [],
});

function getTauriInvoke() {
  return window.__TAURI__ && window.__TAURI__.core && typeof window.__TAURI__.core.invoke === "function"
    ? window.__TAURI__.core.invoke
    : null;
}

function openIdb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB unavailable"));
      return;
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error("IndexedDB open failed"));
  });
}

async function idbGet(name) {
  try {
    const db = await openIdb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).get(name);
      req.onsuccess = () => resolve(req.result ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    try {
      return window.localStorage.getItem(LS_PREFIX + name);
    } catch {
      return null;
    }
  }
}

async function idbSet(name, json) {
  try {
    const db = await openIdb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const req = tx.objectStore(STORE_NAME).put(json, name);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  } catch {
    try {
      window.localStorage.setItem(LS_PREFIX + name, json);
    } catch {
      // ignore quota/private mode error
    }
  }
}

export async function loadDoc(name, fallback) {
  const invoke = getTauriInvoke();
  if (invoke) {
    try {
      const outcome = await invoke("store_load", { name });
      if (outcome && outcome.status === "ok" && typeof outcome.doc === "string") {
        return JSON.parse(outcome.doc);
      }
    } catch {
      // fall through to default
    }
    return structuredClone(fallback);
  }

  const raw = await idbGet(name);
  if (typeof raw === "string") {
    try {
      return JSON.parse(raw);
    } catch {
      return structuredClone(fallback);
    }
  }
  return structuredClone(fallback);
}

export async function saveDoc(name, doc) {
  const json = JSON.stringify(doc);
  const invoke = getTauriInvoke();
  if (invoke) {
    try {
      await invoke("store_save", { name, json });
      return true;
    } catch {
      return false;
    }
  }
  await idbSet(name, json);
  return true;
}

export function extractCalendarSpec(settings) {
  const raw = settings?.dateCalendar || DEFAULT_CALENDAR;
  return {
    weekend: Array.isArray(raw.weekend) && raw.weekend.length > 0 ? raw.weekend : [6, 7],
    preset: raw.preset || "none",
    hijriOffsetDays: Number.isInteger(raw.hijriOffsetDays) ? raw.hijriOffsetDays : 0,
    hijriOverrides: Array.isArray(raw.hijriOverrides) ? raw.hijriOverrides : [],
    excludedHolidays: raw.excludedHolidays || { us: [], uk: [], eg: [] },
    customHolidays: Array.isArray(raw.customHolidays) ? raw.customHolidays : [],
    observedMode: raw.observedMode || "observed",
    schemaVersion: 1,
  };
}

export function formatCalendarSummary(settings) {
  const spec = extractCalendarSpec(settings);
  const names = { 1: "Mon", 2: "Tue", 3: "Wed", 4: "Thu", 5: "Fri", 6: "Sat", 7: "Sun" };
  const sorted = [...spec.weekend].sort((a, b) => a - b);
  let weekendText = "no weekend";
  if (sorted.join(",") === "6,7") weekendText = "Sat/Sun";
  else if (sorted.join(",") === "5,6") weekendText = "Fri/Sat";
  else if (sorted.join(",") === "5") weekendText = "Fri only";
  else if (sorted.length > 0) weekendText = sorted.map((d) => names[d] || "").join("/");

  const presetLabels = {
    none: "no holidays",
    us: "US holidays",
    uk: "UK holidays",
    eg: "Egypt holidays",
  };
  let holText = presetLabels[spec.preset] || "no holidays";
  if (spec.customHolidays.length > 0) {
    holText += " + " + spec.customHolidays.length + " custom";
  }
  return weekendText + " · " + holText;
}
