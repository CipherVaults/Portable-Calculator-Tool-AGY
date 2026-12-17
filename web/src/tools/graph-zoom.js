/* A region is a pair of fractions of the original view. The instrument
   and the enlarged plot can have different sizes, even during a gesture. */
function zoomUnit(value) {
  return Math.max(0, Math.min(1, value));
}
function zoomAlong(lo, hi, fraction) {
  if (fraction === 0) return lo;
  if (fraction === 1) return hi;
  // Interpolating from the nearer end also preserves a small edge of a
  // strongly asymmetric range.
  return fraction < 0.5 ? lo + (hi - lo) * fraction : hi - (hi - lo) * (1 - fraction);
}
export function zoomCoordinates(view, [u, v]) {
  return [zoomAlong(view.xMin, view.xMax, zoomUnit(u)),
    zoomAlong(view.yMax, view.yMin, zoomUnit(v))];
}
export function validZoomView(view) {
  return ["x", "y"].every(axis => {
    const lo = view[axis + "Min"], hi = view[axis + "Max"];
    return Number.isFinite(lo) && Number.isFinite(hi) && hi > lo && Number.isFinite(hi - lo);
  });
}
export function zoomRegion(view, start, end) {
  // Returning to a tapped column with the cursor keys can leave a few
  // floating-point bits of separation. It is still a line, not a box.
  if (Math.abs(start[0]-end[0]) < 1e-10 || Math.abs(start[1]-end[1]) < 1e-10) return null;
  const [x, y] = zoomCoordinates(view, start);
  const [a, b] = zoomCoordinates(view, end);
  const next = { xMin:Math.min(x,a), xMax:Math.max(x,a), yMin:Math.min(y,b), yMax:Math.max(y,b) };
  return validZoomView(next) ? next : null;
}
export function zoomEqualUnits(view, width, height) {
  if (!validZoomView(view) || !(width > 0 && height > 0)) return null;
  const middle = view.xMin + (view.xMax - view.xMin) / 2;
  const span = (view.yMax - view.yMin) * (width / height);
  const next = { ...view, xMin:middle - span / 2, xMax:middle + span / 2 };
  return validZoomView(next) ? next : null;
}

export function createRegionZoom(view, changed, finish) {
  const state = { start:null, cursor:[0.5, 0.5], invalid:false };
  let gesture = null;
  function point(cursor) {
    state.cursor = cursor;
    state.invalid = false;
    changed();
  }
  function confirm() {
    if (!state.start) {
      state.start = state.cursor;
      changed();
      return;
    }
    const next = zoomRegion(view, state.start, state.cursor);
    if (next) finish(next);
    else {
      state.invalid = true;
      changed();
    }
  }
  function cancelDrag() {
    if (!gesture) return;
    Object.assign(state, gesture.before);
    gesture = null;
    changed();
  }
  function back() {
    if (gesture) return cancelDrag();
    if (!state.start) return finish(null);
    const first = state.start;
    state.start = null;
    point(first);
  }
  function key(name) {
    if (gesture) return;
    if (name === "ok" || name === "exe") return confirm();
    const [u, v] = state.cursor;
    // A full key traverse is forty steps on either axis. Round numerical
    // drift at the endpoints so a closed trip returns to the same cell.
    const step = (x, direction) => zoomUnit(Math.round((x + direction / 40) * 1e12) / 1e12);
    if (name === "left" || name === "right") point([step(u, name === "left" ? -1 : 1), v]);
    if (name === "up" || name === "down") point([u, step(v, name === "up" ? -1 : 1)]);
  }
  function bind(canvas, current) {
    const active = () => canvas.isConnected && current();
    const position = e => {
      const r = canvas.getBoundingClientRect();
      if (!(r.width > 0 && r.height > 0)) return null;
      return [zoomUnit((e.clientX - r.left) / r.width), zoomUnit((e.clientY - r.top) / r.height)];
    };
    const dragging = e => gesture?.canvas === canvas && gesture.id === e.pointerId;
    function update(e) {
      if (!dragging(e)) return;
      const cursor = position(e);
      if (!active() || !cursor) return cancelDrag();
      if (Math.hypot(e.clientX - gesture.x, e.clientY - gesture.y) >= 5) {
        if (!state.start) state.start = gesture.origin;
        gesture.moved = true;
      }
      point(gesture.moved ? cursor : gesture.origin);
    }
    canvas.addEventListener("pointerdown", e => {
      if (!active() || e.button !== 0) return;
      // A second finger cancels this drag. Neither release chooses a corner.
      if (gesture || !e.isPrimary) return cancelDrag();
      const origin = position(e);
      if (!origin) return;
      canvas.setPointerCapture(e.pointerId);
      gesture = { canvas, id:e.pointerId, origin, x:e.clientX, y:e.clientY,
        before:{ ...state }, moved:false };
      point(origin);
    });
    canvas.addEventListener("pointermove", update);
    canvas.addEventListener("pointerup", e => {
      update(e);
      if (!dragging(e)) return;
      gesture = null;
      confirm();
    });
    for (const name of ["pointercancel", "lostpointercapture"])
      canvas.addEventListener(name, e => { if (dragging(e)) cancelDrag(); });
    canvas.addEventListener("keydown", e => {
      if (!active() || e.isComposing || e.ctrlKey || e.altKey || e.metaKey || e.defaultPrevented) return;
      const command = { ArrowLeft:"left", ArrowRight:"right", ArrowUp:"up", ArrowDown:"down",
        Enter:"ok", " ":"ok", Escape:"back" }[e.key];
      if (!command) return;
      e.preventDefault();
      if (command === "back") { if (!e.repeat) back(); }
      else if (command !== "ok" || !e.repeat) key(command);
    });
  }
  return { state, key, back, bind, cancelDrag };
}

