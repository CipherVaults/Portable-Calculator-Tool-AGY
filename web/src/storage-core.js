/* Portable Calculator Tool — Pure Storage, Cap, Retention, Bundle & CSV Helpers
 * Zero DOM dependencies so both browser runtime and Node safety-eval can verify identically.
 */

import { fullHistoryResult } from "./engine.js";
import { planInstrumentSession } from "./tools/instrument-session.js";

export const CURRENT_SCHEMA_VERSION = 1;
export const CURRENT_BUNDLE_VERSION = 2;
export const MAX_HISTORY_UNPROTECTED = 2000;
export const MAX_HISTORY_PROTECTED = 2000;
export const MAX_COUNTDOWNS = 200;
export const MAX_MEMORY_SLOTS = 20;
export const MAX_NOTE_HEADLINE_CHARS = 120;
export const MAX_NOTE_BODY_BYTES = 6 * 1024 * 1024; // 6 MiB hard guard per note
export const MAX_BUNDLE_IMPORT_BYTES = 128 * 1024 * 1024; // 128 MiB aligned export/import guard (UX-05)

export const NOTE_PRESETS = Object.freeze([
  { id: "short", softChars: 500, labelKey: "note.presetShort" },
  { id: "long", softChars: 5000, labelKey: "note.presetLong" },
  { id: "100k", softChars: 600000, labelKey: "note.preset100k" },
  { id: "unlimited", softChars: null, labelKey: "note.presetUnlimited" },
]);

export const RETENTION_OPTIONS = Object.freeze([
  { value: "30", days: 30, labelKey: "modal.settings.retention30d" },
  { value: "90", days: 90, labelKey: "modal.settings.retention90d" },
  { value: "365", days: 365, labelKey: "modal.settings.retention1y" },
  { value: "forever", days: null, labelKey: "modal.settings.retentionForever" },
]);

/**
 * Returns a retention period that Settings offers (30, 90 or 365 days), or null ("Forever")
 * for any other value, so a stored or imported value that Settings shows as "Forever"
 * never prunes history.
 */
export function normalizeRetentionDays(value) {
  return RETENTION_OPTIONS.some((option) => option.days !== null && option.days === value) ? value : null;
}

const textEncoder = new TextEncoder();

export function byteLengthUtf8(str) {
  return textEncoder.encode(String(str ?? "")).length;
}

/**
 * Stores a user-named entry as an own enumerable property. Plain assignment with a
 * name such as "__proto__" would replace the object's prototype instead, silently
 * dropping that entry from backups (SA3-07).
 */
export function setOwnEntry(target, name, value) {
  Object.defineProperty(target, name, { value, enumerable: true, writable: true, configurable: true });
  return target;
}

export function isProtectedEntry(entry) {
  if (!entry || typeof entry !== "object") return false;
  return Boolean(entry.pinned || entry.mark || entry.note);
}

export function checkNoteLimits(headline, body) {
  const h = String(headline ?? "");
  const b = String(body ?? "");
  if (h.includes("\n") || h.includes("\r")) {
    return { ok: false, field: "headline", code: "headline_multiline", message: "Headline must be a single line." };
  }
  const hChars = Array.from(h).length;
  if (hChars > MAX_NOTE_HEADLINE_CHARS) {
    return {
      ok: false,
      field: "headline",
      code: "headline_too_long",
      message: "Headline must be at most " + MAX_NOTE_HEADLINE_CHARS + " characters.",
    };
  }
  const bodyBytes = byteLengthUtf8(b);
  if (bodyBytes > MAX_NOTE_BODY_BYTES) {
    return {
      ok: false,
      field: "body",
      code: "note_too_large",
      message: "Note body exceeds the 6 MiB safety limit (" + bodyBytes + " bytes).",
    };
  }
  return { ok: true, headlineChars: hChars, bodyBytes };
}

/**
 * Inspects a raw JSON string or object for schemaVersion BEFORE strict parsing.
 * Returns { status: "ok" | "newer" | "corrupt", schemaVersion, parsed }.
 */
