// Orthographic software rasterizer. Geometry comes from Rust; rotation only changes the projection.
const g3Buffers = new WeakMap();
const g3PaletteCache = new Map();

function g3Colors() {
  const root = document.documentElement;
  const key = [root.dataset.theme, root.dataset.contrast].join("/");
  if (g3PaletteCache.has(key)) return g3PaletteCache.get(key);
  const css = getComputedStyle(root);
  const color = (name) => css.getPropertyValue(name).trim();
  const colors = {
    paper: color("--graph-paper-bg"),
    grid: color("--graph-paper-grid-major"),
    box: color("--graph-paper-text"),
    ink: color("--graph-paper-axis"),
    curves: [1, 2, 3].map((n) => color("--spatial-object-" + n)),
    section: color("--spatial-section"),
    font: color("--font-mono"),
  };
  g3PaletteCache.set(key, colors);
  return colors;
}

function g3Rgb(css) {
  return [1, 3, 5].map((i) => parseInt(css.slice(i, i + 2), 16));
}

function g3Mix(a, b, amount) {
  const c = a.map((v, i) => Math.round(v * (1 - amount) + b[i] * amount));
  return (255 << 24) | (c[2] << 16) | (c[1] << 8) | c[0];
}

// Clip before projection so very large function values cannot generate unbounded loops.
function g3ClipLine(a, b, bounds) {
  let start = 0,
    end = 1;
  for (let axis = 0; axis < 3; axis++) {
    const delta = b[axis] - a[axis];
    if (delta === 0) {
      if (a[axis] < bounds[axis][0] || a[axis] > bounds[axis][1]) return null;
      continue;
    }
    const lower = (bounds[axis][0] - a[axis]) / delta,
      upper = (bounds[axis][1] - a[axis]) / delta;
    start = Math.max(start, Math.min(lower, upper));
    end = Math.min(end, Math.max(lower, upper));
    if (start > end) return null;
  }
  const at = (t) => a.map((v, i) => v * (1 - t) + b[i] * t);
  return [at(start), at(end)];
}

function g3ClipFace(face, bounds) {
  let polygon = face;
  for (let axis = 0; axis < 3; axis++) {
    for (const sign of [-1, 1]) {
      const output = [];
      for (let i = 0; i < polygon.length; i++) {
        const a = polygon[i],
          b = polygon[(i + 1) % polygon.length];
        const boundary = bounds[axis][sign > 0 ? 1 : 0];
        const da = (boundary - a[axis]) * sign,
          db = (boundary - b[axis]) * sign;
        if (da >= 0) output.push(a);
        if (da < 0 !== db < 0) {
          const t = da / (da - db);
          output.push(a.map((v, k) => v * (1 - t) + b[k] * t));
        }
      }
      polygon = output;
      if (!polygon.length) return [];
    }
  }
  return polygon;
}

