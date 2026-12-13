import { el } from "../dom.js";
import { t, getCurrentLocale, normalizeAsciiDigits, localizeDigits } from "../i18n.js";
import { parseLocalizedFiniteNumber } from "../locale-number.js";
import { engineCall } from "../engine.js";
import { readGraphPalette } from "./graphing.js";

const probabilityModes = ["coin", "dice", "spinner", "marble", "card", "integer"];
export function createProbSimApp({ changeTab, listBook }) {
  let state = {
    kind: "coin",
    seed: "1",
    trials: "100",
    draws: "1",
    sides: "2",
    weights: "",
    bias: "weights",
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
    experiment = "",
    visibleTrials = 0,
    support = [0, 1];
  function caption(key) {
    // Preserve the existing experiment ID in saved sessions and engine requests.
    if (key === "coin") return localizeDigits(t("bundle.binaryTrial"));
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
      if (key !== "list") generation++;
      message = "";
      state[key] = input.value;
      if (key === "list" || key === "bias") { draw(); return; }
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
    if (!["card","integer"].includes(state.kind)) {
      control(form, "bias", caption("weights"), [["weights", caption("weights")], ["probabilities", caption("bias")]]);
      control(form, "weights", caption(state.bias === "probabilities" ? "bias" : "weights"));
    }
    form.append(el("button", { type: "submit", text: caption("restartSeed"), dataset: { probAction: "restart" } }));
    const more = el("button", { type: "button", text: caption("continueTrials"), dataset: { probAction: "continue" } });
    more.disabled = !result;
    more.addEventListener("click", () => calculate(true, true, true));
    form.append(more);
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
    // Multiple binary draws are summed. Use the completed range even while
    // the user edits the settings for the next trial in the other pane.
    const title = completedKind === "coin" && support[1] > 1
      ? t("lab.total") + " · " + localizeDigits("0–" + support[1])
      : caption(completedKind);
    const palette = readGraphPalette(),
      canvas = el("canvas", {
        className: "prob-chart",
        attrs: { role: "img", "aria-label": title },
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
        el("strong", { text: title }),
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
    const available = Object.entries(result.columns || {});
    const columns = available.length ? available : [["outcome", result.outcomes]];
    const first = Number(state.list);
    const columnLabel = k => ({ rank: "r", suit: "♠", cumulativeHeads: "Σ x", outcome: "x", sum: "Σ", card: caption("card") })[k] ||
      (k.startsWith("draw") ? "x" + localizeDigits(k.slice(4)) : k);
    list.append(el("output", { text: columns.map(([k], i) =>
      columnLabel(k) + " → " + caption("list") + " " + localizeDigits(String(first + i))).join(" · ") }));
    save.disabled = interim || first + columns.length > 27 || columns.some(([,v]) => v.length > 999);
    save.addEventListener("click", async () => {
      try {
        listBook.beginWorksheet().apply(Object.fromEntries(columns.map(([, v], i) => [first + i, v])));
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
  async function calculate(save = true, show = save, continuation = false) {
    const token = ++generation;
    try {
      const kind = state.kind,
        req = {
          kind,
          trials: number("trials"),
          seed: number("seed"),
          draws: number("draws"),
          replacement: !["card","marble","integer"].includes(kind) || state.replacement === "yes",
        };
      if (["card", "marble", "dice", "spinner"].includes(kind)) req.sides = number("sides");
      if (kind === "card") req.decks = number("decks");
      if (kind === "integer") {
        req.min = number("min");
        req.max = number("max");
      }
      if (!["card", "integer"].includes(kind) && state.weights.trim())
        req[state.bias === "probabilities" ? "probabilities" : "weights"] = normalizeAsciiDigits(state.weights)
          .trim()
          .split(state.bias === "probabilities" && /[;،\s]/.test(state.weights.trim()) ? /[;،\s]+/ : /[\s,;،]+/)
          .map((token) => {
            if (state.bias !== "probabilities") return Number(token);
            const number = parseLocalizedFiniteNumber(token,getCurrentLocale());
            if (!number.ok || number.empty || number.number < 0 || number.number > 1 ||
                Math.abs(number.number*10000-Math.round(number.number*10000)) > 1e-8)
              throw Error(t("error.invalidNumber"));
            return number.number;
          });
      const signature = JSON.stringify({ ...req, trials: undefined });
      if (continuation) {
        if (!result || signature !== experiment || !Number.isInteger(result.nextSeed))
          throw Error(t("bundle.restartSeed"));
        req.seed = result.nextSeed;
        if (!req.replacement && ["marble", "card"].includes(kind)) {
          if (!Array.isArray(result.remainingPool)) throw Error(t("graph.unsupportedTag"));
          req.pool = result.remainingPool;
        }
      }
      const r = await engineCall("calc.probSim", req);
      if (token !== generation) return;
      if (r.ok !== "true") throw Error(r.error?.message || t("sci.invalid"));
      if (host?.closest("#card-scientific")?.dataset.lcdApp !== "probsim") return;
      const batch = r.result;
      if (continuation) {
        const totals = { ...result.frequencies };
        for (const [k, n] of Object.entries(batch.frequencies)) totals[k] = (totals[k] || 0) + n;
        const columns = {};
        for (const [key, values] of Object.entries(batch.columns || {})) {
          const earlier = result.columns?.[key];
          // A sum column exists only if every trial's integer sum fits the engine's range.
          if (!Array.isArray(earlier) && key === "sum") continue;
          if (!Array.isArray(earlier)) throw Error(t("sci.invalid"));
          const offset = key === "cumulativeHeads" ? earlier.at(-1) || 0 : 0;
          columns[key] = earlier.concat(values.map(n => n + offset));
        }
        result = { ...batch, trials: result.trials.concat(batch.trials),
          outcomes: result.outcomes.concat(batch.outcomes), frequencies: totals, columns };
      } else result = batch;
      experiment = signature;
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
