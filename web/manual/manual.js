/* Portable Calculator Tool — Offline Interactive User Manual Controller
 * Zero innerHTML, zero runtime .style writes, zero external fetches.
 */

(function initOfflineManual() {
  const root = document.documentElement;
  const params = new URLSearchParams(window.location.search || "");

  function applyTheme(choice) {
    const valid = choice === "daylight" || choice === "retro" ? choice : "terminal";
    root.dataset.theme = valid;
    document.querySelectorAll("[data-manual-theme]").forEach((btn) => {
      const on = btn.dataset.manualTheme === valid;
      btn.classList.toggle("active", on);
      btn.setAttribute("aria-pressed", String(on));
    });
  }

  function applyLang(choice) {
    const isAr = typeof choice === "string" && choice.toLowerCase().startsWith("ar");
    const lang = isAr ? "ar" : "en";
    root.lang = lang;
    root.dir = isAr ? "rtl" : "ltr";
    document.querySelectorAll("[data-manual-lang]").forEach((btn) => {
      const on = btn.dataset.manualLang === lang;
      btn.classList.toggle("active", on);
      btn.setAttribute("aria-pressed", String(on));
    });
    document.querySelectorAll("[data-lang-pane]").forEach((pane) => {
      pane.classList.toggle("hidden", pane.dataset.langPane !== lang);
    });
  }

  function filterChapters(rawQuery) {
    const q = String(rawQuery || "").trim().toLowerCase();
    document.querySelectorAll(".manual-chapter").forEach((ch) => {
      if (!q) {
        ch.classList.remove("hidden");
        return;
      }
      const hay = (ch.textContent || "").toLowerCase();
      ch.classList.toggle("hidden", !hay.includes(q));
    });
  }

  let initialTheme = params.get("theme");
  let initialLang = params.get("lang");
  const initialContrast = params.get("contrast");
  try {
    if (!initialTheme) initialTheme = window.localStorage.getItem("pcalc:v1:theme");
    if (!initialLang) initialLang = window.localStorage.getItem("pcalc:v1:lang");
  } catch {
    // ignore storage errors
  }
  if (initialContrast === "more") {
    root.dataset.contrast = "more";
  }

  applyTheme(initialTheme || "terminal");
  applyLang(initialLang || "en");

  document.querySelectorAll("[data-manual-theme]").forEach((btn) => {
    btn.addEventListener("click", () => applyTheme(btn.dataset.manualTheme));
  });
  document.querySelectorAll("[data-manual-lang]").forEach((btn) => {
    btn.addEventListener("click", () => applyLang(btn.dataset.manualLang));
  });

  const searchInput = document.getElementById("manualSearchInput");
  searchInput?.addEventListener("input", () => filterChapters(searchInput.value));

  const printBtn = document.getElementById("manualPrintBtn");
  printBtn?.addEventListener("click", () => window.print());
})();