export function inspectRawSchemaVersion(raw, kind) {
  let obj = raw;
  if (typeof raw === "string") {
    try {
      obj = JSON.parse(raw);
    } catch {
      return { status: "corrupt", schemaVersion: null, parsed: null };
    }
  }
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
    return { status: "corrupt", schemaVersion: null, parsed: null };
  }
  if (typeof obj.schemaVersion === "number" && Number.isInteger(obj.schemaVersion)) {
    if (obj.schemaVersion > (kind === "settings" ? 2 : CURRENT_SCHEMA_VERSION)) {
      return { status: "newer", schemaVersion: obj.schemaVersion, parsed: null };
    }
    if (obj.schemaVersion < 1) {
      return { status: "corrupt", schemaVersion: obj.schemaVersion, parsed: null };
    }
    return { status: "ok", schemaVersion: obj.schemaVersion, parsed: obj };
  }
  return { status: "corrupt", schemaVersion: null, parsed: null };
}

/**
 * Enforces the 2,000 unprotected history FIFO cap while NEVER silently evicting
 * pinned/marked/noted (protected) entries (UX-07).
 * Assumes newest-first order; returns { kept, evictedIds, protectedCount, unprotectedCount, protectedCapExceeded }.
 */
export function enforceHistoryCaps(
  entries,
  maxUnprotected = MAX_HISTORY_UNPROTECTED,
  maxProtected = MAX_HISTORY_PROTECTED
) {
  const sorted = [...entries].sort((a, b) => (b.timestampMs || 0) - (a.timestampMs || 0));
  const kept = [];
  const evictedIds = [];
  let protCount = 0;
  let unprotCount = 0;

  for (const entry of sorted) {
    if (isProtectedEntry(entry)) {
      kept.push(entry);
      protCount += 1;
    } else if (unprotCount < maxUnprotected) {
      kept.push(entry);
      unprotCount += 1;
    } else {
      evictedIds.push(entry.id);
    }
  }
  return {
    kept,
    evictedIds,
    protectedCount: protCount,
    unprotectedCount: unprotCount,
    protectedCapExceeded: protCount > maxProtected,
  };
}

/**
 * An import must not push saved entries out of a full history. Of the imported
 * ones that need a new place, keep the newest that fit. The rest is still in
 * the backup file. Returns { entries, leftOut }.
 */
export function fitImportedHistory(saved, incoming, maxUnprotected = MAX_HISTORY_UNPROTECTED) {
  const counts = (row) => Number(Boolean(row) && !isProtectedEntry(row));
  const stored = new Map(saved.map((row) => [row.id, row]));
  const imported = [...new Map(incoming.map((row) => [row.id, row])).values()];
  const places = (row) => counts(row) - counts(stored.get(row.id));
  let room = maxUnprotected - saved.reduce((n, row) => n + counts(row), 0)
    + imported.filter((row) => places(row) < 0).length;
  const dropped = new Set(
    imported.filter((row) => places(row) > 0)
      .sort((a, b) => (b.timestampMs || 0) - (a.timestampMs || 0))
      .filter(() => --room < 0),
  );
  return { entries: imported.filter((row) => !dropped.has(row)), leftOut: dropped.size };
}

/**
 * Prunes UNPROTECTED entries older than retentionDays (protected entries are never auto-pruned).
 */
export function pruneHistoryByRetention(entries, retentionDays, nowMs = Date.now()) {
  if (!Number.isInteger(retentionDays) || retentionDays <= 0) {
    return { kept: [...entries], prunedIds: [] };
  }
  const kept = [];
  const prunedIds = [];
  for (const entry of entries) {
    if (!isExpiredHistoryEntry(entry, retentionDays, nowMs)) {
      kept.push(entry);
    } else {
      prunedIds.push(entry.id);
    }
  }
  return { kept, prunedIds };
}

/**
 * True when retention removes this entry at `nowMs`: it is unprotected and older than
 * `retentionDays`. The selection above and the check made again when the deletion is
 * written both use it, so they agree about an entry exactly at the cutoff.
 */
export function isExpiredHistoryEntry(entry, retentionDays, nowMs) {
  const cutoff = nowMs - retentionDays * 86_400_000;
  return !(isProtectedEntry(entry) || (entry.timestampMs || 0) >= cutoff);
}

