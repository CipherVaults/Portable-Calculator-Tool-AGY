/* Portable Calculator Tool — Theme Controller (Terminal / Daylight / Retro / System)
 * Reacts live to prefers-color-scheme when "system" is selected, mirrors preference to
 * localStorage for zero-flash pre-paint, and notifies subscribers (e.g. Canvas 2D Graphing).
 */

import { syncLauncherIcon } from "./launcher-icon.js";
import { resolvedSciFinish } from "./focus-profiles.js";

export const VALID_THEME_PREFS = Object.freeze(["terminal", "daylight", "retro", "system"]);
export const VALID_RESOLVED_THEMES = Object.freeze(["terminal", "daylight", "retro"]);

const LS_THEME_KEY = "pcalc:v1:theme";

const THEME_META = Object.freeze({
  terminal: { themeColor: "#0E0F12", colorScheme: "dark" },
  daylight: { themeColor: "#F4F1EA", colorScheme: "light" },
  retro: { themeColor: "#C0C0C0", colorScheme: "light" },
});

let currentPref = "terminal";
let currentResolved = "terminal";
let systemMediaQuery = null;
const listeners = new Set();

export function normalizeThemePreference(raw) {
  if (!raw || typeof raw !== "string") return null;
  const low = raw.trim().toLowerCase();
  return VALID_THEME_PREFS.includes(low) ? low : null;
}

export function resolveTheme(pref) {
  const norm = normalizeThemePreference(pref) || "terminal";
  if (norm === "system") {
    try {
      if (typeof window !== "undefined" && window.matchMedia) {
        return window.matchMedia("(prefers-color-scheme: light)").matches ? "daylight" : "terminal";
      }
    } catch {
      // fall through
    }
    return "terminal";
  }
  return norm;
}

export function getThemePreference() {
  return currentPref;
}

export function getActiveTheme() {
  return currentResolved;
}

export function onThemeChange(fn) {
  if (typeof fn !== "function") return () => {};
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function applyTheme(pref, { persistLocal = true } = {}) {
  const norm = normalizeThemePreference(pref) || "terminal";
  const resolved = resolveTheme(norm);
  const changed = resolved !== currentResolved || norm !== currentPref;
  currentPref = norm;
  currentResolved = resolved;

  if (typeof document !== "undefined") {
    const root = document.documentElement;
    root.dataset.theme = resolved;
    root.dataset.sciFinish = resolvedSciFinish(resolved, root.dataset.sciFinishPref);
    root.dataset.themePref = norm;
    // In-app marks follow the workspace, even with a fixed launcher icon.
    syncLauncherIcon();
    for (const mark of document.querySelectorAll("img.app-icon")) {
      const source = mark.dataset[resolved];
      if (source && mark.getAttribute("src") !== source) mark.setAttribute("src", source);
    }
    const meta = THEME_META[resolved] || THEME_META.terminal;
    const tc = document.querySelector('meta[name="theme-color"]');
    if (tc) tc.setAttribute("content", meta.themeColor);
    const cs = document.querySelector('meta[name="color-scheme"]');
    if (cs) cs.setAttribute("content", meta.colorScheme);
  }

  if (persistLocal) {
    try {
      window.localStorage.setItem(LS_THEME_KEY, norm);
    } catch {
      // ignore storage errors
    }
  }

  if (changed) {
    for (const fn of listeners) {
      try {
        fn({ pref: currentPref, theme: currentResolved });
      } catch {
        // isolate subscriber errors
      }
    }
  }
  return { pref: currentPref, theme: currentResolved };
}

export function initThemeSystem(initialPref = null, { persistLocal = true } = {}) {
  let startPref = normalizeThemePreference(initialPref);
  if (!startPref && typeof document !== "undefined") {
    startPref = normalizeThemePreference(document.documentElement.dataset.themePref);
  }
  if (!startPref) {
    try {
      startPref = normalizeThemePreference(window.localStorage.getItem(LS_THEME_KEY));
    } catch {
      startPref = null;
    }
  }
  applyTheme(startPref || "terminal", { persistLocal });

  if (typeof window !== "undefined" && window.matchMedia && !systemMediaQuery) {
    try {
      systemMediaQuery = window.matchMedia("(prefers-color-scheme: light)");
      const handleSystemChange = () => {
        if (currentPref === "system") {
          applyTheme("system", { persistLocal: false });
        }
      };
      if (typeof systemMediaQuery.addEventListener === "function") {
        systemMediaQuery.addEventListener("change", handleSystemChange);
      } else if (typeof systemMediaQuery.addListener === "function") {
        systemMediaQuery.addListener(handleSystemChange);
      }
    } catch {
      systemMediaQuery = null;
    }
  }

  return { pref: currentPref, theme: currentResolved };
}
