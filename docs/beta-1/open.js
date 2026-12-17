// The 2.3 worker matches both installation URLs even with a fresh query.
// Enter from a new path and check the response that controls this tab.
(() => {
  "use strict";
  const scope = new URL("./", location.href);
  const manual = location.pathname.endsWith("/manual-beta-1.html");
  const target = new URL(manual ? "manual/index.html" : "./", scope);
  const params = new URLSearchParams(location.search);
  const view = params.get("view"), lang = params.get("lang");
  if (!manual && ["standard", "scientific", "date", "percent", "units", "programmer"].includes(view)) {
    target.searchParams.set("view", view);
  }
  if (/^[a-z]{2}(?:-[A-Za-z]{2,4})?$/.test(lang || "")) target.searchParams.set("lang", lang);
  if (manual && /^#[a-z0-9-]+$/.test(location.hash)) target.hash = location.hash;

  // A WebKit navigation can reuse a previous HTML document even after
  // the worker changed. Give this navigation its own HTTP cache key.
  // The installed app still starts at index.html in the same scope.
  target.searchParams.set("build", "3.0.0-beta.1");
  const title = document.querySelector("h1");
  const detail = document.querySelector("p");
  const actions = document.getElementById("actions");
  const meter = document.querySelector("progress");
  const retry = document.querySelector("button");
  const open = () => location.replace(target.href);
  document.querySelector("a").href = target.href;
  if (manual) title.textContent = "Opening the manual";
  retry.addEventListener("click", () => location.reload());

  let finished = false;
  const stop = (heading, text) => {
    if (finished) return;
    finished = true;
    title.textContent = heading;
    detail.textContent = text;
    meter.hidden = true;
    actions.hidden = false;
  };
  const failed = () => stop("The update didn’t finish",
    "Check your connection and try again. You can keep using your existing copy in the meantime.");
  const otherTabs = () => stop("Close the other PCT tabs",
    "Save your work and close the other calculator, manual and demo tabs, including any installed web app. Keep this tab open and try again.");
  const done = () => {
    if (finished) return;
    finished = true;
    open();
  };

  async function launch() {
    let sw;
    try { sw = navigator.serviceWorker; } catch { return done(); }
    const workerUrl = new URL("sw.js", scope).href;
    // Leave other projects on the same Pages origin alone.
    if (!sw?.controller || sw.controller.scriptURL !== workerUrl) return done();
    const reg = await sw.getRegistration(scope.href);
    if (!reg?.active || reg.scope !== scope.href || reg.active.scriptURL !== workerUrl) return done();
    const current = async () => {
      const response = await fetch(new URL("index.html", scope), { cache: "no-store" });
      if (!response.ok) throw Error("Unable to check the installed calculator");
      const page = await response.text();
      // Let the normal app handle future updates and its own unsaved work.
      return /id="appFooter"[^>]*>[^<]*· v(?:[3-9]|[1-9]\d+)\./.test(page);
    };
    if (await current()) return done();

    title.textContent = "Updating your offline copy";
    detail.textContent = "Keep this tab open while PCT downloads and checks the calculator and its illustrated manual. Your saved work stays on this device.";
    let requested;
    sw.addEventListener("message", event => {
      if (requested && event.source === requested && event.data === "pcalc-other-tabs") otherTabs();
    });
    sw.addEventListener("controllerchange", async () => {
      if (finished || sw.controller?.scriptURL !== workerUrl) return;
      try { if (await current()) done(); else failed(); } catch { failed(); }
    });
    const activate = () => {
      const next = reg.waiting;
      if (finished || !next || next === requested || next.state !== "installed" || next.scriptURL !== workerUrl) return;
      requested = next;
      // This entry page contains no editable work. The waiting worker
      // independently refuses activation if another in-scope window exists.
      next.postMessage("pcalc-activate-saved");
    };
    const watch = () => {
      const installing = reg.installing;
      if (installing) installing.addEventListener("statechange", () => {
        if (installing.state === "redundant" && !reg.waiting && !reg.installing) failed();
        else activate();
      });
      activate();
    };
    reg.addEventListener("updatefound", watch);
    watch();
    if (!reg.waiting && !reg.installing) {
      await reg.update();
      watch();
      if (!reg.waiting && !reg.installing && !requested && !finished) {
        if (await current()) done();
        else failed();
      }
    }
  }
  setTimeout(failed, 180000);
  launch().catch(failed);
})();
