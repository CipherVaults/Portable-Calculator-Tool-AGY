import { el } from "../dom.js";
import { engineCall } from "../engine.js";
import { t, normalizeAsciiDigits, localizeDigits } from "../i18n.js";
import { geometryCanvas, geometryDisplay, geometryPointer, paintGeometry } from "./geometry-canvas.js";

const geoGroups = {
  draw: ["point", "attached", "segment", "line", "ray", "vector", "circle", "arc", "polygon", "regular", "function"],
  construct: ["midpoint", "perpendicularBisector", "perpendicular", "angleBisector", "intersection", "parallel", "tangent", "attachedAngle"],
  transform: ["reflect", "central", "translate", "rotate", "dilate"],
  measure: ["distance", "length", "angle", "slope", "area", "perimeter", "circumference", "radius", "x", "y", "collinear", "congruent", "intersectionArea", "expression",
    "lockLength", "lockAngle", "lockCongruent", "lockParallel", "lockPerpendicular", "unlock",
    "lockX", "lockY", "lockSlope", "lockRadius", "lockCircumference"],
  animate: ["record", "play", "pause", "exportLists", "exportSheet"],
  figure: ["new", "save", "load", "appearance", "move", "remove", "undo", "redo", "zoomIn", "zoomOut", "fit", "tracePoint", "resetView"],
};
const geoRefTypes = {
  point: [], attached: ["path"], segment: ["p", "p"], line: ["p", "p"], ray: ["p", "p"], vector: ["p", "p"],
  circle: ["p", "p"], arc: ["p", "p", "p"], polygon: ["p", "p", "p"], regular: ["p", "p"], function: [],
  midpoint: ["p", "p"], perpendicularBisector: ["p", "p"], perpendicular: ["line", "p"],
  angleBisector: ["p", "p", "p"], intersection: ["boundary", "boundary"], parallel: ["line", "p"], tangent: ["curve", "p"],
  attachedAngle: ["p", "p", "p"], reflect: ["any", "line"], central: ["any", "p"], translate: ["any", "vector"],
  rotate: ["any", "p"], dilate: ["any", "p"], distance: ["p", "p"], length: ["any"], angle: ["p", "p", "p"],
  slope: ["line"], area: ["closed"], perimeter: ["closed"], circumference: ["circle"], radius: ["curve"],
  x: ["p"], y: ["p"], collinear: ["p", "p", "p"], congruent: ["any", "any"], intersectionArea: ["closed", "closed"],
  expression: [], lockLength: ["p", "p"], lockAngle: ["p", "p", "p"],
  lockCongruent: ["p", "p", "p", "p"], lockParallel: ["p", "p", "p", "p"],
  lockPerpendicular: ["p", "p", "p", "p"], appearance: ["any"], move: ["free"], remove: ["any"],
  lockX: ["p"], lockY: ["p"], lockSlope: ["p", "p"], lockRadius: ["p", "p"], lockCircumference: ["p", "p"],
};
const geoKinds = {
  p: ["point"], path: ["segment", "line", "ray", "vector", "circle", "arc", "polygon", "function"],
  line: ["segment", "line", "ray", "vector"], boundary: ["segment", "line", "ray", "vector", "circle", "arc"],
  curve: ["circle", "function", "arc"], closed: ["polygon", "circle"],
};
const geoParameters = { attached: .5, regular: 5, rotate: 90, dilate: 2, lockLength: 5, lockAngle: 90,
  lockX: 0, lockY: 0, lockSlope: 1, lockRadius: 1, lockCircumference: 6 };
const geoLabel = key => t(key === "resetView" ? "g3.reset" : key === "tracePoint" ? "graph.traceTitle" : "geo." + key);
const geoBlank = () => ({ objects: [], measures: [], constraints: [] });
const geoStoragePrefix = "pcalc:geometry:figure:";

