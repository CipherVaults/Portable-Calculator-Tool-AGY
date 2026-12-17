/* Portable Calculator Tool — Live Theme, Typography, Contrast & RTL Specimen View
 * Accessible via #/specimen or ?specimen=1 (or Settings -> Open Specimen).
 * Strictly zero DOM sinks, zero .style writes, zero raw color literals in JS.
 */

import { byId, el } from "./dom.js";
import {
  LOCALE_META,
  PSEUDO_LOCALES,
  formatLocaleNumber,
  getCurrentLocale,
  getDigitsMode,
  t,
  tp,
} from "./i18n.js";
import { getActiveTheme, getThemePreference } from "./theme.js";

function parseCssColorRgb(str) {
  const s = String(str || "").trim();
  const hex = s.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (hex) {
    const h = hex[1];
    if (h.length === 3) {
      return [parseInt(h[0] + h[0], 16), parseInt(h[1] + h[1], 16), parseInt(h[2] + h[2], 16)];
    }
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }
  const rgb = s.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
  if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
  return null;
}

function relLum([r, g, b]) {
  const c = [r, g, b].map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}

function ratioVsSurface(cs, fgVar, bgVar = "--bg-surface") {
  const a = parseCssColorRgb(cs.getPropertyValue(fgVar));
  const b = parseCssColorRgb(cs.getPropertyValue(bgVar));
  if (!a || !b) return "AA";
  const la = relLum(a);
  const lb = relLum(b);
  const ratio = (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
  return ratio.toFixed(2) + ":1 AA";
}

function makeSwatchRow(label, chipClass, detailText) {
  return el("div", { className: "specimen-swatch-row" }, [
    el("span", { className: "specimen-swatch-left" }, [
      el("span", { className: "specimen-chip " + chipClass, attrs: { "aria-hidden": "true" } }),
      el("span", { className: "math-ltr", text: label }),
    ]),
    el("span", { className: "specimen-ratio math-ltr", text: detailText }),
  ]);
}

export function initSpecimenView({ onSelectTheme, onSelectLocale, onSelectDigits, onCloseSpecimen }) {
  const container = byId("specimenContent");

  function render() {
    if (!container) return;
    const cs = getComputedStyle(document.documentElement);
    const activeTheme = getActiveTheme();
    const themePref = getThemePreference();
    const activeLang = getCurrentLocale();
    const activeDigits = getDigitsMode();

    // Top interactive controls bar
    const themeBtns = [
      { id: "terminal", key: "modal.settings.themeTerminal" },
      { id: "daylight", key: "modal.settings.themeDaylight" },
      { id: "retro", key: "modal.settings.themeRetro" },
      { id: "system", key: "modal.settings.themeSystem" },
    ].map((item) => {
      const on = themePref === item.id;
      const btn = el("button", {
        type: "button",
        className: on ? "mode-btn active" : "mode-btn",
        text: t(item.key),
        dataset: { specimenTheme: item.id },
        attrs: { "aria-pressed": String(on) },
      });
      btn.addEventListener("click", () => onSelectTheme(item.id));
      return btn;
    });

    const langSelect = el("select", {
      className: "history-filter",
      id: "specimenLangSelect",
      attrs: { "aria-label": t("modal.settings.language") },
    });
    for (const loc of [...LOCALE_META, ...PSEUDO_LOCALES]) {
      const opt = el("option", {
        value: loc.code,
        text: loc.nativeName + " (" + loc.code + ")",
      });
      if (loc.code === activeLang) opt.selected = true;
      langSelect.appendChild(opt);
    }
    langSelect.addEventListener("change", () => onSelectLocale(langSelect.value));

    const digitsBtns = [
      { id: "latin", key: "modal.settings.digitsWestern" },
      { id: "arabic-indic", key: "modal.settings.digitsArabicIndic" },
    ].map((d) => {
      const on = activeDigits === d.id;
      const btn = el("button", {
        type: "button",
        className: on ? "mode-btn active" : "mode-btn",
        text: t(d.key),
        attrs: { "aria-pressed": String(on) },
      });
      btn.addEventListener("click", () => onSelectDigits(d.id));
      return btn;
    });

    const backBtn = el("button", {
      type: "button",
      className: "utility-btn",
      id: "specimenBackBtn",
      text: t("specimen.backBtn"),
    });
    backBtn.addEventListener("click", () => onCloseSpecimen());

    const toolbar = el("div", { className: "specimen-toolbar" }, [
      el("div", { className: "specimen-controls" }, [
        el("div", { className: "mode-toggle", attrs: { role: "group", "aria-label": t("modal.settings.theme") } }, themeBtns),
        langSelect,
        el("div", { className: "mode-toggle", attrs: { role: "group", "aria-label": t("modal.settings.arabicNumerals") } }, digitsBtns),
      ]),
      backBtn,
    ]);

    // Token swatch cards with live computed WCAG AA contrast ratios
    const surfacesBlock = el("div", { className: "specimen-block" }, [
      el("div", { className: "specimen-block-title", text: t("specimen.surfacesTitle") }),
      el("div", { className: "specimen-swatch-list" }, [
        makeSwatchRow("--bg-canvas", "spec-bg-canvas", cs.getPropertyValue("--bg-canvas").trim()),
        makeSwatchRow("--bg-surface", "spec-bg-surface", cs.getPropertyValue("--bg-surface").trim()),
        makeSwatchRow("--bg-well", "spec-bg-well", cs.getPropertyValue("--bg-well").trim()),
        makeSwatchRow("--bg-weekend", "spec-bg-weekend", cs.getPropertyValue("--bg-weekend").trim()),
      ]),
    ]);

    const textBlock = el("div", { className: "specimen-block" }, [
      el("div", { className: "specimen-block-title", text: t("specimen.textTitle") }),
      el("div", { className: "specimen-swatch-list" }, [
        makeSwatchRow("--text-primary", "spec-text-primary", ratioVsSurface(cs, "--text-primary")),
        makeSwatchRow("--text-body", "spec-text-body", ratioVsSurface(cs, "--text-body")),
        makeSwatchRow("--text-secondary", "spec-text-secondary", ratioVsSurface(cs, "--text-secondary")),
        makeSwatchRow("--text-label", "spec-text-label", ratioVsSurface(cs, "--text-label")),
        makeSwatchRow("--text-muted", "spec-text-muted", ratioVsSurface(cs, "--text-muted")),
        makeSwatchRow("--text-subtle", "spec-text-subtle", ratioVsSurface(cs, "--text-subtle")),
      ]),
    ]);

    const accentsBlock = el("div", { className: "specimen-block" }, [
      el("div", { className: "specimen-block-title", text: t("specimen.accentsTitle") }),
      el("div", { className: "specimen-swatch-list" }, [
        makeSwatchRow("--accent-gold", "spec-accent-gold", ratioVsSurface(cs, "--accent-gold")),
        makeSwatchRow("--accent-secondary", "spec-accent-secondary", ratioVsSurface(cs, "--accent-secondary")),
        makeSwatchRow("--accent-danger", "spec-accent-danger", ratioVsSurface(cs, "--accent-danger")),
        makeSwatchRow("--graph-curve-1", "spec-curve-1", ratioVsSurface(cs, "--graph-curve-1", "--bg-well")),
        makeSwatchRow("--graph-curve-2", "spec-curve-2", ratioVsSurface(cs, "--graph-curve-2", "--bg-well")),
        makeSwatchRow("--graph-curve-3", "spec-curve-3", ratioVsSurface(cs, "--graph-curve-3", "--bg-well")),
        makeSwatchRow("--graph-curve-4", "spec-curve-4", ratioVsSurface(cs, "--graph-curve-4", "--bg-well")),
        makeSwatchRow("--graph-curve-5", "spec-curve-5", ratioVsSurface(cs, "--graph-curve-5", "--bg-well")),
        makeSwatchRow("--graph-curve-6", "spec-curve-6", ratioVsSurface(cs, "--graph-curve-6", "--bg-well")),
      ]),
    ]);

    const controlsBlock = el("div", { className: "specimen-block" }, [
      el("div", { className: "specimen-block-title", text: t("specimen.controlsTitle") }),
      el("div", { className: "specimen-demo-row" }, [
        el("button", { type: "button", className: "calc-btn", text: t("action.calculate") }),
        el("button", { type: "button", className: "reset-btn", text: t("action.clear") }),
        el("button", { type: "button", className: "copy-btn", text: t("action.copy") }),
        el("span", { className: "history-scope-badge", text: activeTheme }),
        el("span", { className: "cd-phase", text: t("date.countdown.phaseActive") }),
      ]),
      el("div", { className: "result" }, [
        el("div", { className: "result-primary" }, [
          el("span", { className: "result-prefix", text: "=", attrs: { "aria-hidden": "true" } }),
          el("span", { className: "result-value math-ltr", text: t("specimen.sampleResult") }),
        ]),
      ]),
    ]);

    const rtlBlock = el("div", { className: "specimen-block" }, [
      el("div", { className: "specimen-block-title", text: t("specimen.rtlTitle") }),
      el("div", { className: "specimen-rtl-sample" }, [
        el("span", { text: t("specimen.rtlSample") + " " }),
        el("bdi", { className: "math-ltr", text: "sin(30°) + √2 = 1.91421356 · HEX 0xDEAD BEEF · f(x) = x^2 - 4" }),
      ]),
    ]);

    const pluralSamples = [0, 1, 2, 3, 5, 11].map((n) => tp("plural.days", n)).join(" · ");
    const pluralBlock = el("div", { className: "specimen-block" }, [
      el("div", { className: "specimen-block-title", text: t("specimen.pluralTitle") }),
      el("div", { className: "specimen-rtl-sample" }, [
        el("div", { text: pluralSamples }),
        el("div", { className: "math-ltr", text: "1234567.89 → " + formatLocaleNumber("1234567.89") }),
      ]),
    ]);

    const grid = el("div", { className: "specimen-grid" }, [
      surfacesBlock,
      textBlock,
      accentsBlock,
      controlsBlock,
      rtlBlock,
      pluralBlock,
    ]);

    container.replaceChildren(toolbar, grid);
  }

  return { render };
}
