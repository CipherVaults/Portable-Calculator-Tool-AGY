/* Both entry points mount one translated document and one chapter index at a time. */
(function createManualReader() {
  const embedded = document.getElementById("pcalc-manual-template");
  let reader = document.querySelector(".manual-page > .pct-reader");
  let dialog;
  if (embedded) {
    dialog = document.createElement("dialog");
    dialog.className = "reader-dialog";
    dialog.append(embedded.content);
    reader = dialog.querySelector(".pct-reader");
    document.body.append(dialog);
  }
  if (!reader) return;
  const root = document.documentElement;
  const live = reader.querySelector(".reader-live");
  const el = selector => live.querySelector(selector);
  const sources = new Map(Array.from(reader.querySelectorAll("template[data-reader-source]"), t => [t.dataset.readerSource, t]));
  const forms = reader.querySelector("template[data-reader-forms]");
  const slugs = forms ? forms.dataset.readerForms.split(" ")
    : Array.from(sources.get("en").content.querySelectorAll("article"), a => a.dataset.id);
  let shapes, mountedLanguage;
  let preparing = false, loading;
  function paneFor(language) {
    const source = sources.get(language).content;
    if (!forms) return source.cloneNode(true);
    // Each packaged reader keeps the other eleven translations as data.
    shapes ??= Array.from(forms.content.children, template => {
      // SVG children live in a namespace wrapper in the template.
      const shape = template.content.firstElementChild;
      return shape.firstElementChild || shape;
    });
    const pane = document.createDocumentFragment();
    let parent = pane;
    for (const item of JSON.parse(source.textContent)) {
      if (typeof item === "string") parent.append(item);
      else if (item === -1) parent = parent.parentNode;
      else {
        const node = shapes[item].cloneNode(false);
        parent.append(node);
        parent = node;
      }
    }
    return pane;
  }
  const params = new URLSearchParams(location.search);
  const themeMedia = matchMedia("(prefers-color-scheme: light)");
  const contrastMedia = matchMedia("(prefers-contrast: more)");
  const compact = matchMedia("(max-width: 55rem), (max-height: 30rem)");
  const active = () => !loading && (!dialog || dialog.open);
  const scroller = () => dialog || document.scrollingElement;
  const drawer = () => el(".reader-index-dialog");
  const outline = () => el("[data-outline]");
  const zoom = () => el(".reader-zoom");
  const article = id => el('article[data-id="' + id + '"]');
  const aliases = new Map([["trials-sheets","spreadsheet"], ["shortcuts-privacy","shortcuts"]]);
  const chapter = id => id.split("--")[0];
  const slugFromHash = () => {
    const fragment = location.hash.slice(1).replace(/^\/manual\/?/, "");
    const id = aliases.get(fragment) || fragment;
    if (!/^[a-z0-9-]+$/.test(id) || !slugs.includes(chapter(id))) return null;
    return id;
  };
  const headerFor = id => id.includes("--") ? el('[data-anchor="' + id + '"]') : null;
  let index = [], contentsOpener = null, photoOpener = null;
  let lastPaint = "", previousAnchor = "", previousHeading = "";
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
  function paint(firstPage = false) {
    if (!firstPage && (preparing || !active())) return;
    const selected = keyFocus || hover || anchor;
    if (lastPaint !== selected) {
      for (const node of live.querySelectorAll("[data-id]")) {
        node.classList.toggle("reading", node.dataset.id === selected);
      }
      lastPaint = selected;
    }
    if (previousAnchor !== anchor) {
      previousAnchor = anchor;
      el("nav [aria-current]")?.removeAttribute("aria-current");
      const link = el('nav [data-id="' + anchor + '"]');
      link.setAttribute("aria-current", "location");
      const strip = el(".reader-nav-list");
      if (!firstPage && !drawer().open && strip.clientHeight && !hover && !el("nav input").value &&
          !strip.matches(":hover, :focus-within")) {
        const box = link.getBoundingClientRect(), rail = strip.getBoundingClientRect();
        if (box.top < rail.top || box.bottom > rail.bottom) {
          strip.scrollTop += box.top - rail.top - Math.min(strip.clientHeight * .25, 120);
        }
      }
      const current = article(anchor);
      const targets = [current.querySelector("h2"), ...current.querySelectorAll("[data-anchor]")];
      outline().replaceChildren(...targets.map((h,i) => {
        const a = document.createElement("a");
        a.dataset.chapter = h.dataset.anchor || anchor;
        a.href = "#" + a.dataset.chapter;
        a.textContent = h.textContent;
        if (i === 0) a.className = "reader-leaf";
        return a;
      }));
      el("[data-see-also]").replaceChildren(current.querySelector(".reader-related").cloneNode(true));
      previousHeading = "";
    }
    let heading = anchor;
    if (!firstPage) for (const h of article(anchor).querySelectorAll("[data-anchor]")) {
      if (h.getBoundingClientRect().top > 8) break;
      heading = h.dataset.anchor;
    }
    if (previousHeading !== heading) {
      previousHeading = heading;
      outline().querySelector("[aria-current]")?.removeAttribute("aria-current");
      const current = outline().querySelector('[data-chapter="' + heading + '"]');
      current.setAttribute("aria-current", "location");
      const track = el(".reader-outline");
      if (!firstPage && track.clientHeight && !track.matches(":hover, :focus-within")) {
        const area = track.getBoundingClientRect(), item = current.getBoundingClientRect();
        if (item.top < area.top || item.bottom > area.bottom) track.scrollTop += item.top - area.top - 90;
      }
    }
  }
  function setDeck(finish) {
    const source = reader.querySelector('template[data-reader-deck="' + finish + '"]');
    if (!source) return;
    el("[data-deck]").replaceChildren(source.content.cloneNode(true));
    el("[data-finish]").value = finish;
  }
  function photo(button) {
    const image = button.querySelector("img");
    if (!image) return;
    photoOpener = button;
    const close = el("[data-close-photo]");
    const shot = image.cloneNode(true);
    shot.loading = "eager";
    const parent = el(".reader-photo");
    parent.replaceChildren(shot);
    parent.classList.remove("unscaled");
    const label = button.getAttribute("aria-label");
    el(".reader-photo-header b").textContent = label;
    parent.setAttribute("aria-label", label);
    const toggle = el("[data-zoom]");
    toggle.textContent = toggle.dataset.enlarge;
    zoom().showModal();
    close.focus({ preventScroll: true });
  }
  function closePhoto() {
    if (!zoom()?.open) return;
    zoom().close();
    el(".reader-photo").replaceChildren();
    photoOpener?.focus({ preventScroll: true });
    photoOpener = null;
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
    const here = index.find(row => row.article.getBoundingClientRect().bottom > 1)?.article || index.at(-1).article;
    const top = here.getBoundingClientRect().top;
    // Store a semantic section first so a change of script or text size keeps
    // the same subject in view. Older sessions provided just a chapter ratio.
    let section;
    for (const h of here.querySelectorAll("[data-anchor]")) {
      if (h.getBoundingClientRect().top > 2) break;
      section = h;
    }
    return { id: here.dataset.id, fraction: Math.max(0, -top / here.offsetHeight),
      section: section?.dataset.anchor, offset: section && Math.max(0, -section.getBoundingClientRect().top),
      start: scroller().scrollTop <= 1 };
  }
  // Resolve nearby estimates before positioning a deep link. In particular
  // a chapter just above the destination can otherwise resize as we land.
  function prepareJump(target) {
    target.classList.add("reader-placed");
    target.previousElementSibling?.classList.add("reader-placed");
  }
  function restore(pos) {
    const slug = aliases.get(pos?.id) || pos?.id;
    if (pos?.start || !pos || !slugs.includes(slug)) {
      scroller().scrollTop = 0;
      anchor = slugs[0];
    } else {
      const target = article(slug);
      prepareJump(target);
      const fraction = Number.isFinite(pos.fraction) ? Math.max(0, Math.min(1, pos.fraction)) : 0;
      const section = typeof pos.section === "string" && [...target.querySelectorAll("[data-anchor]")]
        .find(h => h.dataset.anchor === pos.section);
      const offset = Number.isFinite(pos.offset) ? Math.max(0,pos.offset) : 0;
      const top = target.getBoundingClientRect().top;
      const jump = section ? section.getBoundingClientRect().top + offset : top + target.offsetHeight * fraction;
      scroller().scrollTop += Math.min(jump, top + target.offsetHeight - 4);
      anchor = slug;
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
  function activate(id, focus = false, result) {
    const slug = chapter(id);
    const parent = article(slug);
    if (!parent) return;
    anchor = slug;
    prepareJump(parent);
    const target = result || headerFor(id) || parent;
    const disclosure = target.closest("details");
    if (disclosure) disclosure.open = true;
    target.scrollIntoView({ block: "start", inline: "nearest", behavior: "instant" });
    if (result && result !== parent) scroller().scrollTop -= 18;
    if (focus) {
      const stop = target.matches("article, h3") ? target : parent;
      stop.focus({ preventScroll: true });
    }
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
  const normal = t => t.normalize("NFKC").toLocaleLowerCase(lang)
    .replace(/[−–]/g,"-").replace(/[×⋅·]/g,"*").replace(/\s+/g," ").trim();
  function makeIndex() {
    return slugs.map(id => {
      const node = article(id);
      const link = el('nav a[data-id="' + id + '"]');
      const parts = [...node.querySelectorAll("h2,h3,p,.reader-route > div,tr,li,figcaption,summary,caption")]
        .filter(n => !n.closest("[data-skip-search]")).map(element => {
          const text = element.tagName === "TR" ? Array.from(element.cells, c => c.textContent).join(" ") :
            element.textContent;
          return { text, normal: normal(text), element };
        });
      return { article: node, link, parts, hit: null };
    });
  }
  function filter() {
    const input = el("nav input");
    const term = normal(input.value);
    let count = 0;
    for (const row of index) {
      row.link.querySelector(".reader-snippet")?.remove();
      const match = term && row.parts.find(part => part.normal.includes(term));
      row.hit = match ? match.element : null;
      row.link.hidden = !!term && !match;
      if (!row.link.hidden) count++;
      if (match && match.element.tagName !== "H2") {
        const preview = document.createElement("span");
        const start = Math.max(0, match.normal.indexOf(term) - 21);
        preview.className = "reader-snippet";
        preview.textContent = (start ? "…" : "") + match.text.slice(start, start + 82) +
          (match.text.length > start + 82 ? "…" : "");
        row.link.lastElementChild.append(preview);
      }
    }
    for (const section of live.querySelectorAll("nav [data-group]")) {
      section.hidden = !section.querySelector("a:not([hidden])");
    }
    el("[data-clear]").hidden = !term;
    el("[data-empty]").hidden = count > 0;
    if (term) el(".reader-nav-list").scrollTop = 0;
    const status = el("nav [role=status]");
    status.textContent = term ? status.dataset.countLabel + " · " + count : "";
    status.classList.toggle("reader-sr", !term);
  }
  function resetSearch() {
    el("nav input").value = "";
    filter();
  }
  function find(opener) {
    if (drawer().open) {
      el("nav input").focus();
      return;
    }
    if (el(".reader-rail").hidden) {
      contentsOpener = opener || el("[data-contents]");
      history.replaceState({ ...history.state, pctPosition: position() }, "");
      const state = { ...history.state, pctIndex: true };
      if (dialog) state.pctDepth = (state.pctDepth || 0) + 1;
      history.pushState(state, "");
      showIndex();
    } else el("nav input").focus();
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
    if (returnFocus) (contentsOpener?.isConnected ? contentsOpener : el("[data-contents]")).focus({ preventScroll: true });
    contentsOpener = null;
  }
  function dismissIndex() {
    if (history.state?.pctIndex) history.back();
    else hideIndex(true);
  }
  function mount(pane) {
    live.replaceChildren(pane);
    for (const caption of live.querySelectorAll("h3 + .reader-table-wrap caption")) {
      if (caption.textContent === caption.closest(".reader-table-wrap").previousElementSibling.textContent)
        caption.classList.add("reader-repeated");
    }
    index = makeIndex();
    mountedLanguage = lang;
  }
  function resetPane() {
    // The closed dialog already owns one indexed document. Reuse it when
    // the language matches, but begin with fresh search and navigation.
    resetSearch();
    for (const node of live.querySelectorAll(".reader-placed, .reader-hit"))
      node.classList.remove("reader-placed", "reader-hit");
    for (const node of live.querySelectorAll("details[open]")) node.open = false;
    for (const node of live.querySelectorAll(".reader-table-wrap, .reader-nav-list, .reader-outline"))
      node.scrollTop = node.scrollLeft = 0;
    el(".reader-lang-select").value = lang;
  }
  function render(pos, id, opening = false) {
    const finish = (!opening && el("[data-finish]")?.value) || saved("sciFinish")?.replace(/^pin-/, "");
    closePhoto();
    preparing = true;
    if (!opening) mount(paneFor(lang));
    lastPaint = previousAnchor = previousHeading = "";
    setDeck(["obsidian","daylight","retro"].includes(finish) ? finish : "obsidian");
    root.lang = lang;
    root.dir = lang === "ar" ? "rtl" : "ltr";
    document.title = "PCT · " + el("h1").textContent;
    if (dialog) dialog.setAttribute("aria-label", document.title);
    el("[data-return]").hidden = !dialog;
    hover = keyFocus = null;
    applyTheme();
    layout();
    // The top of a fresh book is known before the first layout. Set its
    // outline and selection while hidden. Only saved positions need measuring.
    const firstPage = opening && !id && (!pos || pos.start);
    if (firstPage) {
      anchor = slugs[0];
      paint(true);
    }
    if (opening && !dialog.open) dialog.showModal();
    preparing = false;
    if (firstPage) dialog.scrollTop = 0;
    else if (id) activate(id);
    else restore(pos);
  }
  function present() {
    render(resume(), slugFromHash(), true);
    el("[data-contents]").focus({ preventScroll: true });
  }
  // A slow first visit needs a frame before indexing and one before layout.
  // A suspended tab may not receive animation frames until it is visible.
  function showProgress(pane) {
    const card = window.pcalcOpening.manualCard(lang);
    const back = document.createElement("button");
    back.type = "button";
    back.textContent = pane.querySelector("[data-return]").getAttribute("aria-label");
    back.addEventListener("click", closeRoute);
    card.label.after(back);
    card.mark.src = reader.dataset[root.dataset.theme];
    card.mark.hidden = false;
    card.screen.lang = lang;
    card.screen.dir = lang === "ar" ? "rtl" : "ltr";
    dialog.setAttribute("aria-label", pane.querySelector("h1").textContent);
    reader.setAttribute("aria-busy", "true");
    reader.hidden = true;
    let timer, frame;
    function stop() {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    }
    function afterFrame(fn) {
      timer = setTimeout(() => { stop(); fn(); }, 180);
      frame = requestAnimationFrame(() => {
        clearTimeout(timer);
        timer = setTimeout(fn, 0);
      });
    }
    function clear() {
      stop();
      loading = null;
      reader.hidden = false;
      reader.removeAttribute("aria-busy");
      card.screen.remove();
    }
    function complete() {
      if (pane) mount(pane);
      clear();
      present();
    }
    loading = { clear, complete };
    card.advance(1);
    dialog.append(card.screen);
    dialog.showModal();
    afterFrame(() => {
      mount(pane);
      pane = null;
      card.advance(2);
      afterFrame(complete);
    });
  }
  function open(args, requested = false) {
    hostOpener = document.activeElement;
    hostState = { lang: root.lang, dir: root.dir, ...root.dataset, title: document.title };
    overrideLang = overrideTheme = false;
    preferences(args);
    document.body.dataset.manualOpen = "true";
    if (lang === mountedLanguage) resetPane();
    else {
      // Measure real assembly work. A normal visit opens synchronously.
      const started = performance.now();
      const pane = paneFor(lang);
      // On the measured slower devices this first portion alone took over
      // 65 ms, followed by several hundred milliseconds of style and layout.
      if (requested && performance.now() - started > 65 && window.pcalcOpening?.manualCard) {
        showProgress(pane);
        return;
      }
      mount(pane);
    }
    present();
  }
  function exitReader() {
    if (!dialog?.open) return;
    if (!loading) {
      closePhoto();
      hideIndex(false);
      remember();
    }
    dialog.close();
    loading?.clear();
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
    closePhoto();
    const id = slugFromHash();
    const url = location.href;
    const changed = url !== lastRoute;
    lastRoute = url;
    if (dialog && !location.hash.startsWith("#/manual")) { exitReader(); return; }
    if (loading && !changed) return;
    loading?.complete();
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
    const slug = chapter(id);
    if (!slugs.includes(slug)) return;
    remember();
    const hit = !id.includes("--") && index.find(row => row.article.dataset.id === slug)?.hit;
    // A search opens the relevant line. The URL names its stable section so
    // language changes and shared references still reach the same subject.
    let target = null;
    if (hit) {
      if (hit.tagName !== "H2") {
        target = hit;
        for (const h of article(slug).querySelectorAll("[data-anchor]")) {
          if (h === hit || (h.compareDocumentPosition(hit) & Node.DOCUMENT_POSITION_FOLLOWING)) id = h.dataset.anchor;
        }
      }
    }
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
    el(".reader-hit")?.classList.remove("reader-hit");
    target?.classList.add("reader-hit");
    activate(id, !fromIndex, target);
  }
  if (dialog) {
    window.addEventListener("pcalc-open-manual", e => {
      if (dialog.open) return;
      history.pushState({ pctDepth: 1, pctHostEntry: true }, "", "#/manual");
      open(e.detail, true);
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
  const paperLinks = new Map();
  let expandedForPrint = null;
  window.addEventListener("beforeprint", () => {
    loading?.complete();
    if (active() && !expandedForPrint) {
      closePhoto();
      // Real DOM destinations keep PDF links local to the exported book.
      for (const link of live.querySelectorAll("article a[data-chapter]")) {
        const page = article(chapter(link.dataset.chapter));
        if (!page) continue;
        paperLinks.set(link, link.getAttribute("href"));
        link.setAttribute("href", "#" + page.id);
      }
      expandedForPrint = [...live.querySelectorAll("details:not([open])")];
      for (const section of expandedForPrint) section.open = true;
      for (const image of live.querySelectorAll("img[loading]")) image.loading = "eager";
    }
    if (!drawer()?.open) return;
    printedSearch = el("nav input").value;
    hideIndex(false);
  });
  window.addEventListener("afterprint", () => {
    if (expandedForPrint) {
      for (const section of expandedForPrint) section.open = false;
      expandedForPrint = null;
      for (const [link, href] of paperLinks) link.setAttribute("href", href);
      paperLinks.clear();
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
    if (e.target === zoom()) {
      e.preventDefault();
      e.stopPropagation();
      closePhoto();
      return;
    }
    if (e.target !== drawer()) return;
    e.preventDefault();
    e.stopPropagation();
    dismissIndex();
  }, true);
  live.addEventListener("click", e => {
    const node = e.target.closest("button, a");
    if (!node) return;
    if (node.matches("[data-contents], [data-find]")) find(node);
    if (node.matches("[data-magnify]")) photo(node);
    if (node.matches("[data-close-photo]")) closePhoto();
    if (node.matches("[data-zoom]")) {
      const area = el(".reader-photo");
      const large = area.classList.toggle("unscaled");
      node.textContent = large ? node.dataset.fit : node.dataset.enlarge;
      area.scrollTop = 0;
      area.scrollLeft = 0;
    }
    if (node.matches("[data-wide]")) {
      const pos = position();
      fullWidth = !fullWidth;
      layout();
      restore(pos);
    }
    if (node.matches("[data-dismiss]")) dismissIndex();
    if (node.matches("[data-print]")) window.print();
    if (node.matches("[data-return], [data-leave]")) closeRoute();
    if (node.matches("[data-clear]")) { resetSearch(); el("nav input").focus({ preventScroll: true }); }
    if (node.matches("nav a, a[data-chapter]")) {
      e.preventDefault();
      navigate(node.dataset.id || node.dataset.chapter, drawer().open);
    }
  });
  live.addEventListener("change", e => {
    const pos = position();
    if (e.target.matches("[data-finish]")) setDeck(e.target.value);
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
  document.addEventListener("keydown", e => {
    if (e.defaultPrevented || e.isComposing || e.altKey || e.ctrlKey || e.metaKey) return;
    if (loading && e.key === "/") loading.complete();
    if (!active() || zoom()?.open) return;
    const target = e.target;
    if (e.key === "/" && !target.closest("input,textarea,select,[contenteditable]")) {
      e.preventDefault();
      find(target.closest("button,a"));
    } else if (target.matches("nav input")) {
      if (e.key === "Escape" && target.value) {
        e.preventDefault();
        resetSearch();
      } else if (e.key === "ArrowDown" || e.key === "Enter") {
        const match = el("nav a:not([hidden])");
        if (match) {
          e.preventDefault();
          if (e.key === "Enter") navigate(match.dataset.id, drawer().open);
          else match.focus();
        }
      }
    }
  }, true);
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
    if ((keyFocus || hover || anchor) !== lastPaint) paint();
  });
  live.addEventListener("focusout", () => { keyFocus = null; paint(); });
})();