export function createGeometryApp({ changed, changeTab, listBook, writeTable }) {
  let figure = geoBlank(), scene = { objects: [], values: [] }, group = "", tool = "", draft = {};
  let tab = "canvas", selection = [], pointer = null, pendingPoints = [], picked = 0, busy = false;
  let camera = { x: 0, y: 0, scale: 30 }, message = "", failed = false, name = "", storedRaw = null;
  let recording = null, animation = null, playback = 0, drag = null, optionPage = 0;
  const views = new Map(), undo = [], redo = [];
  const invalid = () => Error(geoLabel("invalid"));
  const visible = () => [...views.values()].filter(v => v.root.isConnected);
  function error(err) { failed = true; message = err?.message || geoLabel("invalid"); updateStatus(); }
  function clearMessage() { message = ""; failed = false; }
  function updateStatus() {
    for (const view of visible()) {
      view.status.textContent = message;
      view.status.classList.toggle("geo-error", failed);
    }
  }
  async function call(op, req) {
    const result = await engineCall("geometry." + op, req);
    if (result.ok === "true") return result.result;
    if (result.error?.code === "invalid_request" && req.objects?.some(o => o.hidden !== undefined || o.label || o.color)) {
      // Earlier engines accept the construction without its display attributes.
      const objects = req.objects.map(({hidden,label,color,...geometry}) => geometry);
      const compatible = await engineCall("geometry."+op, {...req,objects});
      if (compatible.ok === "true") return compatible.result;
    }
    throw Error(result.error?.message || geoLabel("invalid"));
  }
  function uniqueId(forPoint, objects = figure.objects) {
    const ids = new Set(objects.map(o => o.id));
    for (let i = 0; ; i++) {
      const id = forPoint ? String.fromCharCode(65 + i % 26) + (i >= 26 ? Math.floor(i / 26) : "") : "g" + (i + 1);
      if (!ids.has(id)) return id;
    }
  }
  function stop() { if (playback) { playback = 0; scene = baseScene; } }
  let baseScene = scene;
  function remember(previous) {
    undo.push(previous);
    if (undo.length > 40) undo.shift();
    redo.length = 0;
  }
  function solved(source, result) {
    const byId = new Map(result.objects.map(o => [o.id, o]));
    return { ...source, objects: source.objects.map(o => {
      const coords = byId.get(o.id)?.points[0];
      return o.kind === "point" && coords ? { ...o, x: coords[0], y: coords[1] } : o;
    }) };
  }
  function install(next, result) {
    stop();
    figure = solved(next, result);
    scene = baseScene = result;
    recording = null;
    selection = selection.filter(id => next.objects.some(o => o.id === id));
    changed();
  }
  async function accept(next, move) {
    const result = await call("scene", move ? { ...next, drag: move } : next);
    remember(figure);
    install(next, result);
  }
  function ids(type) {
    if (type === "free") return figure.objects.filter(o => o.kind === "point").map(o => o.id);
    return scene.objects.filter(o => type === "any" || (geoKinds[type] || [type]).includes(o.kind)).map(o => o.id);
  }
  function refTypes() {
    if (tool === "polygon") return Array(Math.max(3, Number(draft.count) || 3)).fill("p");
    return geoRefTypes[tool] || [];
  }
  const isObject = () => ["draw", "construct", "transform"].includes(group);
  function newDraft() {
    const selectedPoint = figure.objects.find(o => o.kind === "point" && selection.includes(o.id));
    draft = { id: uniqueId(["point", "attached", "intersection", "midpoint"].includes(tool)),
      x: "0", y: "0", value: String(geoParameters[tool] ?? 1), expression: tool === "function" ? "x^2" : "@1+@2",
      branch: "0", count: 3, name, startList: "1", startCell: "A1", constraint: "0" };
    if (tool === "tracePoint") [draft.x,draft.y] = (pointer || [camera.x,camera.y]).map(String);
    if (tool === "function") { draft.x = "-6"; draft.y = "6"; }
    if (tool === "load") draft.name = names().includes(name) ? name : names()[0] || "";
    const attached = figure.objects.find(o => o.kind === "attached")?.id || "";
    Object.assign(draft, { driver: attached, trace: attached, steps: "20", start: "0", end: "1" }, animation || {});
    refTypes().forEach((type, i) => {
      const options = ids(type);
      draft["ref" + i] = options.includes(selection[i]) ? selection[i] : "";
    });
    if (tool === "appearance") {
      draft.ref0 = selection[0] || figure.objects[0]?.id || "";
      setAppearance(draft.ref0);
    }
    if (tool === "move" && selectedPoint) { draft.x = String(selectedPoint.x); draft.y = String(selectedPoint.y); }
    picked = 0; pendingPoints = [];
  }
  function setAppearance(id) {
    const obj = figure.objects.find(o => o.id === id);
    draft.label = obj?.label || "";
    draft.color = obj?.color || "";
    draft.visible = obj?.hidden ? "no" : "yes";
  }
  function close() { group = ""; tool = ""; draft = {}; pendingPoints = []; picked = 0; optionPage = 0; }
  function number(key) {
    const raw = normalizeAsciiDigits(String(draft[key] ?? "")).trim();
    if (!raw || !Number.isFinite(Number(raw))) throw invalid();
    return Number(raw);
  }
  function names() {
    try {
      return Object.keys(window.localStorage).filter(k => k.startsWith(geoStoragePrefix))
        .map(k => k.slice(geoStoragePrefix.length)).sort();
    } catch { return []; }
  }
  function safeName() {
    const value = String(draft.name || "").trim();
    if (!value || [...value].length > 64 || /[\u0000-\u001f\u007f]/.test(value)) throw invalid();
    return value;
  }
  async function saveNamed(nextName) {
    const key = geoStoragePrefix + nextName;
    const commit = () => {
      const original = localStorage.getItem(key), expected = nextName === name ? storedRaw : null;
      if (original !== expected) throw Error(geoLabel("conflict"));
      if (original !== null && JSON.parse(original)?.version !== 1) throw Error(geoLabel("conflict"));
      const data = JSON.stringify({ version: 1, revision: crypto.randomUUID(), figure, animation });
      localStorage.setItem(key, data); storedRaw = data;
    };
    if (navigator.locks?.request) await navigator.locks.request(key, commit);
    else commit();
  }
  function removeObject(id) {
    // References form a DAG. Removing a parent also removes its dependent constructions.
    const removed = new Set([id]);
    const objects = figure.objects.filter(o => {
      if (o.refs?.some(ref => removed.has(ref))) removed.add(o.id);
      return !removed.has(o.id);
    });
    // Renumber measurement references so surviving on-screen expressions retain their meaning.
    const measures = [], indices = new Map();
    figure.measures.forEach((m, index) => {
      if (m.refs?.some(ref => removed.has(ref))) return;
      const used = m.expression?.match(/@\d+/g) || [];
      if (used.some(s => !indices.has(Number(s.slice(1))))) return;
      indices.set(index + 1, measures.length + 1);
      measures.push(m.expression ? { ...m, expression: m.expression.replace(/@(\d+)/g, (_, n) => "@" + indices.get(Number(n))) } : m);
    });
    return { objects, measures, constraints: figure.constraints.filter(c => !c.refs.some(ref => removed.has(ref))) };
  }
  function fit() {
    const points = scene.objects.filter(o => !figure.objects.find(s=>s.id===o.id)?.hidden).flatMap(o => {
      if (o.kind === "circle") {
        const [cx, cy] = o.points[0], r = o.radius;
        return [[cx - r, cy - r], [cx + r, cy + r]];
      }
      return o.kind === "function" ? (o.paths || []).flat() : o.points;
    });
    if (!points.length) { camera = { x: 0, y: 0, scale: 30 }; return; }
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const [px, py] of points) {
      minX = Math.min(minX, px); maxX = Math.max(maxX, px); minY = Math.min(minY, py); maxY = Math.max(maxY, py);
    }
    camera = { x: (minX + maxX) / 2, y: (minY + maxY) / 2,
      scale: Math.max(1e-6, Math.min(1e6, 560 / Math.max(1, maxX - minX), 280 / Math.max(1, maxY - minY))) };
  }
  function zoom(factor) { camera.scale = Math.max(1e-6, Math.min(1e6, camera.scale * factor)); }
  async function choose(g, op, fromDeck = false) {
    if (busy || drag) return;
    stop(); clearMessage(); group = g; tool = op;
    if (["undo", "redo", "new", "zoomIn", "zoomOut", "fit", "resetView", "pause"].includes(op)) {
      busy = true;
      try {
        if (op === "undo" || op === "redo") {
          const [from, to] = op === "undo" ? [undo, redo] : [redo, undo];
          if (from.length) {
            const next = from.at(-1), result = await call("scene", next);
            from.pop(); to.push(figure); install(next, result);
          }
        } else if (op === "new") {
          await accept(geoBlank()); name = ""; storedRaw = null; selection = []; animation = null;
        } else if (op === "resetView") { camera={x:0,y:0,scale:30}; pointer=null; changed(); }
        else if (op === "fit") fit();
        else if (op !== "pause") zoom(op === "zoomIn" ? 1.5 : 1 / 1.5);
        close();
      } catch (err) { error(err); } finally { busy = false; }
    } else newDraft();
    refresh();
    if (fromDeck && tool) {
      const lcd = views.get(false);
      if (group === "draw" && tool !== "function") lcd?.svg.focus();
      else lcd?.controls.querySelector("input,select,button[type=submit]")?.focus();
    }
  }
  function openGroup(g) {
    if (busy || drag) return;
    stop(); clearMessage(); const next = group === g && !tool ? "" : g; close(); group = next; refresh();
  }
  function menu() {
    return Object.entries(geoGroups).map(([g, ops]) => ({ label: geoLabel(g),
      items: ops.map(op => ({ label: geoLabel(op), run: () => choose(g, op, true) })) }));
  }
  function animationSpec() {
    return { driver: draft.driver, trace: draft.trace, steps: number("steps"), start: number("start"), end: number("end") };
  }
  async function play(spec) {
    const token = ++playSerial;
    playback = token;
    const start = performance.now();
    async function frame(now) {
      if (playback !== token) return;
      if (!visible().some(v => v.root.getClientRects().length) || document.hidden) { stop(); return; }
      const progress = Math.min(1, (now - start) / 4000);
      const value = spec.start + (spec.end - spec.start) * progress;
      const objects = figure.objects.map(o => o.id === spec.driver ? { ...o, value } : o);
      try {
        const result = await call("scene", { ...figure, objects });
        if (playback !== token) return;
        scene = result; paint();
        if (progress < 1) requestAnimationFrame(frame);
        else { playback = 0; scene = baseScene; paint(); }
      } catch (err) { if (playback === token) { stop(); error(err); paint(); } }
    }
    requestAnimationFrame(frame);
  }
  let playSerial = 0;
  async function submit() {
    if (!tool || busy || drag) return;
    busy = true; clearMessage(); stop();
    try {
      finishPolygon();
      const refs = refTypes().map((_, i) => draft["ref" + i]);
      if (refs.some(ref => !ref)) throw invalid();
      if (isObject()) {
        const id = String(draft.id || "").trim();
        const object = { id, kind: tool };
        if (refs.length) object.refs = refs;
        if (tool === "point" || tool === "function") { object.x = number("x"); object.y = number("y"); }
        if (Object.hasOwn(geoParameters, tool)) object.value = number("value");
        if (["intersection", "tangent"].includes(tool)) object.branch = number("branch");
        if (tool === "function") object.expression = normalizeAsciiDigits(draft.expression);
        const next = { ...figure, objects: [...figure.objects, ...pendingPoints, object] };
        if (tool === "attachedAngle") next.measures = [...figure.measures, { kind: "angle", refs }];
        await accept(next); selection = [id];
      } else if (tool === "unlock") {
        const index = number("constraint");
        if (!figure.constraints[index]) throw invalid();
        await accept({ ...figure, constraints: figure.constraints.filter((_, i) => i !== index) });
      } else if (group === "measure") {
        const lock = tool.startsWith("lock");
        const kind = lock ? tool[4].toLowerCase() + tool.slice(5) : tool;
        const item = { kind };
        if (refs.length) item.refs = refs;
        if (Object.hasOwn(geoParameters, tool)) item.value = number("value");
        if (tool === "expression") item.expression = normalizeAsciiDigits(draft.expression);
        const key = lock ? "constraints" : "measures";
        await accept({ ...figure, [key]: [...figure[key], item] });
      } else if (tool === "move") {
        await accept(figure, { id: refs[0], x: number("x"), y: number("y") });
        selection = refs;
      } else if (tool === "tracePoint") {
        pointer = [number("x"),number("y")];
        selection = [];
        camera.x = pointer[0]; camera.y = pointer[1];
        message = geoLabel("tracePoint") + " · (" + pointer.map(geometryDisplay).join(", ") + ")";
        changed();
      } else if (tool === "appearance") {
        const objects = figure.objects.map(o => o.id === refs[0]
          ? {...o, label:String(draft.label).trim().slice(0,64),color:draft.color,hidden:draft.visible==="no"} : o);
        await accept({ ...figure,objects });
      } else if (tool === "remove") await accept(removeObject(refs[0]));
      else if (["record", "play"].includes(tool)) {
        const spec = animationSpec(), result = await call("animate", { ...figure, animation: spec });
        animation = spec; recording = result;
        if (tool === "play") play(spec);
        changed();
      } else if (["exportLists", "exportSheet"].includes(tool)) {
        if (!recording?.rows.length) throw Error(geoLabel("noTable"));
        const rows = recording.rows;
        if (!rows.every(row => row.length === rows[0].length && row.every(Number.isFinite))) throw invalid();
        if (tool === "exportLists") {
          const first = number("startList"), columns = rows[0].length;
          if (!Number.isInteger(first) || first < 1 || first + columns > 27) throw invalid();
          await listBook.beginWorksheet().apply(Object.fromEntries(
            Array.from({ length: columns }, (_, i) => [String(first + i), rows.map(row => row[i])]),
          ));
        } else if (!await writeTable(draft.startCell.trim().toUpperCase(), rows)) throw invalid();
        message = geoLabel("success");
      } else if (tool === "save" || tool === "load") {
        const nextName = safeName(), key = geoStoragePrefix + nextName;
        if (tool === "save") {
          await saveNamed(nextName);
        } else {
          const original = localStorage.getItem(key);
          if (!original || original.length > 262144) throw invalid();
          const doc = JSON.parse(original);
          if (doc?.version !== 1 || !Array.isArray(doc.figure?.measures) || !Array.isArray(doc.figure.constraints)) throw invalid();
          await accept(doc.figure); animation = doc.animation; storedRaw = original;
        }
        name = nextName; changed(); message = geoLabel("success");
      }
      close();
    } catch (err) { error(err); } finally { busy = false; refresh(); }
  }
  function button(key, run, data = {}, text = geoLabel(key)) {
    const node = el("button", { type: "button", text, dataset: data });
    node.addEventListener("click", run);
    return node;
  }
  function bindField(form, key, caption, options) {
    const control = options ? el("select") : el("input", { type: "text",
      attrs: { autocomplete: "off", spellcheck: false, maxlength: key === "expression" ? 512 : 96 } });
    control.dataset.geoField = key;
    if (options) for (const entry of options) {
      const [value, text] = Array.isArray(entry) ? entry : [entry, entry];
      control.append(el("option", { value, text }));
    }
    control.value = String(draft[key] ?? "");
    const update = () => {
      draft[key] = control.value;
      if (tool === "appearance" && key === "ref0") setAppearance(control.value);
      if (tool === "move" && key === "ref0") {
        const point = figure.objects.find(o => o.id === control.value);
        if (point) { draft.x = String(point.x); draft.y = String(point.y); }
      }
      for (const view of visible()) {
        for (const other of view.controls.querySelectorAll("[data-geo-field]")) {
          if (other !== control && Object.hasOwn(draft, other.dataset.geoField)) other.value = String(draft[other.dataset.geoField]);
        }
      }
    };
    control.addEventListener("input", update); control.addEventListener("change", update);
    form.append(el("label", { className: "geo-field" }, [el("span", { text: caption }), control]));
  }
  function fields(panel) {
    const form = el("form", { className: "geo-form" });
    const field = (k, caption = geoLabel(k), options) => bindField(form, k, caption, options);
    form.addEventListener("submit", e => { e.preventDefault(); submit(); });
    if (isObject()) field("id", geoLabel("name"));
    if (["point","move","tracePoint"].includes(tool)) { field("x"); field("y"); }
    if (tool === "function") {
      field("expression", "y = f(x)"); field("x", "xₘᵢₙ"); field("y", "xₘₐₓ");
    }
    for (const [i, type] of refTypes().entries()) {
      const extra = type === "p" ? pendingPoints.map(p => p.id) : [];
      field("ref" + i, geoLabel("refs") + " · " + localizeDigits(String(i + 1)), [
        ["", "—"], ...ids(type).concat(extra),
      ]);
    }
    if (tool === "polygon" && draft.count < 64) form.append(button("next", () => {
      draft["ref" + draft.count] = ""; draft.count++; refresh();
    }, { geoAction: "next" }));
    if (Object.hasOwn(geoParameters, tool)) {
      const label = { attached: geoLabel("parameter"), regular: "n", rotate: "θ (°)", lockAngle: "θ (°)", dilate: "k" }[tool];
      field("value", label || geoLabel("value"));
    }
    if (["intersection", "tangent"].includes(tool)) field("branch", geoLabel("branch"), [["0", localizeDigits("1")], ["1", localizeDigits("2")]]);
    if (tool === "expression") field("expression");
    if (tool === "unlock") field("constraint", geoLabel("constraints"),
      figure.constraints.map((c, i) => [String(i), geoLabel(c.kind) + " · " + c.refs.join(", ")]));
    if (["record", "play"].includes(tool)) {
      field("driver", geoLabel("driver"), figure.objects.filter(o => o.kind === "attached").map(o => o.id));
      field("trace", geoLabel("trace"), ids("p"));
      field("steps"); field("start"); field("end");
    }
    if (tool === "exportLists") field("startList");
    if (tool === "exportSheet") field("startCell");
    if (tool === "appearance") {
      field("visible", t("graph.visible"), [["yes",t("palette.stateOn")],["no",t("palette.stateOff")]]);
      field("color",t("graph.color"),[["","—"],...Array.from({length:6},(_,i)=>["curve"+(i+1),localizeDigits(String(i+1))])]);
      field("label",t("bundle.text"));
    }
    if (tool === "save") field("name");
    if (tool === "load") field("name", geoLabel("saved"), names());
    const apply = el("button", { type: "submit", text: geoLabel("apply"), dataset: { geoAction: "apply" } });
    form.append(apply); panel.append(form);
  }
  function drawControls(v) {
    const groups = el("div", { className: "geo-toolbar", attrs: { role: "group", "aria-label": t("sci.tools") } });
    for (const [i, key] of Object.keys(geoGroups).entries()) {
      const b = button(key, () => openGroup(key), { geoGroup: key });
      b.setAttribute("aria-pressed", String(group === key));
      b.dataset.option = String(i + 1);
      groups.append(b);
    }
    v.toolbar.replaceChildren(groups);
    const panel = v.controls;
    panel.replaceChildren();
    if (!group) return;
    const heading = el("div", { className: "geo-panel-heading" }, [
      el("strong", { text: geoLabel(tool || group) }),
      button("close", () => { close(); clearMessage(); refresh(); }, { geoAction: "close" }, "×"),
    ]);
    heading.lastChild.setAttribute("aria-label", geoLabel("close"));
    panel.append(heading);
    if (!tool) {
      const list = el("div", { className: "geo-options" });
      const pageLength = 20, items = v.companion ? geoGroups[group] : geoGroups[group].slice(optionPage * pageLength, (optionPage + 1) * pageLength);
      items.forEach((op, i) => {
        const n = "123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"[i];
        const b = button(op, () => choose(group, op), { geoTool: op }, localizeDigits(n) + " · " + geoLabel(op));
        if ((op === "undo" && !undo.length) || (op === "redo" && !redo.length)) b.disabled = true;
        list.append(b);
      });
      if (!v.companion && geoGroups[group].length > pageLength) {
        const next = optionPage === 0;
        list.append(button("next", () => { optionPage = next ? 1 : 0; refresh(); }, { geoAction: "page" }, t(next ? "db.next" : "db.previous")));
      }
      panel.append(list);
    } else fields(panel);
  }
  function renderTable(v) {
    v.table.replaceChildren();
    if (!recording || (!v.companion && tab !== "animationTable" && !recording.rows.length)) return;
    const table = el("table", { className: "geo-table", dataset: { geoTable: "" }, attrs: { dir: "ltr" } });
    const head = el("tr"), body = el("tbody");
    ["t", ...figure.measures.map((_, i) => "@" + (i + 1))].forEach(k => head.append(el("th", { text: k, attrs: { scope: "col" } })));
    table.append(el("caption", { text: geoLabel("table") }), el("thead", {}, [head]), body);
    for (const row of recording.rows) {
      body.append(el("tr", {}, row.map(value => el("td", {
        text: geometryDisplay(value), dataset: { value: value ?? "" },
      }))));
    }
    v.table.append(table);
  }
  function updateReadings(v) {
    const active = scene.objects.find(o => selection.includes(o.id));
    const readings = figure.measures.map((m, i) => {
      const value = scene.values[i];
      const label = "@" + (i + 1) + "  " + (m.expression || geoLabel(m.kind) + " " + (m.refs || []).join(", "));
      return el("div", { className: "geo-reading" }, [
        el("span", { text: label }), el("output", { text: geometryDisplay(value) + (m.kind === "angle" ? "°" : ""),
          dataset: { geoValue: String(i), value: value ?? "" } }),
      ]);
    });
    for (const [i, c] of figure.constraints.entries()) {
      const label = geoLabel("lock" + c.kind[0].toUpperCase() + c.kind.slice(1)) + " · " + c.refs.join(", ");
      readings.push(el("div", { className: "geo-reading", dataset: { geoConstraint: String(i) } },
        [el("span", { text: label }), el("output", { text: Number.isFinite(c.value) ? geometryDisplay(c.value) + (c.kind === "angle" ? "°" : "") : "✓" })]));
    }
    v.readings.replaceChildren(...readings);
    if (active) {
      const [p] = active.points;
      v.selected.textContent = geoLabel("selected") + " · " + selection.join(", ") + (p && active.kind === "point"
        ? "   (" + p.map(geometryDisplay).join(", ") + ")" : "");
    } else v.selected.textContent = figure.objects.length ? geoLabel("drag") : "";
    v.title.textContent = name || geoLabel("app");
    v.count.textContent = geoLabel("objects") + " · " + localizeDigits(String(figure.objects.length));
  }
  function paint() {
    const pending = pendingPoints.map(o => ({ id: o.id, kind: "point", points: [[o.x, o.y]] }));
    const display = pending.length ? { ...scene, objects: [...scene.objects, ...pending] } : scene;
    const pickedIds = tool ? refTypes().map((_, i) => draft["ref" + i]).filter(Boolean) : selection;
    for (const v of visible()) {
      paintGeometry(v.svg, display, figure, camera, pickedIds, pointer, recording, v.companion);
      updateReadings(v);
    }
  }
  function refresh() {
    for (const v of visible()) {
      drawControls(v); renderTable(v);
      v.root.dataset.geoTab = tab;
      v.root.dataset.geoPanel = tool ? "form" : group ? "menu" : "closed";
    }
    paint(); updateStatus();
  }
  function pickedObject(id, point) {
    if (busy || drag) return;
    stop(); pointer = point;
    if (!tool) {
      selection = id ? (selection.includes(id) ? selection.filter(s => s !== id) : [...selection.slice(-7), id]) : [];
      paint(); return;
    }
    if (tool === "point") {
      [draft.x, draft.y] = point.map(String); submit(); return;
    }
    if (tool === "polygon" && picked >= 3 && id === draft.ref0) { submit(); return; }
    const refs = refTypes(), type = refs[picked];
    if (!type) { paint(); return; }
    if (!id && type === "p" && group === "draw") {
      id = uniqueId(true, [...figure.objects, ...pendingPoints, { id: draft.id }]);
      pendingPoints.push({ id, kind: "point", x: point[0], y: point[1] });
    }
    if (!ids(type).includes(id) && !pendingPoints.some(o => o.id === id && type === "p")) return;
    draft["ref" + picked++] = id;
    if (picked >= refs.length && tool !== "polygon" && (group === "draw" || group === "construct") &&
        !["regular", "attached", "tangent", "intersection"].includes(tool)) { submit(); return; }
    if (tool === "polygon" && picked >= draft.count && draft.count < 64) draft.count++;
    refresh();
  }
  function finishPolygon() {
    if (tool !== "polygon") return;
    while (draft.count > 3 && !draft["ref" + (draft.count - 1)]) draft.count--;
  }
  function pointerEvents(svg) {
    let gesture = null, pinch = null;
    const touches = new Map();
    const midpoint = () => {
      const [a,b] = [...touches.values()];
      return { clientX:(a[0]+b[0])/2, clientY:(a[1]+b[1])/2, span:Math.hypot(b[0]-a[0],b[1]-a[1]) };
    };
    svg.addEventListener("pointerdown", event => {
      if (busy || drag || event.button !== 0) return;
      if (event.pointerType === "touch" && !tool && touches.size < 2) {
        touches.set(event.pointerId,[event.clientX,event.clientY]);
        if (touches.size === 2) {
          const mid = midpoint();
          pinch = { original:{...camera}, anchor:geometryPointer(svg,mid,camera), span:mid.span };
          gesture = null; svg.setPointerCapture(event.pointerId); return;
        }
      }
      if (gesture) return;
      stop();
      const pos = geometryPointer(svg, event, camera);
      if (!pos) return;
      const id = event.target.closest("[data-geo-object]")?.dataset.geoObject;
      gesture = { id, pos, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY,
        movable: !tool && figure.objects.some(o => o.id === id && o.kind === "point") };
      svg.setPointerCapture(event.pointerId);
      svg.focus({ preventScroll: true });
    });
    svg.addEventListener("pointermove", event => {
      if (touches.has(event.pointerId)) touches.set(event.pointerId,[event.clientX,event.clientY]);
      if (pinch && touches.size===2) {
        const mid=midpoint();
        if (!pinch.span || !pinch.anchor) return;
        camera.scale=Math.max(1e-6,Math.min(1e6,pinch.original.scale*mid.span/pinch.span));
        const target=geometryPointer(svg,mid,camera);
        if (target) { camera.x+=pinch.anchor[0]-target[0]; camera.y+=pinch.anchor[1]-target[1]; paint(); }
        return;
      }
      if (!gesture || gesture.pointerId !== event.pointerId) return;
      if (!tool && !gesture.id && event.pointerType === "touch") {
        if (!gesture.panning && Math.hypot(event.clientX-gesture.startX,event.clientY-gesture.startY)<4) return;
        const target=geometryPointer(svg,event,camera);
        if (target) { camera.x+=gesture.pos[0]-target[0]; camera.y+=gesture.pos[1]-target[1]; gesture.panning=true; paint(); }
        return;
      }
      if (!gesture.movable) return;
      if (!drag && Math.hypot(event.clientX - gesture.startX, event.clientY - gesture.startY) < 2) return;
      const point = geometryPointer(svg, event, camera);
      if (!point) return;
      if (!drag) {
        drag = { original: figure, request: null, pending: null, result: null };
        selection = [gesture.id]; clearMessage(); recording = null;
      }
      queueDrag({ id: gesture.id, x: point[0], y: point[1] });
    });
    async function finish(event, cancel) {
      touches.delete(event.pointerId);
      if (pinch) {
        if (svg.hasPointerCapture(event.pointerId)) svg.releasePointerCapture(event.pointerId);
        if (!touches.size) { pinch=null; changed(); }
        return;
      }
      if (!gesture || gesture.pointerId !== event.pointerId) return;
      const { id, pos, panning } = gesture;
      gesture = null;
      if (svg.hasPointerCapture(event.pointerId)) svg.releasePointerCapture(event.pointerId);
      if (drag) {
        const thread = drag, end = geometryPointer(svg, event, camera);
        if (!cancel && end) queueDrag({ id, x: end[0], y: end[1] });
        await thread.pending;
        if (thread.result && !cancel) { remember(thread.original); install(thread.original, thread.result); }
        else scene = baseScene;
        drag = null; refresh(); return;
      }
      if (panning) changed(); else if (!cancel) pickedObject(id, pos);
    }
    svg.addEventListener("pointerup", e => finish(e, false));
    svg.addEventListener("pointercancel", e => finish(e, true));
  }
  function queueDrag(move) {
    const thread = drag;
    thread.request = move;
    if (thread.pending) return;
    thread.pending = (async () => {
      while (thread.request) {
        const current = thread.request; thread.request = null;
        try {
          const result = await call("scene", { ...thread.original, drag: current });
          thread.result = result; scene = result; clearMessage(); paint(); updateStatus();
        } catch (err) { error(err); }
      }
      thread.pending = null;
    })();
  }
  function mount(host, companion) {
    let v = views.get(companion);
    if (!v) {
      const root = el("section", { className: "geo-app " + (companion ? "geo-companion" : "geo-lcd"), attrs: { "aria-label": geoLabel("app") } });
      const title = el(companion ? "h2" : "strong"), count = el("span");
      const header = el("header", { className: "geo-header" }, [title, count]);
      const toolbar = el("nav", { attrs: { "aria-label": geoLabel("app") } });
      const svg = geometryCanvas(), selected = el("output", { className: "geo-selection" });
      const controls = el("div", { className: "geo-controls" }), readings = el("div", { className: "geo-readings", attrs: { "aria-label": geoLabel("measurements") } });
      const table = el("div", { className: "geo-table-wrap" }), status = el("output", { className: "geo-status", attrs: { "aria-live": "polite" } });
      root.append(header, toolbar, svg, selected, controls, status, readings, table);
      pointerEvents(svg);
      v = { root, companion, title, count, toolbar, controls, svg, selected, readings, table, status };
      views.set(companion, v);
    }
    if (v.root.parentElement !== host) host.replaceChildren(v.root);
    refresh();
  }
  function move(key) {
    if (drag || busy) return true;
    const active = document.activeElement;
    if (active?.matches("input,select,textarea") && active.closest(".geo-app")) return false;
    const canvasFocused = active?.matches(".geo-canvas");
    if (!canvasFocused && key === "exe" && tool) { finishPolygon(); submit(); return true; }
    if (!canvasFocused && (tool || group || active?.closest(".geo-app button"))) return false;
    if (key === "plus" || key === "minus") { zoom(key === "plus" ? 1.5 : 1 / 1.5); paint(); return true; }
    const d = { left: [-1, 0], right: [1, 0], up: [0, 1], down: [0, -1] }[key];
    if (d) {
      const start = pointer || [camera.x, camera.y], step = 8 / camera.scale;
      pointer = [start[0] + d[0] * step, start[1] + d[1] * step]; paint(); return true;
    }
    if (/^[1-9]$/.test(key)) {
      const cell = Number(key) - 1;
      pointer = [camera.x + (cell % 3 - 1) * 210 / camera.scale, camera.y + (Math.floor(cell / 3) - 1) * 120 / camera.scale];
      paint(); return true;
    }
    if (key === "ok" || key === "exe") {
      const pos = pointer || [camera.x, camera.y], nearby = [...scene.objects, ...pendingPoints.map(o => ({
        id: o.id, kind: "point", points: [[o.x, o.y]],
      }))].filter(o => o.kind === "point" && !figure.objects.find(item=>item.id===o.id)?.hidden).map(o => ({
        id: o.id, distance: Math.hypot(o.points[0][0] - pos[0], o.points[0][1] - pos[1]) * camera.scale,
      })).sort((a, b) => a.distance - b.distance);
      const svg = canvasFocused ? active : views.get(false)?.svg, matrix = svg?.getScreenCTM();
      const actual = matrix && new DOMPoint(320 + (pos[0] - camera.x) * camera.scale, 180 - (pos[1] - camera.y) * camera.scale).matrixTransform(matrix);
      const object = actual && document.elementsFromPoint(actual.x, actual.y).find(node => svg.contains(node) && node.closest("[data-geo-object]"));
      pickedObject(nearby[0]?.distance <= 12 ? nearby[0].id : object?.closest("[data-geo-object]")?.dataset.geoObject, pos);
      return true;
    }
    return false;
  }
  return {
    documentName: () => name,
    tools: menu, move, calculate() { finishPolygon(); return submit(); },
    back() {
      if (playback) { stop(); paint(); return true; }
      if (tool || group || selection.length) { close(); selection = []; clearMessage(); refresh(); return true; }
      if (tab !== "canvas") { changeTab("canvas"); return true; }
      return false;
    },
    render(host, nextTab) { tab = nextTab; mount(host, false); },
    renderCompanion(host) { mount(host, true); },
    unmount() { stop(); },
    capture() {
      const revision = storedRaw && JSON.parse(storedRaw).revision;
      const serialized = JSON.stringify({ figure, animation, name, revision, camera });
      const fields = {};
      for (let i = 0; i < serialized.length; i += 4096) fields["part" + i / 4096] = serialized.slice(i, i + 4096);
      return { fields };
    },
    async restore(data) {
      try {
        const fields = data.fields || {}, raw = Object.keys(fields).map((_, i) => fields["part" + i]).join("");
        if (!raw) return;
        const saved = JSON.parse(raw);
        busy = true;
        const result = await call("scene", saved.figure);
        install(saved.figure, result); animation = saved.animation;
        const view = saved.camera;
        if (view && [view.x, view.y, view.scale].every(Number.isFinite) && view.scale >= 1e-6 && view.scale <= 1e6) camera = view;
        name = String(saved.name || "");
        if (name) {
          const current = localStorage.getItem(geoStoragePrefix + name), doc = current && JSON.parse(current);
          if (doc?.version === 1 && (saved.revision ? doc.revision === saved.revision :
            JSON.stringify(doc.figure) === JSON.stringify(figure))) storedRaw = current;
        }
      } catch (err) { error(err); } finally { busy = false; refresh(); }
    },
  };
}
