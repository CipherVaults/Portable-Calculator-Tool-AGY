/* Portable Calculator Tool — 8 WCAG AA-Safe Named Marks / Glyphs
 * Distinct symbol + accessible CSS token color (each verified >= 4.5:1 against all dark surfaces).
 */

import { t } from "./i18n.js";

export const NAMED_MARKS = Object.freeze([
  { id: "star", glyph: "★", labelKey: "mark.star", className: "mark-star" },
  { id: "milestone", glyph: "◆", labelKey: "mark.milestone", className: "mark-milestone" },
  { id: "deadline", glyph: "▲", labelKey: "mark.deadline", className: "mark-deadline" },
  { id: "event", glyph: "●", labelKey: "mark.event", className: "mark-event" },
  { id: "work", glyph: "■", labelKey: "mark.work", className: "mark-work" },
  { id: "personal", glyph: "✦", labelKey: "mark.personal", className: "mark-personal" },
  { id: "urgent", glyph: "⚑", labelKey: "mark.urgent", className: "mark-urgent" },
  { id: "general", glyph: "○", labelKey: "mark.general", className: "mark-general" },
]);

const MARKS_BY_ID = new Map(NAMED_MARKS.map((m) => [m.id, m]));

export function getMarkMeta(markId) {
  if (!markId) return null;
  return MARKS_BY_ID.get(markId) || null;
}

export function formatMarkOptionLabel(markMeta) {
  if (!markMeta) return t("mark.none");
  return markMeta.glyph + " " + t(markMeta.labelKey);
}
