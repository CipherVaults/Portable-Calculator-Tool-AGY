/* Portable Calculator Tool — Unified Conflict-Free Shortcut Registry
 * Single source of truth for keyboard bindings AND the '?' / 'F1' Shortcuts cheat-sheet modal.
 */

export function isEditableTarget(target) {
  if (!target || !(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  if (target.isContentEditable) return true;
  return false;
}

function normalizeChord(chord) {
  const parts = String(chord)
    .split("+")
    .map((p) => p.trim().toLowerCase())
    .filter(Boolean);
  const mods = [];
  let key = "";
  for (const p of parts) {
    if (p === "ctrl" || p === "control" || p === "mod") mods.push("mod");
    else if (p === "alt") mods.push("alt");
    else if (p === "shift") mods.push("shift");
    else key = p;
  }
  mods.sort();
  return [...mods, key].join("+");
}

function eventToSignature(ev) {
  const rawKey = ev.key === " " ? "space" : String(ev.key || "").toLowerCase();
  // '?' is Shift+/ on US keyboards; match '?' directly without requiring shift in signature
  if (ev.key === "?" && !ev.ctrlKey && !ev.metaKey && !ev.altKey) {
    return "?";
  }
  const mods = [];
  if (ev.ctrlKey || ev.metaKey) mods.push("mod");
  if (ev.altKey) mods.push("alt");
  if (ev.shiftKey && (rawKey.length > 1 || ev.ctrlKey || ev.metaKey || ev.altKey)) mods.push("shift");
  mods.sort();
  return [...mods, rawKey].join("+");
}

export function createShortcutRegistry() {
  const bySignature = new Map();
  const ordered = [];

  function register({
    id,
    chords,
    displayKeys,
    labelKey,
    category = "general",
    allowInInput = false,
    handler,
  }) {
    const chordList = Array.isArray(chords) ? chords : [chords];
    const sigs = chordList.map(normalizeChord);
    for (const sig of sigs) {
      if (bySignature.has(sig)) {
        const prev = bySignature.get(sig);
        throw new Error(
          'Shortcut conflict: chord "' + sig + '" already bound to "' + prev.id + '" (cannot bind "' + id + '")'
        );
      }
    }
    const entry = {
      id,
      chords: chordList,
      sigs,
      displayKeys: Array.isArray(displayKeys) ? displayKeys : [displayKeys],
      labelKey,
      category,
      allowInInput: Boolean(allowInInput),
      handler,
    };
    for (const sig of sigs) {
      bySignature.set(sig, entry);
    }
    ordered.push(entry);
    return entry;
  }

  function handleKeydown(ev) {
    const sig = eventToSignature(ev);
    const entry = bySignature.get(sig);
    if (!entry) return false;
    if (!entry.allowInInput && isEditableTarget(ev.target)) {
      return false;
    }
    const handled = entry.handler(ev);
    if (handled !== false) {
      ev.preventDefault();
      return true;
    }
    return false;
  }

  function attach(doc = document) {
    doc.addEventListener("keydown", handleKeydown);
    return () => doc.removeEventListener("keydown", handleKeydown);
  }

  function listBindings() {
    return ordered.map((e) => ({
      id: e.id,
      displayKeys: [...e.displayKeys],
      labelKey: e.labelKey,
      category: e.category,
      allowInInput: e.allowInInput,
    }));
  }

  function hasConflict(chord) {
    return bySignature.has(normalizeChord(chord));
  }

  return {
    register,
    attach,
    listBindings,
    hasConflict,
    handleKeydown,
  };
}
