/* Portable Calculator Tool — Shared Note Editor Modal
 * Attachable to ANY History entry OR Saved Countdown.
 * Full bodies live strictly in the separate `notes` store (<= 6 MiB guard)
 * while History / Countdown items carry only `{ headline, hasBody }`.
 */

import { engineCall } from "./engine.js";
import { byId, clearFieldError, el, setFieldError, trapTabKey } from "./dom.js";
import { t } from "./i18n.js";
import {
  CURRENT_SCHEMA_VERSION,
  MAX_NOTE_BODY_BYTES,
  MAX_NOTE_HEADLINE_CHARS,
  NOTE_PRESETS,
  byteLengthUtf8,
  checkNoteLimits,
} from "./storage-core.js";
import { deleteNote, loadNote, saveNote } from "./storage.js";

function formatBytesCompact(bytes) {
  if (bytes < 1024) return bytes + " B";
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KiB";
  return (bytes / (1024 * 1024)).toFixed(2) + " MiB";
}

export function initNoteModal() {
  const modal = byId("noteModal");
  const titleEl = byId("noteModalTargetTitle");
  const headlineInput = byId("noteHeadlineInput");
  const headlineCount = byId("noteHeadlineCount");
  const presetGroup = byId("notePresetGroup");
  const bodyInput = byId("noteBodyInput");
  const bodyStats = byId("noteBodyStats");
  const errorBox = byId("noteModalError");
  const saveBtn = byId("saveNoteBtn");
  const deleteBtn = byId("deleteNoteBtn");
  const closeXBtn = byId("closeNoteXBtn");
  const cancelBtn = byId("cancelNoteBtn");

  let activeContext = null;
  let activePreset = "short";
  let isReadOnly = false;
  let lastTrigger = null;

  function renderPresetButtons() {
    const btns = NOTE_PRESETS.map((p) => {
      const btn = el("button", {
        type: "button",
        className: p.id === activePreset ? "mode-btn active" : "mode-btn",
        text: t(p.labelKey),
        attrs: { "aria-pressed": String(p.id === activePreset) },
        dataset: { preset: p.id },
      });
      btn.addEventListener("click", () => {
        activePreset = p.id;
        renderPresetButtons();
        updateCounters();
      });
      return btn;
    });
    presetGroup.replaceChildren(...btns);
  }

  function updateCounters() {
    const hVal = headlineInput.value;
    const hChars = Array.from(hVal).length;
    headlineCount.textContent = hChars + " / " + MAX_NOTE_HEADLINE_CHARS;

    const bVal = bodyInput.value;
    const bBytes = byteLengthUtf8(bVal);
    const words = bVal.trim() ? bVal.trim().split(/\s+/).length : 0;
    const presetObj = NOTE_PRESETS.find((p) => p.id === activePreset);
    const presetNote =
      presetObj && presetObj.softChars
        ? " · " + t("note.presetGuide", { chars: presetObj.softChars.toLocaleString("en-US") })
        : "";
    bodyStats.textContent =
      words.toLocaleString("en-US") +
      " words · " +
      formatBytesCompact(bBytes) +
      " / 6.00 MiB" +
      presetNote;

    if (bBytes > MAX_NOTE_BODY_BYTES) {
      setFieldError(bodyInput, t("note.errorTooLarge"));
      saveBtn.disabled = true;
    } else {
      clearFieldError(bodyInput);
      saveBtn.disabled = isReadOnly;
    }

    if (hChars > MAX_NOTE_HEADLINE_CHARS) {
      setFieldError(headlineInput, t("note.errorHeadlineLong"));
      saveBtn.disabled = true;
    } else {
      clearFieldError(headlineInput);
    }
  }

  function closeModal() {
    modal.classList.add("hidden");
    activeContext = null;
    if (lastTrigger && typeof lastTrigger.focus === "function") {
      lastTrigger.focus();
    }
  }

  async function openNoteEditor({ targetType, id, targetTitle, existingLink, onSaved, onDeleted, trigger }) {
    lastTrigger = trigger || document.activeElement;
    activeContext = { targetType, id, targetTitle, existingLink, onSaved, onDeleted };
    isReadOnly = false;
    errorBox.classList.add("hidden");
    errorBox.textContent = "";
    clearFieldError(headlineInput);
    clearFieldError(bodyInput);

    titleEl.textContent = targetTitle || id;
    headlineInput.value = existingLink?.headline || "";
    bodyInput.value = "";
    headlineInput.disabled = false;
    bodyInput.disabled = false;
    saveBtn.disabled = false;
    deleteBtn.classList.toggle("hidden", !existingLink);

    const stored = await loadNote(id);
    if (stored && stored._readOnly) {
      isReadOnly = true;
      headlineInput.disabled = true;
      bodyInput.disabled = true;
      saveBtn.disabled = true;
      deleteBtn.classList.add("hidden");
      errorBox.textContent = t("note.errorReadOnly");
      errorBox.classList.remove("hidden");
    } else if (stored) {
      headlineInput.value = stored.headline || "";
      bodyInput.value = stored.body || "";
      deleteBtn.classList.remove("hidden");
      const len = bodyInput.value.length;
      if (len > 50000) activePreset = "100k";
      else if (len > 500) activePreset = "long";
      else activePreset = "short";
    } else {
      activePreset = "short";
    }

    renderPresetButtons();
    updateCounters();
    modal.classList.remove("hidden");
    headlineInput.focus();
  }

  headlineInput.addEventListener("input", updateCounters);
  bodyInput.addEventListener("input", updateCounters);

  saveBtn.addEventListener("click", async () => {
    if (!activeContext || isReadOnly) return;
    const headline = headlineInput.value.replace(/[\r\n]+/g, " ").trim();
    const body = bodyInput.value;

    if (!headline && !body.trim()) {
      // Empty note removes the attachment cleanly
      await deleteNote(activeContext.id);
      if (typeof activeContext.onDeleted === "function") {
        await activeContext.onDeleted(activeContext.id);
      }
      closeModal();
      return;
    }

    const lim = checkNoteLimits(headline, body);
    if (!lim.ok) {
      if (lim.field === "headline") setFieldError(headlineInput, lim.message);
      if (lim.field === "body") setFieldError(bodyInput, lim.message);
      errorBox.textContent = lim.message;
      errorBox.classList.remove("hidden");
      return;
    }

    const noteDoc = {
      schemaVersion: CURRENT_SCHEMA_VERSION,
      id: activeContext.id,
      headline: headline || body.trim().slice(0, 60).replace(/[\r\n]+/g, " "),
      body,
      updatedAtMs: Date.now(),
    };

    const validated = await engineCall("notes.validate", noteDoc);
    if (validated.ok !== "true") {
      const msg = validated.error?.message || t("note.errorSaveFailed");
      errorBox.textContent = msg;
      errorBox.classList.remove("hidden");
      return;
    }

    const saved = await saveNote(noteDoc);
    if (!saved.ok) {
      errorBox.textContent = saved.message || t("note.errorSaveFailed");
      errorBox.classList.remove("hidden");
      return;
    }

    const link = {
      headline: noteDoc.headline,
      hasBody: noteDoc.body.trim().length > 0,
    };
    if (typeof activeContext.onSaved === "function") {
      await activeContext.onSaved(activeContext.id, link, noteDoc);
    }
    closeModal();
  });

  deleteBtn.addEventListener("click", async () => {
    if (!activeContext || isReadOnly) return;
    const res = await deleteNote(activeContext.id);
    if (!res.ok) {
      errorBox.textContent = t("note.errorReadOnly");
      errorBox.classList.remove("hidden");
      return;
    }
    if (typeof activeContext.onDeleted === "function") {
      await activeContext.onDeleted(activeContext.id);
    }
    closeModal();
  });

  closeXBtn.addEventListener("click", closeModal);
  cancelBtn.addEventListener("click", closeModal);
  modal.addEventListener("keydown", (ev) => trapTabKey(modal.querySelector(".modal-card") || modal, ev));
  modal.addEventListener("click", (ev) => {
    if (ev.target === modal) closeModal();
  });

  return {
    openNoteEditor,
    closeIfOpen: () => {
      if (!modal.classList.contains("hidden")) {
        closeModal();
        return true;
      }
      return false;
    },
    isOpen: () => !modal.classList.contains("hidden"),
  };
}
