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
