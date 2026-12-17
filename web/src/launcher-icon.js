// Keep all URLs in the packaged document. A saved setting can only select
// one of three original marks, never supply an asset URL, file or command.
const LAUNCHER_KEY = "pcalc:v1:launcher";
const LAUNCHER_CHOICES = ["auto", "obsidian", "daylight", "retro"];

export function launcherChoice(settings, desktop) {
  const choice = settings?.cardLayouts?.appearance?.launcher;
  return LAUNCHER_CHOICES.includes(choice) ? choice : desktop ? "obsidian" : "auto";
}

export function launcherEdits(choice) {
  if (!LAUNCHER_CHOICES.includes(choice)) return null;
  return {
    cardLayouts: layouts => ({
      ...layouts, appearance: { ...layouts?.appearance, launcher: choice },
    }),
  };
}

export function syncLauncherIcon() {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  const theme = root.dataset.theme;
  const pref = root.dataset.launcherPref;
  const selected = pref === "auto" ? theme : pref;
  const icon = selected === "daylight" || selected === "retro" ? selected : "obsidian";
  if (root.dataset.launcher !== icon) root.dataset.launcher = icon;
  for (const link of document.querySelectorAll("link[data-launcher]")) {
    const surface = theme === "daylight" || theme === "retro" ? theme : "obsidian";
    const key = link.rel === "manifest" && surface !== icon ? icon + "-on-" + surface : icon;
    const next = link.getAttribute("data-" + key);
    if (next && link.getAttribute("href") !== next) link.setAttribute("href", next);
  }
  const preview = document.getElementById("launcherPreview");
  if (preview && preview.dataset.preview !== theme) preview.dataset.preview = theme;
}

export function applyLauncherPreference(settings, persistLocal) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  const choice = launcherChoice(settings, root.dataset.host === "native_desktop");
  root.dataset.launcherPref = choice;
  syncLauncherIcon();
  if (persistLocal) {
    try { window.localStorage.setItem(LAUNCHER_KEY, choice); }
    catch { /* The checked settings document remains authoritative. */ }
  }
}
