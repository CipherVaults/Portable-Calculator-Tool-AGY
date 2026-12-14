// Work in canvas CSS pixels. Each LCD, companion and export has its own layout.
export function paintTraceLabels(ctx, {pins, active, readout, formulas, ticks = [], width, height, px, py, palette, textSize}) {
  if (!pins.length || width <= 0 || height <= 0) return;
  const project = ([x, y]) => ({x:px(x), y:py(y)});
  const visible = p => p.x >= 0 && p.x <= width && p.y >= 0 && p.y <= height;
  const marks = pins.map(pin => ({...pin, ...project(pin.point)})).filter(visible);
  if (!marks.length) return;

  const keepClear = ({x, y}) => ({x:x - 4, y:y - 4, width:8, height:8});
  const occupied = [readout, formulas, ...ticks].filter(Boolean).concat(marks.map(keepClear));
  const cursor = active && project(active);
  if (cursor && visible(cursor)) occupied.push(keepClear(cursor));
  const overlaps = (a, b, gap = 2) => a.x < b.x + b.width + gap && b.x < a.x + a.width + gap &&
    a.y < b.y + b.height + gap && b.y < a.y + a.height + gap;
  const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
  const directions = [[1,-1], [-1,-1], [1,1], [-1,1], [0,-1], [0,1], [1,0], [-1,0]];
  const size = Math.max(9, textSize);
  const h = Math.ceil(size) + 5;

  // Give earlier pins first choice. Reserve every marker before placing text,
  // so adding a pin only displaces a label if the two would collide.
  function place({x, y, label}) {
    // A single canvas fillText can visually exchange x and y when both
    // use Arabic-Indic digits, even on an LTR canvas. Advance each run
    // from the physical left and keep the minus signs with their values.
    const runs = label.match(/[٠-٩۰-۹]+|[^٠-٩۰-۹]+/g).map(text => ({ text, width:ctx.measureText(text).width }));
    const advance = runs.reduce((sum, run) => sum + run.width, 0);
    const w = Math.ceil(advance) + 8;
    if (w + 4 > width || h + 4 > height) return;
    for (const gap of [8, 8 + h, 8 + 2 * h]) {
      for (const [dx, dy] of directions) {
        const left = clamp(x + dx * (gap + w / 2) - w / 2, 2, width - w - 2);
        const top = clamp(y + dy * (gap + h / 2) - h / 2, 2, height - h - 2);
        const box = {x:left, y:top, width:w, height:h};
        if (occupied.some(r => overlaps(box, r))) continue;
        const endX = clamp(x, left, left + w), endY = clamp(y, top, top + h);
        const leader = {x:Math.min(x, endX), y:Math.min(y, endY), width:Math.abs(endX - x), height:Math.abs(endY - y)};
        if (occupied.some(r => overlaps(leader, r, 0) && !(
          x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height
        ))) continue;
        occupied.push(box, leader);
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(endX, endY);
        ctx.stroke();
        ctx.beginPath();
        ctx.roundRect(left, top, w, h, 3);
        ctx.fillStyle = palette.bg;
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = palette.textPrimary;
        let pen = left + (w - advance) / 2;
        for (const run of runs) {
          ctx.fillText(run.text, pen + run.width / 2, top + h / 2);
          pen += run.width;
        }
        return;
      }
    }
  }

  ctx.save();
  ctx.font = size + "px " + palette.fontMono;
  ctx.direction = "ltr";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.strokeStyle = palette.textMuted;
  ctx.lineWidth = 1;
  for (const pin of marks) place(pin);
  // Keep the true graph coordinate even at a viewport edge. A crowded
  // point still has its marker when there is no safe space for its label.
  ctx.strokeStyle = palette.bg;
  ctx.lineWidth = 1.5;
  for (const {x, y, color} of marks) {
    ctx.beginPath();
    ctx.arc(x, y, 3.5, 0, 2 * Math.PI);
    ctx.fillStyle = palette.curves[color] || palette.textPrimary;
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
}

// Find open space in the plot before drawing text. Clip each segment to the
// band, including segments with both endpoints outside the band. The same
// projection works for rows or columns. Never read pixels back from the GPU.
function plotBand({ paths, px, py, width, height, avoid }, start, size, column = false) {
  const length = column ? height : width;
  const columns = Math.min(512, Math.floor(length)), scale = length / columns;
  const used = new Uint8Array(columns);
  const top = start - 2, bottom = start + size + 2;
  function block(a, b) {
    const start = Math.max(0, Math.floor((Math.min(a,b) - 2) / scale));
    const end = Math.min(columns, Math.ceil((Math.max(a,b) + 2) / scale));
    if (start < end) used.fill(1, start, end);
  }
  for (const r of avoid) {
    if (!r) continue;
    if (column) {
      if (r.x <= bottom && r.x + r.width >= top) block(r.y, r.y + r.height);
    } else if (r.y <= bottom && r.y + r.height >= top) block(r.x, r.x + r.width);
  }
  const projectAcross = column ? px : py, projectAlong = column ? py : px;
  const along = column ? 1 : 0, across = 1 - along;
  for (const path of paths) {
    if (path.length < 2) continue;
    let y1 = projectAcross(path[0][across]);
    for (let i = 1; i < path.length; i++) {
      const y0 = y1;
      y1 = projectAcross(path[i][across]);
      if ((y1 < top && y0 < top) || (y1 > bottom && y0 > bottom)) continue;
      // Most segments miss this band. Only project their other coordinate
      // when clipping is necessary, including lines crossing both edges.
      const x0 = projectAlong(path[i-1][along]), x1 = projectAlong(path[i][along]);
      if (y1 === y0) block(x0,x1);
      else {
        const a = Math.max(top,Math.min(bottom,y0));
        const b = Math.max(top,Math.min(bottom,y1));
        block(x0 + (x1-x0) * ((a-y0) / (y1-y0)), x0 + (x1-x0) * ((b-y0) / (y1-y0)));
      }
    }
  }
  return { used, scale, columns };
}

// Prefer the familiar side of a tick. Try the opposite side if the plotted
// line crosses the number, and skip ticks that cannot be read without overlap.
export function paintPlotTicks(ctx, scene, ticks, draw = (text, x, y) => ctx.fillText(text, x, y)) {
  const {width, height, textSize, palette, avoid, py} = scene;
  const h = Math.ceil(textSize) + 1;
  if (width < 20 || height < h + 4 || !ticks.length) return;
  ctx.save();
  ctx.fillStyle = palette.textMuted;
  ctx.font = textSize + "px " + palette.fontMono;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.direction = "ltr";
  const measured = ticks.map(t => ({...t, width:Math.ceil(ctx.measureText(t.text).width)}));
  const yWidth = Math.max(0, ...measured.filter(t => !t.horizontal).map(t => t.width));
  const axis = py(0);
  const inset = 3 + width / 512;
  // Keep vertical marks next to their own axis, or on the inside edge
  // when zero lies outside the viewing window.
  const column = Math.max(0, Math.min(width, scene.px(0)));
  const left = column - yWidth - inset, right = column + inset;
  const below = Math.min(height - h - 1, Math.max(1, axis + 3));
  const above = Math.max(1, Math.min(height - h - 1, axis - h - 3));
  const bands = new Map();
  for (const { horizontal, at, width:w, text } of measured) {
    const candidates = horizontal
      ? [[at+inset, below], [at-w-inset, below], [at+inset, above], [at-w-inset, above]]
      : [[left + yWidth-w, at-h-2], [left + yWidth-w, at+2], [right, at-h-2], [right, at+2]];
    for (const [x,y] of candidates) {
      if (x < 1 || x + w > width - 1 || y < 1 || y + h > height - 1) continue;
      if (avoid.some(r => r && x < r.x + r.width + 2 && y < r.y + r.height + 2 &&
        x+w+2 > r.x && y+h+2 > r.y)) continue;
      const k = horizontal ? y : x < column ? -1 : -2;
      if (!bands.has(k)) bands.set(k, horizontal
        ? plotBand(scene, y, h) : plotBand(scene, k === -1 ? left : right, yWidth, true));
      const {used, scale} = bands.get(k);
      const lo = horizontal ? x : y, hi = lo + (horizontal ? w : h);
      if (used.subarray(Math.floor(lo / scale), Math.ceil(hi / scale)).includes(1)) continue;
      draw(text, x, y + h/2);
      avoid.push({x,y,width:w,height:h});
      break;
    }
  }
  ctx.restore();
}

export function paintCurveLabels(ctx, scene, labels) {
  const {width, height, textSize, palette} = scene;
  if (!labels.length || width < 40 || height < 15) return null;
  const size = Math.max(9, textSize + .5);
  const line = Math.ceil(size + 2);
  if (height <= line + 6) return null;
  ctx.save();
  ctx.direction = "ltr";
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.font = "600 " + size + "px " + palette.fontUi;

  function fit(text, limit) {
    if (ctx.measureText(text).width <= limit) return text;
    const chars = Array.from(text);
    let low = 0, high = chars.length;
    while (low < high) {
      const i = Math.ceil((low + high) / 2);
      if (ctx.measureText(chars.slice(0,i).join("") + "…").width <= limit) low = i;
      else high = i - 1;
    }
    return chars.slice(0,low).join("") + "…";
  }
  const fitted = labels.map(({text}) => fit(text, width * .56));
  const widths = fitted.map(text => Math.ceil(ctx.measureText(text).width));
  const stackWidth = Math.max(...widths) + 6;
  const bands = new Map();
  function place(rows, bottom, start, wanted) {
    const h = rows * line + 2;
    if (h + 4 > height) return null;
    const y = bottom ? height - h - 2 : 2;
    const key = bottom ? -rows : rows;
    if (!bands.has(key)) bands.set(key, plotBand(scene, y, h));
    const {used, scale, columns} = bands.get(key);
    let best = null;
    for (let j = Math.max(2, Math.ceil(start / scale)); j < columns - 2;) {
      if (used[j]) { j++; continue; }
      const first = j;
      while (j < columns - 2 && !used[j]) j++;
      const space = Math.floor((j - first) * scale);
      if (!best || space > best.width)
        best = { x:first * scale, y, width:Math.min(space, wanted), height:h };
      if (space >= wanted) return best;
    }
    return best;
  }
  // Prefer a single stack, then shorter columns aligned to the same edge.
  // A wave crest can pass through the gap between two columns.
  let fallback = null;
  function layout() {
    for (let rows = labels.length; rows > 0; rows--) {
      for (const bottom of [false, true]) {
        const boxes = [];
        let start = 0;
        for (let j = 0; j < labels.length; j += rows) {
          const column = widths.slice(j, j + rows);
          const wanted = Math.max(...column) + 6;
          const box = place(column.length, bottom, start, wanted);
          if (!box) break;
          if (box.width < wanted) {
            if (rows === labels.length && (!fallback || box.width > fallback.width)) fallback = box;
            break;
          }
          boxes.push(box);
          start = box.x + box.width + 4;
        }
        if (boxes.length === Math.ceil(labels.length / rows)) return {rows, boxes};
      }
    }
    return null;
  }
  const result = layout();
  // An ellipsis is preferable to stretching text or concealing the plot.
  // The accessible description and companion keep the full expressions.
  if (!result && (!fallback || fallback.width < Math.min(stackWidth, 5 * size))) {
    ctx.restore();
    return null;
  }
  const {rows, boxes} = result || {rows:labels.length, boxes:[fallback]};
  ctx.lineJoin = "round";
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = palette.bg;
  labels.forEach(({color, text}, i) => {
    const box = boxes[Math.floor(i / rows)];
    const shown = result ? fitted[i] : fit(text, box.width - 6);
    const x = box.x + 3, y = box.y + 1 + (i % rows + .5) * line;
    ctx.fillStyle = color;
    ctx.strokeText(shown,x,y);
    ctx.fillText(shown,x,y);
  });
  ctx.restore();
  const first = boxes[0], last = boxes[boxes.length - 1];
  return { ...first, width:last.x + last.width - first.x };
}
