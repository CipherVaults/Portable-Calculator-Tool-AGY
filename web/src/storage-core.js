/* Portable Calculator Tool — Pure Storage, Cap, Retention, Bundle & CSV Helpers
 * Zero DOM dependencies so both browser runtime and Node safety-eval can verify identically.
 */

export const CURRENT_SCHEMA_VERSION = 1;
export const MAX_HISTORY_UNPROTECTED = 2000;
export const MAX_HISTORY_PROTECTED = 2000;
export const MAX_NOTE_HEADLINE_CHARS = 120;
export const MAX_NOTE_BODY_BYTES = 6 * 1024 * 1024; // 6 MiB hard guard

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

const textEncoder = new TextEncoder();

export function byteLengthUtf8(str) {
  return textEncoder.encode(String(str ?? "")).length;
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
 * Enforces 2,000 unprotected + 2,000 protected history entry caps.
 * Assumes newest-first order; returns { kept, evictedIds }.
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
      if (protCount < maxProtected) {
        kept.push(entry);
        protCount += 1;
      } else {
        evictedIds.push(entry.id);
      }
    } else if (unprotCount < maxUnprotected) {
      kept.push(entry);
      unprotCount += 1;
    } else {
      evictedIds.push(entry.id);
    }
  }
  return { kept, evictedIds, protectedCount: protCount, unprotectedCount: unprotCount };
}

/**
 * Prunes UNPROTECTED entries older than retentionDays (protected entries are never auto-pruned).
 */
export function pruneHistoryByRetention(entries, retentionDays, nowMs = Date.now()) {
  if (!Number.isInteger(retentionDays) || retentionDays <= 0) {
    return { kept: [...entries], prunedIds: [] };
  }
  const cutoff = nowMs - retentionDays * 86_400_000;
  const kept = [];
  const prunedIds = [];
  for (const entry of entries) {
    if (isProtectedEntry(entry) || (entry.timestampMs || 0) >= cutoff) {
      kept.push(entry);
    } else {
      prunedIds.push(entry.id);
    }
  }
  return { kept, prunedIds };
}

/**
 * CSV Formula Injection Defense (OWASP):
 * Prefixes any cell starting with '=', '+', '-', '@', '\t', or '\r' with a single quote "'",
 * then applies RFC 4180 quoting when needed.
 */
export function sanitizeCsvCell(raw) {
  let s = raw === null || raw === undefined ? "" : String(raw);
  if (/^[=+\-@\t\r]/.test(s)) {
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
        e.result || "",
        e.pinned ? "true" : "false",
        e.mark || "",
        e.savedBy || "manual",
        e.parentId || "",
        noteDoc?.headline ?? e.note?.headline ?? "",
        noteDoc?.body ?? "",
        ...(includeSnapshot ? [e[snapshotField] ? JSON.stringify(e[snapshotField]) : ""] : []),
      ])
    );
  }
  return lines.join("\r\n") + "\r\n";
}

export function buildExportBundle({ appVersion, settings, countdowns, historyEntries, notes }) {
  return {
    bundleFormat: "portable-calculator-bundle",
    bundleVersion: 1,
    schemaVersion: CURRENT_SCHEMA_VERSION,
    appVersion: String(appVersion || "1.1.0"),
    exportedAt: new Date().toISOString(),
    counts: {
      history: historyEntries.length,
      countdowns: Array.isArray(countdowns?.items) ? countdowns.items.length : 0,
      notes: Array.isArray(notes) ? notes.length : 0,
    },
    parts: {
      settings: settings || null,
      countdowns: countdowns || { schemaVersion: CURRENT_SCHEMA_VERSION, items: [] },
      history: { schemaVersion: CURRENT_SCHEMA_VERSION, entries: historyEntries || [] },
      notes: Array.isArray(notes) ? notes : [],
    },
  };
}

/**
 * Atomic pre-validation of an imported JSON bundle BEFORE touching live stores.
 * Accepts an optional async engineValidator(op, payload) to run Rust pcalc-api validators.
 */
export async function validateImportBundle(rawText, engineValidator = null) {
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
  if (parsed.bundleVersion !== 1 || parsed.schemaVersion !== CURRENT_SCHEMA_VERSION) {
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
  };

  if (parts.settings !== null && parts.settings !== undefined) {
    const sv = inspectRawSchemaVersion(parts.settings, "settings");
    if (sv.status === "newer") {
      return { ok: false, code: "newer_schema", message: "Settings part uses a newer schemaVersion." };
    }
    if (sv.status !== "ok") {
      return { ok: false, code: "invalid_settings", message: "Settings part is invalid." };
    }
    if (engineValidator) {
      const check = await engineValidator("settings.validate", parts.settings);
      if (check.ok !== "true") {
        return { ok: false, code: "invalid_settings", message: check.error?.message || "Invalid settings." };
      }
      out.settings = check.result.doc;
    } else {
      out.settings = parts.settings;
    }
  }

  if (parts.countdowns !== null && parts.countdowns !== undefined) {
    const sv = inspectRawSchemaVersion(parts.countdowns);
    if (sv.status === "newer") {
      return { ok: false, code: "newer_schema", message: "Countdowns part uses a newer schemaVersion." };
    }
    if (sv.status !== "ok" || !Array.isArray(parts.countdowns.items)) {
      return { ok: false, code: "invalid_countdowns", message: "Countdowns part is invalid." };
    }
    if (engineValidator) {
      const check = await engineValidator("countdowns.validate", parts.countdowns);
      if (check.ok !== "true") {
        return { ok: false, code: "invalid_countdowns", message: check.error?.message || "Invalid countdowns." };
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
      return { ok: false, code: "invalid_history", message: "History part is invalid." };
    }
    for (let i = 0; i < parts.history.entries.length; i++) {
      const entry = parts.history.entries[i];
      if (!entry || typeof entry !== "object" || !entry.id) {
        return { ok: false, code: "invalid_history_entry", message: "History entry #" + i + " is invalid." };
      }
      if (engineValidator) {
        const check = await engineValidator("history.validate_entry", entry);
        if (check.ok !== "true") {
          return {
            ok: false,
            code: "invalid_history_entry",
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
      return { ok: false, code: "invalid_notes", message: "Notes part must be an array." };
    }
    for (let i = 0; i < parts.notes.length; i++) {
      const note = parts.notes[i];
      const sv = inspectRawSchemaVersion(note);
      if (sv.status === "newer") {
        return { ok: false, code: "newer_schema", message: "Note #" + i + " uses a newer schemaVersion." };
      }
      if (sv.status !== "ok") {
        return { ok: false, code: "invalid_note", message: "Note #" + i + " is invalid." };
      }
      const lim = checkNoteLimits(note.headline, note.body);
      if (!lim.ok) {
        return { ok: false, code: lim.code, message: "Note #" + i + ": " + lim.message };
      }
      if (engineValidator) {
        const check = await engineValidator("notes.validate", note);
        if (check.ok !== "true") {
          return {
            ok: false,
            code: "invalid_note",
            message: "Note #" + i + ": " + (check.error?.message || "invalid"),
          };
        }
        out.notes.push(check.result.doc);
      } else {
        out.notes.push(note);
      }
    }
  }

  return {
    ok: true,
    bundle: out,
    counts: {
      history: out.historyEntries.length,
      countdowns: out.countdowns ? out.countdowns.items.length : 0,
      notes: out.notes.length,
    },
  };
}
