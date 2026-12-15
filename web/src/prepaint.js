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
    obsidian: "obsidian", daylight: "daylight",
    "pin-obsidian": "obsidian", "pin-daylight": "daylight", "pin-retro": "retro",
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
    // Launcher and app follow their own preferences. Never paint a
    // transient alternate shell while the portable settings load.
    var finish = savedSciFinish || "obsidian";
    root.setAttribute("data-sci-finish-pref", "pin-" + finish);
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
  // Startup can lose the entry module before the app, localization or
  // storage code runs. Only a failed resource gets a second request. Never
  // repeat a boot that has already started or reload a user's active session.
  function watchStartup() {
    if (!document.currentScript?.src || window.__TAURI__ ||
        !["https:", "http:"].includes(window.location.protocol)) return;
    var failed = false;
    function onError(event) {
      var node = event.target;
      if (!event.isTrusted || !node?.getAttribute) return;
      if (node.tagName === "SCRIPT" && node.type === "module" &&
          node.getAttribute("src") === "./src/main.js") failed = true;
      if (node.tagName === "LINK" && node.rel === "stylesheet" &&
          node.getAttribute("href") === "./styles/app.css") {
        node.setAttribute("href", "./styles/app.css?retry=1");
      }
    }
    window.addEventListener("error", onError, true);
    window.addEventListener("load", function () {
      window.removeEventListener("error", onError, true);
      if (!failed || !document.documentElement.hasAttribute("data-settings-pending")) return;
      // A failed module URL stays in the document's module map. The local
      // worker maps this new URL to the same integrity-checked cache entry.
      import("./main.js?retry=1").catch(startupHelp);
    }, { once: true });
  }

  function startupHelp() {
    var root = document.documentElement;
    if (!root.hasAttribute("data-settings-pending")) return;
    // The usual translations ship in the script that just failed to load.
    var help = {
      en: ["PCT couldn’t load. Check your connection and try again.", "Try again"],
      ar: ["تعذّر تحميل PCT. تحقّق من اتصالك ثم حاول مرة أخرى.", "إعادة المحاولة"],
      es: ["No se pudo cargar PCT. Comprueba tu conexión y vuelve a intentarlo.", "Reintentar"],
      fr: ["Impossible de charger PCT. Vérifiez votre connexion et réessayez.", "Réessayer"],
      de: ["PCT konnte nicht geladen werden. Prüfen Sie Ihre Verbindung und versuchen Sie es erneut.", "Erneut versuchen"],
      "pt-br": ["Não foi possível carregar o PCT. Verifique sua conexão e tente novamente.", "Tentar novamente"],
      it: ["Impossibile caricare PCT. Controlla la connessione e riprova.", "Riprova"],
      ru: ["Не удалось загрузить PCT. Проверьте подключение и повторите попытку.", "Повторить"],
      tr: ["PCT yüklenemedi. Bağlantınızı kontrol edip tekrar deneyin.", "Tekrar dene"],
      "zh-hans": ["无法加载 PCT。请检查网络连接后重试。", "重试"],
      ja: ["PCT を読み込めませんでした。接続を確認してから、もう一度お試しください。", "再試行"],
      ko: ["PCT를 불러올 수 없습니다. 연결을 확인하고 다시 시도하세요.", "다시 시도"],
    };
    var copy = lookup(help, root.lang) || help.en;
    var panel = document.createElement("main");
    var title = document.createElement("h1");
    var message = document.createElement("p");
    var button = document.createElement("button");
    panel.className = "rescue-panel startup-help";
    title.className = "rescue-title";
    title.textContent = "PCT";
    message.className = "rescue-body";
    message.id = "startupMessage";
    message.textContent = copy[0];
    button.className = "utility-btn";
    button.type = "button";
    button.textContent = copy[1];
    button.setAttribute("aria-describedby", message.id);
    button.addEventListener("click", function () { window.location.reload(); });
    panel.append(title, message, button);
    document.body.replaceChildren(panel);
    root.setAttribute("data-engine-ready", "error");
    root.removeAttribute("data-settings-pending");
    button.focus();
  }

  watchStartup();
  // A pre-warmed standby Mini runs this again once promotion gives it its route.
  window.pcalcPrepaint = prepaint;
})();
