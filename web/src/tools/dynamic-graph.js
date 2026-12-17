// Dynamic Graph works with a view of the shared function bank. Selecting a
// single row here never toggles its switch in Graph & Table. Disabled rows
// remain addressable inside composite functions.
export function sweepRows(rows, selected) {
  if (!selected) return rows;
  return rows.map(row => ({ ...row, enabled: row.id === selected }));
}

export function fixedBindings(text, moving, read) {
  const seen = new Set([moving.toUpperCase()]);
  const result = {};
  for (const item of text.split(/[;；؛]/u)) {
    if (!item.trim()) continue;
    const pair = item.split(/[=＝]/u).map(piece => piece.trim());
    const [key, raw] = pair;
    // Lowercase x, y, t and e are coordinate names or constants. Capital
    // X, Y, T and E are separate usable coefficients in the graph engine.
    if (pair.length !== 2 || !/^[A-Za-z]$/.test(key) || /^[xyte]$/.test(key) ||
        !raw || seen.has(key.toUpperCase())) return null;
    const value = read(raw);
    if (!Number.isFinite(value)) return null;
    seen.add(key.toUpperCase());
    result[key] = value;
  }
  return result;
}

export function sweepInputError(error) {
  if (error?.field !== "parameter.step") return null;
  return error.message === "Step is too small to distinguish adjacent frames."
    ? "graph.sweepResolution" : "graph.sweepRange";
}

// Store only complete past frames. A frame with several curves must not
// leave a misleading half-drawn trail when the 24-curve budget is reached.
export function rememberSweep(trail, sample) {
  const layer = sample.curves.filter(c => c.enabled !== false && !c.wave && c.segments?.length).map(c => c.segments);
  if (!layer.length) return;
  trail.push(layer);
  let size = trail.reduce((n, paths) => n + paths.length, 0);
  while (size > 24) size -= trail.shift().length;
}

const sweepDelay = { slow: 1300, normal: 650, fast: 325 };

// Advance only after the preceding sample has finished. A delayed engine
// makes the motion slower without skipping values or accumulating callbacks.
export function createSweepPlayer({ active, refresh, changed, update }) {
  let current = null;
  const visible = () => !document.hidden && active();
  function stop() {
    if (!current) return;
    const { handle } = current;
    current = null;
    window.clearTimeout(handle);
    document.removeEventListener("visibilitychange", checkVisibility);
    window.removeEventListener("pagehide", stop);
    update();
  }
  function checkVisibility() {
    if (!visible()) stop();
  }
  function play(d) {
    if (current || !visible() || d.error || d.loading) return;
    const last = (d.result?.frames?.frameCount || 1) - 1;
    if (!last) return;
    if (d.speed === "step") {
      if (d.frame < last) {
        d.frame++;
        changed();
        refresh();
      }
      return;
    }
    const run = { handle: null, direction: 1 };
    current = run;
    document.addEventListener("visibilitychange", checkVisibility);
    window.addEventListener("pagehide", stop);
    update();
    function wait() {
      if (current !== run) return;
      if (!visible() || d.error || (d.playMode === "once" && d.frame === last)) return stop();
      run.handle = window.setTimeout(tick, sweepDelay[d.speed]);
    }
    async function draw() {
      changed();
      await refresh();
      wait();
    }
    function tick() {
      if (current !== run) return;
      if (!visible() || d.error) return stop();
      if (d.loading) return wait();
      if (d.frame === last && d.playMode === "loop") d.frame = 0;
      else {
        if (d.frame === last) run.direction = -1;
        else if (d.frame === 0) run.direction = 1;
        d.frame += run.direction;
      }
      draw();
    }
    if (d.frame === last) {
      d.frame = 0;
      d.trail = [];
      draw();
    } else wait();
  }
  return { play, stop, playing: () => current !== null };
}
