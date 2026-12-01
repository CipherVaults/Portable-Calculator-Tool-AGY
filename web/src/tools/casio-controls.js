import { byId, el } from "../dom.js";
import { t } from "../i18n.js";
import { CASIO_CATALOG } from "./casio-catalog.js";

export function mountCasioControls(host, actions) {
  const keys = el("div", { className: "sci-control-row" });
  const drawer = el("div", { id: "sciDrawer", className: "sci-drawer" });
  drawer.hidden = true;
  host.append(keys, drawer);
  let opened = "",
    opener = null;
  const button = (id, caption, listener) => {
    const b = el("button", { id, type: "button", className: "mode-btn", text: caption });
    b.addEventListener("click", listener);
    return b;
  };
  const localButton = (id, key, listener) => {
    const b = button(id, t(key), listener);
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
    opener.setAttribute("aria-expanded", "true");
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
          });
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
  const format = button("sciFormatKey", "FORMAT", actions.cycleFormat);
  const catalog = localButton("sciCatalogKey", "sci.catalog", () => display("catalog", catalog));
  const tools = localButton("sciToolsKey", "sci.tools", () => display("tools", tools));
  for (const b of [catalog, tools]) {
    b.setAttribute("aria-controls", drawer.id);
    b.setAttribute("aria-expanded", "false");
  }
  const leftKeys = el("div", { className: "sci-control-left" }, [format, catalog, tools]);
  const pad = el("div", { className: "sci-cursor-pad sci-dpad-cross", attrs: { dir: "ltr", role: "group" } });
  for (const [name, symbol, cls] of [
    ["Up", "▲", "sci-dpad-up"],
    ["Left", "◀", "sci-dpad-left"],
    ["OK", "OK", "sci-dpad-ok"],
    ["Right", "▶", "sci-dpad-right"],
    ["Down", "▼", "sci-dpad-down"],
  ]) {
    const key = button("sciCursor" + name, symbol, () => actions.cursor(name));
    key.classList.add("sci-dpad-btn", cls);
    pad.append(key);
  }
  keys.append(leftKeys, pad);
  drawer.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      close();
      opener?.focus();
    }
  });
  return {
    close,
    sync(s, canFormat) {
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
      pad.setAttribute("aria-label", t("sci.cursorPad"));
      for (const direction of ["Left", "Right", "Up", "Down"])
        byId("sciCursor" + direction).setAttribute("aria-label", t("sci.cursor" + direction));
      if (opened === "tools") {
        byId("sciToolsAngle").value = s.angleUnit;
        byId("sciToolsFormat").value = s.numberFormat;
        byId("sciToolsComplex").value = s.complexMode;
      }
    },
  };
}
