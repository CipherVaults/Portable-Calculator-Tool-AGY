import { bindDecimalInput, el, relabelControls, trackDraftComposition, updateDraftText } from "../dom.js";
import { t, localizeDigits, getCurrentLocale, getLocaleMeta } from "../i18n.js";
import { formatLocaleScalarInput, normalizeExpressionNumbers, parseLocalizedFiniteNumber,
  translateNumberDraft } from "../locale-number.js";
import { engineCall } from "../engine.js";
import { g3Paint, g3PaintSection } from "./graph3d-render.js";

const g3Defaults = {
  none: {},
  line: { point: "0,0,0", direction: "1,1,1" },
  lineSymmetric: { point: "0,0,0", direction: "1,1,1" },
  planeVectors: { point: "0,0,0", u: "1,0,0", v: "0,1,0" },
  sphereExpanded: { coefficients: "0,0,0,-9" },
  point3d: { point: "1,1,1" },
  vector3d: { origin: "0,0,0", direction: "1,1,1" },
  linePoints: { a: "0,0,0", b: "2,2,2" },
  plane: { normal: "0,0,1", offset: "1" },
  planePoints: { a: "0,0,0", b: "1,0,0", c: "0,1,0" },
  sphere: { center: "0,0,0", radius: "3" },
  cylinder: { center: "0,0,0", axis: "0,0,1", radius: "2", height: "5" },
  cone: { apex: "0,0,3", axis: "0,0,-1", radius: "3", height: "5" },
  explicit: { z: "0.18*(x^2-y^2)" },
  parametric: {
    x: "(2+cos(t))*cos(s)",
    y: "(2+cos(t))*sin(s)",
    z: "sin(t)",
    sRange: "0,6.283185307179586",
    tRange: "0,6.283185307179586",
  },
  curve: { x: "2*cos(s)", y: "2*sin(s)", z: "s/3-2", sRange: "0,12.566370614359172" },
  revolveX: { expression: "1+x^2/8", range: "-3,3" },
  revolveY: { expression: "1+y^2/8", range: "-3,3", profileAxis: "xOfY" },
};
const g3Tabs = ["objects", "graph", "slice", "relations"];
const g3ClassLabels = {
  INTERSECT: "intersect",
  ORTHOGONAL: "orthogonal",
  PARALLEL: "parallel",
  "SKEW LINES": "skew",
  COINCIDENT: "coincident",
  "ON THE PLANE": "onPlane",
};
const g3Views = {
  iso: [0.78, 0.43],
  front: [-Math.PI / 2, 0],
  top: [-Math.PI / 2, Math.PI / 2],
  side: [0, 0],
};
const g3Linear = new Set(["line", "linePoints", "plane", "planePoints", "lineSymmetric", "planeVectors"]);
const objectLabels = { lineSymmetric: () => t("g3.lineResult") + " · (x−a)/u = (y−b)/v = (z−c)/w",
  planeVectors: () => t("g3.point") + " + u⃗ + v⃗", sphereExpanded: () => "x²+y²+z²+Ax+By+Cz+D=0",
  point3d: () => t("g3.point") + " 3D", vector3d: () => t("geo.vector") + " 3D" };
const g3Caption = (key) => (objectLabels[key]?.() || (key === "graph" ? t("sci.graph") : t("g3." + key)));
const g3Classification = (code) => (getCurrentLocale() === "en" ? code : g3Caption(g3ClassLabels[code]));

const spatialNotes = new Map([
  ["The finite parameter grid may miss components or tangencies.", "sampleNote"],
  ["Polylines sample the analytic section for display.", "analyticNote"],
  ["Incidence uses exact binary input coordinates. Angles and distances are rounded.", "incidenceNote"],
]);
function appendNotes(group, result) {
  for (const note of [...(result.warnings || []), ...(result.limitations || [])]) {
    const key = spatialNotes.get(note);
    group.append(el("small", { text: key ? g3Caption(key) : String(note) }));
  }
}

function g3Number(text, locale = getCurrentLocale()) {
  if (Number.isFinite(text)) return text; // An HTML range or an internal step is already numeric.
  const parsed = parseLocalizedFiniteNumber(text, locale);
  if (!parsed.ok || parsed.empty) throw Error(t(parsed.messageKey || "error.invalidNumber"));
  return parsed.number;
}
function dimensions(key) {
  if (["kind", "profileAxis", "expression", "x", "y", "z"].includes(key)) return 0;
  if (["radius", "height", "offset"].includes(key)) return 1;
  if (key === "coefficients") return 4;
  return key.toLowerCase().endsWith("range") ? 2 : 3;
}
function g3Parts(raw, count) {
  // A semicolon separates coordinates even when the decimal mark is a
  // comma. Preserve older "0,0,0" and "-3,3" fields with known arity.
  const text = raw.trim().replaceAll("，", ",");
  let parts;
  if (/[;；؛،、]/.test(text)) {
    parts = text.split(/[;；؛،、]/);
  } else {
    const spaced = text.split(/,\s+|\s+/);
    parts = spaced.length === count ? spaced : text.split(",");
  }
  if (parts.length !== count || parts.some(v => !v.trim())) throw Error(t("error.invalidNumber"));
  return parts.map(v => v.trim());
}
function g3Tuple(raw, count, locale = getCurrentLocale()) {
  return g3Parts(raw, count).map(v => g3Number(v, locale));
}
function g3Translate(raw, key, from, to) {
  const count = dimensions(key);
  if (count === 1) return translateNumberDraft(raw, from, to, false, 320);
  if (!count || from === to || !raw.trim()) return { raw, locale: to };
  try {
    const before = g3Tuple(raw, count, from);
    const matches = text => {
      try { return g3Tuple(text, count, to).every((n, i) => n === before[i]); }
      catch { return false; }
    };
    const parts = g3Parts(raw, count);
    const next = parts.map(value => translateNumberDraft(value, from, to, false, 320));
    if (next.every((item, i) => item.raw === parts[i]) && matches(raw)) return { raw, locale: to };
    const translated = next.map(item => /[０-９]/.test(item.raw)
      ? normalizeExpressionNumbers(item.raw) : item.raw).join("; ");
    if (translated.length <= 320 && matches(translated)) return { raw: translated, locale: to };
  } catch {
    // A semicolon or ideographic separator makes the component boundary
    // unambiguous even before the final coordinate has been entered.
    const parts = raw.split(/([;；؛،、])/);
    if (parts.length > 1 && parts.length <= count * 2 - 1) {
      for (let i = 0; i < parts.length; i += 2) {
        const text = parts[i].trim();
        if (!text || /^[+＋\-－−]$/.test(text)) continue;
        const next = translateNumberDraft(text, from, to, false, 320);
        if (next.locale !== to) return { raw, locale: from };
        parts[i] = parts[i].replace(text, next.raw);
      }
      const edited = parts.join("");
      if (edited.length <= 320) return { raw: edited, locale: to };
    }
  }
  return { raw, locale: from };
}
function g3Draft(kind, unit) {
  const draft = { kind, ...g3Defaults[kind] };
  // Only new examples use a full turn in the selected unit. The user's
  // own formulas and parameter bounds remain literal on a settings change.
  if (unit === "deg" || unit === "grad") {
    const turn = unit === "deg" ? 360 : 400;
    if (kind === "parametric") draft.sRange = draft.tRange = "0," + turn;
    if (kind === "curve") {
      draft.sRange = "0," + 2 * turn;
      draft.z = "s*pi/" + (3 * turn / 2) + "-2";
    }
  }
  if (getLocaleMeta(getCurrentLocale()).decimal === ",") {
    for (const key of Object.keys(g3Defaults[kind])) {
      const count = dimensions(key);
      if (count > 1) draft[key] = g3Tuple(draft[key], count, "en").map(n => formatLocaleScalarInput(n)).join("; ");
    }
  }
  return draft;
}
function g3Object(draft, source) {
  const { kind } = draft;
  if (kind === "none") return null;
  const obj = { kind: kind === "curve" ? "parametric" : kind };
  for (const key of Object.keys(g3Defaults[kind])) {
    const value = draft[key].trim();
    if (key === "profileAxis") {
      if (value === "yOfX") obj.profileAxis = value;
    } else if (["expression", "x", "y", "z"].includes(key)) {
      if (!value) throw Error(t("sci.invalid"));
      obj[key] = normalizeExpressionNumbers(value);
    } else {
      const count = dimensions(key);
      obj[key] = count === 1 ? g3Number(value, source(key)) : g3Tuple(value, count, source(key));
    }
  }
  return obj;
}
// Store the geometry actually sent to the engine in a known grammar. An
// incomplete subsequent edit and its locale belong to the draft alone.
function g3Snapshot(draft, obj) {
  const saved = { ...draft };
  for (const key of Object.keys(g3Defaults[draft.kind])) {
    if (dimensions(key)) saved[key] = Array.isArray(obj[key]) ? obj[key].join("; ") : String(obj[key]);
  }
  return saved;
}
function g3FieldName(key, kind) {
  const math = {
    a: "A (x, y, z)",
    b: "B (x, y, z)",
    c: "C (x, y, z)",
    x: "X(s, t)",
    y: "Y(s, t)",
    z: kind === "explicit" ? "Z(X, Y)" : "Z(s, t)",
    range: kind === "revolveY" ? "Yₘᵢₙ, Yₘₐₓ" : "Xₘᵢₙ, Xₘₐₓ",
    expression: kind === "revolveY" ? "X(Y)" : "Y(X)",
    sRange: "sₘᵢₙ, sₘₐₓ",
    tRange: "tₘᵢₙ, tₘₐₓ",
    offset: "d",
    axis: "u (x, y, z)", u: "u⃗", v: "v⃗", origin: "O", coefficients: "A, B, C, D", profileAxis: "f",
  };
  if (kind === "curve" && ["x", "y", "z"].includes(key)) return key.toUpperCase() + "(s)";
  let label = math[key] || g3Caption(key);
  if (dimensions(key) > 1 && getLocaleMeta(getCurrentLocale()).decimal === ",") {
    if (math[key] && label.includes(",")) label = label.replaceAll(",", ";");
    else label += " (x; y; z)";
  }
  return label;
}
function g3Value(v) {
  if (Array.isArray(v)) return "(" + v.map(g3Value).join(getLocaleMeta(getCurrentLocale()).decimal === "," ? "; " : ", ") + ")";
  return typeof v === "number" ? formatLocaleScalarInput(Number(v.toPrecision(9))) : String(v);
}