export function g3Paint(canvas, scene) {
  const { width, height } = canvas.getBoundingClientRect();
  if (width < 2 || height < 2) return;
  const ratio = Math.min(window.devicePixelRatio || 1, 3);
  const w = Math.round(width * ratio),
    h = Math.round(height * ratio);
  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) return;
  let buf = g3Buffers.get(canvas);
  if (!buf || canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
    const image = ctx.createImageData(w, h);
    buf = { image, pixels: new Uint32Array(image.data.buffer), depth: new Float32Array(w * h) };
    g3Buffers.set(canvas, buf);
  }
  const { pixels, depth } = buf,
    palette = g3Colors();
  const bg = g3Rgb(palette.paper),
    ink = g3Rgb(palette.ink),
    bounds = scene.ranges,
    extent = Math.max(...bounds.map(([lo,hi])=>(hi-lo)/2));
  const center = bounds.map(([lo,hi])=>(lo+hi)/2);
  const inside = p => p.every((v,i)=>v >= bounds[i][0] && v <= bounds[i][1]);
  pixels.fill(g3Mix(bg, bg, 0));
  depth.fill(-Infinity);
  const { yaw, pitch, zoom } = scene.camera;
  const ca = Math.cos(yaw),
    sa = Math.sin(yaw),
    ce = Math.cos(pitch),
    se = Math.sin(pitch);
  const scale = (Math.min(w / 3.2, h / (scene.box ? 3.6 : 2.9)) * zoom) / extent;
  function project([x, y, z]) {
    x -= center[0]; y -= center[1]; z -= center[2];
    const along = x * ca + y * sa;
    return [w / 2 + scale * (y * ca - x * sa), h / 2 + scale * (along * se - z * ce), along * ce + z * se];
  }
  function edge(a, b, color, widthPx = 1, overlay = false) {
    if (!inside(a) || !inside(b)) {
      const clipped = g3ClipLine(a, b, bounds);
      if (!clipped) return;
      [a, b] = clipped;
    }
    let p = project(a),
      q = project(b);
    if (!p.every(Number.isFinite) || !q.every(Number.isFinite)) return;
    const offscreen = (v) => v[0] < 0 || v[0] > w || v[1] < 0 || v[1] > h;
    if (offscreen(p) || offscreen(q)) {
      let start = 0,
        end = 1;
      for (let axis = 0; axis < 2; axis++) {
        const max = axis ? h : w,
          delta = q[axis] - p[axis];
        if (!delta) {
          if (p[axis] < 0 || p[axis] > max) return;
          continue;
        }
        const t0 = -p[axis] / delta,
          t1 = (max - p[axis]) / delta;
        start = Math.max(start, Math.min(t0, t1));
        end = Math.min(end, Math.max(t0, t1));
        if (start > end) return;
      }
      const lerp = (t) => p.map((v, i) => v * (1 - t) + q[i] * t);
      [p, q] = [lerp(start), lerp(end)];
    }
    const n = Math.max(
      1,
      Math.min(Math.max(w, h) + 1, Math.ceil(Math.max(Math.abs(q[0] - p[0]), Math.abs(q[1] - p[1])))),
    );
    const radius = Math.max(0, Math.floor((widthPx * ratio) / 2));
    for (let i = 0; i <= n; i++) {
      const t = i / n,
        x = Math.round(p[0] + (q[0] - p[0]) * t),
        y = Math.round(p[1] + (q[1] - p[1]) * t);
      const z = p[2] + (q[2] - p[2]) * t + extent * 0.003;
      for (let row = Math.max(0, y - radius); row <= Math.min(h - 1, y + radius); row++) {
        for (let col = Math.max(0, x - radius); col <= Math.min(w - 1, x + radius); col++) {
          const index = row * w + col;
          if (overlay || z >= depth[index]) {
            pixels[index] = color;
            depth[index] = z;
          }
        }
      }
    }
  }
  function triangle(a, b, c, color, tint = false, edges = 0, wire = color) {
    if (![a, b, c].every((p) => p.every(Number.isFinite))) return;
    const dx1 = b[0] - a[0],
      dy1 = b[1] - a[1],
      dx2 = c[0] - a[0],
      dy2 = c[1] - a[1];
    const det = dx1 * dy2 - dx2 * dy1;
    if (Math.abs(det) < 1e-8) return;
    const loX = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0])));
    const hiX = Math.min(w - 1, Math.ceil(Math.max(a[0], b[0], c[0])));
    const loY = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1])));
    const hiY = Math.min(h - 1, Math.ceil(Math.max(a[1], b[1], c[1])));
    const du = dy2 / det,
      dv = -dy1 / det,
      dz1 = b[2] - a[2],
      dz2 = c[2] - a[2];
    const halfWidth = (0.5 * ratio) / Math.abs(det);
    const ab = edges & 1 ? Math.hypot(dx1, dy1) * halfWidth : -1;
    const bc = edges & 2 ? Math.hypot(c[0] - b[0], c[1] - b[1]) * halfWidth : -1;
    const ca = edges & 4 ? Math.hypot(dx2, dy2) * halfWidth : -1;
    for (let y = loY; y <= hiY; y++) {
      const sy = y + 0.5 - a[1],
        sx = loX + 0.5 - a[0];
      let u = (sx * dy2 - sy * dx2) / det,
        v = (dx1 * sy - dy1 * sx) / det;
      for (let x = loX; x <= hiX; x++, u += du, v += dv) {
        if (u < 0 || v < 0 || u + v > 1) continue;
        const z = a[2] + dz1 * u + dz2 * v,
          index = y * w + x;
        if (z < depth[index]) continue;
        depth[index] = z;
        if (tint) {
          const old = pixels[index];
          const red = Math.round((color & 255) * 0.17 + (old & 255) * 0.83);
          const green = Math.round(((color >> 8) & 255) * 0.17 + ((old >> 8) & 255) * 0.83);
          const blue = Math.round(((color >> 16) & 255) * 0.17 + ((old >> 16) & 255) * 0.83);
          pixels[index] = (255 << 24) | (blue << 16) | (green << 8) | red;
        } else pixels[index] = v < ab || 1 - u - v < bc || u < ca ? wire : color;
      }
    }
  }
  const axes = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ];
  const gridColor = g3Mix(g3Rgb(palette.grid), bg, 0.16);
  const boxColor = g3Mix(g3Rgb(palette.box), bg, 0.42),
    axisColor = g3Mix(ink, bg, 0.18);
  if (scene.grid) {
    const [x,y,[z]] = bounds;
    for (let i = 0; i <= 8; i++) {
      const u=x[0]+(x[1]-x[0])*i/8, v=y[0]+(y[1]-y[0])*i/8;
      edge([x[0],v,z],[x[1],v,z],gridColor);
      edge([u,y[0],z],[u,y[1],z],gridColor);
    }
  }
  if (scene.box) {
    for (const axis of [0, 1, 2])
      for (const s of bounds[(axis + 1) % 3])
        for (const t of bounds[(axis + 2) % 3]) {
          const p = [0, 0, 0];
          p[axis] = bounds[axis][0];
          p[(axis + 1) % 3] = s;
          p[(axis + 2) % 3] = t;
          const q = [...p];
          q[axis] = bounds[axis][1];
          edge(p, q, boxColor);
        }
  }
  if (scene.axis)
    for (const [i,a] of axes.entries())
      edge(
        a.map((v) => v * bounds[i][0]),
        a.map((v) => v * bounds[i][1]),
        axisColor,
      );
  scene.meshes.forEach(({ mesh, kind, color: objectColor }) => {
    const { rows, cols, points, validCells, validRowEdges, validColEdges } = mesh,
      rgb = g3Rgb(palette.curves[objectColor]),
      wire = g3Mix(rgb, ink, 0.28);
    if (kind === "point3d" && points[0] && inside(points[0])) {
      edge(points[0],points[0],wire,5,true);
    }
    const hasCellMask = Array.isArray(validCells) && rows > 1 && cols > 1 && validCells.length === (rows - 1) * (cols - 1);
    const hasRowMask = Array.isArray(validRowEdges) && cols > 1 && validRowEdges.length === rows * (cols - 1);
    const hasColMask = Array.isArray(validColEdges) && rows > 1 && validColEdges.length === (rows - 1) * cols;
    const isCellValid = (r, c) => !hasCellMask || validCells[(r - 1) * (cols - 1) + (c - 1)] !== false;
    const isRowEdgeValid = (r, c) => !hasRowMask || validRowEdges[r * (cols - 1) + (c - 1)] !== false;
    const isColEdgeValid = (r, c) => !hasColMask || validColEdges[(r - 1) * cols + c] !== false;
    const stride = Math.max(1, Math.round(Math.max(rows, cols) / 15));
    if (!scene.transparent && rows > 1) {
      const projected = points.map((p) => (p && inside(p) ? project(p) : null));
      function face(i, j, k, edges) {
        const a = points[i],
          b = points[j],
          c = points[k];
        if (!a || !b || !c) return;
        const u = b.map((v, n) => v - a[n]),
          v = c.map((val, n) => val - a[n]);
        const nx = u[1] * v[2] - u[2] * v[1],
          ny = u[2] * v[0] - u[0] * v[2],
          nz = u[0] * v[1] - u[1] * v[0];
        const normal = Math.hypot(nx, ny, nz);
        if (!normal) return;
        const light = Math.abs((0.31 * nx - 0.43 * ny + 0.848 * nz) / normal);
        const color = g3Mix(rgb, bg, 0.22 + 0.53 * light);
        if (projected[i] && projected[j] && projected[k])
          triangle(projected[i], projected[j], projected[k], color, false, edges, wire);
        else {
          const polygon = g3ClipFace([a, b, c], bounds).map(project);
          for (let n = 1; n < polygon.length - 1; n++)
            triangle(polygon[0], polygon[n], polygon[n + 1], color);
          if (edges & 1) edge(a, b, wire, 0.8);
          if (edges & 2) edge(b, c, wire, 0.8);
          if (edges & 4) edge(c, a, wire, 0.8);
        }
      }
      for (let r = 1; r < rows; r++)
        for (let c = 1; c < cols; c++) {
          if (!isCellValid(r, c)) continue;
          const i = r * cols + c;
          const top = (r - 1) % stride === 0 && isRowEdgeValid(r - 1, c),
            right = (c % stride === 0 || c === cols - 1) && isColEdgeValid(r, c);
          const bottom = (r % stride === 0 || r === rows - 1) && isRowEdgeValid(r, c),
            left = (c - 1) % stride === 0 && isColEdgeValid(r, c - 1);
          face(i - cols - 1, i - cols, i, (top ? 1 : 0) | (right ? 2 : 0));
          face(i - cols - 1, i, i - 1, (bottom ? 2 : 0) | (left ? 4 : 0));
        }
      return;
    }
    for (let r = 0; r < rows; r++)
      for (let c = 0; c < cols; c++) {
        const i = r * cols + c,
          p = points[i];
        if (!p) continue;
        if (c && points[i - 1] && isRowEdgeValid(r, c) && (r % stride === 0 || r === rows - 1))
          edge(p, points[i - 1], wire, rows === 1 ? 2 : 0.8);
        if (r && points[i - cols] && isColEdgeValid(r, c) && (c % stride === 0 || c === cols - 1))
          edge(p, points[i - cols], wire, 0.8);
      }
  });
  const sectionColor = g3Mix(g3Rgb(palette.section), ink, 0.1);
  if (scene.slice) {
    const { axis, value, sections } = scene.slice;
    const expand = (uv) => {
      const p = uv.slice();
      p.splice("xyz".indexOf(axis), 0, value);
      return p;
    };
    const ax="xyz".indexOf(axis), [u,v]=bounds.filter((_,i)=>i!==ax);
    if (value >= bounds[ax][0] && value <= bounds[ax][1]) {
      const corners = [[u[0],v[0]],[u[1],v[0]],[u[1],v[1]],[u[0],v[1]]].map(expand);
      const [a, b, c, d] = corners.map(project);
      triangle(a, b, c, sectionColor, true);
      triangle(a, c, d, sectionColor, true);
      corners.forEach((p, i) => edge(p, corners[(i + 1) % 4], sectionColor));
    }
    for (const section of sections)
      for (const path of section.polylines) {
        for (let i = 0; i < path.length; i++)
          edge(expand(path[Math.max(0, i - 1)]), expand(path[i]), sectionColor, 2.1, true);
      }
  }
  if (scene.relationship?.line) {
    const { point, direction } = scene.relationship.line;
    const span = (Math.hypot(...point) + extent * 2) / Math.hypot(...direction);
    edge(
      point.map((v, i) => v - span * direction[i]),
      point.map((v, i) => v + span * direction[i]),
      sectionColor,
      2.1,
      true,
    );
  }
  ctx.putImageData(buf.image, 0, 0);
  ctx.font = "bold " + Math.max(9, Math.min(14, height * 0.08)) * ratio + "px " + palette.font;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  if (scene.axis && scene.labels)
    axes.forEach((a, i) => {
      const endpoint=a.map((v) => v * bounds[i][1]);
      if (!inside(endpoint)) return;
      const [x, y] = project(endpoint);
      ctx.lineWidth = 3 * ratio;
      ctx.strokeStyle = palette.paper;
      ctx.fillStyle = palette.ink;
      ctx.strokeText("XYZ"[i], x, y);
      ctx.fillText("XYZ"[i], x, y);
    });
  const marker = scene.tracePoint || scene.relationship?.point;
  if (marker && inside(marker)) {
    const [x, y] = project(marker);
    ctx.lineWidth = 2 * ratio;
    ctx.strokeStyle = palette.paper;
    ctx.fillStyle = palette.section;
    ctx.beginPath();
    ctx.arc(x, y, 4.5 * ratio, 0, 2 * Math.PI);
    ctx.fill();
    ctx.stroke();
  }
}

