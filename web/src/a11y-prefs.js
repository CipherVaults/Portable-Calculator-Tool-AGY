/* Portable Calculator Tool — Display Accessibility Preferences (text size & contrast)
 * Text size: 100 | 115 | 130 | 150 (data-scale on <html>, root font-size steps in tokens.css).
 * Contrast: system | normal | more (data-contrast="more" swaps in the 7:1 WCAG AAA tokens;
 * "system" follows prefers-contrast: more live).
 * Both are per-device display preferences mirrored to localStorage so prepaint.js applies
 * them before first paint. Contrast is also stored in the portable settings document.
 */

export const VALID_TEXT_SCALES = Object.freeze(["100", "115", "130", "150"]);
export const VALID_CONTRAST_PREFS = Object.freeze(["system", "normal", "high"]);

const A11Y_LS_SCALE_KEY = "pcalc:v1:scale";
const A11Y_LS_CONTRAST_KEY = "pcalc:v1:contrast";

let a11yScale = "100";
let a11yContrastPref = "high";
let a11yContrastQuery = null;
const a11yListeners = new Set();

export function normalizeTextScale(raw) {
  if (raw === null || raw === undefined) return null;
  const val = String(raw).trim().replace(/%$/, "");
  return VALID_TEXT_SCALES.includes(val) ? val : null;
}

export function normalizeContrastPref(raw) {
  if (!raw || typeof raw !== "string") return null;
  const val = raw.trim().toLowerCase();
  if (val === "more" || val === "aaa") return "high";
  if (val === "standard") return "normal";
  return VALID_CONTRAST_PREFS.includes(val) ? val : null;
}

export function readContrastMirror() {
  try {
    const raw = window.localStorage.getItem(A11Y_LS_CONTRAST_KEY);
    if (raw === "more") return "high";
    if (raw === "normal" || raw === "system") return raw;
  } catch { /* Storage is optional for presentation. */ }
  return null;
}

function a11ySystemPrefersMore() {
  try {
    return Boolean(window.matchMedia && window.matchMedia("(prefers-contrast: more)").matches);
  } catch {
    return false;
  }
}

function a11yNotify() {
  const snapshot = getA11yPrefs();
  for (const fn of a11yListeners) {
    try {
      fn(snapshot);
    } catch {
      // isolate subscriber errors
    }
  }
}

function a11yPersist(key, value, persistLocal) {
  if (!persistLocal) return;
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // storage may be disabled
  }
}

export function getA11yPrefs() {
  const root = typeof document !== "undefined" ? document.documentElement : null;
  return {
    scale: a11yScale,
    contrastPref: a11yContrastPref,
    contrast: root?.dataset.contrast === "more" ? "more" : "normal",
  };
}

export function onA11yPrefsChange(fn) {
  if (typeof fn !== "function") return () => {};
  a11yListeners.add(fn);
  return () => a11yListeners.delete(fn);
}

export function applyTextScale(raw, { persistLocal = true } = {}) {
  a11yScale = normalizeTextScale(raw) || "100";
  if (typeof document !== "undefined") document.documentElement.dataset.scale = a11yScale;
  a11yPersist(A11Y_LS_SCALE_KEY, a11yScale, persistLocal);
  a11yNotify();
  return a11yScale;
}

export function applyContrastPref(raw, { persistLocal = true } = {}) {
  a11yContrastPref = normalizeContrastPref(raw) || "high";
  const resolved = a11yContrastPref === "high" || (a11yContrastPref === "system" && a11ySystemPrefersMore())
    ? "more"
    : "normal";
  if (typeof document !== "undefined") {
    document.documentElement.dataset.contrast = resolved;
    document.documentElement.dataset.contrastPref = a11yContrastPref;
  }
  a11yPersist(A11Y_LS_CONTRAST_KEY, a11yContrastPref === "high" ? "more" : a11yContrastPref, persistLocal);
  a11yNotify();
  return resolved;
}

/** Adopt the pre-paint values (or launch overrides, which never persist) and track prefers-contrast live. */
export function initA11yPrefs({ scale = null, contrast = null } = {}) {
  const root = document.documentElement;
  applyTextScale(normalizeTextScale(scale) || normalizeTextScale(root.dataset.scale) || "100", {
    persistLocal: false,
  });
  applyContrastPref(normalizeContrastPref(contrast) || normalizeContrastPref(root.dataset.contrastPref) || "high", {
    persistLocal: false,
  });
  if (!a11yContrastQuery && window.matchMedia) {
    try {
      a11yContrastQuery = window.matchMedia("(prefers-contrast: more)");
      const onSystemChange = () => {
        if (a11yContrastPref === "system") applyContrastPref("system", { persistLocal: false });
      };
      if (typeof a11yContrastQuery.addEventListener === "function") {
        a11yContrastQuery.addEventListener("change", onSystemChange);
      }
    } catch {
      a11yContrastQuery = null;
    }
  }
  return getA11yPrefs();
}
