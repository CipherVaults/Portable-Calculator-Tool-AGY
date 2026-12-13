// Work in canvas CSS pixels. Each LCD, companion and export has its own layout.
export function paintTraceLabels(ctx, {pins, active, readout, formulas, width, height, px, py, palette, textSize}) {
  if (!pins.length || width <= 0 || height <= 0) return;
  const project = ([x, y]) => ({x:px(x), y:py(y)});
  const visible = p => p.x >= 0 && p.x <= width && p.y >= 0 && p.y <= height;
  const marks = pins.map(pin => ({...pin, ...project(pin.point)})).filter(visible);
  if (!marks.length) return;

  const keepClear = ({x, y}) => ({x:x - 4, y:y - 4, width:8, height:8});
  const occupied = [readout, formulas].filter(Boolean).concat(marks.map(keepClear));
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
