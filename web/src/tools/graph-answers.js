// Keep the engine's method identifiers and limitations intact in History.
// Translate them when presenting the graph or reading an older result.
const graphDiagnosticKeys = new Map([
  ["adaptive_gauss_kronrod", "graph.gauss"],
  ["periodic_wave_area", "graph.waveArea"],
  ["Too many cycles to shade reliably. Reduce the interval to inspect the curve.", "graph.denseCycles"],
  ["sampled_residual_search", "graph.residual"],
  ["sampled_extremum_refinement", "graph.extremum"],
  ["sampled_common_domain", "graph.common"],
  ["principal_axis_reduction", "graph.principal"],
  ["direct_evaluation", "graph.direct"],
  ["Finite sampling can miss narrow features, isolated roots and domain breaks.", "graph.samplingLimit"],
  ["Values are rounded to binary64 precision.", "graph.binaryRounding"],
  ["Classification uses floating-point tolerances. Segments are samples for display.", "graph.conicLimit"],
]);

export function graphDiagnosticLabel(value, translate) {
  const key = graphDiagnosticKeys.get(value);
  return key ? translate(key) : value;
}

function concise(value) {
  const rounded = Number(value.toPrecision(7));
  return Number.isFinite(rounded) ? rounded : value;
}

// Beside a jump, the seven digits on screen can name a different height.
// The root of mod(x + 5.21, 0.31) at -7.380000000000001 reads 0, but -7.38
// reads -0.31. Evaluate both numbers and return the abscissas that need
// all their digits. Without that evidence, no abscissa may be shortened.
export async function fullAbscissas(xs, evaluate, scales) {
  const long = [...new Set(xs)].filter(x => Number.isFinite(x) && concise(x) !== x);
  const full = new Set();
  // A request holds at most 200 rows. Keep each pair in the same request.
  for (let i = 0; i < long.length; i += 100) {
    const part = long.slice(i, i + 100);
    let rows = [];
    try {
      rows = await evaluate(part.flatMap(x => [x, concise(x)]));
    } catch { /* Keep every digit. */ }
    part.forEach((x, k) => {
      const at = rows?.[2 * k], beside = rows?.[2 * k + 1];
      if (!at || !beside || at.some((v, j) => moved(v, beside[j], scales[j]))) full.add(x);
    });
  }
  return full;
}

// A thousandth of the visible height is less than a pixel on the LCD.
// The other term is the rounding left by the evaluation itself.
function moved(value, other, scale) {
  const known = Number.isFinite(value);
  if (known !== Number.isFinite(other)) return true;
  return known && !(Math.abs(value - other) <= Math.max(scale / 1000, 1e-12 * Math.abs(value)));
}

// The part of a curve that can be seen. Use the window when the samples
// hold no usable height, as for a constant or a curve outside the window.
export function visibleHeight(values, lo, hi) {
  let min = Infinity, max = -Infinity;
  for (const value of values) if (value >= lo && value <= hi) {
    min = Math.min(min, value);
    max = Math.max(max, value);
  }
  return max - min > 1e-12 * Math.max(Math.abs(min), Math.abs(max)) ? max - min : hi - lo;
}

// Keep ordinary results compact. If rounding would merge two abscissas,
// move a point outside the search, or put it on an excluded endpoint,
// preserve the shortest decimal that round-trips to the returned number.
// The abscissas in "full" keep it too. Their heights stay compact.
export function graphAnswers({ points = [], domainIntervals = [], coverage = [] }, full = new Set()) {
  const [lo, hi] = coverage;
  const seen = new Map(), expand = new Set();
  for (const [x] of points) {
    const short = concise(x);
    if (short < lo || short > hi || (seen.has(short) && seen.get(short) !== x)) expand.add(short);
    seen.set(short, x);
  }
  const labels = points.map(([x, y]) => {
    const short = concise(x);
    const precise = expand.has(short) || domainIntervals.length > 0;
    return "(" + (precise || full.has(x) ? x : short) + ", " + (precise ? y : concise(y)) + ")";
  });
  // Keep saved point indices stable by appending the intervals.
  for (const { start, end, startInclusive, endInclusive } of domainIntervals) {
    labels.push("x ∈ " + (startInclusive ? "[" : "(") + start + ", " + end + (endInclusive ? "]" : ")"));
  }
  return labels;
}

export function graphPosition({ answers, truncated }, index) {
  return answers.length > 1 ? (index + 1) + "/" + answers.length + (truncated ? "+" : "") : "";
}

// The short History row is capped at 512 characters. Never cut a number in
// half. Copy and Steps can still use the complete list in the snapshot.
export function graphHistory(solution, index, digits, t) {
  const { answers, truncated } = solution;
  const warning = truncated ? " · " + t("graph.truncated") : "";
  const full = (answers.length ? digits(answers.join(" · ")) : t("graph.noSolution")) + warning;
  const brief = full.length <= 512 ? full :
    digits(graphPosition(solution, index) + "  " + answers[index]) + " · …" + warning;
  return { full, brief };
}

// A saved answer can be much taller than the LCD. Split only complete
// G-Solv tuples and intervals. Never parse an imported string as markup or
// run a solver to reconstruct the original display.
const graphRowPattern = /^(?:\(|x ∈ [\[(])[-+0-9٠-٩٫.e]+, [-+0-9٠-٩٫.e]+[)\]]$/;
export function originalGraphAnswers(value, selected, warnings) {
  if (typeof value !== "string") return null;
  const parts = value.split(" · ");
  const end = parts.findIndex(piece => !graphRowPattern.test(piece));
  const count = end < 0 ? parts.length : end;
  if (count === 0 || count > 1024 || parts.length > count + 1) return null;
  const index = Number.isInteger(selected) && selected >= 0 && selected < count ? selected : 0;
  const items = parts.map((label, i) => ({ label, coordinate: i < count }));
  for (const label of warnings) items.push({ label });
  return { items, index };
}
