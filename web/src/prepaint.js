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
    // Keep the first neutral card on its dark canvas until the chosen
    // theme can paint. In particular, avoid a white flash on light themes.
    if (cs && !document.currentScript?.hasAttribute("data-split-styles")) cs.setAttribute("content", metaInfo.scheme);
  }

  // These labels must work while the main translation bundle is still in flight.
  var openingText = {
    "en": ["Opening calculator", "Preparing display", "Starting calculation engine", "Loading saved settings", "Preparing workspace", "Opening manual", "Indexing chapters", "This is taking longer than usual."],
    "ar": ["جارٍ فتح الآلة الحاسبة", "جارٍ إعداد الشاشة", "جارٍ تشغيل محرك الحساب", "جارٍ تحميل الإعدادات المحفوظة", "جارٍ إعداد مساحة العمل", "جارٍ فتح الدليل", "جارٍ فهرسة الفصول", "يستغرق هذا وقتًا أطول من المعتاد."],
    "es": ["Abriendo la calculadora", "Preparando la pantalla", "Iniciando el motor de cálculo", "Cargando los ajustes guardados", "Preparando el espacio de trabajo", "Abriendo el manual", "Indexando los capítulos", "Está tardando más de lo habitual."],
    "fr": ["Ouverture de la calculatrice", "Préparation de l’affichage", "Démarrage du moteur de calcul", "Chargement des réglages enregistrés", "Préparation de l’espace de travail", "Ouverture du manuel", "Indexation des chapitres", "Le chargement prend plus de temps que prévu."],
    "de": ["Rechner wird geöffnet", "Anzeige wird vorbereitet", "Rechenkern wird gestartet", "Einstellungen werden geladen", "Arbeitsbereich wird vorbereitet", "Handbuch wird geöffnet", "Kapitel werden indiziert", "Dies dauert länger als üblich."],
    "pt-br": ["Abrindo a calculadora", "Preparando a tela", "Iniciando o mecanismo de cálculo", "Carregando os ajustes salvos", "Preparando a área de trabalho", "Abrindo o manual", "Indexando os capítulos", "Está demorando mais que o normal."],
    "it": ["Apertura della calcolatrice", "Preparazione dello schermo", "Avvio del motore di calcolo", "Caricamento delle impostazioni salvate", "Preparazione dell’area di lavoro", "Apertura del manuale", "Indicizzazione dei capitoli", "L’operazione sta richiedendo più tempo del solito."],
    "ru": ["Открытие калькулятора", "Подготовка экрана", "Запуск вычислительного ядра", "Загрузка сохранённых настроек", "Подготовка рабочей области", "Открытие руководства", "Индексация глав", "Загрузка занимает больше времени, чем обычно."],
    "tr": ["Hesap makinesi açılıyor", "Ekran hazırlanıyor", "Hesaplama motoru başlatılıyor", "Kayıtlı ayarlar yükleniyor", "Çalışma alanı hazırlanıyor", "Kılavuz açılıyor", "Bölümler dizine ekleniyor", "Bu işlem normalden uzun sürüyor."],
    "zh-hans": ["正在打开计算器", "正在准备显示界面", "正在启动计算引擎", "正在加载已保存的设置", "正在准备工作区", "正在打开使用手册", "正在为各章建立索引", "加载时间比平时长。"],
    "ja": ["電卓を開いています", "画面を準備しています", "計算エンジンを起動しています", "保存した設定を読み込んでいます", "作業スペースを準備しています", "マニュアルを開いています", "各章の索引を作成しています", "通常より時間がかかっています。"],
    "ko": ["계산기 여는 중", "화면 준비 중", "계산 엔진 시작 중", "저장된 설정 불러오는 중", "작업 공간 준비 중", "사용 설명서 여는 중", "장별 색인 만드는 중", "평소보다 시간이 오래 걸리고 있습니다."],
  };

  function launchCard(name, maximum) {
    var screen = document.createElement("section");
    screen.className = "pct-opening";
    var face = document.createElement("div");
    face.className = "launch-face";
    var mark = document.createElement("img");
    mark.alt = "";
    mark.hidden = true;
    var title = document.createElement("strong");
    title.dir = "ltr";
    title.textContent = "Portable Calculator Tool";
    var meter = document.createElement("progress");
    meter.max = maximum;
    meter.setAttribute("aria-labelledby", name);
    var label = document.createElement("span");
    label.id = name;
    label.className = "launch-label";
    label.setAttribute("role", "status");
    face.append(mark, title, meter, label);
    screen.append(face);
    return { screen: screen, label: label, mark: mark, meter: meter };
  }

  function manualCard(lang) {
    var card = launchCard("pctReaderLabel", 3);
    var text = lookup(openingText, lang) || openingText.en;
    card.advance = function (step) {
      card.meter.value = step;
      card.label.textContent = step === 1 ? text[6] : text[1];
    };
    return card;
  }

  function watchOpening(promoted) {
    var root = document.documentElement;
    var book = root.hasAttribute("data-reader-start");
    var step = 1;
    var screen, label, meter, mark, timer, waitTimer, sections;
    var finished = false;

    // The separate Windows manual starts hidden. Reveal its progress
    // frame or its completed page, whichever paints first. A suspended
    // WebView may withhold animation frames while its window is hidden.
    var revealed = false, revealFrame, revealTimer;
    function showReaderWindow() {
      var invoke = book && window.__TAURI__?.core?.invoke;
      if (!invoke || revealed) return;
      clearTimeout(revealTimer);
      cancelAnimationFrame(revealFrame);
      function ready(reason) {
        if (revealed) return;
        revealed = true;
        clearTimeout(revealTimer);
        cancelAnimationFrame(revealFrame);
        invoke("window_ready").then(function () {
          performance.mark("pcalc:reveal-reader-" + reason);
        }).catch(function () { /* The native timeout can still show this window. */ });
      }
      revealTimer = setTimeout(function () { ready("timeout"); }, document.hidden ? 250 : 1200);
      revealFrame = requestAnimationFrame(function () {
        revealFrame = requestAnimationFrame(function () { ready("frame"); });
      });
    }

    function words() {
      return lookup(openingText, root.lang) || openingText.en;
    }
    function advance(value, deferLayout) {
      if (finished || value < step) return;
      step = value;
      if (step > 1) sections?.disconnect();
      // Nothing needs the workspace geometry until settings have arrived.
      // Laying it out earlier can delay the very first progress frame.
      if (step >= 5 && !deferLayout) root.removeAttribute("data-boot-wait");
      // Parsing a long document can outlast the initial timer.
      if (book && step === 2 && !screen && performance.now() >= grace) {
        clearTimeout(timer);
        show();
      }
      if (!screen) return;
      // The app header may still be in flight. The three embedded marks
      // also keep a different launcher preference from changing the card.
      var image = document.querySelector('script[data-split-styles], link[data-launcher][type="image/svg+xml"]');
      var theme = root.dataset.theme;
      var src = image?.dataset[theme === "terminal" ? "obsidian" : theme] ||
        (document.getElementById("appThemeIcon") || document.querySelector(".pct-reader"))?.dataset[theme];
      if (src && mark.getAttribute("src") !== src) {
        mark.setAttribute("src", src);
        mark.hidden = false;
      }
      var text = words()[book ? (step === 1 ? 5 : 6) : step - 1];
      if (label.textContent !== text) label.textContent = text;
      meter.value = book ? (step === 1 ? 1 : 3) : step;
    }
    function show() {
      if (finished) return;
      if (!document.body) {
        timer = setTimeout(show, 50);
        return;
      }
      if (firstWait) {
        // The first sheet has not arrived. Keep the self-contained
        // placeholder visible and wait for its load event without polling.
        firstWait.querySelector("image").setAttribute("aria-label", words()[0]);
        afterPalette = show;
        waitTimer = setTimeout(function () {
          if (finished || !firstWait) return;
          var target = firstWait.querySelector("div");
          if (window.innerHeight < 450) {
            firstWait.setAttribute("height", "336");
            for (var part of firstWait.children) part.setAttribute("y", "33%");
          }
          var reason = document.createElement("div");
          reason.setAttribute("role", "status");
          reason.textContent = words()[7];
          var retry = retryButton();
          // Keep a full touch target even before the CSS is available.
          var size = document.createElementNS(firstWait.namespaceURI, "svg");
          size.setAttribute("aria-hidden", "true");
          retry.setAttribute("aria-label", retry.textContent);
          size.setAttribute("width", "190");
          size.setAttribute("height", "36");
          var caption = document.createElementNS(size.namespaceURI, "text");
          caption.setAttribute("x", "50%");
          caption.setAttribute("y", "23");
          caption.setAttribute("text-anchor", "middle");
          caption.setAttribute("font-size", "15");
          caption.setAttribute("fill", "currentColor");
          caption.textContent = retry.textContent;
          size.append(caption);
          retry.replaceChildren(size);
          target.append(reason, retry);
        }, 12000);
        return;
      }
      clearTimeout(waitTimer);
      var card = launchCard("pctOpeningLabel", book ? 4 : 6);
      screen = card.screen;
      label = card.label;
      mark = card.mark;
      meter = card.meter;
      advance(step);
      document.body.prepend(screen);
      // A packed manual has two streams, the reusable shapes followed by
      // the languages. Count an entry only when a sibling has arrived.
      // A one-file calculator also parses this catalog in its first step.
      if (step === 1 && (book || !document.querySelector("script[data-split-styles]"))) {
        var forms, reader;
        var count = function () {
          if (step !== 1) return;
          if (!reader) {
            reader = book ? document.querySelector(".pct-reader")
              : document.getElementById("pcalc-manual-template")?.content;
            if (!reader) return;
            sections.disconnect();
            sections.observe(reader, { childList: true, subtree: !book });
          }
          if (!forms) {
            forms = reader.querySelector("template[data-form-count]");
            if (forms) sections.observe(forms.content, { childList: true });
          }
          var total = Number(forms?.dataset.formCount || 0);
          var parsed = forms ? Math.max(0, forms.content.childElementCount - 1) : 0;
          var shapes = total ? Math.min(parsed / total, 1) : 0;
          if (book) {
            var languages = reader.querySelectorAll("template[data-reader-source]").length;
            var done = Math.max(0, languages - 1) / 12;
            // The reference HTML contains plain language templates only.
            meter.value = !forms ? 1 + 2 * done : languages ? 2 + done : 1 + shapes;
          } else meter.value = 1 + shapes;
        };
        sections = new MutationObserver(count);
        sections.observe(document.body, { childList: true });
        count();
      }
      showReaderWindow();
      window.dispatchEvent(new Event("pcalc-opening-visible"));
      // Never reload a slow device automatically. Before an editable session
      // exists, a stalled resource can be retried explicitly.
      waitTimer = setTimeout(function () {
        if (finished || !root.hasAttribute("data-settings-pending")) return;
        var message = document.createElement("p");
        message.className = "launch-wait";
        message.id = "pctOpeningWait";
        message.setAttribute("role", "status");
        message.textContent = words()[7];
        var retry = retryButton();
        retry.setAttribute("aria-describedby", message.id);
        card.label.after(message, retry);
      }, 12000);
    }
    function finish() {
      finished = true;
      clearTimeout(timer);
      clearTimeout(waitTimer);
      sections?.disconnect();
      screen?.remove();
      screen = label = mark = meter = sections = null;
      root.removeAttribute("data-boot-wait");
      root.removeAttribute("data-settings-pending");
      showReaderWindow();
    }
    if (!book) root.setAttribute("data-boot-wait", "");
    // Count time spent fetching this page. A standby Mini starts its
    // own clock on promotion, even if the page has been parked for hours.
    var elapsed = promoted ? 0 : (window.performance?.now() || 0);
    // A visible browser tab needs feedback as soon as a pause is noticeable.
    // Native windows stay hidden until ready and keep the longer grace.
    var grace = window.__TAURI__?.core?.invoke ? 500 : 120;
    timer = setTimeout(show, Math.max(0, grace - elapsed));
    return { advance: advance, finish: finish, manualCard: manualCard, visible: function () { return !!screen; } };
  }

  // The workspace CSS loads alongside the program. Allow a simple first
  // frame even when that larger request is slow, then wait for the sheet
  // before measuring the calculator. A retry never starts a second session.
  var firstWait, afterPalette;
  function watchStyles() {
    if (!document.currentScript?.hasAttribute("data-split-styles")) return;
    firstWait = document.getElementById("pctFirstWait");
    // From here the localized retry control takes over.
    firstWait?.querySelector("[data-script-retry]")?.remove();
    window.pcalcStyles = new Promise(function (resolve) {
      var loaded = new Set();
      function observe(event) {
        var link = event.target;
        if (!event.isTrusted || link?.tagName !== "LINK" || link.rel !== "stylesheet") return;
        var href = link.getAttribute("href");
        if (event.type === "error" &&
            (href === "./styles/app.css" || href === "./styles/launch.css")) {
          link.setAttribute("href", href + "?retry=1");
          return;
        }
        if (href === "./styles/app.css" || href === "./styles/app.css?retry=1") {
          if (event.type === "load") link.media = "all";
        } else if (href !== "./styles/launch.css" && href !== "./styles/launch.css?retry=1") return;
        if (firstWait && href.startsWith("./styles/launch.css")) {
          var scheme = document.querySelector('meta[name="color-scheme"]');
          var theme = THEME_COLORS[document.documentElement.dataset.theme];
          if (scheme && theme) scheme.setAttribute("content", theme.scheme);
          firstWait.remove();
          firstWait = null;
          if (afterPalette) afterPalette();
          afterPalette = null;
        }
        if (event.type === "load" && loaded.add(link).size < 2) return;
        document.removeEventListener("load", observe, true);
        document.removeEventListener("error", observe, true);
        resolve(event.type === "load");
      }
      document.addEventListener("load", observe, true);
      document.addEventListener("error", observe, true);
    });
  }

  prepaint();
  watchStyles();
  if (!(window.__TAURI__?.core?.invoke && new URLSearchParams(location.search).has("standby"))) {
    window.pcalcOpening = watchOpening();
  }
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

  function recoveryCopy() {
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
    return lookup(help, document.documentElement.lang) || help.en;
  }
  function retryButton() {
    var button = document.createElement("button");
    button.className = "utility-btn";
    button.type = "button";
    button.textContent = recoveryCopy()[1];
    button.addEventListener("click", function () { window.location.reload(); });
    return button;
  }
  function startupHelp() {
    var root = document.documentElement;
    if (!root.hasAttribute("data-settings-pending")) return;
    var panel = document.createElement("main");
    var title = document.createElement("h1");
    var message = document.createElement("p");
    var button = retryButton();
    panel.className = "rescue-panel startup-help";
    title.className = "rescue-title";
    title.textContent = "PCT";
    message.className = "rescue-body";
    message.id = "startupMessage";
    message.textContent = recoveryCopy()[0];
    button.setAttribute("aria-describedby", message.id);
    panel.append(title, message, button);
    document.body.replaceChildren(panel);
    root.setAttribute("data-engine-ready", "error");
    window.pcalcOpening?.finish();
    root.removeAttribute("data-settings-pending");
    button.focus();
  }

  watchStartup();
  // A pre-warmed standby Mini runs this again once promotion gives it its route.
  window.pcalcStartupHelp = startupHelp;
  window.pcalcPrepaint = function () {
    prepaint();
    window.pcalcOpening = watchOpening(true);
  };
})();
