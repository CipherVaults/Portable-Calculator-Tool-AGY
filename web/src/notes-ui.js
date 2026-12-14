/* Portable Calculator Tool — Shared Note Editor Modal
 * Attachable to ANY History entry OR Saved Countdown.
 * Full bodies live strictly in the separate `notes` store (<= 6 MiB guard)
 * while History / Countdown items carry only `{ headline, hasBody }`.
 */

import { engineCall } from "./engine.js";
import { byId, clearFieldError, copyToClipboard, el, setFieldError, onBackdropDismiss, trapTabKey } from "./dom.js";
import { formatLocaleNumber, getCurrentLocale, t } from "./i18n.js";
import { platformCapabilities } from "./platform-capabilities.js";
import {
  CURRENT_SCHEMA_VERSION,
  MAX_HISTORY_PROTECTED,
  MAX_NOTE_BODY_BYTES,
  MAX_NOTE_HEADLINE_CHARS,
  NOTE_PRESETS,
  byteLengthUtf8,
} from "./storage-core.js";
import { commitNoteEdit, loadNote } from "./storage.js";

function formatBytesCompact(bytes) {
  if (bytes < 1024) return formatLocaleNumber(bytes) + " B";
  if (bytes < 1024 * 1024) return formatLocaleNumber((bytes / 1024).toFixed(1)) + " KiB";
  return formatLocaleNumber((bytes / (1024 * 1024)).toFixed(2)) + " MiB";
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

  const copyDraft = byId("copyNoteDraft");
  copyDraft.addEventListener("click", async () => {
    const text = [headlineInput.value, bodyInput.value].filter(Boolean).join("\n");
    await copyToClipboard(text, copyDraft, t("action.copy"), t("action.copied"));
    if (copyDraft.isConnected && !copyDraft.hidden) copyDraft.focus();
  });

  const fields = byId("noteEditorFields"), actions = byId("noteActions");
  const guideButton = byId("noteGuideBtn"), guide = byId("noteGuide");
  const decision = byId("noteDecision"), prompt = byId("notePrompt");
  const keep = byId("noteKeepBtn"), proceed = byId("noteProceedBtn"), progress = byId("noteProgress");
  const isWeb = platformCapabilities().hostClass !== "native_desktop";
  let context, pending, busy, lastField, activePreset;
  const isOpen = () => !modal.classList.contains("hidden");
  const dirty = () => Boolean(context && !context.readOnly &&
    (headlineInput.value !== context.headline || bodyInput.value !== context.body));

  function warnOnUnload(event) {
    if (!dirty() && !busy) return;
    event.preventDefault();
    event.returnValue = true;
  }

  function syncUnload() {
    // Native close and quit already consult noteOpen. The browser needs
    // its own protection, only while there is a draft or pending write.
    if (!isWeb) return;
    if (busy || dirty()) window.addEventListener("beforeunload", warnOnUnload);
    else window.removeEventListener("beforeunload", warnOnUnload);
  }

  function setGuide(open) {
    guide.hidden = !open;
    guideButton.setAttribute("aria-expanded", String(open));
  }

  function showError(message = "") {
    copyDraft.hidden = !message || !dirty() || !(headlineInput.value || bodyInput.value);
    errorBox.textContent = message;
    errorBox.classList.toggle("hidden", !message);
  }

  function selectPreset(id) {
    activePreset = id;
    for (const btn of presetGroup.children) {
      const selected = btn.dataset.preset === id;
      btn.classList.toggle("active", selected);
      btn.setAttribute("aria-pressed", String(selected));
    }
    updateCounters();
  }

  guideButton.addEventListener("click", () => setGuide(guide.hidden));
  for (const preset of NOTE_PRESETS) {
    const btn = el("button", {
      type: "button", className: "mode-btn", text: t(preset.labelKey),
      dataset: { preset: preset.id, i18n: preset.labelKey },
    });
    btn.addEventListener("click", () => selectPreset(preset.id));
    presetGroup.append(btn);
  }

  function updateCounters() {
    if (!context) return;
    const count = Array.from(headlineInput.value).length;
    headlineCount.textContent = formatLocaleNumber(count) + " / " + formatLocaleNumber(MAX_NOTE_HEADLINE_CHARS);
    const body = bodyInput.value;
    const bytes = byteLengthUtf8(body);
    // Whitespace is not a word boundary in Chinese or Japanese. The
    // character count also corresponds to the selected length guide.
    let characters = 0;
    for (let i = 0; i < body.length; i++, characters++) if (body.codePointAt(i) > 0xffff) i++;
    const stats = [el("span", { text: t("note.characters") + " " + formatLocaleNumber(characters) })];
    if (!["ja", "zh-Hans"].includes(getCurrentLocale())) {
      let words = 0;
      const run = /\S+/g;
      while (run.test(body)) words++;
      stats.push(el("span", { text: t("note.words") + " " + formatLocaleNumber(words) }));
    }
    bodyStats.replaceChildren(...stats);
    const preset = NOTE_PRESETS.find(p => p.id === activePreset);
    const hint = preset?.softChars ? t("note.presetGuide", { chars: formatLocaleNumber(preset.softChars) }) : "";
    byId("noteGuideDetails").replaceChildren(
      el("span", { text: hint }),
      el("bdi", { text: formatBytesCompact(bytes) + " / " + formatBytesCompact(MAX_NOTE_BODY_BYTES), attrs: { dir: "ltr" } }),
    );
    const tooLong = count > MAX_NOTE_HEADLINE_CHARS;
    const tooBig = bytes > MAX_NOTE_BODY_BYTES;
    if (tooLong) setFieldError(headlineInput, t("note.errorHeadlineLong"));
    else clearFieldError(headlineInput);
    if (tooBig) setFieldError(bodyInput, t("note.errorTooLarge"));
    else clearFieldError(bodyInput);
    saveBtn.disabled = context.readOnly || tooLong || tooBig || Boolean(busy);
    syncUnload();
  }

  function updateActions() {
    const paused = Boolean(pending || busy);
    fields.inert = paused;
    actions.hidden = paused;
    if (paused) copyDraft.hidden = true;
    closeXBtn.disabled = Boolean(busy);
    decision.hidden = !pending;
    progress.hidden = !busy;
    if (pending) {
      const remove = pending.action === "delete";
      prompt.textContent = t(remove ? "note.deletePrompt" : "note.discardPrompt");
      proceed.textContent = t(remove ? "note.delete" : "note.discard");
    }
    progress.textContent = busy ? t(busy === "delete" ? "note.deleting" : "note.saving") : "";
    syncUnload();
  }

  function resume() {
    pending = null;
    updateActions();
    (lastField || headlineInput).focus();
  }

  function ask(action, after) {
    if (!context || context.readOnly || busy || pending) return;
    pending = { action, after };
    updateActions();
    keep.focus();
  }

  function finish(after) {
    const trigger = context?.trigger;
    const fallback = context?.relatedTrigger;
    modal.classList.add("hidden");
    pending = busy = context = lastField = null;
    fields.inert = false;
    headlineInput.value = bodyInput.value = titleEl.textContent = "";
    syncUnload();
    // Saving a note can redraw History and replace its original button.
    const target = trigger?.isConnected ? trigger : fallback?.();
    target?.focus({ preventScroll: true });
    if (after) after();
  }

  function requestClose(after) {
    if (!isOpen()) return false;
    if (busy) return true;
    if (pending) resume();
    else if (dirty()) ask("discard", after);
    else finish(after);
    return true;
  }

  async function openNoteEditor({ id, targetTitle, targetValue, existingLink, targetType, onCommitted, trigger, relatedTrigger }) {
    if (context) return;
    context = { id, targetType, onCommitted, trigger: trigger || document.activeElement, relatedTrigger };
    const stored = await loadNote(id, true);
    context.original = stored;
    context.readOnly = Boolean(stored?._readOnly);
    context.attached = Boolean(stored || existingLink);
    titleEl.replaceChildren(el("bdi", { text: targetTitle || id }));
    if (targetValue) titleEl.append(" · ", el("bdi", { text: targetValue, attrs: { dir: "ltr" } }));
    headlineInput.value = stored?.headline ?? existingLink?.headline ?? "";
    bodyInput.value = stored?.body ?? "";
    // The DOM normalizes line breaks. Compare against what can be edited.
    context.headline = headlineInput.value;
    context.body = bodyInput.value;
    headlineInput.readOnly = bodyInput.readOnly = context.readOnly;
    deleteBtn.classList.toggle("hidden", !context.attached || context.readOnly);
    showError(context.readOnly ? t("note.errorReadOnly") : "");
    clearFieldError(headlineInput);
    clearFieldError(bodyInput);
    updateActions();
    setGuide(false);
    selectPreset(context.body.length > 50000 ? "100k" : context.body.length > 500 ? "long" : "short");
    modal.classList.remove("hidden");
    modal.querySelector(".modal-card").scrollTop = 0;
    headlineInput.focus({ preventScroll: true });
  }

  async function writeNote(action) {
    if (!context || context.readOnly || busy || pending) return;
    const { id, targetType, original, onCommitted } = context;
    const headline = headlineInput.value.trim();
    const body = bodyInput.value;
    if (action === "save") {
      if (saveBtn.disabled) return;
      if (!headline && !body.trim()) {
        if (context.attached) ask("delete");
        else finish();
        return;
      }
    }
    busy = action;
    showError();
    updateActions();
    progress.focus();
    let error = "";
    try {
      let noteDoc = null;
      if (action === "save") {
        // Limit by Unicode scalar values. Keep the intermediate substring
        // small even when the body approaches the per-note limit.
        const title = headline || Array.from(body.trimStart().slice(0, 120)).slice(0, 60).join("").replace(/[\r\n]+/g, " ").trim();
        noteDoc = { schemaVersion: CURRENT_SCHEMA_VERSION, id, headline: title, body, updatedAtMs: Date.now() };
        const validated = await engineCall("notes.validate", noteDoc);
        if (validated.ok !== "true") error = t("note.errorSaveFailed");
      }
      if (!error) {
        const result = await commitNoteEdit(targetType, id, original, noteDoc);
        if (result.ok) await onCommitted(result.document);
        else if (result.error === "protected_cap_reached")
          error = t("history.protectedCapReached", { max: MAX_HISTORY_PROTECTED });
        else if (result.error === "conflict") error = t("note.changed");
        else if (result.error === "read_only") error = t("note.errorReadOnly");
        else if (result.error === "unconfirmed") error = t("note.unconfirmed");
        else error = t("note.errorSaveFailed");
      }
    } catch {
      error = t("note.errorSaveFailed");
    }
    busy = null;
    if (!error) finish();
    else {
      updateActions();
      updateCounters();
      showError(error);
      (lastField || headlineInput).focus();
    }
  }

  for (const input of [headlineInput, bodyInput]) {
    input.addEventListener("focus", () => { lastField = input; });
    input.addEventListener("input", updateCounters);
  }
  keep.addEventListener("click", resume);
  proceed.addEventListener("click", () => {
    if (!pending) return;
    const { action, after } = pending;
    pending = null;
    if (action === "delete") writeNote("delete");
    else finish(after);
  });
  saveBtn.addEventListener("click", () => writeNote("save"));
  deleteBtn.addEventListener("click", () => ask("delete"));
  closeXBtn.addEventListener("click", () => requestClose());
  cancelBtn.addEventListener("click", () => requestClose());
  modal.addEventListener("keydown", ev => {
    if (ev.isComposing || ev.keyCode === 229) return;
    const mod = (ev.ctrlKey || ev.metaKey) && !ev.altKey && !ev.shiftKey;
    if (mod && ev.key.toLowerCase() === "k") return;
    // Keep calculator and workspace shortcuts out of the note editor.
    ev.stopPropagation();
    if (ev.key === "Escape") {
      ev.preventDefault();
      if (!ev.repeat) requestClose();
    } else if (mod && ev.key.toLowerCase() === "s") {
      ev.preventDefault();
      if (!ev.repeat) writeNote("save");
    } else trapTabKey(pending ? decision : modal, ev);
  });
  onBackdropDismiss(modal, () => requestClose());

  return {
    openNoteEditor, closeIfOpen: requestClose, isOpen,
    relabel() {
      if (!isOpen()) return;
      updateActions();
      updateCounters();
      if (context.readOnly) showError(t("note.errorReadOnly"));
    },
  };
}
