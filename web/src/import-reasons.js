/* Why an import was refused, in the reader's language.
 * validateImportBundle also gives a message for diagnostics. It is English and can hold names
 * out of the file, so it is never shown. */
import { t } from "./i18n.js";

// Thrown while an import is stored. Its message is already translated.
export class ImportRefusal extends Error {}

const PART_NAMES = new Map([
  ["settings", "action.settings"],
  ["countdowns", "nav.countdown"],
  ["history", "nav.history"],
  ["notes", "note.modalTitle"],
  ["memory", "rail.memoryStatus"],
  ["lists", "lab.lists"],
  ["figures", "geo.app"],
  ["session", "tool.scientific"],
]);

// A text that is missing gives its key back. Say something general instead.
function reasonText(key, vars) {
  const text = t(key, vars);
  return text === key ? t("import.reasonOther") : text;
}

function reasonFor({ code, part, item, unchecked }) {
  if (unchecked) return reasonText("import.reasonUnchecked");
  if (code === "session_too_large") return reasonText("import.sessionLimit");
  if (code === "invalid_json" || code === "missing_parts" || code === "invalid_project") return reasonText("import.reasonDamaged");
  if (code === "invalid_bundle" || code === "unknown_format") return reasonText("import.reasonNotBackup");
  if (code === "newer_schema") return reasonText("import.reasonNewer");
  if (code === "invalid_version") return reasonText("import.reasonVersion");
  if (!PART_NAMES.has(part)) return reasonText("import.reasonOther");
  const name = t(PART_NAMES.get(part));
  if (!Number.isSafeInteger(item)) return reasonText("import.reasonPart", { part: name });
  return reasonText("import.reasonItem", { part: name, item });
}

/** The whole line for a file that was refused before anything was stored. */
export function importRefusedText(result) {
  if (result?.code === "bundle_too_large") return t("import.errorTooLarge");
  return t("import.errorFailed", { reason: reasonFor(result ?? {}) }) + " " + t("import.nothingChanged");
}

/** The whole line for an import that failed while it was stored, and was undone. */
export function importFailedText(error) {
  return t("import.errorFailed", { reason: (error instanceof ImportRefusal && error.message) || t("import.storageUnavailable") });
}
