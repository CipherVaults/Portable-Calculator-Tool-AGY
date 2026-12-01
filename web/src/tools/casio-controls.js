import { byId, el } from "../dom.js";
import { t } from "../i18n.js";
import { buildIcon } from "../icons.js";
import { CASIO_CATALOG } from "./casio-catalog.js";

export function mountCasioControls(host, actions) {
  const deck = el("div", { className: "sci-hw-control-deck keypad-ltr" });
  const drawer = el("div", { id: "sciDrawer", className: "sci-drawer" });
  drawer.hidden = true;
  host.append(deck, drawer);

  let opened = "";
  let opener = null;

  const button = (id, caption, listener, cls = "sci-ctrl-pill") => {
    const b = el("button", { id, type: "button", className: cls, text: caption });
    b.addEventListener("click", listener);
    return b;
  };
  const localButton = (id, key, listener, cls = "mode-btn") => {
    const b = button(id, t(key), listener, cls);
    b.dataset.i18n = key;
    return b;
  };
  const close = () => {
    drawer.hidden = true;
    opened = "";
    opener?.setAttribute("aria-expanded", "false");
  };
  const selector = (id, key, options, value, change) => {
    const select = el("select", { id });
    for (const [val, caption] of options) select.append(el("option", { value: val, text: caption }));
    select.value = value;
    select.addEventListener("change", () => change(select.value));
    return el("label", { className: "sci-field" }, [
      el("span", { text: t(key), dataset: { i18n: key } }),
      select,
    ]);
  };

  function display(which, trigger) {
    if (opened === which) {
      close();
      return;
    }
    close();
    opened = which;
    opener = trigger;
    opener?.setAttribute("aria-expanded", "true");
    drawer.replaceChildren();
    drawer.hidden = false;
    if (which === "catalog") {
      for (const [name, items] of CASIO_CATALOG) {
        const supported = items.filter(actions.canInsert);
        if (!supported.length) continue;
        const section = el("details", {}, [el("summary", { text: t(name), dataset: { i18n: name } })]);
        const functions = el("div", { className: "sci-catalog-items" });
        for (const token of supported) {
          const b = button("", token, () => {
            close();
            actions.insert(token);
          }, "mode-btn");
          functions.append(b);
        }
        section.append(functions);
        drawer.append(section);
      }
    } else {
      const s = actions.settings();
      drawer.append(
        selector(
          "sciToolsAngle",
          "sci.angleUnit",
          ["deg", "rad", "grad"].map((v) => [v, v.toUpperCase()]),
          s.angleUnit,
          actions.setAngle,
        ),
      );
      drawer.append(
        selector(
          "sciToolsFormat",
          "sci.decimalMode",
          ["NORM", "FIX", "SCI", "ENG"].map((v) => [v, v]),
          s.numberFormat,
          actions.setNumber,
        ),
      );
      drawer.append(
        selector(
          "sciToolsComplex",
          "sci.complexMode",
          [
            ["real", "REAL"],
            ["rect", "a+bi"],
            ["polar", "r∠θ"],
          ],
          s.complexMode,
          actions.setComplex,
        ),
      );
      drawer.append(
        localButton("sciToolsHistory", "action.clearHistory", () => {
          close();
          byId("clearHistoryBtn").click();
          byId("confirmClearHistoryBtn").focus();
        }),
      );
      drawer.append(localButton("sciToolsMemory", "sci.clearMemory", actions.clearMemory));
    }
  }

  /* Left 3x2 Dark Graphite Control Cluster (ArtCraft 02A: ON / HOME / |← and SETUP / ↩) */
  const leftCluster = el("div", { className: "sci-deck-left" });

  const onCell = el("div", { className: "sci-ctrl-cell" }, [
    el("span", { className: "sci-ctrl-leg", text: "\u00A0" }),
    button("sciOnKey", "ON", () => actions.onClear?.()),
  ]);

  const homeBtn = el("button", {
    id: "sciHomeBtn",
    type: "button",
    className: "sci-ctrl-pill",
    attrs: { "aria-pressed": "false", "aria-label": t("sci.home"), title: t("sci.home") },
  }, [buildIcon("home", 15)]);
  homeBtn.addEventListener("click", () => actions.toggleHome?.(homeBtn));
  const homeCell = el("div", { className: "sci-ctrl-cell" }, [
    el("span", { className: "sci-ctrl-leg sci-leg-s", text: "HOME" }),
    homeBtn,
  ]);

  const tabPrevBtn = el("button", {
    id: "sciTabPrevKey",
    type: "button",
    className: "sci-ctrl-pill",
    attrs: { "aria-label": "Previous mode", title: "Previous mode" },
  }, [buildIcon("tabPrev", 14)]);
  tabPrevBtn.addEventListener("click", () => actions.stepTab?.(-1));
  const prevCell = el("div", { className: "sci-ctrl-cell" }, [
    el("span", { className: "sci-ctrl-leg", text: "\u00A0" }),
    tabPrevBtn,
  ]);

  const setupBtn = el("button", {
    id: "sciSetupKey",
    type: "button",
    className: "sci-ctrl-pill",
    attrs: { "aria-label": "Setup", title: "Setup & Tools", "aria-controls": drawer.id, "aria-expanded": "false" },
  }, [buildIcon("sliders", 14)]);
  setupBtn.addEventListener("click", () => display("tools", setupBtn));
  const setupCell = el("div", { className: "sci-ctrl-cell" }, [
    el("span", { className: "sci-ctrl-leg sci-leg-s", text: "SETUP" }),
    setupBtn,
  ]);

  const backBtn = el("button", {
    id: "sciBackKey",
    type: "button",
    className: "sci-ctrl-pill",
    attrs: { "aria-label": "Back", title: "Back / Close" },
  }, [buildIcon("returnArrow", 14)]);
  backBtn.addEventListener("click", () => {
    if (opened) close();
    else actions.onBack?.();
  });
  const backCell = el("div", { className: "sci-ctrl-cell" }, [
    el("span", { className: "sci-ctrl-leg", text: "\u00A0" }),
    backBtn,
  ]);

  leftCluster.append(onCell, homeCell, prevCell, setupCell, backCell);

  /* Center Recessed Circular Matte-Black Sculpted D-Pad (ArtCraft 02A) */
  const pad = el("div", { className: "sci-cursor-pad sci-dpad-cross", attrs: { dir: "ltr", role: "group" } });
  for (const [name, symbol, cls] of [
    ["Up", "▲", "sci-dpad-up"],
    ["Left", "◀", "sci-dpad-left"],
    ["OK", "OK", "sci-dpad-ok"],
    ["Right", "▶", "sci-dpad-right"],
    ["Down", "▼", "sci-dpad-down"],
  ]) {
    const key = button("sciCursor" + name, symbol, () => actions.cursor(name), "sci-dpad-btn " + cls);
    pad.append(key);
  }

  /* Right Cluster: →| Tab Next + Tall Vertical Page Up/Down Rocker (« / ») */
  const rightCluster = el("div", { className: "sci-deck-right" });
  const tabNextBtn = el("button", {
    id: "sciTabNextKey",
    type: "button",
    className: "sci-ctrl-pill",
    attrs: { "aria-label": "Next mode", title: "Next mode" },
  }, [buildIcon("tabNext", 14)]);
  tabNextBtn.addEventListener("click", () => actions.stepTab?.(1));
  const nextCell = el("div", { className: "sci-ctrl-cell" }, [
    el("span", { className: "sci-ctrl-leg", text: "\u00A0" }),
    tabNextBtn,
  ]);

  const rocker = el("div", { className: "sci-page-rocker", attrs: { role: "group", "aria-label": "Page scroll" } }, [
    (() => {
      const b = el("button", { type: "button", className: "sci-rocker-half", attrs: { "aria-label": "Page up" } }, [buildIcon("pageUp", 13)]);
      b.addEventListener("click", () => actions.cursor("Up"));
      return b;
    })(),
    (() => {
      const b = el("button", { type: "button", className: "sci-rocker-half", attrs: { "aria-label": "Page down" } }, [buildIcon("pageDown", 13)]);
      b.addEventListener("click", () => actions.cursor("Down"));
      return b;
    })(),
  ]);
  rightCluster.append(nextCell, rocker);

  deck.append(leftCluster, pad, rightCluster);

  /* Bind the physical CATALOG, TOOLS, and FMT hardware keys on the keypad itself! */
  const format = byId("sciFormatKey");
  const catalog = byId("sciCatalogKey");
  const tools = byId("sciToolsKey");
  format?.addEventListener("click", actions.cycleFormat);
  if (catalog) {
    catalog.setAttribute("aria-controls", drawer.id);
    catalog.setAttribute("aria-expanded", "false");
    catalog.addEventListener("click", () => display("catalog", catalog));
  }
  if (tools) {
    tools.setAttribute("aria-controls", drawer.id);
    tools.setAttribute("aria-expanded", "false");
    tools.addEventListener("click", () => display("tools", tools));
  }

  drawer.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      close();
      opener?.focus();
    }
  });

  return {
    close,
    homeBtn,
    sync(s, canFormat) {
      if (format) {
        format.disabled = !canFormat;
        const names = {
          auto: "sci.formatDecimal",
          exact: "sci.formatExact",
          mixed: "sci.formatMixed",
          decimal: "sci.formatDecimal",
          eng: "sci.formatEng",
          sci: "sci.formatSci",
        };
        format.title =
          t("sci.format") + " · " + (s.resultFormat === "auto" ? s.numberFormat : t(names[s.resultFormat]));
        format.setAttribute("aria-label", format.title);
      }
      pad.setAttribute("aria-label", t("sci.cursorPad"));
      for (const direction of ["Left", "Right", "Up", "Down"]) {
        byId("sciCursor" + direction)?.setAttribute("aria-label", t("sci.cursor" + direction));
      }
      if (opened === "tools") {
        const a = byId("sciToolsAngle");
        const f = byId("sciToolsFormat");
        const c = byId("sciToolsComplex");
        if (a) a.value = s.angleUnit;
        if (f) f.value = s.numberFormat;
        if (c) c.value = s.complexMode;
      }
    },
  };
}
