/* Web Locks release each numbered slot on navigation, browser crash or window close. */
const MINI_WINDOW_LIMIT = 50;
const MINI_SLOT_PREFIX = "pcalc-mini-";
const miniChildren = new Map();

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
    url.search = new URLSearchParams({ mini: "1", slot, view: mode, theme, lang });
    const size = mode === "scientific" ? "width=440,height=790" : "width=384,height=595";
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