// A complete signed decimal literal ("-2", "+0.5", "-1.5e-3") cannot carry a formula,
// so it stays numeric in spreadsheets instead of becoming quoted text.
const CSV_PLAIN_NUMBER = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;

/**
 * CSV Formula Injection Defense (OWASP):
 * Prefixes any cell starting with '=', '+', '-', '@', '\t', or '\r' with a single quote "'",
 * except a complete signed decimal literal, then applies RFC 4180 quoting when needed.
 */
export function sanitizeCsvCell(raw) {
  let s = raw === null || raw === undefined ? "" : String(raw);
  if (/^[=+\-@\t\r]/.test(s) && !CSV_PLAIN_NUMBER.test(s)) {
    s = "'" + s;
  }
  if (/[",\n\r]/.test(s)) {
    return '"' + s.replace(/"/g, '""') + '"';
  }
  return s;
}

export function escapeCsvRow(cells) {
  return cells.map(sanitizeCsvCell).join(",");
}

export function buildHistoryCsv(entries, notesById, snapshotField) {
  const includeSnapshot = entries.some((entry) => entry[snapshotField]);
  const header = [
    "id",
    "timestampIso",
    "tool",
    "calculator",
    "expression",
    "result",
    "pinned",
    "mark",
    "savedBy",
    "parentId",
    "noteHeadline",
    "noteBody",
  ];
  if (includeSnapshot) header.push(snapshotField);
  const includeCapsule = entries.some(entry => entry.inputs?.capsule);
  if (includeCapsule) header.push("computationCapsule");
  const lines = [escapeCsvRow(header)];
  for (const e of entries) {
    const noteDoc = notesById instanceof Map ? notesById.get(e.id) : null;
    const date = new Date(e.timestampMs);
    const iso = Number.isFinite(e.timestampMs) && Number.isFinite(date.getTime()) ? date.toISOString() : "";
    lines.push(
      escapeCsvRow([
        e.id || "",
        iso,
        e.tool || "",
        e.calculator || "",
        e.expression || "",
        e[snapshotField]?.result ?? fullHistoryResult(e) ?? "",
        e.pinned ? "true" : "false",
        e.mark || "",
        e.savedBy || "manual",
        e.parentId || "",
        noteDoc?.headline ?? e.note?.headline ?? "",
        noteDoc?.body ?? "",
        ...(includeSnapshot ? [e[snapshotField] ? JSON.stringify(e[snapshotField]) : ""] : []),
        ...(includeCapsule ? [e.inputs?.capsule ? JSON.stringify(e.inputs.capsule) : ""] : []),
      ])
    );
  }
  return lines.join("\r\n") + "\r\n";
}

// A stopped or busy engine sends these answers, not the validator. They say
// nothing about the data that was checked, so it must not be called damaged.
const NO_VERDICT = new Set(["engine_not_ready", "worker_error", "worker_crashed", "worker_restarted",
  "timeout", "queue_full", "cancelled"]);
export const gaveNoVerdict = (answer) => NO_VERDICT.has(answer?.error?.code);

function isPlainObj(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function validateMemoryBankPart(bank) {
  if (bank === null || bank === undefined) return { ok: true, value: null };
  if (!isPlainObj(bank) || !Array.isArray(bank.slots) || bank.slots.length > MAX_MEMORY_SLOTS) {
    return { ok: false, code: "invalid_memory_bank", part: "memory", message: "Memory bank part is invalid or exceeds 20 slots." };
  }
  const slots = [];
  for (let i = 0; i < bank.slots.length; i++) {
    const slot = bank.slots[i];
    if (
      !isPlainObj(slot) ||
      typeof slot.value !== "string" ||
      slot.value.length === 0 ||
      slot.value.length > 192 ||
      (slot.display !== undefined && (typeof slot.display !== "string" || slot.display.length > 256))
    ) {
      return { ok: false, code: "invalid_memory_bank", part: "memory", item: i + 1, message: "Memory slot #" + (i + 1) + " is invalid." };
    }
    slots.push({
      value: slot.value,
      ...(slot.display !== undefined ? { display: slot.display } : {}),
    });
  }
  return { ok: true, value: { slots } };
}

export function validateStatListFilesPart(listFiles) {
  if (listFiles === null || listFiles === undefined) return { ok: true, value: null };
  if (!isPlainObj(listFiles)) {
    return { ok: false, code: "invalid_stat_lists", part: "lists", message: "Statistical list files part must be an object." };
  }
  const out = {};
  const validCell = (v) => typeof v === "string" && v.length <= 192 && /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(v);
  for (const [fileId, fileDoc] of Object.entries(listFiles)) {
    if (!/^[1-6]$/.test(fileId)) {
      return { ok: false, code: "invalid_stat_lists", part: "lists", message: "Invalid list file index: " + fileId };
    }
    if (fileDoc === null) {
      out[fileId] = null;
      continue;
    }
    if (!isPlainObj(fileDoc)) {
      return { ok: false, code: "invalid_stat_lists", part: "lists", item: Number(fileId), message: "List file " + fileId + " is invalid." };
    }
    if (typeof fileDoc.version === "number" && fileDoc.version > 1) {
      return { ok: false, code: "newer_schema", message: "List file " + fileId + " uses a newer schema version." };
    }
    if (fileDoc.version !== 1 || !Array.isArray(fileDoc.lists) || fileDoc.lists.length !== 26) {
      return { ok: false, code: "invalid_stat_lists", part: "lists", item: Number(fileId), message: "List file " + fileId + " must contain 26 lists." };
    }
    for (let li = 0; li < fileDoc.lists.length; li++) {
      const l = fileDoc.lists[li];
      if (
        !isPlainObj(l) ||
        typeof l.name !== "string" ||
        Array.from(l.name).length > 8 ||
        /[\u0000-\u001f\u007f]/.test(l.name) ||
        !Array.isArray(l.values) ||
        l.values.length > 999 ||
        !l.values.every(validCell) ||
        !Array.isArray(l.colors) ||
        l.colors.length !== l.values.length ||
        !l.colors.every((c) => Number.isInteger(c) && c >= 0 && c <= 3)
      ) {
        return { ok: false, code: "invalid_stat_lists", part: "lists", item: Number(fileId), message: "List file " + fileId + " list #" + (li + 1) + " is invalid." };
      }
    }
    out[fileId] = fileDoc;
  }
  return { ok: true, value: out };
}

function validateGeometryFiguresPart(figures) {
  if (figures === null || figures === undefined) return { ok: true, value: null };
  if (!isPlainObj(figures)) {
    return { ok: false, code: "invalid_geometry_figures", part: "figures", message: "Geometry figures part must be an object." };
  }
  const names = Object.keys(figures);
  if (names.length > 200) {
    return { ok: false, code: "invalid_geometry_figures", part: "figures", message: "Geometry figures count exceeds 200." };
  }
  const out = {};
  for (const name of names) {
    if (!name || Array.from(name).length > 64 || /[\u0000-\u001f\u007f]/.test(name)) {
      return { ok: false, code: "invalid_geometry_figures", part: "figures", message: "Invalid geometry figure name." };
    }
    const doc = figures[name];
    if (!isPlainObj(doc)) {
      return { ok: false, code: "invalid_geometry_figures", part: "figures", message: "Geometry figure '" + name + "' is invalid." };
    }
    if (typeof doc.version === "number" && doc.version > 1) {
      return { ok: false, code: "newer_schema", message: "Geometry figure '" + name + "' uses a newer schema version." };
    }
    if (
      doc.version !== 1 ||
      !isPlainObj(doc.figure) ||
      !Array.isArray(doc.figure.objects) ||
      !Array.isArray(doc.figure.measures) ||
      !Array.isArray(doc.figure.constraints)
    ) {
      return { ok: false, code: "invalid_geometry_figures", part: "figures", message: "Geometry figure '" + name + "' has invalid structure." };
    }
    setOwnEntry(out, name, doc);
  }
  return { ok: true, value: out };
}

function validateProjectPart(project, nextRevision) {
  if (project === null || project === undefined) return { ok: true, value: null };
  if (!isPlainObj(project)) {
    return { ok: false, code: "invalid_project", message: "Project part must be an object." };
  }
  if (typeof project.projectVersion === "number" && project.projectVersion > 1) {
    return { ok: false, code: "newer_schema", message: "Project payload uses a newer version." };
  }
  const mem = validateMemoryBankPart(project.memoryBank);
  if (!mem.ok) return mem;
  const listFiles = validateStatListFilesPart(project.statListFiles);
  if (!listFiles.ok) return listFiles;
  const geo = validateGeometryFiguresPart(project.geometryFigures);
  if (!geo.ok) return geo;

  let scientificSession = null;
  if (project.scientificSession !== null && project.scientificSession !== undefined) {
    const plan = planInstrumentSession(project.scientificSession, nextRevision);
    if (!plan.ok) return plan;
    scientificSession = project.scientificSession;
  }

  return {
    ok: true,
    value: {
      projectVersion: 1,
      memoryBank: mem.value,
      scientificSession,
      statListFiles: listFiles.value,
      geometryFigures: geo.value,
    },
  };
}

export function buildExportBundle({ appVersion, settings, countdowns, historyEntries, notes, project = null }) {
  const safeHistory = Array.isArray(historyEntries) ? historyEntries : [];
  const safeCountdowns = countdowns || { schemaVersion: CURRENT_SCHEMA_VERSION, items: [] };
  const safeNotes = Array.isArray(notes) ? notes : [];
  const hasProject = isPlainObj(project);
  const memorySlots = Array.isArray(project?.memoryBank?.slots) ? project.memoryBank.slots.length : 0;
  const listFilesCount = isPlainObj(project?.statListFiles) ? Object.keys(project.statListFiles).length : 0;
  const geometryFiguresCount = isPlainObj(project?.geometryFigures) ? Object.keys(project.geometryFigures).length : 0;

  return {
    bundleFormat: "portable-calculator-bundle",
    bundleVersion: hasProject ? CURRENT_BUNDLE_VERSION : 1,
    schemaVersion: CURRENT_SCHEMA_VERSION,
    appVersion: String(appVersion || "3.0.0"),
    exportedAt: new Date().toISOString(),
    counts: {
      history: safeHistory.length,
      countdowns: Array.isArray(safeCountdowns?.items) ? safeCountdowns.items.length : 0,
      notes: safeNotes.length,
      ...(hasProject
        ? {
            memorySlots,
            listFiles: listFilesCount,
            geometryFigures: geometryFiguresCount,
          }
        : {}),
    },
    parts: {
      settings: settings || null,
      countdowns: safeCountdowns,
      history: { schemaVersion: CURRENT_SCHEMA_VERSION, entries: safeHistory },
      notes: safeNotes,
      ...(hasProject ? { project } : {}),
    },
  };
}

/**
 * Check the file limit independently of the local session limit. Preserve
 * irreplaceable work as recovery JSON even if this app cannot restore it.
 * Without a destination, revision 1 is the smallest possible stored envelope.
 */
export function preflightExportBundle(bundle, maxBytes = MAX_BUNDLE_IMPORT_BYTES, nextRevision = 1) {
  const json = JSON.stringify(bundle, null, 2) + "\n";
  const bytes = byteLengthUtf8(json);
  const result = { ok: bytes <= maxBytes, json, bytes, maxBytes };
  const doc = bundle?.parts?.project?.scientificSession;
  if (!result.ok || doc == null) return result;
  const plan = planInstrumentSession(doc, nextRevision);
  return plan.ok ? result : { ...result, ok: false, code: plan.code, recoveryOnly: true };
}

// Some browsers need about 15 ms for every answer that is waited for, so asking
// about one item at a time took half a minute for a full history. Ask about a
// few items together. The caller still reads the answers one by one, in order,
// so the limits, the first bad item and its number stay the same.
function checkAhead(items, usable, ask, most = 32, characters = 4_000_000) {
  let from = 0;
  let answers = [];
  return async (i) => {
    if (i >= from + answers.length) {
      const group = [items[i]];
      let size = JSON.stringify(items[i]).length;
      for (const item of items.slice(i + 1, i + most)) {
        if (!usable(item) || (size += JSON.stringify(item).length) > characters) break;
        group.push(item);
      }
      from = i;
      answers = await Promise.all(group.map(ask));
    }
    // One item can stop the engine for its whole group. Ask again about this one alone.
    const answer = answers[i - from];
    return answer.ok === "true" || answers.length === 1 ? answer : ask(items[i]);
  };
}

/**
 * Atomic pre-validation of an imported JSON bundle BEFORE touching live stores.
 * Accepts v1 (legacy) and v2 (complete project) bundles.
 * Accepts an optional async engineValidator(op, payload) to run Rust pcalc-api validators.
 * A refusal says where the problem is (part, item counted from 1), for importRefusedText. Its
 * message is for diagnostics only: it is English and can hold names out of the file.
 */
export async function validateImportBundle(rawText, engineValidator = null, nextRevision = 1) {
  if (typeof rawText === "string" && byteLengthUtf8(rawText) > MAX_BUNDLE_IMPORT_BYTES) {
    return {
      ok: false,
      code: "bundle_too_large",
      message: "Bundle exceeds the maximum import size (" + Math.round(MAX_BUNDLE_IMPORT_BYTES / (1024 * 1024)) + " MiB).",
    };
  }
  let parsed;
  try {
    parsed = typeof rawText === "string" ? JSON.parse(rawText) : rawText;
  } catch {
    return { ok: false, code: "invalid_json", message: "Bundle is not valid JSON." };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { ok: false, code: "invalid_bundle", message: "Bundle root must be a JSON object." };
  }
  if (parsed.bundleFormat !== "portable-calculator-bundle") {
    return { ok: false, code: "unknown_format", message: "Unsupported bundle format identifier." };
  }
  if (typeof parsed.schemaVersion === "number" && parsed.schemaVersion > CURRENT_SCHEMA_VERSION) {
    return {
      ok: false,
      code: "newer_schema",
      message: "Bundle schemaVersion " + parsed.schemaVersion + " is newer than this app supports.",
    };
  }
  if (typeof parsed.bundleVersion === "number" && parsed.bundleVersion > CURRENT_BUNDLE_VERSION) {
    return {
      ok: false,
      code: "newer_schema",
      message: "Bundle version " + parsed.bundleVersion + " is newer than this app supports.",
    };
  }
  if (
    (parsed.bundleVersion !== 1 && parsed.bundleVersion !== CURRENT_BUNDLE_VERSION) ||
    parsed.schemaVersion !== CURRENT_SCHEMA_VERSION
  ) {
    return { ok: false, code: "invalid_version", message: "Unsupported bundle or schema version." };
  }
  const parts = parsed.parts;
  if (!parts || typeof parts !== "object" || Array.isArray(parts)) {
    return { ok: false, code: "missing_parts", message: "Bundle is missing required parts." };
  }

  const out = {
    settings: null,
    countdowns: null,
    historyEntries: [],
    notes: [],
    project: null,
  };

  if (parts.settings !== null && parts.settings !== undefined) {
    const sv = inspectRawSchemaVersion(parts.settings, "settings");
    if (sv.status === "newer") {
      return { ok: false, code: "newer_schema", message: "Settings part uses a newer schemaVersion." };
    }
    if (sv.status !== "ok") {
      return { ok: false, code: "invalid_settings", part: "settings", message: "Settings part is invalid." };
    }
    if (engineValidator) {
      const check = await engineValidator("settings.validate", parts.settings);
      if (check.ok !== "true") {
        return { ok: false, code: "invalid_settings", part: "settings", unchecked: gaveNoVerdict(check), message: check.error?.message || "Invalid settings." };
      }
      out.settings = check.result.doc;
    } else {
      out.settings = parts.settings;
    }
    // Keep only a retention period that Settings offers. Any other value becomes null
    // ("Forever"), so the Settings dialog and the next startup treat history the same way.
    if (isPlainObj(out.settings) && Object.hasOwn(out.settings, "historyRetentionDays")) {
      out.settings = { ...out.settings, historyRetentionDays: normalizeRetentionDays(out.settings.historyRetentionDays) };
    }
  }

  if (parts.countdowns !== null && parts.countdowns !== undefined) {
    const sv = inspectRawSchemaVersion(parts.countdowns);
    if (sv.status === "newer") {
      return { ok: false, code: "newer_schema", message: "Countdowns part uses a newer schemaVersion." };
    }
    if (sv.status !== "ok" || !Array.isArray(parts.countdowns.items)) {
      return { ok: false, code: "invalid_countdowns", part: "countdowns", message: "Countdowns part is invalid." };
    }
    if (engineValidator) {
      const check = await engineValidator("countdowns.validate", parts.countdowns);
      if (check.ok !== "true") {
        return { ok: false, code: "invalid_countdowns", part: "countdowns", unchecked: gaveNoVerdict(check), message: check.error?.message || "Invalid countdowns." };
      }
      out.countdowns = check.result.doc;
    } else {
      out.countdowns = parts.countdowns;
    }
  }

  if (parts.history !== null && parts.history !== undefined) {
    const sv = inspectRawSchemaVersion(parts.history);
    if (sv.status === "newer") {
      return { ok: false, code: "newer_schema", message: "History part uses a newer schemaVersion." };
    }
    if (sv.status !== "ok" || !Array.isArray(parts.history.entries)) {
      return { ok: false, code: "invalid_history", part: "history", message: "History part is invalid." };
    }
    const answers = engineValidator && checkAhead(parts.history.entries, (entry) => isPlainObj(entry) && Boolean(entry.id),
      (entry) => engineValidator("history.validate_entry", entry));
    for (let i = 0; i < parts.history.entries.length; i++) {
      const entry = parts.history.entries[i];
      if (!entry || typeof entry !== "object" || !entry.id) {
        return { ok: false, code: "invalid_history_entry", part: "history", item: i + 1, message: "History entry #" + i + " is invalid." };
      }
      if (engineValidator) {
        const check = await answers(i);
        if (check.ok !== "true") {
          return {
            ok: false,
            code: "invalid_history_entry",
            part: "history",
            item: i + 1,
            unchecked: gaveNoVerdict(check),
            message: "History entry #" + i + ": " + (check.error?.message || "invalid"),
          };
        }
        out.historyEntries.push(check.result);
      } else {
        out.historyEntries.push(entry);
      }
    }
  }

  if (parts.notes !== null && parts.notes !== undefined) {
    if (!Array.isArray(parts.notes)) {
      return { ok: false, code: "invalid_notes", part: "notes", message: "Notes part must be an array." };
    }
    const answers = engineValidator && checkAhead(parts.notes,
      (note) => inspectRawSchemaVersion(note).status === "ok" && checkNoteLimits(note.headline, note.body).ok,
      (note) => engineValidator("notes.validate", note));
    for (let i = 0; i < parts.notes.length; i++) {
      const note = parts.notes[i];
      const sv = inspectRawSchemaVersion(note);
      if (sv.status === "newer") {
        return { ok: false, code: "newer_schema", message: "Note #" + i + " uses a newer schemaVersion." };
      }
      if (sv.status !== "ok") {
        return { ok: false, code: "invalid_note", part: "notes", item: i + 1, message: "Note #" + i + " is invalid." };
      }
      const lim = checkNoteLimits(note.headline, note.body);
      if (!lim.ok) {
        return { ok: false, code: lim.code, part: "notes", item: i + 1, message: "Note #" + i + ": " + lim.message };
      }
      if (engineValidator) {
        const check = await answers(i);
        if (check.ok !== "true") {
          return {
            ok: false,
            code: "invalid_note",
            part: "notes",
            item: i + 1,
            unchecked: gaveNoVerdict(check),
            message: "Note #" + i + ": " + (check.error?.message || "invalid"),
          };
        }
        out.notes.push(check.result.doc);
      } else {
        out.notes.push(note);
      }
    }
  }

  if (parts.project !== null && parts.project !== undefined) {
    const projCheck = validateProjectPart(parts.project, nextRevision);
    if (!projCheck.ok) return projCheck;
    out.project = projCheck.value;
  }

  return {
    ok: true,
    bundle: out,
    counts: {
      history: out.historyEntries.length,
      countdowns: out.countdowns ? out.countdowns.items.length : 0,
      notes: out.notes.length,
      memorySlots: out.project?.memoryBank?.slots?.length || 0,
      listFiles: out.project?.statListFiles ? Object.keys(out.project.statListFiles).length : 0,
      geometryFigures: out.project?.geometryFigures ? Object.keys(out.project.geometryFigures).length : 0,
    },
  };
}
