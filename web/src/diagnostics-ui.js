import { byId, copyToClipboard, downloadTextFile } from "./dom.js";
import { t, localizeDigits } from "./i18n.js";
import { installDiagnostics } from "./diagnostics.js";

export function bindDiagnostics(environment) {
  const panel = byId("diagnosticSection");
  const toggle = byId("recordDiagnostics");
  const review = byId("diagnosticReview");
  const erase = byId("diagnosticClear");
  const preview = byId("diagnosticPreview");
  const report = byId("diagnosticReport");
  const status = byId("diagnosticStatus");
  const detail = byId("diagnosticNote");
  const session = installDiagnostics(environment, () => {
    refresh();
    session.update("inspect").then(() => render());
  });
  let text = "", busy = false, revision = 0;
  function hidePreview() {
    revision++;
    report.value = text = "";
    preview.hidden = true;
    review.setAttribute("aria-expanded", "false");
    review.textContent = t("diagnostic.review");
  }
  function render(data = session.snapshot()) {
    const unavailable = data.storage === "incompatible";
    toggle.disabled = erase.disabled = busy || unavailable;
    toggle.checked = data.enabled;
    review.disabled = busy;
    const limited = data.storage !== "local" || data.nativeStatus === "unavailable" ||
      (data.nativeStatus === "on" && !data.enabled);
    detail.hidden = !limited;
    detail.textContent = limited ? t(unavailable ? "diagnostic.protected" : "diagnostic.limited") : "";
    const previous = byId("diagnosticExit");
    previous.hidden = !data.lastDesktopInterruption;
    const number = n => n == null ? "—" : localizeDigits(String(n));
    byId("diagnosticStartup").textContent = number(data.startupMs);
    byId("diagnosticMedian").textContent = number(data.engineRoundTrip.medianMs);
    byId("diagnosticPeak").textContent = number(data.engineRoundTrip.maxMs);
    byId("diagnosticEvents").textContent = number(data.incidents.length);
  }
  async function change(action) {
    if (busy) return;
    busy = true;
    hidePreview();
    const request = revision;
    status.textContent = "";
    render();
    try {
      await session.update(action);
      if (request !== revision) return;
      const data = session.snapshot();
      if (action === "inspect") {
        // Freeze the exact bytes the user has seen until they ask to refresh.
        text = JSON.stringify(data, null, 2) + "\n";
        report.value = text;
        preview.hidden = false;
        review.setAttribute("aria-expanded", "true");
        review.textContent = t("diagnostic.hide");
      } else if (action === "clear" && data.storage === "local" && data.nativeStatus !== "unavailable") {
        status.textContent = t("diagnostic.cleared");
      }
    } finally {
      busy = false;
      render();
    }
    if (action === "inspect") {
      report.focus({ preventScroll: true });
      preview.scrollIntoView({ block: "nearest" });
    } else if (action === "clear") {
      erase.focus({ preventScroll: true });
      if (status.textContent) status.scrollIntoView({ block: "nearest" });
    } else toggle.focus({ preventScroll: true });
  }
  review.addEventListener("click", () => {
    if (preview.hidden) change("inspect");
    else {
      hidePreview();
      render();
    }
  });
  toggle.addEventListener("change", () => change(toggle.checked ? "enable" : "disable"));
  erase.addEventListener("click", () => change("clear"));
  byId("diagnosticSave").addEventListener("click", () => {
    if (!text || preview.hidden) return;
    try {
      downloadTextFile("PCT-diagnostics.json", text);
    } catch {
      status.textContent = t("diagnostic.select");
    }
  });
  byId("diagnosticCopy").addEventListener("click", async () => {
    if (!text || preview.hidden) return;
    const request = revision;
    const copied = await copyToClipboard(text);
    if (preview.hidden || request !== revision) return;
    status.textContent = t(copied ? "action.copied" : "diagnostic.select");
    if (!copied) report.select();
    status.scrollIntoView({ block: "nearest" });
  });
  function refresh() {
    hidePreview();
    status.textContent = "";
    render();
  }
  const observer = new MutationObserver(() => {
    if (byId("settingsModal").classList.contains("hidden")) {
      status.textContent = "";
      hidePreview();
    } else if (preview.hidden) render();
  });
  observer.observe(byId("settingsModal"), { attributes: true, attributeFilter: ["class"] });
  session.update("inspect").then(() => render());
  return {
    ready() {
      session.ready(true);
      render();
    },
    rescue(kind) {
      session.ready(false);
      session.fail(kind);
      byId("rescuePanel").append(panel);
      refresh();
    },
    refresh,
  };
}
