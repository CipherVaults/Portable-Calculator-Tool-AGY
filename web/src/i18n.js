/* Portable Calculator Tool — Zero-Fetch Static Table-Driven i18n Loader
 * Built-in English catalog is imported statically from ./i18n-en.js (synced from web/i18n/en.json)
 * so Desktop Tauri (connect-src 'none'), Served PWA, and Single-File HTML never perform runtime fetch().
 */

import { EN_CATALOG } from "./i18n-en.js";

let catalog = { ...EN_CATALOG };

export async function loadI18n(embeddedCatalog = null) {
  catalog = { ...EN_CATALOG };
  if (embeddedCatalog && typeof embeddedCatalog === "object") {
    catalog = { ...catalog, ...embeddedCatalog };
    return catalog;
  }
  const embeddedNode = typeof document !== "undefined" ? document.getElementById("pcalc-i18n-en") : null;
  if (embeddedNode && embeddedNode.textContent) {
    try {
      const parsed = JSON.parse(embeddedNode.textContent);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        catalog = { ...catalog, ...parsed };
      }
    } catch {
      // Static EN_CATALOG remains intact
    }
  }
  return catalog;
}

export function t(key, vars = null) {
  let out = Object.prototype.hasOwnProperty.call(catalog, key) ? catalog[key] : key;
  if (vars) {
    for (const [name, value] of Object.entries(vars)) {
      out = out.split("{{" + name + "}}").join(String(value));
    }
  }
  return out;
}

export function applyI18nToDom(root = document) {
  const nodes = root.querySelectorAll("[data-i18n]");
  for (const node of nodes) {
    const key = node.getAttribute("data-i18n");
    if (key && Object.prototype.hasOwnProperty.call(catalog, key)) {
      node.textContent = t(key);
    }
  }
  const placeholders = root.querySelectorAll("[data-i18n-placeholder]");
  for (const node of placeholders) {
    const key = node.getAttribute("data-i18n-placeholder");
    if (key && Object.prototype.hasOwnProperty.call(catalog, key)) {
      node.setAttribute("placeholder", t(key));
    }
  }
}

export function formatLocalTimeHHMM(tsMs) {
  const d = new Date(tsMs);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return hh + ":" + mm;
}
