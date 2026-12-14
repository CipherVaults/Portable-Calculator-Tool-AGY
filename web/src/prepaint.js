/* Portable Calculator Tool — Zero-Flash Pre-Paint Bootstrap
 * Runs synchronously in <head> before first paint to set data-theme, dir, lang,
 * data-scale (text size) and data-contrast from URL query params or localStorage
 * (zero DOM sinks, zero .style writes). A promoted standby Mini reruns it.
 */
(function () {
  var THEMES = { terminal: "terminal", daylight: "daylight", retro: "retro", system: "system" };
  var LANGS = {
    en: "en",
    ar: "ar",
    es: "es",
    fr: "fr",
    de: "de",
    "pt-br": "pt-BR",
    it: "it",
    ru: "ru",
    tr: "tr",
    "zh-hans": "zh-Hans",
    ja: "ja",
    ko: "ko",
    "en-xa": "en-XA",
    "ar-xb": "ar-XB",
  };
  var SCALES = { "100": "100", "115": "115", "130": "130", "150": "150" };
  var CONTRASTS = { system: "system", normal: "normal", standard: "normal", high: "high", aaa: "high", more: "high" };
  var PROFILES = { all: "all", casual: "casual", student: "student", engineer: "engineer", custom: "custom" };
  var SCI_FINISHES = {
    auto: "auto", obsidian: "obsidian", daylight: "daylight",
    "pin-obsidian": "pin-obsidian", "pin-daylight": "pin-daylight", "pin-retro": "pin-retro",
  };
  var DOCK_MODES = { auto: "auto", open: "open", hidden: "hidden" };
  var TACTILE_MODES = { on: "on", off: "off" };
  var THEME_COLORS = {
    terminal: { color: "#0E0F12", scheme: "dark" },
    daylight: { color: "#F4F1EA", scheme: "light" },
    retro: { color: "#C0C0C0", scheme: "light" },
  };

  // Own keys only, so inherited names such as "constructor" never reach the attributes.
  function lookup(table, raw) {
    if (!raw || typeof raw !== "string") return null;
    var key = raw.trim().toLowerCase();
    return Object.prototype.hasOwnProperty.call(table, key) ? table[key] : null;
  }

  function normTheme(raw) {
    return lookup(THEMES, raw);
  }

  function normLang(raw) {
    return lookup(LANGS, raw);
  }

  function prepaint() {
    var qTheme = null;
    var qLang = null;
    var qScale = null;
    var qContrast = null;
    var storedContrast = null;
    try {
      var params = new URLSearchParams(window.location.search || "");
      qTheme = normTheme(params.get("theme"));
      qLang = normLang(params.get("lang"));
      qScale = lookup(SCALES, params.get("scale"));
      qContrast = lookup(CONTRASTS, params.get("contrast"));
      storedContrast = lookup({ high: "high", normal: "normal", system: "system" }, params.get("storedContrast"));
    } catch (_) {
      // ignore URL parsing errors
    }

    var savedTheme = null;
    var savedLauncher = null;
    var savedLang = null;
    var savedScale = null;
    var savedContrast = null;
    var savedProfile = null;
    var savedSciFinish = null;
    var savedDockMode = null;
    var savedTactile = null;
    try {
      savedLauncher = lookup({ auto: "auto", obsidian: "obsidian", daylight: "daylight", retro: "retro" },
        window.localStorage.getItem("pcalc:v1:launcher"));
      savedTheme = normTheme(window.localStorage.getItem("pcalc:v1:theme"));
      savedLang = normLang(window.localStorage.getItem("pcalc:v1:lang"));
      savedScale = lookup(SCALES, window.localStorage.getItem("pcalc:v1:scale"));
      savedContrast = lookup({ system: "system", normal: "normal", more: "high" }, window.localStorage.getItem("pcalc:v1:contrast"));
      savedProfile = lookup(PROFILES, window.localStorage.getItem("pcalc:v1:focusProfile"));
      savedSciFinish = lookup(SCI_FINISHES, window.localStorage.getItem("pcalc:v1:sciFinish"));
      savedDockMode = lookup(DOCK_MODES, window.localStorage.getItem("pcalc:v1:historyDock"));
      savedTactile = lookup(TACTILE_MODES, window.localStorage.getItem("pcalc:v1:tactileKeys"));
    } catch (_) {
      // storage may be disabled
    }

    var prefTheme = qTheme || savedTheme || "terminal";
    var resolvedTheme = prefTheme;
    if (prefTheme === "system") {
      try {
        resolvedTheme =
          window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches
            ? "daylight"
            : "terminal";
      } catch (_) {
        resolvedTheme = "terminal";
      }
    }

    var lang = qLang || savedLang || "en";
    var dir = lang === "ar" || lang === "ar-XB" ? "rtl" : "ltr";

    var scale = qScale || savedScale || "100";
    var contrastPref = qContrast || storedContrast || savedContrast || "high";
    var contrast = contrastPref === "high" ? "more" : "normal";
    if (contrastPref === "system") {
      try {
        contrast = window.matchMedia && window.matchMedia("(prefers-contrast: more)").matches ? "more" : "normal";
      } catch (_) {
        contrast = "normal";
      }
    }

    var root = document.documentElement;
    root.setAttribute("data-theme", resolvedTheme);
    root.setAttribute("data-theme-pref", prefTheme);
    // Choose the saved icon before startup so installation sees the same
    // artwork as the running app, even with a cold engine.
    var surface = resolvedTheme === "terminal" ? "obsidian" : resolvedTheme;
    var launcher = savedLauncher && savedLauncher !== "auto" ? savedLauncher : surface;
    root.setAttribute("data-launcher-pref", savedLauncher || "auto");
    root.setAttribute("data-launcher", launcher);
    document.querySelectorAll("link[data-launcher]").forEach(function (link) {
      var key = link.rel === "manifest" && surface !== launcher ? launcher + "-on-" + surface : launcher;
      var next = link.getAttribute("data-" + key);
      if (next && link.getAttribute("href") !== next) link.setAttribute("href", next);
    });
    root.setAttribute("lang", lang);
    root.setAttribute("dir", dir);
    root.setAttribute("data-scale", scale);
    root.setAttribute("data-settings-pending", "true");
    root.setAttribute("data-contrast", contrast);
    root.setAttribute("data-contrast-pref", contrastPref);
    root.setAttribute("data-focus-profile", savedProfile || "all");
    var finish = resolvedTheme === "terminal" ? "obsidian" : resolvedTheme;
    if (savedSciFinish && savedSciFinish.indexOf("pin-") === 0) finish = savedSciFinish.slice(4);
    else if (resolvedTheme === "retro" && savedSciFinish && savedSciFinish !== "auto") finish = savedSciFinish;
    root.setAttribute("data-sci-finish-pref", savedSciFinish || "auto");
    root.setAttribute("data-sci-finish", finish);
    root.setAttribute("data-history-dock", savedDockMode || "auto");
    root.setAttribute("data-tactile-keys", savedTactile || "on");

    var metaInfo = THEME_COLORS[resolvedTheme] || THEME_COLORS.terminal;
    var tc = document.querySelector('meta[name="theme-color"]');
    if (tc) tc.setAttribute("content", metaInfo.color);
    var cs = document.querySelector('meta[name="color-scheme"]');
    if (cs) cs.setAttribute("content", metaInfo.scheme);
  }

  prepaint();
  // A pre-warmed standby Mini runs this again once promotion gives it its route.
  window.pcalcPrepaint = prepaint;
})();
