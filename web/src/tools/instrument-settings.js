import { byId, el } from "../dom.js";
import { t, localizeDigits } from "../i18n.js";
import { QUARTILE_METHODS } from "./quartile-method.js";

// The LCD and the large workbench are two views of the same menu. Each
// position is an instrument shortcut, including the context-sensitive ones.
export function instrumentSettingItems(s, apply) {
  const numeric = n => localizeDigits(String(n)) + "%";
  const fonts = { classic: t("lcd.classic"), book: t("lcd.book"), mono: t("lcd.mono") };
  const levels = { 100: t("lcd.bright"), 92: t("lcd.gentle"), 84: t("lcd.dim") };
  const entry = (key, label, value, stay = false) => ({
    key, label, stay, run: () => apply(key, value),
  });
  const toggle = (key, label, checked) => ({
    ...entry(key, label, !checked, true),
    pressed: checked, detail: t(checked ? "lcd.on" : "lab.off"),
  });
  const pick = (key, label, names, value, stay = false) => ({
    key, label, detail: names.find(([k]) => k === value)?.[1],
    items: names.map(([id, text, detail]) => ({
      ...entry(key, text, id, stay), detail, pressed: id === value,
    })),
  });
  const items = [
    // Zero is available in every app. Keep the numbered settings in place.
    pick("start", t("lcd.startScreen"), [
      ["calculate", t("lcd.calculate")], ["home", t("sci.home")], ["resume", t("lcd.resume")],
    ], s.start, true),
    entry("enlarge", t(s.enlarged ? "sci.regularKeys" : "sci.largeKeys"), !s.enlarged),
    pick("angle", t("sci.angleUnit"), [
      ["deg", "DEG", t("units.name.deg")], ["rad", "RAD", t("units.name.rad")], ["grad", "GRAD", t("units.name.grad")],
    ], s.angle),
    {
      key: "number", label: t("sci.decimalMode"), detail: s.policy,
      items: ["NORM", "FIX", "SCI", "ENG"].map(mode => {
        const pressed = s.number === mode;
        if (mode === "ENG") return { ...entry("number", mode, [mode]), pressed };
        return {
          key: mode, label: mode, pressed,
          items: Array.from({ length: mode === "NORM" ? 2 : 10 }, (_, i) => {
            const digits = mode === "FIX" ? i : i + 1;
            const text = mode + " " + digits;
            return { ...entry("number", text, [mode, digits]), pressed: s.policy === text };
          }),
        };
      }),
    },
    pick("complex", t("sci.complexMode"), [["real", "Real"], ["rect", "a+bi"], ["polar", "r∠θ"]], s.complex),
    toggle("numbers", t("lcd.optionNumbers"), s.numbers),
    pick("exponent", "×10ˣ", [["power", "×10^(□)"], ["mantissa", "a ᴇ n"], ["engineering", "(a × 10ⁿ)"]], s.exponent),
    pick("format", "FORMAT", [["toggle", t("sci.exactToggle")], ["menu", t("sci.format")]], s.format),
  ];
  // Append to the four number modes so existing shortcuts stay in place.
  if (s.calculate) items.find(item => item.key === "number").items.push(
    pick("fractionResult", t("sci.fractionResult"), [
      ["improper", t("lcd.improper")], ["mixed", t("sci.formatMixed")],
    ], s.fractionResult),
    toggle("rootPi", t("sci.rootPi"), s.rootPi),
    toggle("engineeringSymbols", t("sci.engineeringSymbols"), s.engineeringSymbols),
  );
  if (s.graph) items.push(toggle("window", t("lcd.checkGraphRange"), s.confirm));
  items.push({
    key: "display", label: t("lcd.display"),
    detail: [fonts[s.font], numeric(s.size), levels[s.light]].join(" · "),
    items: [
      pick("font", t("lcd.typeface"), Object.entries(fonts), s.font, true),
      pick("size", t("lcd.typeSize"), [100, 115, 130].map(n => [n, numeric(n)]), s.size, true),
      pick("light", t("lcd.brightness"), [100, 92, 84].map(n => [n, levels[n]]), s.light, true),
      entry("resetDisplay", t("lcd.resetDisplay"), null, true),
    ],
  });
  if (s.plot) items.push({
    key: "plot", label: t("lcd.plot"),
    items: [
      pick("grid", t("g3.grid"), [
        ["lines", t("lcd.gridLines")], ["dots", t("lcd.gridDots")], ["off", t("lab.off")],
      ], s.plot.grid, true),
      pick("axes", t("g3.axis"), [
        ["scale", t("lcd.scaled")], ["axes", t("lcd.plainAxes")], ["off", t("lab.off")],
      ], s.plot.axes, true),
      toggle("labels", t("g3.labels"), s.plot.labels),
      toggle("equations", t("lcd.equations"), s.plot.equations),
      toggle("coordinates", t("lcd.coordinates"), s.plot.coordinates),
      entry("resetPlot", t("lcd.resetPlot"), null, true),
    ],
  });
  if (s.graph) items.push(toggle("tableWithGraph", t("lcd.tableWithGraph"), s.tableWithGraph));
  // Keep the existing repeat-key shortcut when an app adds its own settings.
  items.push(toggle("holdDelete", t("lcd.holdDelete"), s.holdDelete));
  // Statistics only, and after everything else, so no other setting changes its shortcut.
  if (s.quartiles) items.push(pick("quartiles", t("lab.quartiles"),
    QUARTILE_METHODS.map(([id, name, hint]) => [id, name, t(hint)]), s.quartiles));
  return items;
}

