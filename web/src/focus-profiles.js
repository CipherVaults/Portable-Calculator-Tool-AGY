import { applyLauncherPreference } from "./launcher-icon.js";
/* Portable Calculator Tool — Customizable Focus Profiles & Hardware Preferences
 * Allows Casual users, Students, Engineers, and All-in-One users to hide unneeded
 * workspaces without losing safe defaults, and governs Scientific Pro hardware finish
 * in Retro, Right History Dock mode, and Tactile 3D Keys.
 */

export const ALL_WORKSPACE_TOOLS = Object.freeze([
  "standard",
  "scientific",
  "programmer",
  "units",
  "date",
  "percent",
]);

export const FOCUS_PRESETS = Object.freeze({
  all: Object.freeze({
    id: "all",
    labelKey: "focus.profileAll",
    descKey: "focus.profileAllDesc",
    tools: Object.freeze(["standard", "scientific", "programmer", "units", "date", "percent"]),
    recommendedMini: "standard",
  }),
  casual: Object.freeze({
    id: "casual",
    labelKey: "focus.profileCasual",
    descKey: "focus.profileCasualDesc",
    tools: Object.freeze(["standard", "date", "percent"]),
    recommendedMini: "standard",
  }),
  student: Object.freeze({
    id: "student",
    labelKey: "focus.profileStudent",
    descKey: "focus.profileStudentDesc",
    tools: Object.freeze(["scientific"]),
    recommendedMini: "scientific",
  }),
  engineer: Object.freeze({
    id: "engineer",
    labelKey: "focus.profileEngineer",
    descKey: "focus.profileEngineerDesc",
    tools: Object.freeze(["scientific", "programmer", "units"]),
    recommendedMini: "scientific",
  }),
  custom: Object.freeze({
    id: "custom",
    labelKey: "focus.profileCustom",
    descKey: "focus.profileCustomDesc",
    tools: Object.freeze(["standard", "scientific", "programmer", "units", "date", "percent"]),
    recommendedMini: "standard",
  }),
});

const LS_PROFILE_KEY = "pcalc:v1:focusProfile";
const LS_SCI_FINISH_KEY = "pcalc:v1:sciFinish";
const LS_DOCK_MODE_KEY = "pcalc:v1:historyDock";
const LS_TACTILE_KEY = "pcalc:v1:tactileKeys";

export function normalizeFocusProfile(raw) {
  if (!raw || typeof raw !== "string") return "all";
  const low = raw.trim().toLowerCase();
  return Object.prototype.hasOwnProperty.call(FOCUS_PRESETS, low) ? low : "all";
}

// Older documents and pre-paint mirrors have an Obsidian or Daylight
// preference that only affected Retro. Keep that behaviour until a choice
// is made here. New choices are explicit across every workspace theme.
const SCI_FINISHES = ["obsidian", "daylight", "retro"];

function finishPreference(settings) {
  const choice = settings?.cardLayouts?.scientific?.finish;
  if (choice === "auto") return "auto";
  if (SCI_FINISHES.includes(choice)) return "pin-" + choice;
  const legacy = settings?.sciFinish;
  return legacy === "daylight" || legacy === "obsidian" ? legacy : "auto";
}

function finishForTheme(theme, pref) {
  if (pref === "pin-obsidian") return "obsidian";
  if (pref === "pin-daylight") return "daylight";
  if (pref === "pin-retro") return "retro";
  return theme === "retro" && (pref === "obsidian" || pref === "daylight") ? pref : "auto";
}

export function sciFinishChoice(settings, theme) {
  return finishForTheme(theme, finishPreference(settings));
}

export function sciFinishEdits(raw) {
  const finish = SCI_FINISHES.includes(raw) ? raw : "auto";
  return {
    // The old portable field accepts only the two original finishes.
    ...(finish === "obsidian" || finish === "daylight" ? { sciFinish: finish } : {}),
    cardLayouts: (layouts) => ({
      ...layouts,
      scientific: { ...layouts?.scientific, finish },
    }),
  };
}

export function resolvedSciFinish(theme, pref) {
  const choice = finishForTheme(theme, pref);
  if (choice !== "auto") return choice;
  return theme === "daylight" || theme === "retro" ? theme : "obsidian";
}

export function normalizeHistoryDockMode(raw) {
  if (!raw || typeof raw !== "string") return "auto";
  const low = raw.trim().toLowerCase();
  return low === "open" || low === "hidden" ? low : "auto";
}

export function resolveVisibleTools(settings) {
  const profile = normalizeFocusProfile(settings?.focusProfile);
  if (profile !== "custom") {
    return [...FOCUS_PRESETS[profile].tools];
  }
  const rawList = Array.isArray(settings?.visibleTools) ? settings.visibleTools : [];
  const filtered = ALL_WORKSPACE_TOOLS.filter((tool) => rawList.includes(tool));
  return filtered.length > 0 ? filtered : [...ALL_WORKSPACE_TOOLS];
}

export function detectMatchingProfile(tools) {
  const set = new Set(tools);
  for (const key of ["all", "casual", "student", "engineer"]) {
    const presetTools = FOCUS_PRESETS[key].tools;
    if (presetTools.length === set.size && presetTools.every((t) => set.has(t))) {
      return key;
    }
  }
  return "custom";
}

export function applyWorkspacePrefsToDom(settings, { persistLocal = true } = {}) {
  const profile = normalizeFocusProfile(settings?.focusProfile);
  const pref = finishPreference(settings);
  const dockMode = normalizeHistoryDockMode(settings?.historyDock);
  const tactile = settings?.tactileKeys !== false;

  if (typeof document !== "undefined") {
    const root = document.documentElement;
    root.dataset.focusProfile = profile;
    root.dataset.sciFinishPref = pref;
    root.dataset.sciFinish = resolvedSciFinish(root.dataset.theme, pref);
    root.dataset.historyDock = dockMode;
    root.dataset.tactileKeys = tactile ? "on" : "off";
    applyLauncherPreference(settings, persistLocal);
  }

  if (persistLocal) {
    try {
      window.localStorage.setItem(LS_PROFILE_KEY, profile);
      window.localStorage.setItem(LS_SCI_FINISH_KEY, pref);
      window.localStorage.setItem(LS_DOCK_MODE_KEY, dockMode);
      window.localStorage.setItem(LS_TACTILE_KEY, tactile ? "on" : "off");
    } catch {
      // ignore localStorage restrictions
    }
  }

  return {
    focusProfile: profile,
    visibleTools: resolveVisibleTools(settings),
    sciFinish: sciFinishChoice(settings, typeof document !== "undefined" ? document.documentElement.dataset.theme : settings?.theme),
    historyDock: dockMode,
    tactileKeys: tactile,
  };
}
