/* Editable global coefficients in Graph & Table. A suffix such as
   (A=2) or [A=1,2] belongs to its own curve. It shadows the global A. */
const alphaSlot = /(?<![A-Za-z])([A-DF-WZ])(?=(?:x|y|sin|cos|tan|sqrt|exp|ln)?\b)/g;
const localParameter = /[[(]\s*([a-z])\s*=[^()[\]]*[\])]\s*$/i;

export function coefficientValue(d, id) {
  return d.modifyCoefficients[id] ?? (id === "A" ? d.coefficient : 0);
}

// Graph & Table uses binary64, while Calculate can store much larger or
// smaller decimals. Keep an unrepresentable assignment distinct from an
// absent one. Only referenced, unshadowed names should block a plot.
export function assignedCoefficients(symbols) {
  const out = {};
  for (const [id, text] of symbols) {
    if (!/^[A-DF-WZ]$/.test(id)) continue;
    const n = Number(text);
    const decimal = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(text);
    const underflow = !n && /[1-9]/.test(String(text).split(/[eE]/)[0]);
    out[id] = decimal && Number.isFinite(n) && !underflow ? n : NaN;
  }
  return out;
}

function coefficientSource(f) {
  return [f.expression, f.plotType === "parametric" ? f.xExpression : ""].join(" ");
}

export function coefficientNames(d) {
  const names = new Set(), visited = new Set();
  const visit = f => {
    if (!f?.expression || visited.has(f)) return;
    visited.add(f);
    const fixed = localParameter.exec(f.expression)?.[1].toUpperCase();
    const source = coefficientSource(f);
    for (const [, id] of source.matchAll(alphaSlot)) if (id !== fixed) names.add(id);
    // A disabled line can still supply a term to a curve on screen.
    for (const [, index] of source.matchAll(/\by(\d+)\b/gi)) visit(d.functions[Number(index) - 1]);
  };
  for (const f of d.functions) if (f.enabled !== false) visit(f);
  return [...names];
}

export function coefficientBindings(d) {
  return Object.fromEntries(coefficientNames(d).map(k => [k, coefficientValue(d, k)]));
}

export function substituteCoefficients(d, expression, source = expression) {
  const fixed = localParameter.exec(source)?.[1].toUpperCase();
  return expression.replace(alphaSlot, (m, id) =>
    id === fixed ? m : "(" + String(coefficientValue(d, id)) + ")");
}

export function modifyRows(d) {
  const names = coefficientNames(d);
  return names.length && names.length <= 5 ? [...names, "Δ"] : [];
}

// Count ordinary decimal steps in integer units when they fit. This makes
// 0.1 + 0.1 + 0.1 and the trip back to zero independent of key cadence.
export function coefficientStep(value, step, direction) {
  const places = n => {
    const [sig, exponent] = String(n).toLowerCase().split("e");
    return (sig.split(".")[1]?.length || 0) - Number(exponent || 0);
  };
  const digits = Math.max(0, places(value), places(step));
  if (digits <= 15) {
    const scale = 10 ** digits;
    const x = Math.round(value * scale), dx = Math.round(step * scale);
    const next = x + direction * dx;
    if (Number.isSafeInteger(x) && Number.isSafeInteger(dx) && Number.isSafeInteger(next)
        && x / scale === value && dx / scale === step) return next / scale;
  }
  return value + direction * step;
}
