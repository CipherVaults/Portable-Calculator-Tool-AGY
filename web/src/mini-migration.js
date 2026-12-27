import { byId, el } from "./dom.js";
import { t } from "./i18n.js";
import { readLegacyMiniDocs } from "./storage.js";
import { validateStatListFilesPart } from "./storage-core.js";
import { INSTRUMENT_SESSION_LIMIT, isInstrumentSessionDocument, planInstrumentSession } from "./tools/instrument-session.js";

// Earlier pop-outs shared the normal IndexedDB for settings and history.
// Only their instrument envelopes and companion list files had a private key.
const legacyMiniKey = /^pcalc:(?:mini(?:-|$)|instrument:mini(?:-|:|$))/;
const legacyMiniDocument = /^pcalc:(?:instrument:mini|mini-session|mini)(?:-(?:[1-9]|[1-4]\d|50))?$/;

function miniSnapshot(storage, prefix) {
  const snapshot = {};
  for (const key of Object.keys(storage).sort()) {
    if (key === prefix || key.startsWith(prefix + ":")) snapshot[key] = storage.getItem(key);
  }
  return snapshot;
}

function miniImportParts(key, source) {
  const original = source[key];
  if (!original || new TextEncoder().encode(original).length > INSTRUMENT_SESSION_LIMIT) return null;
  const envelope = JSON.parse(original);
  if (envelope.version !== 1 || !Number.isSafeInteger(envelope.revision) || envelope.revision < 0 ||
      Object.keys(envelope).some(field => !["version", "revision", "document"].includes(field)) ||
      (envelope.document?.schemaVersion !== undefined && envelope.document.schemaVersion !== 1) ||
      !isInstrumentSessionDocument(envelope.document)) return null;
  const files = {};
  for (let i = 1; i <= 6; i++) files[i] = null;
  for (const [name, raw] of Object.entries(source)) {
    if (name === key) continue;
    const index = /^:lists:([1-6])$/.exec(name.slice(key.length))?.[1];
    if (!index) return null;
    files[index] = JSON.parse(raw);
  }
  if (!validateStatListFilesPart(files).ok) return null;
  return { scientificSession: envelope.document, statListFiles: files };
}

export async function offerMiniMigration(instrument, showScientific) {
  for (const area of ["localStorage", "sessionStorage", "indexedDB"]) {
    try {
      const read = area === "indexedDB" ? readLegacyMiniDocs : (preserve = false) => {
        const store = window[area];
        const entries = Object.fromEntries(Object.keys(store).filter(k => legacyMiniKey.test(k)).sort().map(k => [k, store.getItem(k)]));
        const backup = "pcalc:preserved-mini:" + area;
        if (preserve && Object.keys(entries).length && store.getItem(backup) === null) store.setItem(backup, JSON.stringify(entries));
        return entries;
      };
      const entries = await read(true);
      const keys = Object.keys(entries);
      if (!keys.length) continue;
      const family = (data, key) => Object.fromEntries(Object.entries(data).filter(([name]) => name === key || name.startsWith(key + ":")));
      const note = el("section", { className: "settings-status" });
      const status = el("span", { text: t("platform.miniSaved"), attrs: { role: "status" } });
      note.append(status);
      for (const key of keys.filter(k => legacyMiniDocument.test(k))) {
        const source = family(entries, key);
        let parts;
        try { parts = miniImportParts(key, source); } catch { /* Preserve unreadable data. */ }
        if (!parts) { status.textContent = t("platform.miniUnknown"); continue; }
        const action = el("button", { type: "button", className: "utility-btn",
          text: t("platform.miniImport") + " · " + (key.split(":").at(-1)) });
        action.addEventListener("click", async () => {
          if (!instrument.flushSession()) { status.textContent = t("platform.miniConflict"); return; }
          const active = miniSnapshot(localStorage, "pcalc:instrument:main");
          const activeKey = "pcalc:instrument:main";
          const current = instrument.snapshotProjectStorage();
          try {
            if ((active[activeKey] ?? null) !== current.rawEnvelope ||
                (Object.keys(active).length && !miniImportParts(activeKey, active))) throw Error();
          } catch {
            status.textContent = t("platform.miniConflict"); return;
          }
          const plan = planInstrumentSession(parts.scientificSession, instrument.getPersistState().nextRevision);
          if (!plan.ok) {
            status.textContent = t(plan.code === "session_too_large" ? "import.sessionLimit" : "platform.miniConflict");
            return;
          }
          if (!window.confirm(t("platform.miniConfirm"))) return;
          let latest;
          try { latest = await read(); } catch { status.textContent = t("platform.miniConflict"); return; }
          if (JSON.stringify(source) !== JSON.stringify(family(latest, key)) ||
              JSON.stringify(active) !== JSON.stringify(miniSnapshot(localStorage, "pcalc:instrument:main"))) {
            status.textContent = t("platform.miniConflict"); return;
          }
          try {
            const backupId = Array.from(crypto.getRandomValues(new Uint32Array(4))).join("-");
            localStorage.setItem("pcalc:before-mini-import:" + backupId, JSON.stringify({ active, source }));
            if (!instrument.importForReload(parts)) throw Error();
          } catch {
            status.textContent = t("platform.miniConflict");
            return;
          }
          action.disabled = true;
          status.textContent = t("platform.miniImported");
          showScientific();
          const route = new URL(location.href);
          route.searchParams.set("view", "scientific");
          history.replaceState({ ...history.state, importedMini: true }, "", route.href);
          location.reload();
        });
        note.append(action);
      }
      byId("miniLaunchStatus").after(note);
    } catch {
      // Other storage areas may still be available in private/file browsing.
      continue;
    }
  }
}
