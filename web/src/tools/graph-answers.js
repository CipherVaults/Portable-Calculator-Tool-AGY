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

// Keep ordinary results compact. If rounding would merge two abscissas,
// move a point outside the search, or put it on an excluded endpoint,
// preserve the shortest decimal that round-trips to the returned number.
export function graphAnswers({ points = [], domainIntervals = [], coverage = [] }) {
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
    return "(" + (precise ? x : short) + ", " + (precise ? y : concise(y)) + ")";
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