export function createGraph3dApp({ changeTab, changed, angle }) {
  const activeAngleUnit = () => (typeof angle === "function" && ["rad", "deg", "grad"].includes(angle()) ? angle() : "rad");
  let requestedAngle = activeAngleUnit();
  let drafts = ["explicit", "plane", "none"].map(kind => g3Draft(kind, activeAngleUnit()));
  let committed = drafts.map(d => g3Snapshot(d, g3Object(d, getCurrentLocale)));
  const inputLocales = new Map();
  const valueLocales = new WeakMap();
  const composing = new Map();
  const draftKey = (i, key) => "o" + i + "-" + key;
  function setOrigins(i, saved = {}) {
    for (const key of Object.keys(g3Defaults[drafts[i].kind])) {
      if (!dimensions(key)) continue;
      const id = draftKey(i, key);
      inputLocales.set(id, saved[id] || getCurrentLocale());
    }
  }
  drafts.forEach((_, i) => setOrigins(i));
  let entries = [],
    meshes = [],
    sections = [],
    relation = null,
    tracePoint = null;
  let currentSlot = 0,
    traceSlot = 0,
    pair = "0,1",
    tab = "objects",
    message = "";
  let extent = 5,
    resolution = 24,
    axis = "z",
    sliceValue = 0,
    s = 0,
    tParam = 0;
  let camera = { yaw: g3Views.iso[0], pitch: g3Views.iso[1], zoom: 1, preset: "iso" };
  const sceneOptions = {};
  const axisRange = (key) => sceneOptions[key + "Range"] || [-extent, extent];
  const sliceStep = () => {
    const [lo, hi] = axisRange(axis);
    return (hi - lo) / 200;
  };
  let objectDisplay = drafts.map((_, i) => ({ visible: true, color: i }));
  const flags = { axis: true, labels: true, box: false, grid: true, transparent: false, trace: false };
  const views = new Map();
  let sceneTicket = 0,
    detailTicket = 0,
    running = false,
    initialized = false,
    needsCommit = true,
    wideWindowOpen = false;
  let frame = 0,
    lastTime = 0,
    turned = 0,
    spin = 1;
  const visible = () => [...views.values()].filter((v) => v.root.isConnected);
  const watch = new ResizeObserver(() => schedule());
  const theme = new MutationObserver(() => schedule());
  theme.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-theme", "data-contrast", "data-scale"],
  });

  function paint(time) {
    frame = 0;
    const targets = visible().filter((v) => v.canvas?.getClientRects().length);
    if (!targets.length || document.hidden) {
      running = false;
      lastTime = 0;
      syncButtons();
      return;
    }
    if (running) {
      const step = lastTime ? Math.min(0.08, (time - lastTime) / 1000) * 0.65 : 0;
      const delta = Math.min(step, 4 * Math.PI - turned);
      camera.yaw += spin * delta;
      turned += delta;
      lastTime = time;
      if (turned >= 4 * Math.PI) {
        running = false;
        syncButtons();
      }
    }
    const slice =
      tab === "slice" ? { axis, value: sliceValue, sections: sections.map((entry) => entry.section) } : null;
    const scene = {
      extent,
      ranges: ["x","y","z"].map(axisRange),
      camera,
      meshes: meshes.filter(e => objectDisplay[e.slot].visible)
        .map(e => ({ ...e, color: objectDisplay[e.slot].color })),
      ...flags,
      slice,
      tracePoint: tab === "graph" && flags.trace ? tracePoint : null,
      relationship: tab === "relations" ? relation : null,
    };
    for (const v of targets) {
      g3Paint(v.canvas, scene);
      if (v.sectionCanvas?.isConnected) g3PaintSection(v.sectionCanvas, sections, axis, scene.ranges, flags);
    }
    if (running) schedule();
  }
  function schedule() {
    if (!frame) frame = requestAnimationFrame(paint);
  }
  function syncField(key, value, source) {
    for (const view of visible())
      for (const input of view.root.querySelectorAll('[data-g3-field="' + key + '"]')) {
        if (input === source) continue;
        if (input.type === "text" && typeof value === "number") {
          valueLocales.set(input, getCurrentLocale());
          input.value = formatLocaleScalarInput(value);
        } else input.value = String(value);
      }
  }
  function refreshLocale() {
    const target = getCurrentLocale();
    drafts.forEach((draft, i) => {
      for (const key of Object.keys(g3Defaults[draft.kind])) {
        if (!dimensions(key)) continue;
        const id = draftKey(i, key);
        if (composing.has(id)) continue;
        const next = g3Translate(draft[key], key, inputLocales.get(id), target);
        draft[key] = next.raw;
        inputLocales.set(id, next.locale);
      }
    });
    for (const view of visible()) {
      for (const field of view.root.querySelectorAll('input[type="text"][data-g3-field]')) {
        const key = field.dataset.g3Field;
        if (view.root.dataset.g3Mode === "objects") {
          if (!composing.has(draftKey(currentSlot, key)) && dimensions(key) && Object.hasOwn(drafts[currentSlot], key))
            updateDraftText(field, drafts[currentSlot][key]);
        } else if (!composing.has(field)) {
          const from = valueLocales.get(field) || target;
          const next = key.endsWith("Range") ? g3Translate(field.value, key, from, target)
            : translateNumberDraft(field.value, from, target, false, 320);
          valueLocales.set(field, next.locale);
          updateDraftText(field, next.raw);
        }
      }
    }
  }
  function syncButtons() {
    for (const v of visible()) {
      const label = v.root.querySelector(".g3-view-name");
      if (label) label.textContent = camera.preset ? g3Caption(camera.preset) : "3D";
      for (const b of v.root.querySelectorAll("[data-g3-action][aria-pressed]")) {
        const action = b.dataset.g3Action;
        const active = action === "rotate" ? running : (flags[action] ?? camera.preset === action);
        b.setAttribute("aria-pressed", String(active));
      }
    }
  }
  function turn(dx, dy) {
    camera.yaw += dx;
    camera.pitch = Math.max(-Math.PI / 2, Math.min(Math.PI / 2, camera.pitch + dy));
    camera.preset = "";
    running = false;
    lastTime = 0;
    syncButtons();
    schedule();
    changed();
  }
  function zoom(scale) {
    camera.zoom = Math.max(0.2, Math.min(8, camera.zoom * scale));
    schedule();
    changed();
  }
  function preset(name) {
    const [yaw, pitch] = g3Views[name === "reset" ? "iso" : name];
    camera = {
      yaw,
      pitch,
      zoom: name === "reset" ? 1 : camera.zoom,
      preset: name === "reset" ? "iso" : name,
    };
    running = false;
    lastTime = 0;
    if (name === "reset") {
      wideWindowOpen = false;
      for (const v of visible()) {
        const range = v.root.querySelector("details.g3-window");
        if (range) range.open = false;
      }
    }
    syncButtons();
    schedule();
    changed();
  }
  function rotate(direction = 1) {
    running = !running || direction !== spin;
    spin = direction;
    turned = 0;
    lastTime = 0;
    camera.preset = "";
    syncButtons();
    schedule();
  }
  function toggle(key) {
    flags[key] = !flags[key];
    if (key === "trace") {
      if (tab !== "graph") changeTab("graph");
      else refresh();
      details();
    }
    syncButtons();
    schedule();
    changed();
  }
  function button(key, text, run, pressed) {
    const b = el("button", {
      type: "button",
      text,
      dataset: { g3Action: key },
      attrs: { "aria-pressed": pressed },
    });
    b.addEventListener("click", run);
    return b;
  }
  function field(key, label, value, options, onEdit, mode = "change") {
    const f = el(options ? "select" : "input", { dataset: { g3Field: key }, attrs: { "aria-label": label } });
    if (options) for (const [id, name] of options) f.append(el("option", { value: id, text: name }));
    else {
      f.type = "text";
      f.dir = "ltr";
      f.maxLength = 320;
      f.autocomplete = "off";
      f.spellcheck = false;
      const id = mode === "input" ? draftKey(currentSlot, key) : f;
      bindDecimalInput(f, mode !== "input" || dimensions(key) > 0, {
        locale: () => mode === "input" ? inputLocales.get(id) : valueLocales.get(f),
        list: mode === "input" ? dimensions(key) > 1 : key.endsWith("Range"),
      });
      valueLocales.set(f, getCurrentLocale());
      trackDraftComposition(f, composing, () => id, refreshLocale);
      f.addEventListener("input", () => {
        if (composing.has(id)) return;
        if (mode === "input" && dimensions(key)) inputLocales.set(id, getCurrentLocale());
        else valueLocales.set(f, getCurrentLocale());
      });
    }
    f.value = !options && typeof value === "number" ? formatLocaleScalarInput(value) : String(value);
    f.addEventListener(mode, () => {
      try {
        const raw = f.value;
        const locale = valueLocales.get(f);
        const parsed = options || mode === "input" ? raw
          : key.endsWith("Range") ? g3Tuple(raw, 2, locale) : g3Number(raw, locale);
        syncField(key, raw, f);
        onEdit(parsed);
        changed();
      } catch (err) {
        message = err.message;
        updateOutputs();
      }
    });
    return el("label", { className: "g3-field" }, [el("span", { text: label }), f]);
  }
  function output(parent, key, label, value, display) {
    if (value === null || value === undefined) return;
    const node = el("output", {
      dataset: { g3Result: key, value: JSON.stringify(value) },
      text: display ?? g3Value(value),
    });
    if (typeof value !== "string") node.dir = "ltr";
    parent.append(el("div", { className: "g3-reading" }, [el("span", { text: label }), node]));
    return node;
  }
  function exactVector(key, vector) {
    return el("span", {
      attrs: { dir: "ltr" },
      dataset: { g3Result: key, value: JSON.stringify(vector) },
      text: localizeDigits(g3Value(vector)),
    });
  }
  function drawReadout(v) {
    const panel = v.readout;
    if (!panel) return;
    if (v.pending) v.pending.hidden = !initialized || !needsCommit || tab !== "objects";
    panel.replaceChildren();
    if (message) panel.append(el("span", { className: "g3-error", text: message, attrs: { role: "alert" } }));
    if (tab === "slice") {
      for (const { slot, section, sampleExtent, divisions } of sections) {
        const group = el("div", { className: "g3-section-readings", dataset: { g3Section: slot } });
        const name = g3Caption(section.kind === "line" ? "lineResult" : section.kind);
        output(group, "kind", objectName(slot), section.kind, name);
        if (section.method)
          group.append(
            el("span", {
              className: "g3-method",
              dataset: { g3Result: "method", value: JSON.stringify(section.method) },
              text: g3Caption(section.method === "sampled" ? "sampled" : "analytic"),
            }),
          );
        if (section.method === "sampled") {
          const bounds = Array.isArray(sampleExtent)
            ? sampleExtent.map((range, i) => "XYZ"[i] + " " + g3Value(range)).join(" · ")
            : "±" + g3Value(sampleExtent);
          output(group, "sampleExtent", g3Caption("extent"), sampleExtent, bounds);
          output(group, "resolution", g3Caption("mesh"), divisions,
            Array.isArray(divisions) ? divisions.map(g3Value).join(" × ") : g3Value(divisions));
        }
        output(group, "center", g3Caption("center"), section.center);
        output(group, "radius", g3Caption("radius"), section.radius);
        output(group, "area", t("geo.area"), section.areaExact ?? section.area);
        if (section.kind === "point") output(group, "point", g3Caption("point"), section.polylines[0]?.[0]);
        const coefficients = section.coefficients;
        output(group, "coefficients", "Au² + Buv + Cv² + Du + Ev + F = 0", coefficients);
        const uv = [..."xyz"].filter((ch) => ch !== axis);
        if (section.equation)
          group.append(
            el("div", {
              className: "g3-equation",
              attrs: { dir: "ltr" },
              text: localizeDigits(section.equation),
            }),
          );
        else if (section.kind === "circle" && section.center && section.radius !== undefined) {
          const terms = uv.map((v, i) =>
            section.center[i]
              ? "(" +
                v +
                (section.center[i] < 0 ? " + " : " − ") +
                g3Value(Math.abs(section.center[i])) +
                ")²"
              : v + "²",
          );
          group.append(
            el("div", {
              className: "g3-equation",
              attrs: { dir: "ltr" },
              text: terms.join(" + ") + " = " + g3Value(section.radius ** 2),
            }),
          );
        } else if (coefficients) {
          const [u, v] = uv;
          const terms = [u + "²", u + v, v + "²", u, v, ""].flatMap((term, i) =>
            coefficients[i] ? [g3Value(coefficients[i]) + term] : [],
          );
          group.append(
            el("div", {
              className: "g3-equation",
              attrs: { dir: "ltr" },
              text: terms.join(" + ").replace(/\+ -/g, "− ") + " = 0",
            }),
          );
        }
        appendNotes(group, section);
        panel.append(group);
      }
    } else if (tab === "relations") {
      if (relation) {
        output(
          panel,
          "classification",
          g3Caption("relations"),
          relation.classification,
          g3Classification(relation.classification),
        );
        output(
          panel,
          "angle",
          g3Caption("angle"),
          relation.angleDegrees,
          g3Value(relation.angleDegrees) + "°",
        );
        output(panel, "distance", g3Caption("distance"), relation.distance);
        if (relation.exactPoint) {
          const vector = exactVector("exactPoint", relation.exactPoint);
          if (vector.textContent === g3Value(relation.point)) {
            output(panel, "point", g3Caption("point"), relation.point).replaceChildren(vector);
          } else {
            panel.append(
              el("div", { className: "g3-reading g3-equation" }, [
                el("span", { text: g3Caption("point") + " · " + t("sci.formatExact") }),
                vector,
              ]),
            );
            output(panel, "point", "P ≈", relation.point);
          }
        } else output(panel, "point", g3Caption("point"), relation.point);
        if (relation.line) {
          const line = relation.line;
          if (line.exactPoint && line.exactDirection) {
            panel.append(
              el(
                "div",
                { className: "g3-equation", attrs: { dir: "ltr" }, dataset: { g3Result: "exactLine" } },
                [
                  "r(t) = ",
                  exactVector("exactLinePoint", line.exactPoint),
                  " + t ",
                  exactVector("exactDirection", line.exactDirection),
                ],
              ),
            );
          } else {
            panel.append(
              el("div", {
                className: "g3-equation",
                attrs: { dir: "ltr" },
                text: "r(t) = " + g3Value(line.point) + " + t " + g3Value(line.direction),
              }),
            );
          }
          output(panel, "linePoint", "r₀", line.point);
          output(panel, "direction", "v̂", line.direction);
        }
        appendNotes(panel, relation);
      } else if (!pairs().length) panel.append(el("span", { text: g3Caption("noPair") }));
    } else if (tab === "graph" && flags.trace) output(panel, "point", g3Caption("trace"), tracePoint ?? "—");
    if (v.summary) {
      let text = "";
      if (tab === "slice") {
        const section =
          sections.find((row) => row.section.polylines.length > 0)?.section ||
          sections.find((row) => row.section.kind === "unresolved")?.section ||
          sections[0]?.section;
        const detail =
          section?.radius !== undefined
            ? "r = " + g3Value(section.radius)
            : section
              ? g3Caption(section.kind === "line" ? "lineResult" : section.kind)
              : "";
        text = axis.toUpperCase() + " = " + g3Value(sliceValue) + (detail ? " · " + detail : "");
      } else if (tab === "relations" && relation) {
        let detail = g3Value(relation.angleDegrees) + "° · d = " + g3Value(relation.distance);
        if (relation.exactPoint) detail = "P = " + localizeDigits(g3Value(relation.exactPoint));
        else if (relation.line?.exactPoint && relation.line.exactDirection)
          detail =
            "r(t) = " +
            localizeDigits(
              g3Value(relation.line.exactPoint) + " + t " + g3Value(relation.line.exactDirection),
            );
        text = g3Classification(relation.classification) + " · " + detail;
      } else if (tab === "graph" && flags.trace && tracePoint) text = "P = " + g3Value(tracePoint);
      v.summary.textContent = text;
      v.summary.hidden = !text;
    }
  }
  function updateOutputs() {
    for (const v of visible()) drawReadout(v);
    schedule();
  }
  function pairs() {
    const linear = entries.filter((entry) => objectDisplay[entry.slot].visible && g3Linear.has(entry.object.kind));
    return linear.flatMap((a, i) => linear.slice(i + 1).map((b) => [a.slot, b.slot].join(",")));
  }
  function objectName(slot) {
    return g3Caption("object") + " " + localizeDigits(String(slot + 1));
  }
  function slotName(slot) {
    return localizeDigits(String(slot + 1)) + " · " + g3Caption(drafts[slot].kind);
  }
  function summary(entry) {
    const obj = entry.object;
    if (obj.kind === "explicit") return "Z = " + obj.z;
    if (obj.kind === "plane") {
      const terms = obj.normal.flatMap((v, i) =>
        v === 0 ? [] : [(v === 1 ? "" : v === -1 ? "−" : g3Value(v)) + "XYZ"[i]],
      );
      return terms.join(" + ").replace(/\+ −/g, "− ") + " = " + g3Value(obj.offset);
    }
    if (obj.kind === "revolveX" || obj.kind === "revolveY")
      return (obj.kind === "revolveX" ? "Y" : "X") + " = " + obj.expression;
    return g3Caption(obj.kind === "parametric" && !obj.tRange ? "curve" : obj.kind);
  }
  async function call(op, req) {
    const envelope = await engineCall("graph3d." + op, req);
    if (envelope.ok !== "true")
      throw Error(
        getCurrentLocale() === "en" && envelope.error?.message ? envelope.error.message : t("sci.invalid"),
      );
    return envelope.result;
  }
  async function details() {
    const ticket = ++detailTicket;
    message = "";
    relation = null;
    tracePoint = null;
    sections = [];
    const active = entries.filter(e => objectDisplay[e.slot].visible);
    try {
      if (tab === "slice" && active.length) {
        const r = await call("slice", {
          objects: active.map((e) => e.object),
          axis,
          value: sliceValue,
          extent,
          resolution,
          ...sceneOptions,
          angleUnit: activeAngleUnit(),
        });
        if (ticket !== detailTicket) return;
        const axes = ["x", "y", "z"];
        const sampleExtent = axes.some(k => sceneOptions[k + "Range"]) ? axes.map(axisRange) : r.extent;
        const u = sceneOptions.uResolution ?? r.resolution, v = sceneOptions.vResolution ?? r.resolution;
        sections = r.sections.map((section, i) => ({
          slot: active[i].slot,
          color: objectDisplay[active[i].slot].color,
          section,
          sampleExtent,
          divisions: u === v ? u : [u, v],
        }));
      } else if (tab === "relations" && pairs().includes(pair)) {
        const [a, b] = pair.split(",").map(Number);
        const r = await call("relate", {
          first: active.find((e) => e.slot === a).object,
          second: active.find((e) => e.slot === b).object,
        });
        if (ticket !== detailTicket) return;
        relation = r;
      } else if (tab === "graph" && flags.trace && active.length) {
        const selected = active.find((e) => e.slot === traceSlot) || active[0];
        const r = await call("trace", {
          object: selected.object,
          s,
          t: tParam,
          extent,
          angleUnit: activeAngleUnit(),
        });
        if (ticket !== detailTicket) return;
        tracePoint = r.point;
      }
    } catch (err) {
      if (ticket === detailTicket) message = err.message;
    }
    if (ticket === detailTicket) updateOutputs();
  }
  function readDraft(draft, slot) {
    return g3Object(draft, key => inputLocales.get(draftKey(slot, key)));
  }
  function changedAfterRestore(snapshot) {
    try {
      return drafts.some((draft, slot) =>
        JSON.stringify(g3Snapshot(draft, readDraft(draft, slot))) !== JSON.stringify(snapshot[slot]));
    } catch { return true; } // A partially typed coordinate is a valid draft, not a scene.
  }
  async function commit(showGraph = false, restored = null, drawnLocales = {}) {
    const ticket = ++sceneTicket;
    ++detailTicket;
    try {
      const snapshot = (restored || drafts).map((d) => ({ ...d }));
      const next = snapshot.flatMap((d, slot) => {
        const object = restored && restored[slot] !== drafts[slot]
          ? g3Object(d, () => drawnLocales["drawn" + slot] ?? getCurrentLocale()) : readDraft(d, slot);
        snapshot[slot] = g3Snapshot(d, object);
        return object ? [{ slot, object }] : [];
      });
      const currentAngle = activeAngleUnit();
      requestedAngle = currentAngle;
      const result = next.length
        ? await call("scene", { objects: next.map((e) => e.object), extent, resolution, ...sceneOptions, angleUnit: currentAngle })
        : { meshes: [] };
      if (ticket !== sceneTicket) return false;
      entries = next;
      meshes = result.meshes.map((mesh, i) => ({ slot: entries[i].slot, kind: entries[i].object.kind, mesh }));
      committed = snapshot;
      needsCommit = restored !== null && changedAfterRestore(snapshot);
      initialized = true;
      message = "";
      if (!entries.some((e) => e.slot === traceSlot)) traceSlot = entries[0]?.slot ?? 0;
      if (!pairs().includes(pair)) pair = pairs()[0] || "";
      if (showGraph && tab !== "graph") changeTab("graph");
      else {
        refresh();
        await details();
      }
      return true;
    } catch (err) {
      if (ticket === sceneTicket) {
        message = err.message;
        updateOutputs();
      }
      return false;
    }
  }
  function angleChanged() {
    if (requestedAngle === activeAngleUnit()) return;
    // Never leave a trace or section computed with the previous unit on
    // screen. A settings change must not submit an unfinished object.
    meshes = [];
    sections = [];
    tracePoint = null;
    relation = null;
    updateOutputs();
    const units = Object.fromEntries(committed.map((_, i) => ["drawn" + i, "en"]));
    commit(false, committed, units);
  }
  function edit(key, value) {
    ++sceneTicket;
    needsCommit = true;
    message = "";
    if (key === "kind") {
      drafts[currentSlot] = g3Draft(value, activeAngleUnit());
      setOrigins(currentSlot);
      refresh();
    } else drafts[currentSlot][key] = value;
    updateOutputs();
  }
  function chooseTab(next, after) {
    const open = () => {
      changeTab(next);
      if (after) after();
    };
    if (needsCommit && tab === "objects" && next !== tab) {
      commit(false).then((ok) => {
        if (ok) open();
      });
    } else open();
  }
  function objectEditor() {
    const d = drafts[currentSlot],
      form = el("form", { className: "g3-form" });
    form.append(
      field(
        "slot",
        g3Caption("object"),
        currentSlot,
        drafts.map((_, i) => [i, slotName(i)]),
        (v) => {
          currentSlot = Number(v);
          refresh();
        },
      ),
    );
    form.append(
      field(
        "kind",
        t("sci.operation"),
        d.kind,
        Object.keys(g3Defaults).map((k) => [k, g3Caption(k)]),
        (v) => edit("kind", v),
      ),
    );
    const visible = el("input", { type:"checkbox", dataset:{g3Field:"visible"} });
    visible.checked = objectDisplay[currentSlot].visible;
    visible.addEventListener("change", () => {
      objectDisplay[currentSlot].visible = visible.checked;
      if (!objectDisplay[traceSlot].visible) traceSlot = entries.find(e=>objectDisplay[e.slot].visible)?.slot ?? currentSlot;
      if (!pairs().includes(pair)) pair=pairs()[0] || "";
      refresh(); details(); changed();
    });
    form.append(el("label",{className:"g3-field"},[el("span",{text:t("graph.visible")}),visible]));
    form.append(field("color", t("graph.color"), objectDisplay[currentSlot].color,
      [0,1,2].map(n=>[n,localizeDigits(String(n+1))]), v=>{objectDisplay[currentSlot].color = Number(v);refresh();details();}));
    for (const key of Object.keys(g3Defaults[d.kind])) {
      const isProfile = key === "profileAxis";
      let label = g3FieldName(key,d.kind);
      if (d.kind === "revolveY" && d.profileAxis === "yOfX") {
        if (key === "expression") label = "Y(X)";
        if (key === "range") label = g3FieldName(key, "revolveX");
      }
      form.append(field(key, label, d[key], isProfile ? [["xOfY","X(Y)"],["yOfX","Y(X)"]] : null,
        v=>{edit(key,v);if(isProfile) refresh();},isProfile ? "change" : "input"));
    }
    const draw = el("button", {
      type: "submit",
      text: g3Caption("draw"),
      className: "g3-primary",
      dataset: { g3Action: "draw" },
    });
    form.append(draw);
    form.addEventListener("submit", (ev) => {
      ev.preventDefault();
      commit(true);
    });
    return form;
  }
  function adjustView(name, value) {
    const n = g3Number(value);
    if (
      (name === "extent" && (n <= 0 || n > 1e6)) ||
      (name === "mesh" && (!Number.isInteger(n) || n < 2 || n > 50))
    )
      throw Error(t("sci.invalid"));
    if (name === "extent") extent = n;
    else resolution = n;
    needsCommit = true;
    commit();
  }
  function rangeControls() {
    return [
      field("extent", g3Caption("extent"), extent, null, (v) => adjustView("extent", v)),
      field("mesh", g3Caption("mesh"), resolution, null, (v) => adjustView("mesh", v)),
      ...["x","y","z"].map(key => field(key+"Range", key+"ₘᵢₙ; "+key+"ₘₐₓ",
        (sceneOptions[key+"Range"] || [-extent,extent]).map(n => formatLocaleScalarInput(n)).join("; "), null, range => {
          if (range[1] <= range[0]) throw Error(t("sci.invalid"));
          sceneOptions[key+"Range"]=range; commit();
        })),
      ...["u","v"].map(key=>field(key+"Resolution",g3Caption("mesh")+" "+key,sceneOptions[key+"Resolution"] ?? resolution,null,v=>{
        const n=g3Number(v);
        if (!Number.isInteger(n)||n<2||n>50) throw Error(t("sci.invalid"));
        sceneOptions[key+"Resolution"]=n;commit();
      })),
      ...[["theta","θ","yaw"],["phi","φ","pitch"]].map(([key,label,axis]) =>
        field(key,label+" (°)", Number((camera[axis]*180/Math.PI).toFixed(3)),null,v=>{
          const n=g3Number(v)*Math.PI/180;
          if(axis==="pitch" && Math.abs(n)>Math.PI/2) throw Error(t("sci.invalid"));
          turn(axis==="yaw" ? n-camera.yaw : 0,axis==="pitch" ? n-camera.pitch : 0);
        })) ,
    ];
  }
  function traceFields() {
    const obj = entries.find((e) => e.slot === traceSlot)?.object;
    if (!obj) return [];
    const list = [
      field(
        "traceObject",
        g3Caption("object"),
        traceSlot,
        entries.filter(e=>objectDisplay[e.slot].visible).map((e) => [e.slot, objectName(e.slot)]),
        (v) => {
          traceSlot = Number(v);
          resetTrace();
          refresh();
          details();
        },
      ),
      field("s", obj.kind === "explicit" ? "X" : "s", s, null, (v) => {
        s = g3Number(v);
        details();
      }),
    ];
    if (!["line","linePoints","lineSymmetric","point3d","vector3d"].includes(obj.kind) && !(obj.kind === "parametric" && !obj.tRange))
      list.push(
        field("t", obj.kind === "explicit" ? "Y" : "t", tParam, null, (v) => {
          tParam = g3Number(v);
          details();
        }),
      );
    return list;
  }
  function traceDomain() {
    const obj = entries.find((e) => e.slot === traceSlot)?.object;
    const view = [-extent, extent],
      turn = [0, 2 * Math.PI];
    if (!obj) return [view, view];
    if (obj.kind === "explicit") return [sceneOptions.xRange || view,sceneOptions.yRange || view];
    if (obj.kind === "point3d") return [[0,0],[0,0]];
    if (obj.kind === "vector3d") return [[0,1],[0,0]];
    if (obj.kind === "sphere" || obj.kind === "sphereExpanded") return [turn, [-Math.PI / 2, Math.PI / 2]];
    if (obj.kind === "cone") return [turn, [0, obj.height]];
    if (obj.kind === "cylinder") return [turn, [-obj.height / 2, obj.height / 2]];
    if (obj.kind === "parametric") return [obj.sRange, obj.tRange || [0, 0]];
    if (obj.range) return [obj.range, turn];
    return [view, view];
  }
  function resetTrace() {
    const [sr, tr] = traceDomain();
    s = Math.max(sr[0], Math.min(sr[1], 0));
    tParam = Math.max(tr[0], Math.min(tr[1], 0));
  }
  function viewControls(wide) {
    const controls = el("div", { className: "g3-controls" });
    if (wide) {
      const presets = el("div", { className: "g3-button-row" });
      for (const name of Object.keys(g3Views))
        presets.append(button(name, g3Caption(name), () => preset(name), camera.preset === name));
      presets.append(button("reset", g3Caption("reset"), () => preset("reset")));
      const switches = el("div", { className: "g3-button-row" });
      for (const key of ["axis", "labels", "box", "grid", "transparent", "trace"])
        switches.append(button(key, g3Caption(key), () => toggle(key), flags[key]));
      const range = el("details", { className: "g3-window" }, [
        el("summary", { text: g3Caption("window") }),
        ...rangeControls(),
      ]);
      range.open = wideWindowOpen;
      range.addEventListener("toggle", () => {
        wideWindowOpen = range.open;
      });
      controls.append(presets, switches, range);
    }
    if (flags.trace) controls.append(...traceFields());
    return controls;
  }
  function sliceEdit(value) {
    sliceValue = g3Number(value);
    syncField("value", sliceValue);
    syncField("slider", sliceValue);
    details();
    changed();
  }
  function sliceControls() {
    const panel = el("div", { className: "g3-controls" });
    const [lo, hi] = axisRange(axis);
    const slider = el("input", {
      type: "range",
      dataset: { g3Field: "slider" },
      attrs: {
        min: lo,
        max: hi,
        step: sliceStep(),
        value: sliceValue,
        "aria-label": g3Caption("cross") + " " + axis.toUpperCase(),
      },
    });
    slider.addEventListener("input", () => sliceEdit(slider.valueAsNumber));
    panel.append(
      field(
        "axis",
        g3Caption("slice"),
        axis,
        [..."xyz"].map((k) => [k, g3Caption("cross") + " " + k.toUpperCase()]),
        (v) => {
          axis = v;
          refresh();
          details();
        },
      ),
      field("value", axis.toUpperCase() + " =", sliceValue, null, sliceEdit),
      el("div", { className: "g3-stepper" }, [
        button("sliceDown", "−", () => sliceEdit(sliceValue - sliceStep())),
        slider,
        button("sliceUp", "+", () => sliceEdit(sliceValue + sliceStep())),
      ]),
    );
    return panel;
  }
  function relationshipControls() {
    const options = pairs();
    return options.length
      ? field(
          "pair",
          g3Caption("pair"),
          pair,
          options.map((v) => [
            v,
            v
              .split(",")
              .map((n) => objectName(Number(n)))
              .join(" × "),
          ]),
          (v) => {
            pair = v;
            details();
          },
        )
      : el("div");
  }
  function attachCanvas(canvas) {
    let drag = null;
    canvas.addEventListener("pointerdown", (ev) => {
      if (ev.button !== 0) return;
      drag = [ev.clientX, ev.clientY];
      canvas.setPointerCapture(ev.pointerId);
      canvas.focus({ preventScroll: true });
    });
    canvas.addEventListener("pointermove", (ev) => {
      if (!drag) return;
      turn((ev.clientX - drag[0]) * -0.012, (ev.clientY - drag[1]) * 0.012);
      drag = [ev.clientX, ev.clientY];
    });
    canvas.addEventListener("lostpointercapture", () => {
      drag = null;
    });
    canvas.addEventListener(
      "wheel",
      (ev) => {
        ev.preventDefault();
        zoom(ev.deltaY < 0 ? 1.12 : 1 / 1.12);
      },
      { passive: false },
    );
    watch.observe(canvas);
  }
  function mount(node, wide) {
    const old = views.get(wide);
    if (old?.root.parentElement === node) return old;
    if (old?.canvas) watch.unobserve(old.canvas);
    if (old?.sectionCanvas) watch.unobserve(old.sectionCanvas);
    const root = el("section", {
      className: "g3-root " + (wide ? "g3-workbench" : "g3-lcd"),
      attrs: { dir: document.documentElement.dir || "ltr", "aria-label": g3Caption("app") },
    });
    node.replaceChildren(root);
    const view = { root, wide };
    views.set(wide, view);
    return view;
  }
  function draw(v, preview = false) {
    if (v.canvas) watch.unobserve(v.canvas);
    if (v.sectionCanvas) watch.unobserve(v.sectionCanvas);
    const { wide, root } = v;
    root.replaceChildren();
    root.dir = document.documentElement.dir || "ltr";
    v.summary = null;
    root.dataset.g3Mode = tab;
    v.canvas = null;
    v.sectionCanvas = null;
    if (wide || tab !== "objects") {
      const chart = el("div", { className: "g3-plot" });
      const canvas = el("canvas", {
        dataset: { g3Canvas: "scene" },
        attrs: { role: "img", tabindex: "0", "aria-label": g3Caption("app") + " · " + g3Caption("hint") },
      });
      v.canvas = canvas;
      chart.append(canvas);
      if (wide) {
        const viewLabel = el("span", {
          className: "g3-view-name",
          text: camera.preset ? g3Caption(camera.preset) : "3D",
        });
        chart.append(viewLabel);
        const tools = el("div", { className: "g3-plot-tools" });
        const minus = button("zoomOut", "−", () => zoom(1 / 1.2));
        minus.setAttribute("aria-label", t("access.zoomOut"));
        const plus = button("zoomIn", "+", () => zoom(1.2));
        plus.setAttribute("aria-label", t("access.zoomIn"));
        tools.append(
          minus,
          plus,
          button("rotate", "↻ " + g3Caption("rotate"), () => rotate(), running),
        );
        chart.append(tools);
      }
      if (tab === "slice") {
        v.sectionCanvas = el("canvas", {
          className: "g3-section-canvas",
          dataset: { g3Canvas: "section" },
          attrs: { role: "img", "aria-label": g3Caption("slice") + " " + axis.toUpperCase() },
        });
        chart.append(v.sectionCanvas);
        if (!preview) watch.observe(v.sectionCanvas);
      }
      root.append(chart);
      if (!preview) attachCanvas(canvas);
      if (!wide) {
        v.summary = el("output", { className: "g3-lcd-summary", attrs: { "aria-live": "polite" } });
        root.append(v.summary);
      }
    }
    if (wide) {
      const legend = el("div", { className: "g3-legend" });
      for (const entry of entries) {
        const b = button(
          "edit-" + entry.slot,
          localizeDigits(String(entry.slot + 1)) + " · " + summary(entry),
          () => {
            currentSlot = entry.slot;
            chooseTab("objects");
          },
        );
        b.dataset.g3Slot = entry.slot;
        b.dataset.g3Color = objectDisplay[entry.slot].color;
        if (!objectDisplay[entry.slot].visible) b.append(" · "+t("palette.stateOff"));
        legend.append(b);
      }
      if (entries.length < 3)
        legend.append(
          button("add", "+ " + g3Caption("add"), () => {
            currentSlot = drafts.findIndex((d) => d.kind === "none");
            if (currentSlot < 0) currentSlot = 0;
            chooseTab("objects");
          }),
        );
      v.pending = el("span", {
        className: "g3-pending", text: g3Caption("previousScene"), attrs: { role: "status" },
      });
      legend.append(v.pending);
      root.append(legend);
      const nav = el("nav", { className: "g3-tabs", attrs: { "aria-label": g3Caption("app") } });
      for (const name of g3Tabs) {
        const b = button("tab-" + name, g3Caption(name), () => chooseTab(name));
        b.dataset.g3Tab = name;
        b.setAttribute("aria-current", String(name === tab));
        nav.append(b);
      }
      root.prepend(nav);
    }
    const panel = el("div", { className: "g3-inspector" });
    if (tab === "objects") panel.append(objectEditor());
    else if (tab === "slice") panel.append(sliceControls());
    else if (tab === "relations") panel.append(relationshipControls());
    else if (wide || flags.trace) panel.append(viewControls(wide));
    if (!wide && tab === "graph" && windowOpen) panel.append(...rangeControls());
    v.readout = el("div", { className: "g3-readouts", attrs: { "aria-live": "polite" } });
    panel.append(v.readout);
    root.append(panel);
    drawReadout(v);
  }
  function renderView(view, languageChange) {
    if (languageChange && view.root.dataset.g3Mode === tab) {
      const root = el("section", { attrs: { "aria-label": g3Caption("app") } });
      draw({ root, wide: view.wide }, true);
      if (relabelControls(view.root, root)) {
        if (view.pending) view.pending.hidden = !initialized || !needsCommit || tab !== "objects";
        return;
      }
    }
    view.root.setAttribute("aria-label", g3Caption("app"));
    draw(view);
  }
  function refresh() {
    visible().forEach(v => draw(v));
    schedule();
  }
  let windowOpen = false;
  function tools() {
    const actions = g3Tabs.map((key) => ({ label: g3Caption(key), run: () => chooseTab(key) }));
    actions.push(
      {
        label: g3Caption("window"),
        items: [
          {
            label: g3Caption("extent") + " / " + g3Caption("mesh"),
            run: () =>
              chooseTab("graph", () => {
                windowOpen = true;
                refresh();
                views.get(false)?.root.querySelector('[data-g3-field="extent"]')?.focus();
              }),
          },
          ...Object.keys(g3Views)
            .concat("reset")
            .map((k) => ({
              label: g3Caption(k),
              run: () => {
                preset(k);
                chooseTab("graph");
              },
            })),
          ...["axis", "labels", "box", "grid", "transparent"].map((k) => ({
            label: g3Caption(k) + (flags[k] ? " ✓" : ""),
            run: () => toggle(k),
          })),
          { label: t("access.zoomIn"), run: () => zoom(1.2) },
          { label: t("access.zoomOut"), run: () => zoom(1 / 1.2) },
        ],
      },
      { label: g3Caption("trace") + (flags.trace ? " ✓" : ""), run: () => toggle("trace") },
      {
        label: g3Caption("rotate"),
        items: [1, -1].map((dir) => ({
          label: (dir === 1 ? "↻ " : "↺ ") + g3Caption("rotate"),
          run: () => chooseTab("graph", () => rotate(dir)),
        })),
      },
    );
    return actions;
  }
  function move(key) {
    if (tab === "objects") return false;
    const isField =
      document.activeElement?.matches("input,select") &&
      visible().some((v) => v.root.contains(document.activeElement));
    if (isField && document.activeElement.type === "range" && ["left", "right"].includes(key)) {
      const slider = document.activeElement;
      if (key === "right") slider.stepUp();
      else slider.stepDown();
      slider.dispatchEvent(new Event("input", { bubbles: true }));
      return true;
    }
    const up = key === "page-up" || key === "up";
    if (tab === "slice") {
      if (["page-up", "page-down"].includes(key) || (!isField && ["up", "down"].includes(key))) {
        sliceEdit(sliceValue + (up ? 1 : -1) * sliceStep());
        return true;
      }
      if (!isField && ["left", "right"].includes(key)) {
        axis = "xyz"[("xyz".indexOf(axis) + (key === "right" ? 1 : 2)) % 3];
        refresh();
        details();
        return true;
      }
    }
    if (
      tab === "relations" &&
      (["page-up", "page-down"].includes(key) || (!isField && ["up", "down"].includes(key))) &&
      pairs().length
    ) {
      const all = pairs();
      pair = all[(all.indexOf(pair) + (up ? 1 : -1) + all.length) % all.length];
      syncField("pair", pair);
      details();
      return true;
    }
    if (tab === "graph" && flags.trace && ["page-up", "page-down"].includes(key) && entries.length) {
      traceSlot =
        entries[
          (entries.findIndex((e) => e.slot === traceSlot) + (key === "page-up" ? 1 : -1) + entries.length) %
            entries.length
        ].slot;
      resetTrace();
      refresh();
      details();
      return true;
    }
    if (isField) return false;
    if (key === "plus" || key === "minus") {
      zoom(key === "plus" ? 1.2 : 1 / 1.2);
      return true;
    }
    if (key === "ac" && running) {
      running = false;
      syncButtons();
      return true;
    }
    const delta = { left: [-1, 0], right: [1, 0], up: [0, 1], down: [0, -1] }[key];
    if (!delta) return false;
    if (tab === "graph" && flags.trace) {
      const [sr, tr] = traceDomain();
      const step = (n, range, d) =>
        Math.max(range[0], Math.min(range[1], n + (d * (range[1] - range[0])) / 40));
      s = step(s, sr, delta[0]);
      tParam = step(tParam, tr, delta[1]);
      syncField("s", s);
      syncField("t", tParam);
      details();
    } else turn(delta[0] * 0.12, delta[1] * 0.12);
    return true;
  }
  function back() {
    if (windowOpen) {
      windowOpen = false;
      refresh();
      return true;
    }
    if (running) {
      running = false;
      syncButtons();
      return true;
    }
    if (tab === "graph" && flags.trace) {
      toggle("trace");
      return true;
    }
    if (tab === "objects") return false;
    changeTab(tab === "graph" ? "objects" : "graph");
    return true;
  }
  return {
    tools,
    move,
    back,
    chooseTab,
    calculate() {
      if (tab === "objects") return commit(true);
      const input = document.activeElement;
      if (input?.matches("input[data-g3-field]") && visible().some((v) => v.root.contains(input))) {
        input.dispatchEvent(new Event("change", { bubbles: true }));
        return;
      }
      return details();
    },
    angleChanged,
    render(node, next, languageChange = false) {
      const previous = tab;
      tab = next;
      if (previous !== tab) {
        windowOpen = false;
        wideWindowOpen = false;
        running = false;
        lastTime = 0;
      }
      renderView(mount(node, false), languageChange);
      schedule();
      if (!initialized && !sceneTicket) commit();
      else if (requestedAngle !== activeAngleUnit()) angleChanged();
      else if (previous !== tab) details();
    },
    renderCompanion(node, languageChange = false) {
      renderView(mount(node, true), languageChange);
      schedule();
    },
    unmount() {
      running = false;
      lastTime = 0;
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      watch.disconnect();
      views.clear();
    },
    refreshLocale,
    capture() {
      const fields = {}, numberLocales = {};
      drafts.forEach((d, i) => {
        for (const [key, value] of Object.entries(d)) {
          const id = draftKey(i, key);
          fields[id] = value;
          if (dimensions(key)) numberLocales[id] = inputLocales.get(id);
        }
      });
      committed.forEach((d, i) => {
        fields["drawn" + i] = JSON.stringify(d);
        numberLocales["drawn" + i] = "en";
      });
      Object.assign(fields, {
        currentSlot: String(currentSlot),
        traceSlot: String(traceSlot),
        s: String(s),
        tParam: String(tParam),
        pair,
        extent: String(extent),
        resolution: String(resolution),
        objectDisplay: JSON.stringify(objectDisplay), sceneOptions: JSON.stringify(sceneOptions),
        sliceValue: String(sliceValue),
        axis,
        camera: JSON.stringify(camera),
        flags: JSON.stringify(flags),
      });
      return { fields, numberLocales };
    },
    restore(data) {
      const f = data?.fields || {};
      drafts = drafts.map((d, i) => {
        const kind = f["o" + i + "-kind"];
        if (!Object.hasOwn(g3Defaults, kind)) return d;
        const restored = g3Draft(kind, activeAngleUnit());
        for (const key of Object.keys(g3Defaults[kind]))
          if (typeof f["o" + i + "-" + key] === "string") restored[key] = f["o" + i + "-" + key];
        return restored;
      });
      drafts.forEach((_, i) => setOrigins(i, data?.numberLocales));
      refreshLocale();
      const safe = (v, lo, hi, fallback) =>
        v !== undefined && Number.isFinite(Number(v)) && Number(v) >= lo && Number(v) <= hi
          ? Number(v)
          : fallback;
      currentSlot = Math.trunc(safe(f.currentSlot, 0, 2, 0));
      traceSlot = Math.trunc(safe(f.traceSlot, 0, 2, 0));
      extent = safe(f.extent, 1e-8, 1e6, 5);
      resolution = Math.trunc(safe(f.resolution, 2, 50, 24));
      try {
        const saved = JSON.parse(f.sceneOptions || "{}");
        for (const k of ["xRange","yRange","zRange"])
          if (Array.isArray(saved[k]) && saved[k].length === 2 && saved[k].every(Number.isFinite) && saved[k][0] < saved[k][1]) sceneOptions[k] = saved[k];
        for (const k of ["uResolution","vResolution"]) if (Number.isInteger(saved[k]) && saved[k] >= 2 && saved[k] <= 50) sceneOptions[k] = saved[k];
        const display = JSON.parse(f.objectDisplay || "null");
        if (Array.isArray(display) && display.length === drafts.length) objectDisplay = display.map((d, i) => ({
          visible: d?.visible !== false, color: Number.isInteger(d?.color) && d.color >= 0 && d.color < 3 ? d.color : i }));
      } catch { /* Existing sessions use defaults. */ }
      axis = ["x", "y", "z"].includes(f.axis) ? f.axis : "z";
      sliceValue = safe(f.sliceValue, -1e12, 1e12, 0);
      pair = f.pair || "";
      s = safe(f.s, -1e12, 1e12, 0);
      tParam = safe(f.tParam, -1e12, 1e12, 0);
      try {
        const saved = JSON.parse(f.camera),
          prefs = JSON.parse(f.flags);
        camera = {
          yaw: safe(saved.yaw, -1e12, 1e12, camera.yaw),
          pitch: safe(saved.pitch, -Math.PI / 2, Math.PI / 2, camera.pitch),
          zoom: safe(saved.zoom, 0.2, 8, 1),
          preset: Object.hasOwn(g3Views, saved.preset) ? saved.preset : "",
        };
        for (const k of Object.keys(flags)) if (typeof prefs[k] === "boolean") flags[k] = prefs[k];
      } catch {
        /* A previous document can contain object fields alone. */
      }
      // Keep incomplete edits in the form and display the last successful graph after a reload.
      const previous = drafts.map((d, i) => {
        try {
          const drawn = JSON.parse(f["drawn" + i]);
          if (!Object.hasOwn(g3Defaults, drawn.kind)) return d;
          const keys = Object.keys(g3Defaults[drawn.kind]);
          if (drawn.kind === "revolveY" && drawn.profileAxis === undefined) drawn.profileAxis = "xOfY";
          if (!keys.every((k) => typeof drawn[k] === "string" && drawn[k].length <= 320)) return d;
          return { kind: drawn.kind, ...Object.fromEntries(keys.map((k) => [k, drawn[k]])) };
        } catch {
          return d;
        }
      });
      return commit(false, previous, data?.numberLocales);
    },
  };
}
