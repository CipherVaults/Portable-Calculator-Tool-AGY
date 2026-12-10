// Host privileges belong to the embedding runtime. A route, screen size or
// connected mouse can change presentation, never create a native window.
let physicalKeyboardObserved = false;

export function platformCapabilities(win = window) {
  const matches = query => Boolean(win.matchMedia?.(query).matches);
  const native = typeof win.__TAURI__?.core?.invoke === "function" &&
    typeof win.__TAURI_INTERNALS__?.invoke === "function";
  const hostClass = native ? "native_desktop" :
    win.document.getElementById("pcalc-wasm-b64") ? "single_file" : "browser_pwa";
  const coarse = matches("(pointer: coarse)");
  const fine = matches("(any-pointer: fine)");
  const touch = matches("(any-pointer: coarse)") || win.navigator.maxTouchPoints > 0;
  const width = win.innerWidth;
  const shortEdge = Math.min(win.screen.width, win.screen.height);
  const shortTouchScreen = touch && shortEdge > 0 && shortEdge < 640;
  const layoutClass = width < 640 || shortTouchScreen ? "phone" : width <= 1024 ? "tablet" : "desktop";
  return {
    hostClass, layoutClass, coarse, fine, touch,
    keyboard: physicalKeyboardObserved ? "present" : matches("(hover: hover)") && fine ? "likely" : "unknown",
    miniWindows: native ? "available" : "unavailable",
    windowChrome: native ? "available" : "unavailable",
    osCalcKey: native && /Windows/i.test(win.navigator.userAgent) ? "requires_permission" : "unavailable",
    companionSplit: layoutClass !== "phone" && width >= 900 ? "available" : "unavailable",
    touchTargets: touch || layoutClass !== "desktop" ? "available" : "unavailable",
    localFilePicker: typeof win.showOpenFilePicker === "function" ? "requires_permission" : "available",
  };
}

export function unsupportedPlatform() {
  return { ok: false, error: { code: "unsupported_platform" } };
}

export function observePlatform() {
  const update = () => {
    const caps = platformCapabilities();
    const root = document.documentElement;
    root.dataset.host = caps.hostClass;
    root.dataset.layout = caps.layoutClass;
    root.dataset.split = caps.companionSplit;
    root.dataset.touch = caps.touchTargets;
    root.dataset.keyboard = caps.keyboard;
  };
  update();
  window.addEventListener("resize", update);
  window.addEventListener("keydown", event => {
    if (!physicalKeyboardObserved && event.isTrusted &&
        (event.key === "Tab" || event.ctrlKey || event.metaKey || event.altKey || /^F\d+$/.test(event.key))) {
      physicalKeyboardObserved = true;
      update();
    }
  });
  for (const query of ["(pointer: coarse)", "(any-pointer: fine)", "(any-pointer: coarse)"]) {
    window.matchMedia(query).addEventListener("change", update);
  }
}