export function applyInstrumentDisplay(node, { font, size, light }) {
  node.dataset.lcdFont = font;
  node.dataset.lcdSize = String(size);
  node.dataset.lcdLight = String(light);
}

// The large menu temporarily covers the reference without replacing its
// content, detaching a graph form or adding entries to panel navigation.
export function createSettingPanel({ select, move, back, done }) {
  const host = byId("sciWbSettings");
  const pane = byId("sciRightWorkbench");
  const button = byId("companionSettingsBtn");
  const toolbar = pane.querySelector(".sci-wb-topbar");
  let frame = null, savedTop = 0, focusNext = false;
  let stopPreview;
  let returnTo = button;
  const active = () => !host.hidden;
  const current = () => host.querySelector('[aria-current="true"]');
  const wantsFocus = () => focusNext || host.contains(document.activeElement);
  const reveal = focus => {
    const selected = current();
    if (!selected) return;
    if (focus) selected.focus({ preventScroll: true });
    const r = selected.getBoundingClientRect(), p = pane.getBoundingClientRect();
    if (r.top < p.top) pane.scrollTop += r.top - p.top - 5;
    else if (r.bottom > p.bottom) pane.scrollTop += r.bottom - p.bottom + 5;
  };
  const open = visible => {
    if (active() === visible) return;
    const restore = wantsFocus();
    if (visible) savedTop = pane.scrollTop;
    pane.toggleAttribute("data-settings", visible);
    button.setAttribute("aria-expanded", String(visible));
    const label = visible ? "action.done" : "platform.instrumentSettings";
    button.title = t(label);
    button.setAttribute("aria-label", t(label));
    button.querySelector("span").textContent = t(visible ? "action.done" : "sci.barSettings");
    toolbar.hidden = visible;
    byId("sciWbStage").hidden = visible;
    host.hidden = !visible;
    pane.scrollTop = visible ? 0 : savedTop;
    if (!visible) {
      host.replaceChildren();
      frame = null;
      focusNext = false;
      if (restore) (returnTo.isConnected ? returnTo : button).focus({ preventScroll: true });
      returnTo = button;
    }
  };
  function render(next, options, display, plotPreview) {
    if (frame !== next) {
      stopPreview?.();
      stopPreview = null;
    }
    open(!!next);
    if (!next) return;
    const focus = wantsFocus();
    focusNext = false;
    const changed = frame !== next;
    if (changed) {
      // Replacing checkmarks should leave the chosen row under the finger.
      const top = frame && frame.label === next.label && frame.kind === next.kind ? pane.scrollTop : 0;
      frame = next;
      const heading = el("h2", {
        id: "sciWbSettingsTitle",
        text: frame.origin === "settings" ? t("platform.instrumentSettings") : frame.label,
      });
      const choices = el("div", { className: "instrument-choices" });
      host.replaceChildren(heading);
      if (frame.origin !== "settings" && frame.items[0]?.key === "start") {
        host.append(el("p", { className: "companion-note", text: t("lcd.startHint") }));
        if (options.startError) host.append(el("p", {
          className: "companion-note", text: t("modal.settings.saveError"), attrs: { role: "alert" },
        }));
      }
      if (display) {
        const sample = el("div", {
          className: "instrument-sample", attrs: { dir: "ltr", "aria-hidden": "true" },
        }, [el("span", { text: localizeDigits("1 ÷ 8") }), el("strong", { text: localizeDigits("0.125") })]);
        applyInstrumentDisplay(sample, options);
        host.append(el("div", { className: "sci-hw-scope" }, [sample]));
      }
      if (plotPreview) {
        const sample = el("canvas", {
          className: "instrument-plot-preview", attrs: { dir: "ltr", "aria-hidden": "true" },
        });
        host.append(sample);
        stopPreview = plotPreview(sample);
      }
      host.append(choices);
      frame.items.forEach((item, i) => {
        const row = el("button", {
          type: "button", className: "instrument-choice", dataset: { setting: item.key },
        });
        if (typeof item.pressed === "boolean") row.setAttribute("aria-pressed", String(item.pressed));
        if (options.numbers) row.append(el("kbd", { text: frame.shortcuts[i], attrs: { dir: "ltr" } }));
        const text = el("span", { className: "instrument-text" });
        text.append(el("bdi", { text: item.label, attrs: { dir: item.key === "exponent" ? "ltr" : "auto" } }));
        if (item.detail) text.append(el("bdi", { text: item.detail, className: "instrument-detail" }));
        row.append(text);
        const marker = item.items ? "›" : item.pressed ? "✓" : "";
        row.append(el("span", { className: "instrument-marker", text: marker, attrs: { "aria-hidden": "true" } }));
        row.addEventListener("click", () => {
          focusNext = true;
          select(i);
        });
        choices.append(row);
      });
      pane.scrollTop = top;
    }
    for (const [i, node] of host.querySelectorAll("button").entries()) {
      node.setAttribute("aria-current", String(i === next.index));
    }
    if (focus || pane.getAttribute("aria-modal") !== "true") reveal(focus);
  }
  host.addEventListener("keydown", event => {
    if (event.defaultPrevented || event.isComposing || event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return;
    const i = [...host.querySelectorAll("button")].indexOf(event.target);
    if (i < 0 || !frame) return;
    const key = event.key, rtl = document.documentElement.dir === "rtl";
    const delta = { ArrowUp: -1, ArrowDown: 1, Home: -i, End: frame.items.length - i - 1 }[key];
    const shortcut = frame.shortcuts.indexOf(key.toUpperCase());
    if (delta !== undefined) move(Math.max(0, Math.min(frame.items.length - 1, i + delta)));
    else if (key === (rtl ? "ArrowRight" : "ArrowLeft") || key === "Escape") back();
    else if (key === (rtl ? "ArrowLeft" : "ArrowRight")) select(i);
    else if (shortcut >= 0 && shortcut < frame.items.length) {
      if (!event.repeat) select(shortcut);
    } else return;
    event.preventDefault();
    event.stopPropagation();
  });
  function openFrom(source) {
    if (button.disabled || active()) return;
    returnTo = source;
    focusNext = true;
    select(null);
  }
  button.addEventListener("click", () => {
    if (active()) done();
    else openFrom(button);
  });
  return { active, wantsFocus, render, openFrom };
}
