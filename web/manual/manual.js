/* The standalone file and the embedded single-file reader use the same controller. */
(function createManualReader() {
  const embedded = document.getElementById("pcalc-manual-template");
  let reader = document.querySelector(".manual-page > .pct-reader");
  let dialog;
  if (embedded) {
    dialog = document.createElement("dialog");
    dialog.className = "reader-dialog";
    dialog.append(embedded.content.cloneNode(true));
    reader = dialog.querySelector(".pct-reader");
    document.body.append(dialog);
  }
  if (!reader) return;
  const root = document.documentElement;
  const sources = new Map(Array.from(reader.querySelectorAll("template"), t => [t.dataset.readerSource, t]));
  const live = reader.querySelector(".reader-live");
  const themeMedia = matchMedia("(prefers-color-scheme: light)");
  const contrastMedia = matchMedia("(prefers-contrast: more)");
  const params = new URLSearchParams(location.search);
  const slugs = Array.from(sources.get("en").content.querySelectorAll("article"), a => a.dataset.id);
  const allow = (value, valid) => valid.includes(value) ? value : null;
  const validThemes = ["terminal", "daylight", "retro", "system"];
  const validContrast = ["high", "more", "normal", "system"];
  const validScale = ["100", "115", "130", "150"];
  function saved(name) {
    try { return localStorage.getItem("pcalc:v1:" + name); } catch { return null; }
  }
  let lang, choice, contrast, scale, anchor = slugs[0], hover = null, keyFocus = null;
  let search = "", opener, previous = null, localeOverride = false, themeOverride = false;
  let fromKeyboard = false, scrollFrame = 0;
  const active = () => !dialog || dialog.open;
  const main = () => live.querySelector(".reader-articles");
  const article = id => Array.from(main().querySelectorAll("article")).find(a => a.dataset.id === id);
  const slugFromHash = () => {
    const h = location.hash.slice(1).replace(/^\/manual\/?/, "");
    return h === "scientific-graph-table" || slugs.includes(h) ? h : null;
  };
  function paint() {
    const shown = keyFocus || hover || anchor;
    for (const el of live.querySelectorAll("[data-id]")) {
      el.classList.toggle("reading", el.dataset.id === shown);
      if (el.tagName === "A") {
        if (el.dataset.id === anchor) el.setAttribute("aria-current", "location");
        else el.removeAttribute("aria-current");
      }
    }
  }
  function applyTheme() {
    root.dataset.theme = choice === "system" ? (themeMedia.matches ? "daylight" : "terminal") : choice;
    root.dataset.contrast = contrast === "system" ? (contrastMedia.matches ? "more" : "normal")
      : contrast === "normal" ? "normal" : "more";
    root.dataset.scale = scale;
    live.querySelector("[data-theme-select]").value = choice;
  }
  function activate(id, focus = false) {
    const chapter = id === "scientific-graph-table" ? "scientific" : id;
    const target = article(chapter);
    if (!target || target.hidden) return;
    anchor = chapter;
    const scroller = main();
    scroller.scrollTop += target.getBoundingClientRect().top - scroller.getBoundingClientRect().top -
      scroller.clientTop - parseFloat(getComputedStyle(scroller).paddingBlockStart);
    if (focus) target.focus({ preventScroll: true });
    paint();
  }
  function filter() {
    const term = search.trim().normalize("NFKC").toLocaleLowerCase(lang);
    const chapters = Array.from(main().querySelectorAll("article"));
    let count = 0;
    for (const a of chapters) {
      const match = !term || a.textContent.normalize("NFKC").toLocaleLowerCase(lang).includes(term);
      a.hidden = !match;
      live.querySelector('nav a[data-id="' + a.dataset.id + '"]').hidden = !match;
      if (match) count++;
    }
    live.querySelector("[data-clear]").hidden = !term;
    live.querySelector("[data-empty]").hidden = count > 0;
    const status = live.querySelector("[role=status]");
    status.textContent = term ? status.dataset.countLabel + " · " + count : "";
    hover = keyFocus = null;
    const visible = chapters.find(a => !a.hidden);
    if (visible && article(anchor)?.hidden) anchor = visible.dataset.id;
    paint();
  }
  function render(restoreId) {
    live.replaceChildren(sources.get(lang).content.cloneNode(true));
    root.lang = lang;
    root.dir = lang === "ar" ? "rtl" : "ltr";
    document.title = "PCT · " + live.querySelector("h1").textContent;
    live.querySelector("[data-return]").hidden = !dialog;
    live.querySelector('input[type="search"]').value = search;
    hover = keyFocus = null;
    applyTheme();
    filter();
    activate(restoreId || anchor);
    const scroller = main();
    scroller.addEventListener("scroll", () => {
      cancelAnimationFrame(scrollFrame);
      scrollFrame = requestAnimationFrame(() => {
        if (!active() || scroller !== main()) return;
        const y = scroller.getBoundingClientRect().top + 36;
        const visible = [...scroller.querySelectorAll("article")].filter(el => !el.hidden);
        const current = visible.find(el => el.getBoundingClientRect().bottom > y);
        if (current) { anchor = current.dataset.id; paint(); }
      });
    }, { passive: true });
  }
  function preferences(args = {}) {
    const preferLang = sources.has(args.lang) ? args.lang : saved("lang");
    if (!localeOverride) lang = sources.has(preferLang) ? preferLang : "en";
    if (!themeOverride) choice = allow(args.theme, validThemes) || allow(saved("theme"), validThemes) || "terminal";
    contrast = allow(args.contrast, validContrast) || allow(saved("contrast"), validContrast) || "high";
    scale = allow(args.scale, validScale) || allow(saved("scale"), validScale) || "100";
  }
  function open(args) {
    opener = document.activeElement;
    previous = { lang: root.lang, dir: root.dir, ...root.dataset, title: document.title };
    lang = choice = null;
    localeOverride = themeOverride = false;
    search = "";
    preferences(args);
    dialog.showModal();
    document.body.dataset.manualOpen = "true";
    render(slugFromHash() || slugs[0]);
    dialog.setAttribute("aria-label", document.title);
    live.querySelector("input").focus({ preventScroll: true });
  }
  function exitReader() {
    if (!dialog?.open) return;
    dialog.close();
    delete document.body.dataset.manualOpen;
    for (const k of ["theme", "contrast", "scale"]) {
      if (previous[k] === undefined) delete root.dataset[k];
      else root.dataset[k] = previous[k];
    }
    root.lang = previous.lang;
    root.dir = previous.dir;
    document.title = previous.title;
    opener?.focus({ preventScroll: true });
  }
  function closeRoute() {
    if (history.state?.pctManual) history.back();
    else { history.replaceState(null, "", location.pathname + location.search); exitReader(); }
  }
  if (dialog) {
    window.addEventListener("pcalc-open-manual", e => {
      if (dialog.open) return;
      history.pushState({ pctManual: true }, "", "#/manual");
      open(e.detail);
    });
    dialog.addEventListener("cancel", e => { e.preventDefault(); closeRoute(); });
    dialog.addEventListener("keydown", e => e.stopPropagation());
    if (location.hash.startsWith("#/manual")) open(Object.fromEntries(params));
  } else {
    preferences(Object.fromEntries(params));
    render(slugFromHash());
    // Reusing a native manual window preserves its reading position and local choices.
    if (typeof BroadcastChannel === "function") {
      const channel = new BroadcastChannel("pcalc-manual-open");
      channel.onmessage = e => {
        const prior = lang;
        preferences(e.data);
        if (lang !== prior) render(anchor);
        else applyTheme();
      };
    }
  }
  themeMedia.addEventListener("change", () => { if (active()) applyTheme(); });
  contrastMedia.addEventListener("change", () => { if (active()) applyTheme(); });
  window.addEventListener("hashchange", () => {
    if (dialog && !location.hash.startsWith("#/manual")) { exitReader(); return; }
    if (dialog && !dialog.open) open(Object.fromEntries(params));
    activate(slugFromHash() || slugs[0]);
  });
  function changeLang(value, selector) {
    if (!sources.has(value)) return;
    localeOverride = true;
    lang = value;
    render(anchor);
    live.querySelector(selector)?.focus({ preventScroll: true });
  }
  live.addEventListener("click", e => {
    const node = e.target.closest("button, nav a");
    if (!node) return;
    if (node.dataset.lang) changeLang(node.dataset.lang, '[data-lang="' + node.dataset.lang + '"]');
    if (node.matches("[data-print]")) window.print();
    if (node.matches("[data-return]")) closeRoute();
    if (node.matches("[data-clear]")) {
      search = live.querySelector("input").value = "";
      filter(); activate(slugFromHash() || anchor); live.querySelector("input").focus();
    }
    if (node.matches("nav a")) {
      e.preventDefault();
      const id = node.dataset.id;
      if (dialog) history.replaceState(history.state, "", "#/manual/" + id);
      else if (location.hash !== "#" + id) history.pushState(null, "", "#" + id);
      activate(id, fromKeyboard);
    }
  });
  live.addEventListener("change", e => {
    if (e.target.matches(".reader-lang-select")) changeLang(e.target.value, ".reader-lang-select");
    if (e.target.matches("[data-theme-select]")) {
      choice = e.target.value; themeOverride = true; applyTheme();
    }
  });
  live.addEventListener("input", e => {
    if (e.target.type !== "search") return;
    search = e.target.value; filter(); activate(slugFromHash() || anchor);
  });
  live.addEventListener("pointerdown", e => {
    if (e.pointerType === "touch") hover = null;
    fromKeyboard = false;
    keyFocus = null;
    paint();
  });
  live.addEventListener("keydown", () => { fromKeyboard = true; });
  live.addEventListener("pointerover", e => {
    if (e.pointerType === "touch") return;
    hover = e.target.closest("[data-id]")?.dataset.id || null; paint();
  });
  live.addEventListener("pointerleave", () => { hover = null; paint(); });
  live.addEventListener("focusin", e => {
    keyFocus = fromKeyboard || e.target.matches(":focus-visible") ? e.target.closest("[data-id]")?.dataset.id : null;
    paint();
  });
  live.addEventListener("focusout", () => { keyFocus = null; paint(); });
})();
