import { bindDecimalInput, el, relabelControls, trackDraftComposition, updateDraftText } from "../dom.js";
import { t, getCurrentLocale, localizeDigits } from "../i18n.js";
import { formatLocaleScalarInput } from "../locale-number.js";
import { trialInteger, trialSeries, trialDraft, trialIssue,
  trialSupport, trialRecord, reopenTrials, appendTrials } from "./prob-data.js";
import { engineCall } from "../engine.js";
import { readGraphPalette } from "./graphing.js";

const probabilityModes = ["coin", "dice", "spinner", "marble", "card", "integer"];
export function createProbSimApp({ changeTab, listBook, changed }) {
  const composing = new Map();
  let weightLocale = getCurrentLocale();
  let issue = "";
  let invalid = "";
  let state = {
    kind: "coin",
    // The seed remains visible, editable and part of the saved experiment.
    // A fresh form need not begin with the same sample on every device.
    seed: String(crypto.getRandomValues(new Uint32Array(1))[0]),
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
    savedRun = null,
    transfer = null,
    restoring = false,
    animating = null,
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
  function outcomeCount() {
    return state.kind === "coin" ? 2 : trialInteger(state.sides);
  }
  function refreshDraft() {
    if (state.bias !== "probabilities" || composing.has("weights")) return;
    const next = trialDraft(state.weights, outcomeCount(), weightLocale, getCurrentLocale());
    state.weights = next.raw;
    weightLocale = next.locale;
    const input = host?.querySelector('[data-prob-field="weights"]');
    if (input) updateDraftText(input, next.raw);
  }
  function notice() {
    return issue ? localizeDigits(t(issue)) : message;
  }
  function showIssue(focus) {
    const form = host?.querySelector(".prob-parameters");
    if (!form) return;
    for (const field of form.querySelectorAll('[aria-invalid="true"]')) {
      field.removeAttribute("aria-invalid");
      field.removeAttribute("aria-describedby");
    }
    const note = form.querySelector(".prob-note");
    note.textContent = notice();
    note.hidden = !notice();
    const input = invalid && form.querySelector('[data-prob-field="' + invalid + '"]');
    if (input && issue) {
      input.setAttribute("aria-invalid", "true");
      input.setAttribute("aria-describedby", note.id);
      input.closest("label").after(note);
      if (focus || input === document.activeElement) {
        if (focus) input.focus({ preventScroll: true });
        // Keep the field and explanation together inside the LCD only.
        const area = host.getBoundingClientRect();
        const bottom = note.getBoundingClientRect().bottom - area.bottom;
        if (bottom > 0) host.scrollTop += Math.ceil(bottom);
        const top = input.getBoundingClientRect().top - area.top;
        if (top < 0) host.scrollTop += Math.floor(top);
        else {
          const first = Array.from(form.children).find(node => node.getBoundingClientRect().bottom > area.top);
          const clipped = first && first.getBoundingClientRect().top < area.top - 1;
          if (clipped && first.nextElementSibling) {
            const adjustment = Math.floor(first.nextElementSibling.getBoundingClientRect().top - area.top);
            if (adjustment > 0 && top >= adjustment) host.scrollTop += adjustment;
          }
        }
      }
    } else form.append(note);
  }
  function fail(key, field) {
    const error = Error(key);
    error.field = field;
    error.messageKey = key;
    throw error;
  }
  function control(parent, key, label, options) {
    const input = el(options ? "select" : "input", { attrs: { "data-prob-field": key } });
    let editLocale;
    if (options) for (const [v, text] of options) input.append(el("option", { value: v, text }));
    else {
      input.type = "text";
      input.maxLength = key === "weights" ? 4096 : 32;
      input.dir = "ltr";
      input.autocomplete = "off";
      input.spellcheck = false;
      if (!["weights", "min", "max"].includes(key)) input.inputMode = "numeric";
      if (key === "weights") {
        if (state.bias === "probabilities") bindDecimalInput(input, true, { locale: () => weightLocale, list: true });
        // An unfinished value may belong to an earlier language. Apply
        // the new edit's punctuation only when the IME commits an input.
        input.addEventListener("compositionstart", () => { editLocale = getCurrentLocale(); });
        trackDraftComposition(input, composing, () => key, () => { refreshDraft(); changed(); });
        if (outcomeCount() === 2) {
          input.placeholder = state.bias === "probabilities"
            ? Array(2).fill(formatLocaleScalarInput("0.5")).join("; ")
            : localizeDigits("1; 1");
        }
      }
    }
    input.value = state[key];
    input.addEventListener(options ? "change" : "input", () => {
      generation++;
      message = issue = invalid = "";
      state[key] = input.value;
      if (key === "weights") weightLocale = composing.has(key) ? editLocale : getCurrentLocale();
      changed();
      if (key === "bias") {
        weightLocale = getCurrentLocale();
        draw();
        return;
      }
      if (key !== "kind") {
        if (key === "sides") host?.querySelector('[data-prob-field="weights"]')?.removeAttribute("placeholder");
        showIssue(false);
      }
      if (key === "kind") {
        weightLocale = getCurrentLocale();
        Object.assign(state, {
          sides: { coin: "2", dice: "6", spinner: "4", marble: "3", card: "52", integer: "40" }[state.kind],
          draws: "1",
          weights: "",
        });
        draw();
      }
    });
    parent.append(el("label", { className: "lcd-field" }, [
      el("span", { text: label, attrs: { dir: "auto" } }), input,
    ]));
  }
  function parameters() {
    const form = el("form", { className: "lcd-form prob-parameters" });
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
      [1, 20, 50, 999].map((n) => [String(n), localizeDigits(String(n))]),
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
    more.disabled = !result && !savedRun;
    more.addEventListener("click", () => calculate(true, true, true));
    form.append(more, el("output", {
      className: "lcd-error prob-note",
      attrs: { id: "sciProbNote", role: "alert", dir: "auto" },
    }));
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      calculate();
    });
    return form;
  }
  function listName(number) {
    return caption("list") + " " + localizeDigits(String(number));
  }
  function redrawStore(wide, focus) {
    // A pinned companion can stay open while the LCD is in another app.
    // It must never replace that app's form or move its cursor.
    if (onInstrument() && (!wide || host.querySelector(".prob-list-review"))) draw();
    else companionView();
    const root = wide ? companion : host;
    const control = root?.querySelector(focus);
    if (control) {
      if (!wide) root.scrollTop = 0;
      control.focus({ preventScroll: true });
    }
  }
  function cancelStore() {
    if (!transfer) return false;
    const { wide } = transfer;
    transfer = null;
    redrawStore(wide, '[data-prob-action="store"]');
    return true;
  }
  function openStore(wide, columns) {
    try {
      // Capture the file BEFORE the preview. Commit through the original
      // transaction so an edit in another window cannot be overwritten.
      const first = trialInteger(state.list);
      const start = first >= 1 && first <= 26 ? first : 1;
      transfer = {
        wide, columns, file: listBook.active(), draft: listBook.beginWorksheet(), confirming: false,
        ids: columns.map((_, i) => start + i <= 26 ? start + i : 0),
      };
      issue = message = "";
      redrawStore(wide, "[data-prob-destination]");
    } catch {
      transfer = null;
      issue = "lab.storage";
      redrawStore(wide, '[data-prob-action="store"]');
    }
  }
  function storePanel() {
    const current = transfer;
    const { wide, file, draft, ids, columns, confirming } = current;
    const heading = caption("exportList") + " · " + t("lab.file") + " " + localizeDigits(String(file));
    const panel = el("div", { className: "prob-results prob-list-review", attrs: {
      role: "group", "aria-label": heading,
    } }, [el("strong", { text: heading, attrs: { dir: "auto" } })]);
    const cancel = el("button", { type: "button", text: t("action.cancel"), dataset: { probAction: "cancel" } });
    const save = el("button", {
      type: "button", text: confirming ? t("graph.replaceList") : caption("exportList"),
      dataset: { probAction: confirming ? "replace" : "save" },
    });
    const note = el("output", { attrs: { role: "status", dir: "auto" } });
    const selected = () => ids.filter(id => id > 0);
    const occupied = () => selected().filter(id => draft.lists[id].length);
    const names = values => values.map(listName).join(" · ");
    function check() {
      const used = selected();
      const duplicate = new Set(used).size !== used.length;
      save.disabled = !used.length || duplicate;
      note.textContent = confirming ? t("prob.confirmLists", { lists: names(occupied()) }) :
        t(duplicate ? "prob.duplicateLists" : "prob.chooseLists");
    }
    panel.append(note);
    if (!confirming) columns.forEach(([key], i) => {
      const label = ({ rank: "A … K", suit: "♣ ♦ ♥ ♠", cumulativeHeads: "Σ x", outcome: "x",
        sum: t("lab.total"), card: caption("card") })[key] || "x" + localizeDigits(key.slice(4));
      const select = el("select", { dataset: { probDestination: key } });
      select.append(el("option", { value: "0", text: t("prob.skipList") }));
      for (let n = 1; n <= 26; n++) {
        const count = draft.lists[n].length;
        const text = listName(n) + (count ? " (" + localizeDigits(String(count)) + ")" : "");
        select.append(el("option", { value: String(n), text }));
      }
      select.value = String(ids[i]);
      select.addEventListener("change", () => {
        if (current !== transfer || current.confirming || !select.isConnected) return;
        const id = Number(select.value);
        ids[i] = Number.isInteger(id) && id >= 1 && id <= 26 ? id : 0;
        check();
      });
      panel.append(el("label", { className: "lcd-field" }, [
        el("span", { text: label, attrs: { dir: "auto" } }), select,
      ]));
    });
    cancel.addEventListener("click", () => {
      if (current === transfer && cancel.isConnected) cancelStore();
    });
    save.addEventListener("click", () => {
      if (current !== transfer || !save.isConnected || save.disabled) return;
      if (!confirming && occupied().length) {
        current.confirming = true;
        redrawStore(wide, '[data-prob-action="cancel"]');
        return;
      }
      transfer = null;
      try {
        if (listBook.active() !== file) throw Error();
        draft.apply(Object.fromEntries(columns.flatMap(([, values], i) => ids[i] ? [[ids[i], values]] : [])));
        state.list = String(selected()[0]);
        changed();
        message = "✓ " + names(selected());
      } catch {
        issue = "lab.storage";
      }
      redrawStore(wide, '[data-prob-action="store"]');
    });
    check();
    panel.append(el("div", { className: "prob-export" }, [cancel, save]));
    return panel;
  }
  function feedback() {
    return el("output", {
      className: "prob-notice", text: notice(), attrs: { role: issue ? "alert" : "status", dir: "auto" },
    });
  }
  function results(wide = false, existing = null) {
    if (transfer?.wide === wide) return storePanel();
    const panel = existing || el("div", { className: "lcd-output prob-results" });
    if (!result) {
      panel.append(el("span", { text: "—" }));
      return panel;
    }
    const interim = animating && visibleTrials < result.count;
    let frequencies = result.frequencies;
    if (interim) {
      frequencies = { ...animating.prior };
      const shown = visibleTrials - (result.count - animating.rows.length);
      for (const trial of animating.rows.slice(0, shown)) {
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
      canvas = existing?.querySelector(".prob-chart") || el("canvas", {
        className: "prob-chart",
        attrs: { role: "img", "aria-label": title },
      });
    if (!existing) {
      canvas.width = wide ? 1280 : 640;
      // Keep Table and the actions in the first screenful of the LCD.
      canvas.height = wide ? 392 : 156;
    }
    const ctx = canvas.getContext("2d");
    if (ctx) {
      // Keep a shared graph-paper surface inside the white instrument LCD.
      // The companion follows the workspace including high contrast.
      const paper = getComputedStyle(host);
      const ink = wide ? palette.textPrimary : paper.getPropertyValue("--graph-paper-axis").trim();
      const bar = wide ? palette.curves[0] : paper.getPropertyValue("--graph-paper-curve-1").trim();
      ctx.fillStyle = wide ? palette.bg : paper.getPropertyValue("--face-screen").trim();
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      const peak = Math.max(1, ...bins.map(([, v]) => v));
      const slot = (canvas.width - 32) / bins.length;
      const baseline = canvas.height - 37;
      const barWidth = Math.min(wide ? 160 : 126, slot * 0.78);
      ctx.font = (wide ? "26px " : "24px ") + palette.fontMono;
      ctx.textAlign = "center";
      ctx.direction = "ltr";
      // Only integer experiments span hundreds of bins. The widest
      // monospaced integer is bounded by the two ends of that range.
      const examples = bins.length > 60 ? [bins[0], bins.at(-1)] : bins;
      const widest = Math.max(...examples.map(([n]) => ctx.measureText(face(n)).width)) + 14;
      const step = Math.max(1, Math.ceil(widest / slot));
      let lastLabelEnd = -Infinity;
      ctx.fillStyle = ink;
      ctx.fillRect(16, baseline, canvas.width - 32, 2);
      bins.forEach(([, count], i) => {
        const x = 16 + (i + 0.5) * slot;
        const h = (count / peak) * (baseline - 31);
        if (count) {
          ctx.fillStyle = bar;
          ctx.fillRect(x - barWidth / 2, baseline - h, barWidth, h);
        }
        ctx.fillStyle = ink;
        if (i % step === 0) {
          const label = face(bins[i][0]);
          const half = ctx.measureText(label).width / 2;
          const center = Math.min(canvas.width - half - 3, Math.max(half + 3, x));
          if (center - half >= lastLabelEnd + 12) {
            ctx.fillText(label, center, canvas.height - 6);
            lastLabelEnd = center + half;
          }
        }
        if (count && slot >= 20) {
          const value = localizeDigits(String(count));
          if (ctx.measureText(value).width + 8 <= slot) ctx.fillText(value, x, baseline - h - 7);
        }
      });
    }
    const progress = localizeDigits(String(visibleTrials) + " / " + result.count);
    if (existing) {
      const count = existing.querySelector("[data-prob-progress]");
      count.dataset.probProgress = String(visibleTrials);
      count.querySelector("bdo").textContent = progress;
      return existing;
    }
    panel.append(
      el("div", { className: "prob-heading" }, [
        el("strong", { text: title, attrs: { dir: "auto" } }),
        // Keep the translated label in its native direction. Arabic-Indic
        // counts on either side of the slash must stay in completed / total order.
        el("output", {
          attrs: { "data-prob-progress": String(visibleTrials), dir: "auto", "aria-live": "off" },
        }, [caption("trials") + " · ", el("bdi", { attrs:{ dir:"ltr" } }, [
          el("bdo", { text:progress, attrs:{ dir:"ltr" } }),
        ])]),
      ]),
      canvas,
    );
    // Avoid rebuilding the full table and export controls on every frame.
    if (interim) return panel;
    const body = el("tbody");
    const table = el("table", { className: "lcd-data", attrs: { "aria-label": title } }, [
      el("thead", {}, [el("tr", {}, [
        el("th", { text: t("lcd.result"), attrs: { scope: "col", dir: "auto" } }),
        el("th", { text: t("lab.observed"), attrs: { scope: "col", dir: "auto" } }),
      ])]),
      body,
    ]);
    for (const [value, n] of entries)
      body.append(
        el("tr", {}, [
          el("th", { text: face(Number(value)), attrs: { scope: "row", dir: "ltr" } }),
          el("td", { text: localizeDigits(String(n)) }),
        ]),
      );
    const details = el("details", { className: "prob-frequencies" }, [
      el("summary", { text: t("sci.table") }),
      table,
    ]);
    details.open = wide;
    const controls = el("div", { className: "prob-export" });
    if (!wide) {
      const more = el("button", {
        type: "button", text: caption("continueTrials"), dataset: { probAction: "continue" },
      });
      more.addEventListener("click", () => calculate(true, true, true));
      if (result.count > 999) panel.append(more);
      else controls.append(more);
    }
    if (result.count > 999) {
      panel.append(el("output", {
        className: "prob-limit",
        attrs: { dir: "auto" },
        text: localizeDigits(t("prob.listLimit", { count: result.count })),
      }), details);
      return panel;
    }
    const save = el("button", {
      type: "button", text: caption("exportList"), dataset: { probAction: "store" },
    });
    const columns = Object.entries(result.columns);
    save.disabled = !columns.length || columns.some(([, values]) => values.length > 999);
    save.addEventListener("click", () => {
      if (save.isConnected) openStore(wide, columns);
    });
    controls.append(save);
    if (wide) panel.append(controls, details);
    else panel.append(details, controls);
    return panel;
  }
  function onCompanion() {
    return companion?.isConnected && companion.closest("#sciRightWorkbench")?.dataset.panel === "probsim";
  }
  function onInstrument() {
    return host?.isConnected && host.closest("#card-scientific")?.dataset.lcdApp === "probsim";
  }
  function companionView() {
    if (!onCompanion()) return;
    const open = companion.querySelector(".prob-frequencies")?.open;
    companion.replaceChildren(el("h2", { text: t("prob.app") }), results(true));
    if (open === false) {
      const next = companion.querySelector(".prob-frequencies");
      if (next) next.open = false;
    }
    if (notice()) companion.querySelector(".prob-results").before(feedback());
  }
  let lastPanel = "";
  let parameterScroll = 0;
  function draw(keepInputs = false) {
    if (host?.isConnected) {
      if (tab === "result") {
        if (host.querySelector(".prob-parameters")) parameterScroll = host.scrollTop;
        const open = host.querySelector(".prob-frequencies")?.open;
        host.replaceChildren(results());
        const table = host.querySelector(".prob-frequencies");
        if (open && table) table.open = true;
        if (notice()) host.prepend(feedback());
        if (lastPanel !== tab || notice()) host.scrollTop = 0;
      } else {
        const previous = host.querySelector(".prob-parameters");
        const form = parameters();
        if (previous && keepInputs) {
          // An error sits beside its input. Match the unannotated structure
          // before translating, then return the notice to that same field.
          const note = previous.querySelector(".prob-note");
          note.textContent = "";
          previous.append(note);
        }
        if (!keepInputs || !previous || !relabelControls(previous, form)) host.replaceChildren(form);
        if (lastPanel === "result") host.scrollTop = parameterScroll;
        showIssue(false);
      }
      lastPanel = tab;
    }
    companionView();
  }
  function number(key) {
    const n = trialInteger(state[key]);
    const bounded = key === "min" || key === "max"
      ? n >= -2147483648 && n <= 2147483647 : n >= 0 && n <= 4294967295;
    if (n === null || !bounded) fail("error.invalidNumber", key);
    return n;
  }
  function install(req, signature, data) {
    experiment = signature;
    completedKind = req.kind;
    completedSides = req.sides;
    support = trialSupport(req);
    result = data;
    transfer = null;
    savedRun = null;
    message = issue = invalid = "";
  }
  async function recoverRun(token) {
    const restored = await reopenTrials(savedRun, engineCall);
    if (token !== generation) return false;
    if (!restored) fail("bundle.restartSeed", "seed");
    install(restored.req, restored.signature, restored.data);
    visibleTrials = result.count;
    return true;
  }
  async function showSavedRun() {
    if (restoring || !savedRun) return;
    const ticket = ++generation;
    restoring = true;
    try {
      if (!await recoverRun(ticket)) return;
    } catch {
      if (ticket !== generation) return;
      issue = "bundle.restartSeed";
    } finally {
      restoring = false;
    }
    if (onInstrument() && tab === "result") draw();
    else if (onCompanion()) companionView();
  }
  async function calculate(save = true, show = save, continuation = false) {
    if (transfer && !transfer.wide && tab === "result") {
      // A destination picker is still open. EXE can activate a focused
      // action there but must never advance the trial or commit by itself.
      const control = document.activeElement;
      if (host.contains(control) && control.matches(".prob-list-review button:enabled")) control.click();
      return;
    }
    // OK and EXE on Result add another batch. Setup's Restart button stays
    // reproducible, and reopening a saved result never advances the stream.
    if (save && tab === "result" && (result || savedRun)) continuation = true;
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
      if (req.trials < 1 || req.trials > 999) fail("prob.dimensions", "trials");
      if (req.draws < 1 || req.draws > (kind === "integer" ? 6 : 3)) fail("prob.dimensions", "draws");
      if (!["card", "integer"].includes(kind) && state.weights.trim()) {
        const probabilities = state.bias === "probabilities";
        if (probabilities && !req.replacement) fail("prob.replace", "replacement");
        const series = trialSeries(state.weights, weightLocale, outcomeCount(), probabilities);
        if (series.error) fail("prob." + series.error, "weights");
        req[probabilities ? "probabilities" : "weights"] = series.values;
      }
      const signature = JSON.stringify({ ...req, trials: undefined });
      if (continuation) {
        if (savedRun && !await recoverRun(token)) return;
        if (!result || signature !== experiment || !Number.isInteger(result.nextSeed))
          fail("bundle.restartSeed", "seed");
        req.seed = result.nextSeed;
        if (!req.replacement && ["marble", "card"].includes(kind)) {
          if (!Array.isArray(result.remainingPool)) throw Error(t("graph.unsupportedTag"));
          req.pool = result.remainingPool;
        }
      }
      const r = await engineCall("calc.probSim", req);
      if (token !== generation || !onInstrument()) return;
      if (r.ok !== "true") {
        const reason = trialIssue(r.error);
        const field = reason === "range" ? "max" : reason === "inventory" ? "trials"
          : reason === "dimensions" ? (kind === "card" && (req.decks < 1 || req.decks > 3) ? "decks" : "sides")
          : "weights";
        fail("prob." + reason, field);
      }
      const batch = r.result;
      const previous = continuation ? result : null;
      const next = appendTrials(previous, batch);
      if (!next) fail("sci.invalid", "trials");
      install(req, signature, next);
      const stride = Math.max(1, Math.min(999, Number(state.interval) || 20));
      const total = result.count;
      const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
      visibleTrials = show && !motion.matches ? Math.min(total - batch.trials.length + stride, total) : total;
      animating = visibleTrials === total ? null : { prior: previous?.frequencies, rows: batch.trials };
      function advance() {
        if (token !== generation || visibleTrials === total) return;
        if (!onInstrument() || tab !== "result") {
          visibleTrials = total;
          animating = null;
          return;
        }
        visibleTrials = motion.matches ? total : Math.min(total, visibleTrials + stride);
        if (visibleTrials === total) {
          animating = null;
          draw();
          return;
        }
        const lcd = host.querySelector(".prob-results");
        const other = onCompanion() && companion.querySelector(".prob-results");
        if (lcd) results(false, lcd);
        if (other) results(true, other);
        requestAnimationFrame(advance);
      }
      if (visibleTrials < total) requestAnimationFrame(advance);
      if (show) {
        lastPanel = "";
        tab = "result";
        changeTab(tab);
        return;
      }
    } catch (e) {
      if (token !== generation || (host && !onInstrument())) return;
      issue = e.messageKey || "sci.invalid";
      invalid = e.field || "trials";
      if (tab === "parameters" && host?.querySelector(".prob-parameters")) {
        showIssue(show);
        companionView();
        return;
      }
    }
    draw();
  }
  return {
    render(node, next, languageChange) {
      host = node;
      if (!languageChange) transfer = null;
      tab = next;
      if (tab === "parameters" && result) {
        visibleTrials = result.count;
        animating = null;
      }
      if (tab === "result" && savedRun) showSavedRun();
      if (languageChange) refreshDraft();
      draw(languageChange);
    },
    renderCompanion(node) {
      companion = node;
      companionView();
    },
    back: cancelStore,
    calculate,
    capture: () => ({
      fields: { ...state, ...(result ? trialRecord(experiment, result, support) : savedRun) },
      ...(state.bias === "probabilities" ? { numberLocales: { weights: weightLocale } } : {}),
    }),
    restore(data, resultView = true) {
      ++generation;
      transfer = null;
      animating = null;
      savedRun = null;
      result = null;
      message = issue = invalid = "";
      for (const k of Object.keys(state))
        if (typeof data?.fields?.[k] === "string") state[k] = data.fields[k];
      if (!probabilityModes.includes(state.kind)) state.kind = "coin";
      weightLocale = data?.numberLocales?.weights || getCurrentLocale();
      refreshDraft();
      if (typeof data?.fields?.run === "string") {
        // Keep an unfinished form independent of its last completed sample.
        // Visiting parameters alone never submits a hidden experiment.
        savedRun = Object.fromEntries(Object.entries(data.fields)
          .filter(([key]) => /^run(?:s[0-7])?$/.test(key)));
        if (resultView) return showSavedRun();
      } else if (resultView) return calculate(false);
    },
  };
}
