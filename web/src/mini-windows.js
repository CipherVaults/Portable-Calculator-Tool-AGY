import { drawInstrumentGlyph } from "./tools/instrument-glyphs.js";
import { unsupportedPlatform } from "./platform-capabilities.js";

export const SCIENTIFIC_RISE = 187.5 / 88;

// WebView2 rounds its CSS viewport to whole pixels after Windows scales the
// native client. Both measured axes may differ from the requested logical size.
export function isFittedScientificMini(width, height) {
  return Math.abs(width - (height - 36) / SCIENTIFIC_RISE) <= 1.5;
}

// Client dimensions include the fixed 36-pixel Mini header.
export function fitScientificMini(width, height, dragging = false) {
  const rise = SCIENTIFIC_RISE;
  const chrome = 36;
  const available = window.screen.availHeight || 1080;
  const limit = Math.min(1400, Math.floor(dragging ? available : (window.screen.height || available) * .82), available);
  const maxWidth = Math.max(1, Math.floor((limit - chrome + .499) / rise));
  let requested = width || 336;
  if (height && width && (dragging || isFittedScientificMini(width, height))) {
    requested = (width + rise * (height - chrome)) / (1 + rise * rise);
  }
  else if (height) requested = Math.min(width || Infinity, Math.floor((height - chrome + .499) / rise));
  const w = Math.min(maxWidth, Math.max(Math.min(maxWidth, 290), Math.round(requested)));
  return { width: w, height: chrome + Math.round(w * rise) };
}

// Legacy command callers receive a capability result without opening a
// window, acquiring a slot, or changing any stored Mini state.
export async function openWebMini() { return unsupportedPlatform(); }
export async function registerWebMini() { return unsupportedPlatform(); }
export function focusWebMain() { return unsupportedPlatform(); }

// Measure the actual translated text. Font substitution, scaling and the
// optional History button all change what fits in a native Mini title bar.
export function fitMiniTabs(bar) {
  const start = bar.querySelector(".mini-header-start");
  const tabs = bar.querySelector(".mini-mode-tabs");
  const buttons = [...tabs.querySelectorAll("[role=tab]")];
  for (const [i, button] of buttons.entries()) {
    button.append(drawInstrumentGlyph(i ? "radical" : "calculate"));
  }
  const fit = () => {
    if (!bar.isConnected || !bar.clientWidth) return;
    delete bar.dataset.tabs;
    const available = start.getBoundingClientRect().width;
    const labelWidth = tabs.getBoundingClientRect().width;
    const logo = start.querySelector(".mini-app-icon-slot").getBoundingClientRect().width;
    const gap = parseFloat(getComputedStyle(start).columnGap) || 0;
    // The logo doubles as a drag target. Leave a grab area without it too.
    if (labelWidth + Math.max(18, logo + gap) > available) {
      bar.dataset.tabs = labelWidth + 18 <= available ? "labels" : "brief";
      if (tabs.getBoundingClientRect().width + 18 > available) bar.dataset.tabs = "symbols";
    }
    for (const button of buttons) {
      if (bar.dataset.tabs === "symbols") button.setAttribute("aria-label", button.title);
      else button.removeAttribute("aria-label");
    }
  };
  new ResizeObserver(fit).observe(start);
  new MutationObserver(fit).observe(document.documentElement, {
    attributes: true, attributeFilter: ["lang", "dir", "data-theme", "data-scale", "data-active-tool"],
  });
  document.fonts?.ready.then(fit);
  fit();
}