export function g3PaintSection(canvas, sections, axis, ranges, flags) {
  const { width, height } = canvas.getBoundingClientRect();
  if (!width || !height) return;
  const ratio = Math.min(window.devicePixelRatio || 1, 3);
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  const ctx = canvas.getContext("2d"),
    p = g3Colors();
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.fillStyle = p.paper;
  ctx.fillRect(0, 0, width, height);
  const names = [..."XYZ"].filter(ch => ch !== axis.toUpperCase());
  const [[uMin,uMax],[vMin,vMax]] = ranges.filter((_,i)=>"xyz"[i] !== axis);
  const size = Math.min(width/(uMax-uMin),height/(vMax-vMin))*0.82;
  const px = u => width/2 + (u-(uMax+uMin)/2)*size;
  const py = v => height/2 - (v-(vMax+vMin)/2)*size;
  ctx.lineWidth = 1;
  if (flags.grid) {
    ctx.strokeStyle = p.grid;
    ctx.beginPath();
    for (let i=0; i<=8; i++) {
      const u=uMin+(uMax-uMin)*i/8, v=vMin+(vMax-vMin)*i/8;
      ctx.moveTo(px(u),py(vMin)); ctx.lineTo(px(u),py(vMax));
      ctx.moveTo(px(uMin),py(v)); ctx.lineTo(px(uMax),py(v));
    }
    ctx.stroke();
  }
  if (flags.axis) {
    ctx.strokeStyle = p.box; ctx.fillStyle = p.ink;
    ctx.font = "bold " + Math.max(8,Math.min(12,height/8)) + "px " + p.font;
    ctx.beginPath();
    if (vMin<=0 && vMax>=0) {
      ctx.moveTo(px(uMin),py(0)); ctx.lineTo(px(uMax),py(0));
      if (flags.labels) ctx.fillText(names[0],px(uMax)+2,py(0));
    }
    if (uMin<=0 && uMax>=0) {
      ctx.moveTo(px(0),py(vMin)); ctx.lineTo(px(0),py(vMax));
      if (flags.labels) ctx.fillText(names[1],px(0)+2,py(vMax));
    }
    ctx.stroke();
  }
  for (const { slot, color = slot, section } of sections) {
    ctx.strokeStyle = p.curves[color];
    ctx.fillStyle = p.curves[color];
    ctx.lineWidth = 2;
    for (const path of section.polylines) {
      if (!path.length) continue;
      ctx.beginPath();
      ctx.moveTo(px(path[0][0]), py(path[0][1]));
      if (path.length === 1) {
        ctx.arc(px(path[0][0]), py(path[0][1]), 2.5, 0, 2 * Math.PI);
        ctx.fill();
      } else {
        for (const [u, v] of path.slice(1)) ctx.lineTo(px(u), py(v));
        ctx.stroke();
      }
    }
  }
}
