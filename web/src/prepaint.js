/* Portable Calculator Tool — Zero-Flash Pre-Paint Bootstrap
 * Runs synchronously in <head> before first paint to set data-theme, dir, and lang
 * from URL query params or localStorage (zero DOM sinks, zero .style writes).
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

  var qTheme = null;
  var qLang = null;
  try {
    var params = new URLSearchParams(window.location.search || "");
    qTheme = normTheme(params.get("theme"));
    qLang = normLang(params.get("lang"));
  } catch (_) {
    // ignore URL parsing errors
  }

  var savedTheme = null;
  var savedLang = null;
  try {
    savedTheme = normTheme(window.localStorage.getItem("pcalc:v1:theme"));
    savedLang = normLang(window.localStorage.getItem("pcalc:v1:lang"));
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

  var root = document.documentElement;
  root.setAttribute("data-theme", resolvedTheme);
  root.setAttribute("data-theme-pref", prefTheme);
  root.setAttribute("lang", lang);
  root.setAttribute("dir", dir);

  var metaInfo = THEME_COLORS[resolvedTheme] || THEME_COLORS.terminal;
  var tc = document.querySelector('meta[name="theme-color"]');
  if (tc) tc.setAttribute("content", metaInfo.color);
  var cs = document.querySelector('meta[name="color-scheme"]');
  if (cs) cs.setAttribute("content", metaInfo.scheme);
})();
