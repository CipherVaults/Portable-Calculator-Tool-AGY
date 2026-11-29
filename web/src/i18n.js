/* Portable Calculator Tool — Table-Driven i18n Loader (zero Intl dependency) */

let catalog = {};

export async function loadI18n(embeddedCatalog = null) {
  if (embeddedCatalog && typeof embeddedCatalog === "object") {
    catalog = { ...embeddedCatalog };
    return catalog;
  }
  const embeddedNode = document.getElementById("pcalc-i18n-en");
  if (embeddedNode && embeddedNode.textContent) {
    try {
      catalog = JSON.parse(embeddedNode.textContent);
      return catalog;
    } catch {
      // fall through to fetch
    }
  }
  try {
    const resp = await fetch("./i18n/en.json", { cache: "no-store" });
    if (resp.ok) {
      catalog = await resp.json();
    }
  } catch {
    catalog = {};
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
    if (key) node.textContent = t(key);
  }
  const placeholders = root.querySelectorAll("[data-i18n-placeholder]");
  for (const node of placeholders) {
    const key = node.getAttribute("data-i18n-placeholder");
    if (key) node.setAttribute("placeholder", t(key));
  }
}

export function formatLocalTimeHHMM(tsMs) {
  const d = new Date(tsMs);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return hh + ":" + mm;
}
