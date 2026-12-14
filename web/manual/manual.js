/* Both entry points mount one translated document and one chapter index at a time. */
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
  const live = reader.querySelector(".reader-live");
  const el = selector => live.querySelector(selector);
  const sources = new Map(Array.from(reader.querySelectorAll("template"), t => [t.dataset.readerSource, t]));
  const slugs = Array.from(sources.get("en").content.querySelectorAll("article"), a => a.dataset.id);
  const params = new URLSearchParams(location.search);
  const themeMedia = matchMedia("(prefers-color-scheme: light)");
  const contrastMedia = matchMedia("(prefers-contrast: more)");
  const compact = matchMedia("(max-width: 55rem), (max-height: 30rem)");
  const active = () => !dialog || dialog.open;
  const scroller = () => dialog || document.scrollingElement;
  const drawer = () => el(".reader-index-dialog");
  const article = id => el('article[data-id="' + id + '"]');
  const slugFromHash = () => {
    const id = location.hash.slice(1).replace(/^\/manual\/?/, "");
    return slugs.includes(id) || id === "scientific-graph-table" ? id : null;
  };
  let lang, choice, contrast, scale, anchor = slugs[0], hover, keyFocus;
  let hostOpener, hostState, overrideLang = false, overrideTheme = false, fromKeyboard = false;
  let fullWidth = false, frame = 0, lastRoute = "";
  const allow = (value, valid) => valid.includes(value) ? value : null;
  function saved(name) {
    try { return localStorage.getItem("pcalc:v1:" + name); } catch { return null; }
  }
  function preferences(args = {}) {
    const preferLang = sources.has(args.lang) ? args.lang : saved("lang");
    if (!overrideLang) lang = sources.has(preferLang) ? preferLang : "en";
    const themes = ["terminal", "daylight", "retro", "system"];
    if (!overrideTheme) choice = allow(args.theme, themes) || allow(saved("theme"), themes) || "terminal";
    const contrasts = ["normal", "high", "more", "system"];
    const scales = ["100", "115", "130", "150"];
    contrast = allow(args.contrast, contrasts) || allow(saved("contrast"), contrasts) || "high";
    scale = allow(args.scale, scales) || allow(saved("scale"), scales) || "100";
  }
  function paint() {
    for (const node of live.querySelectorAll("[data-id]")) {
      node.classList.toggle("reading", node.dataset.id === (keyFocus || hover || anchor));
      if (node.tagName === "A") {
        if (node.dataset.id === anchor) node.setAttribute("aria-current", "location");
        else node.removeAttribute("aria-current");
      }
    }
  }
  function syncReaderMark() {
    const theme = root.dataset.theme;
    const mark = el(".reader-mark");
    if (mark && mark.getAttribute("src") !== reader.dataset[theme]) mark.src = reader.dataset[theme];
    // A separate manual tab has its own theme. The embedded reader leaves
    // the calculator's tab, icon preference and install manifest alone.
    if (dialog) return;
    const pref = saved("launcher");
    const icon = pref === "obsidian" ? "terminal" : allow(pref, ["daylight", "retro"]) || theme;
    const link = document.querySelector('link[rel="icon"]');
    if (link && link.getAttribute("href") !== reader.dataset[icon]) link.href = reader.dataset[icon];
  }
  function applyTheme() {
    root.dataset.theme = choice === "system" ? (themeMedia.matches ? "daylight" : "terminal") : choice;
    root.dataset.contrast = contrast === "system" ? (contrastMedia.matches ? "more" : "normal")
      : contrast === "normal" ? "normal" : "more";
    root.dataset.scale = scale;
    el("[data-theme-select]").value = choice;
    syncReaderMark();
  }
  function position() {
    const here = [...live.querySelectorAll("article")].find(a => a.getBoundingClientRect().bottom > 1) ||
      live.querySelector("article:last-of-type");
    return { id: here.dataset.id, fraction: Math.max(0, -here.getBoundingClientRect().top / here.offsetHeight),
      start: scroller().scrollTop <= 1 };
  }
  function restore(pos) {
    if (pos?.start || !pos || !slugs.includes(pos.id)) {
      scroller().scrollTop = 0;
      anchor = slugs[0];
    } else {
      const target = article(pos.id);
      const fraction = Number.isFinite(pos.fraction) ? Math.max(0, Math.min(1, pos.fraction)) : 0;
      scroller().scrollTop += target.getBoundingClientRect().top + target.offsetHeight * fraction;
      anchor = pos.id;
    }
    paint();
  }
  const storageKey = () => "pcalc:manual:v3:" + lang;
  function remember() {
    try { sessionStorage.setItem(storageKey(), JSON.stringify(position())); } catch { /* Storage is optional offline. */ }
  }
  function resume() {
    try { return JSON.parse(sessionStorage.getItem(storageKey())); } catch { return null; }
  }
  function activate(id, focus = false) {
    const section = id === "scientific-graph-table";
    anchor = section ? "scientific" : id;
    const target = section ? el("[data-anchor]") : article(id);
    if (!target) return;
    scroller().scrollTop += target.getBoundingClientRect().top;
    if (focus) article(anchor).focus({ preventScroll: true });
    paint();
  }
  (dialog || window).addEventListener("scroll", () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      if (!active() || drawer()?.open) return;
      anchor = position().id;
      paint();
      remember();
    });
  }, { passive: true });
  function layout() {
    const modal = drawer().open;
    el(".reader-rail").hidden = compact.matches || fullWidth;
    el("[data-dismiss]").hidden = !modal;
    el("[data-wide]").setAttribute("aria-pressed", String(fullWidth));
    const contents = el("[data-contents]");
    contents.setAttribute("aria-expanded", String(modal || !el(".reader-rail").hidden));
    if (compact.matches || fullWidth) contents.setAttribute("aria-haspopup", "dialog");
    else contents.removeAttribute("aria-haspopup");
  }
  const normal = t => t.normalize("NFKC").toLocaleLowerCase(lang);
  function filter() {
    const search = el("nav input");
    const term = normal(search.value.trim());
    let count = 0;
    for (const link of live.querySelectorAll("nav a")) {
      link.hidden = !!term && !normal(article(link.dataset.id).textContent).includes(term);
      if (!link.hidden) count++;
    }
    el("[data-clear]").hidden = !term;
    el("[data-empty]").hidden = count > 0;
    const status = el("[role=status]");
    status.textContent = term ? status.dataset.countLabel + " · " + count : "";
  }
  function resetSearch() {
    el("nav input").value = "";
    filter();
  }
  function showIndex() {
    if (drawer().open) return;
    drawer().append(el("nav"));
    drawer().showModal();
    layout();
    el("nav input").focus({ preventScroll: true });
  }
  function hideIndex(returnFocus) {
    if (!drawer()?.open) return;
    drawer().close();
    el(".reader-rail").append(el("nav"));
    resetSearch();
    layout();
    if (returnFocus) el("[data-contents]").focus({ preventScroll: true });
  }
  function dismissIndex() {
    if (history.state?.pctIndex) history.back();
    else hideIndex(true);
  }
  function render(pos, id) {
    live.replaceChildren(sources.get(lang).content.cloneNode(true));
    root.lang = lang;
    root.dir = lang === "ar" ? "rtl" : "ltr";
    document.title = "PCT · " + el("h1").textContent;
    if (dialog) dialog.setAttribute("aria-label", document.title);
    el("[data-return]").hidden = !dialog;
    hover = keyFocus = null;
    applyTheme();
    layout();
    if (id) activate(id);
    else restore(pos);
  }
  function open(args) {
    hostOpener = document.activeElement;
    hostState = { lang: root.lang, dir: root.dir, ...root.dataset, title: document.title };
    overrideLang = overrideTheme = false;
    preferences(args);
    dialog.showModal();
    document.body.dataset.manualOpen = "true";
    render(resume(), slugFromHash());
    el("[data-contents]").focus({ preventScroll: true });
  }
  function exitReader() {
    if (!dialog?.open) return;
    hideIndex(false);
    remember();
    dialog.close();
    delete document.body.dataset.manualOpen;
    for (const k of ["theme", "contrast", "scale"]) {
      if (hostState[k] === undefined) delete root.dataset[k];
      else root.dataset[k] = hostState[k];
    }
    root.lang = hostState.lang;
    root.dir = hostState.dir;
    document.title = hostState.title;
    hostOpener?.focus({ preventScroll: true });
  }
  function closeRoute() {
    const depth = history.state?.pctDepth || 0;
    if (depth && history.state.pctHostEntry) history.go(-depth);
    else { history.replaceState(null, "", location.pathname + location.search); exitReader(); }
  }
  function route() {
    const id = slugFromHash();
    const url = location.href;
    const changed = url !== lastRoute;
    lastRoute = url;
    if (dialog && !location.hash.startsWith("#/manual")) { exitReader(); return; }
    if (dialog && !dialog.open) open(Object.fromEntries(params));
    if (history.state?.pctIndex) { showIndex(); return; }
    hideIndex(true);
    if (changed) {
      if (history.state?.pctPosition) restore(history.state.pctPosition);
      else if (id) activate(id);
      else restore(null);
    }
  }
  function navigate(id, fromIndex) {
    remember();
    const term = normal(el("nav input").value.trim());
    const changes = article(id)?.querySelector(".reader-changes");
    if (term && changes && normal(changes.textContent).includes(term)) changes.open = true;
    const hash = (dialog || location.hash.startsWith("#/manual/") ? "#/manual/" : "#") + id;
    const state = { ...history.state };
    delete state.pctIndex;
    delete state.pctPosition;
    if (fromIndex) {
      hideIndex(true);
      history.replaceState(state, "", hash);
    } else if (location.hash !== hash) {
      history.replaceState({ ...state, pctPosition: position() }, "");
      if (dialog) state.pctDepth = (state.pctDepth || 0) + 1;
      history.pushState(state, "", hash);
    }
    lastRoute = location.href;
    resetSearch();
    hover = keyFocus = null;
    activate(id, !fromIndex);
  }
  if (dialog) {
    window.addEventListener("pcalc-open-manual", e => {
      if (dialog.open) return;
      history.pushState({ pctDepth: 1, pctHostEntry: true }, "", "#/manual");
      open(e.detail);
      lastRoute = location.href;
    });
    dialog.addEventListener("cancel", e => { e.preventDefault(); closeRoute(); });
    dialog.addEventListener("keydown", e => e.stopPropagation());
    if (location.hash.startsWith("#/manual")) open(Object.fromEntries(params));
  } else {
    preferences(Object.fromEntries(params));
    render(resume(), slugFromHash());
    window.addEventListener("storage", e => {
      if (e.key === "pcalc:v1:launcher" || e.key === null) syncReaderMark();
    });
    if (typeof BroadcastChannel === "function") {
      const channel = new BroadcastChannel("pcalc-manual-open");
      channel.onmessage = e => {
        const before = lang, pos = position();
        preferences(e.data);
        if (before !== lang) {
          const wasOpen = drawer().open;
          hideIndex(false);
          render(pos);
          if (wasOpen) showIndex();
        } else applyTheme();
      };
    }
  }
  lastRoute = location.href;
  if (active() && history.state?.pctIndex) showIndex();
  window.addEventListener("popstate", route);
  window.addEventListener("hashchange", route);
  // A second native modal leaves the outer reading document inert during pagination.
  // Restore the same index and search after the browser finishes its print preview.
  let printedSearch = null;
  let expandedForPrint = null;
  window.addEventListener("beforeprint", () => {
    if (active() && !expandedForPrint) {
      expandedForPrint = el(".reader-changes:not([open])");
      if (expandedForPrint) expandedForPrint.open = true;
    }
    if (!drawer()?.open) return;
    printedSearch = el("nav input").value;
    hideIndex(false);
  });
  window.addEventListener("afterprint", () => {
    if (expandedForPrint) {
      expandedForPrint.open = false;
      expandedForPrint = null;
    }
    if (printedSearch === null) return;
    if (active() && history.state?.pctIndex) {
      showIndex();
      el("nav input").value = printedSearch;
      filter();
    }
    printedSearch = null;
  });
  compact.addEventListener("change", () => { if (active()) layout(); });
  for (const media of [themeMedia, contrastMedia]) media.addEventListener("change", () => { if (active()) applyTheme(); });
  live.addEventListener("cancel", e => {
    if (e.target !== drawer()) return;
    e.preventDefault();
    e.stopPropagation();
    dismissIndex();
  }, true);
  live.addEventListener("click", e => {
    const node = e.target.closest("button, a");
    if (!node) return;
    if (node.matches("[data-contents]")) {
      if (el(".reader-rail").hidden) {
        history.replaceState({ ...history.state, pctPosition: position() }, "");
        const state = { ...history.state, pctIndex: true };
        if (dialog) state.pctDepth = (state.pctDepth || 0) + 1;
        history.pushState(state, "");
        showIndex();
      } else el("nav input").focus();
    }
    if (node.matches("[data-wide]")) {
      const pos = position();
      fullWidth = !fullWidth;
      layout();
      restore(pos);
    }
    if (node.matches("[data-dismiss]")) dismissIndex();
    if (node.matches("[data-print]")) window.print();
    if (node.matches("[data-return]")) closeRoute();
    if (node.matches("[data-clear]")) { resetSearch(); el("nav input").focus({ preventScroll: true }); }
    if (node.matches("nav a, a[data-chapter]")) {
      e.preventDefault();
      navigate(node.dataset.id || node.dataset.chapter, drawer().open);
    }
  });
  live.addEventListener("change", e => {
    const pos = position();
    if (e.target.matches(".reader-lang-select") && sources.has(e.target.value)) {
      remember();
      lang = e.target.value;
      overrideLang = true;
      render(pos);
      el(".reader-lang-select").focus({ preventScroll: true });
    }
    if (e.target.matches("[data-theme-select]")) {
      choice = e.target.value;
      overrideTheme = true;
      applyTheme();
      restore(pos);
    }
  });
  live.addEventListener("input", e => { if (e.target.type === "search") filter(); });
  live.addEventListener("pointerdown", e => {
    if (e.pointerType === "touch") hover = null;
    fromKeyboard = false;
    keyFocus = null;
    paint();
  });
  live.addEventListener("keydown", () => { fromKeyboard = true; });
  live.addEventListener("pointerover", e => {
    if (e.pointerType === "touch") return;
    hover = e.target.closest("[data-id]")?.dataset.id || null;
    paint();
  });
  live.addEventListener("pointerleave", () => { hover = null; paint(); });
  live.addEventListener("focusin", e => {
    keyFocus = fromKeyboard || e.target.matches(":focus-visible") ? e.target.closest("[data-id]")?.dataset.id : null;
    paint();
  });
  live.addEventListener("focusout", () => { keyFocus = null; paint(); });
})();
