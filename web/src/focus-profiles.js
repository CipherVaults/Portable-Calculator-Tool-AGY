import { applyLauncherPreference } from "./launcher-icon.js";
/* Portable Calculator Tool — Customizable Focus Profiles & Hardware Preferences
 * Allows Casual users, Students, Engineers, and All-in-One users to hide unneeded
 * workspaces without losing safe defaults, and governs Scientific Pro hardware finish
 * in all themes, Right History Dock mode, and Tactile 3D Keys.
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

// The calculator has its own finish. An explicit selection always wins.
// The retired automatic setting opens in Obsidian. Documents from before
// that setting keep their original Daylight or Obsidian preference.
const SCI_FINISHES = ["obsidian", "daylight", "retro"];

export function sciFinishChoice(settings) {
  const choice = settings?.cardLayouts?.scientific?.finish;
  if (SCI_FINISHES.includes(choice)) return choice;
  if (choice == null && settings?.sciFinish === "daylight") return "daylight";
  return "obsidian";
}

export function sciFinishEdits(raw) {
  const finish = SCI_FINISHES.includes(raw) ? raw : "obsidian";
  return {
    // The old portable field accepts only the two original finishes.
    ...(finish !== "retro" ? { sciFinish: finish } : {}),
    cardLayouts: (layouts) => ({
      ...layouts,
      scientific: { ...layouts?.scientific, finish },
    }),
  };
}

// The physical ON key and both Settings views read the same durable choice.
// Keep the intent of explicit two-way preferences from earlier previews.
const SCI_STARTS = ["calculate", "home", "resume"];

export function sciStartChoice(settings) {
  const prefs = settings?.cardLayouts?.scientific;
  if (SCI_STARTS.includes(prefs?.startScreen)) return prefs.startScreen;
  if (prefs?.resumeOnPowerOn === true) return "resume";
  if (prefs?.resumeOnPowerOn === false) return "home";
  return "calculate";
}

export function sciStartEdits(startScreen) {
  if (!SCI_STARTS.includes(startScreen)) return null;
  return {
    cardLayouts: layouts => {
      const scientific = { ...layouts?.scientific, startScreen };
      delete scientific.resumeOnPowerOn;
      return { ...layouts, scientific };
    },
  };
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
  const sciFinish = sciFinishChoice(settings);
  const pref = "pin-" + sciFinish;
  const dockMode = normalizeHistoryDockMode(settings?.historyDock);
  const tactile = settings?.tactileKeys !== false;

  if (typeof document !== "undefined") {
    const root = document.documentElement;
    root.dataset.focusProfile = profile;
    root.dataset.sciFinishPref = pref;
    root.dataset.sciFinish = sciFinish;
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
    sciFinish,
    historyDock: dockMode,
    tactileKeys: tactile,
  };
}