export function paintRegionZoom(ctx, { start, cursor }, width, height, palette) {
  const x = cursor[0] * width, y = cursor[1] * height;
  const size = Math.max(5, Math.min(9, width / 42));
  ctx.save();
  if (start) {
    const left = start[0] * width, top = start[1] * height;
    ctx.beginPath();
    ctx.rect(0, 0, width, height);
    ctx.rect(left, top, x - left, y - top);
    ctx.fillStyle = palette.bg;
    ctx.globalAlpha = 0.58;
    ctx.fill("evenodd");
    ctx.globalAlpha = 1;
    ctx.strokeStyle = palette.bg;
    ctx.lineWidth = 3;
    ctx.strokeRect(left, top, x - left, y - top);
    ctx.strokeStyle = palette.axis;
    ctx.lineWidth = 1.35;
    ctx.setLineDash([5, 3]);
    ctx.strokeRect(left, top, x - left, y - top);
    ctx.setLineDash([]);
    ctx.fillStyle = palette.axis;
    ctx.fillRect(left - 3, top - 3, 6, 6);
  }
  ctx.beginPath();
  ctx.moveTo(x - size, y); ctx.lineTo(x + size, y);
  ctx.moveTo(x, y - size); ctx.lineTo(x, y + size);
  for (const [width, color] of [[4, palette.bg], [2, palette.axis]]) {
    ctx.lineWidth = width;
    ctx.strokeStyle = color;
    ctx.stroke();
  }
  ctx.restore();
}


// Treat a drag as a proposal. A browser scroll, interrupted capture or
// app switch must leave both saved bounds and Previous window unchanged.
export function bindPlotGesture(canvas, { active, currentView, preview, commit, tap }) {
  const points = new Map();
  let origin, anchor, pending, moved = false;
  function position() {
    const [a, b = a] = points.values();
    return { x:(a[0]+b[0])/2, y:(a[1]+b[1])/2, span:Math.hypot(a[0]-b[0],a[1]-b[1]) };
  }
  function discard() {
    const ids = [...points.keys()];
    points.clear();
    for (const id of ids) if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
    if (pending) preview(null);
    origin = anchor = pending = null;
    moved = false;
  }
  function down(e) {
    if (!active() || e.button !== 0 || points.size >= 2) return;
    if (points.size && origin !== currentView()) return discard();
    if (!points.size) origin = currentView();
    points.set(e.pointerId,[e.clientX, e.clientY]);
    canvas.setPointerCapture(e.pointerId);
    anchor = { ...position(), view:pending || origin };
    if (points.size === 2) moved = true;
  }
  function move(e) {
    if (!points.has(e.pointerId)) return;
    const rect = canvas.getBoundingClientRect();
    if (!active() || origin !== currentView() || !(rect.width > 0 && rect.height > 0)) return discard();
    points.set(e.pointerId, [e.clientX, e.clientY]);
    const p = position();
    if (!moved && Math.hypot(p.x-anchor.x, p.y-anchor.y) < 4) return;
    moved = true;
    const ratio = anchor.span && p.span ? Math.max(.02, Math.min(50, anchor.span/p.span)) : 1;
    const w = anchor.view, dx = w.xMax - w.xMin, dy = w.yMax - w.yMin;
    const xMin = w.xMin + dx * ((anchor.x-rect.left) - ratio * (p.x-rect.left)) / rect.width;
    const yMax = w.yMax - dy * ((anchor.y-rect.top) - ratio * (p.y-rect.top)) / rect.height;
    const proposal = { xMin, xMax:xMin+dx*ratio, yMax, yMin:yMax-dy*ratio };
    if (!validZoomView(proposal)) return discard();
    pending = proposal;
    preview(proposal);
  }
  function finish(e) {
    move(e);
    if (!points.delete(e.pointerId)) return;
    if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
    if (points.size) {
      anchor = { ...position(), view:pending || origin };
      return;
    }
    const click = !moved, next = pending;
    discard();
    if (click) tap(e);
    else if (next) commit(next);
  }
  canvas.addEventListener("pointerdown", down);
  canvas.addEventListener("pointermove", move);
  canvas.addEventListener("pointerup", finish);
  for (const name of ["pointercancel", "lostpointercapture"])
    canvas.addEventListener(name, e => { if (points.has(e.pointerId)) discard(); });
}
