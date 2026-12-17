// This choice belongs to the Windows profile. Keep it out of calculator
// documents, exported settings, portable imports and the browser app.
import { byId } from "./dom.js";
import { t } from "./i18n.js";

const TRAY_CHOICE = "pcalc:v1:windows:keep-ready";

export async function connectDesktop({ flush, noteOpen }) {
  const { invoke, Channel } = window.__TAURI__.core;
  if (typeof Channel !== "function") return;
  const channel = new Channel();
  const dialog = byId("desktopClose");
  const cancel = byId("desktopCancel");
  const keep = byId("desktopKeep");
  const quit = byId("desktopQuit");
  const toggle = byId("desktopResident");
  const error = byId("desktopError");
  const title = byId("desktopTitle");
  const detail = byId("desktopInfo");
  const remember = byId("desktopRemember");
  let value = null;
  let busy = false;
  let quitting = false;
  let stage = "idle";
  let generation = 0;
  let quietTimer;
  try {
    const saved = localStorage.getItem(TRAY_CHOICE);
    if (saved === "yes" || saved === "no") value = saved === "yes";
  } catch { /* Explain the choice again when storage is unavailable. */ }

  const reply = reply => invoke("desktop_reply", { reply });
  const display = selected => {
    value = selected;
    toggle.checked = selected !== false;
  };
  function dismiss() {
    generation++;
    clearTimeout(quietTimer);
    delete dialog.dataset.quiet;
    if (dialog.open) dialog.close();
    busy = quitting = false;
    stage = "idle";
  }
  function translatePrompt() {
    const ask = stage === "ask";
    const waiting = stage === "waiting";
    title.textContent = t(ask ? "desktop.ask" : waiting ? "desktop.quit" : "desktop.review");
    detail.textContent = t(ask ? "desktop.prompt" : waiting ? "desktop.wait" : "desktop.unsaved");
    quit.textContent = t(ask ? "desktop.quit" : "desktop.discard");
  }
  function show(next) {
    stage = next;
    const ask = next === "ask";
    const waiting = next === "waiting";
    translatePrompt();
    keep.hidden = remember.hidden = !ask;
    quit.hidden = waiting;
    dialog.setAttribute("aria-describedby", ask ? "desktopInfo desktopRemember" : "desktopInfo");
    byId("desktopChoiceError").hidden = true;
    clearTimeout(quietTimer);
    delete dialog.dataset.quiet;
    if (waiting && !dialog.open) {
      // A modal prevents edits between a save and the last peer's reply.
      dialog.dataset.quiet = "";
      quietTimer = setTimeout(() => { delete dialog.dataset.quiet; }, 350);
    }
    if (!dialog.open) dialog.showModal();
    (ask ? keep : cancel).focus({ preventScroll: true });
    if (next === "review") reply("review").catch(() => {});
  }
  async function saveChoice(next) {
    error.hidden = true;
    await invoke("desktop_preference", { keep: next });
    display(next);
    try { localStorage.setItem(TRAY_CHOICE, next ? "yes" : "no"); }
    catch { error.hidden = false; }
  }
  async function finish(discard = false) {
    if (busy) return;
    const token = generation;
    busy = true;
    if (quitting) show("waiting");
    try {
      const safe = discard || (await flush() && !noteOpen());
      if (token !== generation) return;
      if (!safe) {
        show("review");
        return;
      }
      await reply("ready");
    } catch {
      if (token === generation) show("review");
    } finally {
      if (token === generation) busy = false;
    }
  }
  async function choose(next) {
    if (busy || stage !== "ask") return;
    const token = generation;
    busy = true;
    try {
      await saveChoice(next);
      if (token !== generation) return;
      if (!next) await reply("quit");
      else {
        busy = false;
        await finish();
      }
    } catch {
      if (token === generation) byId("desktopChoiceError").hidden = false;
    } finally {
      if (token === generation) busy = false;
    }
  }
  const back = () => {
    if (busy && !quitting) return;
    dismiss();
    reply("cancel").catch(() => {});
  };
  // A native modal dialog provides focus isolation, including over Settings
  // or a note editor. Do not let Enter or Escape reach the calculator below.
  dialog.addEventListener("keydown", event => event.stopPropagation());
  dialog.addEventListener("cancel", event => { event.preventDefault(); back(); });
  cancel.addEventListener("click", back);
  keep.addEventListener("click", () => choose(true));
  quit.addEventListener("click", () => stage === "review" ? finish(true) : choose(false));
  channel.onmessage = signal => {
    if (signal === "keep" || signal === "stop") display(signal === "keep");
    else if (signal === "resume") dismiss();
    else if (signal === "quit" && !quitting) {
      generation++;
      quitting = true;
      busy = false;
      finish();
    } else if (!busy && stage === "idle") {
      if (signal === "ask") show("ask");
      else if (signal === "flush") finish();
    }
  };
  const lang = () => document.documentElement.lang;
  const pref = await invoke("desktop_attach", { events: channel, keep: value, lang: lang() }).catch(() => null);
  if (!pref) return;
  display(pref.keep);
  toggle.addEventListener("change", async () => {
    const next = toggle.checked;
    toggle.disabled = true;
    try { await saveChoice(next); }
    catch {
      display(value);
      error.hidden = false;
    } finally { toggle.disabled = false; }
  });
  byId("desktopQuitNow").addEventListener("click", () => {
    reply("quit").catch(() => { error.hidden = false; });
  });
  const language = new MutationObserver(() => {
    if (dialog.open) translatePrompt();
    invoke("desktop_preference", { lang: lang() }).catch(() => {});
  });
  language.observe(document.documentElement, { attributes: true, attributeFilter: ["lang"] });
  byId("desktopSettings").hidden = false;
  byId("desktopSettingsNav").hidden = false;
  const option = document.createElement("option");
  option.value = "advanced";
  option.dataset.i18n = "desktop.advanced";
  option.textContent = t("desktop.advanced");
  byId("settingsSectionSelect").append(option);
}
