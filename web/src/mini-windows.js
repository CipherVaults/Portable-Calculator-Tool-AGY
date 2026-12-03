/* Web Locks release each numbered slot on navigation, browser crash or window close. */
const MINI_WINDOW_LIMIT = 50;
const MINI_SLOT_PREFIX = "pcalc-mini-";
const miniChildren = new Map();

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

function readSavedMiniDim(key, min, max, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null || raw === "") return fallback;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
    return Math.round(Math.min(max, Math.max(min, parsed)));
  } catch {
    return fallback;
  }
}

function readSavedBasicHistoryOpen() {
  try {
    return localStorage.getItem("pcalc:mini-basic-hist") === "1";
  } catch {
    return false;
  }
}

async function occupiedMiniSlots() {
  const { held } = await navigator.locks.query();
  return new Set(held.map(lock => lock.name));
}

// Keep the lifetime lock in the Mini itself, so closing its opener leaves it usable.
function claimMiniSlot(number) {
  return new Promise((resolve, reject) => {
    navigator.locks.request(MINI_SLOT_PREFIX + number, { ifAvailable: true }, lock => {
      resolve(Boolean(lock));
      if (lock) return new Promise(() => {});
    }).catch(reject);
  });
}

export async function registerWebMini() {
  if (!navigator.locks?.request) throw new Error("mini_locks");
  const requested = Number(new URLSearchParams(location.search).get("slot"));
  const slots = Array.from({ length: MINI_WINDOW_LIMIT }, (_, i) => i + 1);
  if (slots.includes(requested)) slots.unshift(...slots.splice(requested - 1, 1));
  for (const slot of slots) {
    if (await claimMiniSlot(slot)) {
      window.name = MINI_SLOT_PREFIX + slot;
      return;
    }
  }
  throw new Error("mini_limit");
}

export async function openWebMini({ newWindow, theme, lang, mode }) {
  if (!navigator.locks?.request) throw new Error("mini_locks");
  // Serialize allocation across independent Main tabs and every Mini. The child
  // claims its own slot before the next launcher can inspect the occupied names.
  await navigator.locks.request("pcalc-allocate-mini", async () => {
    for (const [slot, child] of miniChildren) {
      if (child.closed) miniChildren.delete(slot);
      else if (!newWindow) {
        child.focus();
        return;
      }
    }
    const used = await occupiedMiniSlots();
    let slot = 1;
    while (used.has(MINI_SLOT_PREFIX + slot)) slot += 1;
    if (slot > MINI_WINDOW_LIMIT) throw new Error("mini_limit");
    const name = MINI_SLOT_PREFIX + slot;
    const url = new URL(location.href);
    url.hash = "";
    const isSci = mode === "scientific";
    const histOpen = !isSci && readSavedBasicHistoryOpen();
    const params = { mini: "1", slot, view: mode, theme, lang };
    if (histOpen) params.hist = "1";
    url.search = new URLSearchParams(params);
    const { width, height } = isSci
      ? fitScientificMini(
        readSavedMiniDim("pcalc:mini-sci-w", 208, 1600, null),
        readSavedMiniDim("pcalc:mini-sci-h", 400, 1400, null),
      )
      : {
        width: readSavedMiniDim("pcalc:mini-basic-w", 290, 1600, histOpen ? 659 : 384),
        height: readSavedMiniDim("pcalc:mini-basic-h", 480, 1400, 595),
      };
    const size = "width=" + width + ",height=" + height;
    const popup = window.open(url.href, name, size + ",resizable=yes,scrollbars=yes");
    if (!popup) throw new Error("mini_unavailable");
    miniChildren.set(slot, popup);
    popup.focus();
    const deadline = Date.now() + 15000;
    while (!popup.closed && Date.now() < deadline) {
      if ((await occupiedMiniSlots()).has(name)) return;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    popup.close();
    throw new Error("mini_unavailable");
  });
}

export function focusWebMain() {
  let parent = window.opener;
  try {
    while (parent && !parent.closed) {
      if (!parent.name.startsWith(MINI_SLOT_PREFIX)) {
        parent.focus();
        return;
      }
      parent = parent.opener;
    }
  } catch {
    // Offline file origins may restrict inspecting the opener.
    if (parent && !parent.closed) {
      parent.focus();
      return;
    }
  }
  const url = new URL(location.href);
  url.search = "";
  url.hash = "";
  window.open(url.href, "pcalc-main")?.focus();
}
