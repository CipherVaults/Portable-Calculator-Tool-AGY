import { el } from "../dom.js";
import { t, normalizeAsciiDigits, localizeDigits } from "../i18n.js";
import { engineCall } from "../engine.js";
import { readGraphPalette } from "./graphing.js";

const probabilityModes = ["coin", "dice", "spinner", "marble", "card", "integer"];
export function createProbSimApp({ changeTab, storeList }) {
  let state = {
    kind: "coin",
    seed: "1",
    trials: "100",
    draws: "1",
    sides: "2",
    weights: "",
    replacement: "yes",
    decks: "1",
    min: "1",
    max: "40",
    list: "1",
    interval: "20",
  };
  let result = null,
    host = null,
    companion = null,
    tab = "parameters",
    message = "",
    generation = 0,
    completedKind = "coin",
    completedSides = 2,
    visibleTrials = 0,
    support = [0, 1];
  function caption(key) {
    return t("bundle." + key);
  }
  function face(n) {
    if (completedKind === "card") {
      const ranks =
        completedSides === 32
          ? ["7", "8", "9", "10", "J", "Q", "K", "A"]
          : ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"];
      return ranks[(n - 1) % ranks.length] + ["♣", "♦", "♥", "♠"][Math.floor((n - 1) / ranks.length)];
    }
    if (completedKind === "marble") return String.fromCharCode(64 + n);
    return localizeDigits(String(n));
  }
  function control(parent, key, label, options) {
    const input = el(options ? "select" : "input", { attrs: { "data-prob-field": key } });
    if (options) for (const [v, text] of options) input.append(el("option", { value: v, text }));
    else {
      input.type = "text";
      input.maxLength = 4096;
      input.dir = "ltr";
    }
    input.value = state[key];
    input.addEventListener(options ? "change" : "input", () => {
      generation++;
      message = "";
      state[key] = input.value;
      if (key === "kind") {
        Object.assign(state, {
          sides: { coin: "2", dice: "6", spinner: "4", marble: "3", card: "52", integer: "40" }[state.kind],
          draws: "1",
          weights: "",
        });
        draw();
      }
    });
    parent.append(el("label", { className: "lcd-field" }, [el("span", { text: label }), input]));
  }
  function parameters() {
    const form = el("form", { className: "lcd-form" });
    control(
      form,
      "kind",
      t("sci.operation"),
      probabilityModes.map((k) => [k, caption(k)]),
    );
    control(form, "trials", caption("trials"));
    control(form, "seed", caption("seed"));
    control(
      form,
      "interval",
      "Δ " + caption("trials"),
      [1, 20, 50, 999].map((n) => [String(n), String(n)]),
    );
    if (["coin", "dice", "integer"].includes(state.kind)) control(form, "draws", caption("draws"));
    if (["dice", "spinner", "marble", "card"].includes(state.kind))
      control(form, "sides", caption("outcomes"));
    if (state.kind === "card") control(form, "decks", caption("decks"));
    if (state.kind === "integer") {
      control(form, "min", "min");
      control(form, "max", "max");
    }
    if (["marble", "integer", "card"].includes(state.kind))
      control(form, "replacement", caption("replacement"), [
        ["yes", "✓"],
        ["no", "×"],
      ]);
    if (state.kind !== "card" && state.kind !== "integer") control(form, "weights", caption("weights"));
    form.append(el("button", { type: "submit", text: t("action.calculate") }));
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      calculate();
    });
    return form;
  }
  function results(wide = false) {
    const panel = el("div", { className: "lcd-output prob-results" });
    if (!result) {
      panel.append(el("span", { text: "—" }));
      return panel;
    }
    const interim = visibleTrials < result.trials.length;
    let frequencies = result.frequencies;
    if (interim) {
      frequencies = {};
      for (const trial of result.trials.slice(0, visibleTrials)) {
        const outcomes = completedKind === "integer" ? trial : [trial.reduce((acc, v) => acc + v, 0)];
        for (const n of outcomes) frequencies[n] = (frequencies[n] || 0) + 1;
      }
    }
    const entries = Object.entries(frequencies).sort(([a], [b]) => Number(a) - Number(b));
    const bins = Array.from({ length: support[1] - support[0] + 1 }, (_, i) => [
      support[0] + i,
      frequencies[support[0] + i] || 0,
    ]);
    const palette = readGraphPalette(),
      canvas = el("canvas", {
        className: "prob-chart",
        attrs: { role: "img", "aria-label": caption(completedKind) },
      });
    canvas.width = 640;
    canvas.height = 196;
    const ctx = canvas.getContext("2d");
    if (ctx) {
      ctx.fillStyle = palette.bg;
      ctx.fillRect(0, 0, 640, 196);
      const peak = Math.max(1, ...bins.map(([, v]) => v)),
        slot = 600 / bins.length;
      ctx.font = "16px " + palette.fontMono;
      ctx.textAlign = "center";
      bins.forEach(([label, count], i) => {
        const x = 20 + i * slot,
          h = (count / peak) * 139;
        ctx.fillStyle = count === peak ? palette.curves[1] : palette.curves[0];
        ctx.fillRect(x + slot * 0.12, 159 - h, slot * 0.76, h);
        if (bins.length <= 20 || i % Math.ceil(bins.length / 12) === 0) {
          ctx.fillStyle = palette.textPrimary;
          ctx.fillText(face(Number(label)), x + slot / 2, 183, slot);
          if (count > 0 && bins.length <= 20)
            ctx.fillText(localizeDigits(String(count)), x + slot / 2, 154 - h, slot);
        }
      });
    }
    panel.append(
      el("div", { className: "prob-heading" }, [
        el("strong", { text: caption(completedKind) }),
        el("output", {
          attrs: { "data-prob-progress": String(visibleTrials) },
          text:
            caption("trials") + " · " + localizeDigits(String(visibleTrials) + " / " + result.trials.length),
        }),
      ]),
      canvas,
    );
    const table = el("table", { className: "lcd-data" });
    for (const [value, n] of entries)
      table.append(
        el("tr", {}, [
          el("th", { text: face(Number(value)) }),
          el("td", { text: localizeDigits(String(n)) }),
        ]),
      );
    const list = el("div");
    control(
      list,
      "list",
      caption("list"),
      Array.from({ length: 26 }, (_, i) => [String(i + 1), String(i + 1)]),
    );
    const save = el("button", { type: "button", text: caption("exportList") });
    save.disabled = interim;
    save.addEventListener("click", async () => {
      try {
        const written = await storeList(Number(state.list), result.outcomes.slice());
        if (written === false) throw Error(t("sci.invalid"));
        message = "✓ " + caption("list") + " " + state.list;
        draw();
      } catch (e) {
        message = e.message;
        draw();
      }
    });
    const details = el("details", { className: "prob-frequencies" }, [
      el("summary", { text: t("sci.table") }),
      table,
    ]);
    details.open = wide;
    panel.append(el("div", { className: "prob-export" }, [list, save]), details);
    return panel;
  }
  function draw() {
    if (host?.isConnected) {
      host.replaceChildren(tab === "result" ? results() : parameters());
      if (message) host.append(el("output", { text: message }));
    }
    if (companion?.isConnected) {
      companion.replaceChildren(el("h2", { text: t("prob.app") }), results(true));
      if (message) companion.append(el("output", { text: message }));
    }
  }
  function number(key) {
    const s = normalizeAsciiDigits(state[key]).trim(),
      n = Number(s);
    if (!s || !Number.isSafeInteger(n)) throw Error(t("error.invalidNumber"));
    return n;
  }
  async function calculate(save = true, show = save) {
    const token = ++generation;
    try {
      const kind = state.kind,
        req = {
          kind,
          trials: number("trials"),
          seed: number("seed"),
          draws: number("draws"),
          replacement: state.replacement === "yes",
        };
      if (["card", "marble", "dice", "spinner"].includes(kind)) req.sides = number("sides");
      if (kind === "card") req.decks = number("decks");
      if (kind === "integer") {
        req.min = number("min");
        req.max = number("max");
      }
      if (!["card", "integer"].includes(kind) && state.weights.trim())
        req.weights = normalizeAsciiDigits(state.weights)
          .trim()
          .split(/[\s,;،]+/)
          .map(Number);
      const r = await engineCall("calc.probSim", req);
      if (token !== generation) return;
      if (r.ok !== "true") throw Error(r.error?.message || t("sci.invalid"));
      if (host?.closest("#card-scientific")?.dataset.lcdApp !== "probsim") return;
      result = r.result;
      completedKind = kind;
      completedSides = req.sides;
      support =
        kind === "integer"
          ? [req.min, req.max]
          : kind === "coin"
            ? [0, req.draws]
            : kind === "dice"
              ? [req.draws, req.draws * req.sides]
              : [1, req.sides];
      message = "";
      const stride = Math.max(1, Math.min(999, Number(state.interval) || 20));
      visibleTrials = show ? Math.min(stride, result.trials.length) : result.trials.length;
      function advance() {
        if (token !== generation || host?.closest("#card-scientific")?.dataset.lcdApp !== "probsim") {
          visibleTrials = result.trials.length;
          return;
        }
        visibleTrials = Math.min(result.trials.length, visibleTrials + stride);
        draw();
        if (visibleTrials < result.trials.length) requestAnimationFrame(advance);
      }
      if (visibleTrials < result.trials.length) requestAnimationFrame(advance);
      if (show) {
        tab = "result";
        changeTab(tab);
      }
    } catch (e) {
      if (token === generation) message = e.message;
    }
    draw();
  }
  return {
    render(node, next) {
      host = node;
      tab = next;
      draw();
    },
    renderCompanion(node) {
      companion = node;
      draw();
    },
    calculate,
    capture: () => ({ fields: { ...state } }),
    restore(data) {
      for (const k of Object.keys(state))
        if (typeof data?.fields?.[k] === "string") state[k] = data.fields[k];
      if (!probabilityModes.includes(state.kind)) state.kind = "coin";
      return calculate(false);
    },
  };
}
