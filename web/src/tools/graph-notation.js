// Compact graph labels in the LCD, companion and accessibility description.
// A caret associates to the right. The square and cube keys in pasted text
// are postfix operators. Keep their groups separate even in plain text.
export function graphPowerText(source) {
  if (!/[\^²³]/.test(source) || source.length > 4096) return source;
  const parts = Array.from(source.matchAll(/(?:\d+\.?\d*|\.\d+)(?:[eE][+−-]?\d+)?|[a-zA-Z_]\w*|[^\s]/gu));
  if (parts.length > 512) return source;
  const token = i => parts[i]?.[0] || "";
  const start = i => parts[i]?.index ?? source.length;
  const gap = i => source.slice(i ? start(i-1) + token(i-1).length : 0, start(i));
  // Only these names can be factors in an unparenthesized signed exponent.
  const symbol = s => /^(?:[a-zπθ]|pi|tau|theta|y\d+)$/i.test(s);
  const primary = s => /^[a-zA-Z_πθ\d.(]/.test(s);
  const infixMod = i => /^mod$/i.test(token(i)) && /[\wπθ)²³]$/.test(token(i-1));
  const groupEnd = new Map();
  const raised = "⁰¹²³⁴⁵⁶⁷⁸⁹";
  let pos = 0;

  // Leave binary operators, implicit products and all user grouping in place.
  function row() {
    let text = "";
    while (pos < parts.length && token(pos) !== ")") {
      text += gap(pos);
      text += primary(token(pos)) && !infixMod(pos) ? power() : token(pos++);
    }
    return text;
  }

  function power() {
    const index = pos;
    const first = token(pos++);
    let base = first;
    const call = /^[a-z_]/i.test(first) && (!symbol(first) || /^y\d+$/i.test(first)) && token(pos) === "(";
    if (first === "(" || call) {
      if (call) base += gap(pos) + token(pos++);
      base += row();
      if (token(pos) !== ")") throw new RangeError();
      base += gap(pos) + token(pos++);
      if (!call) groupEnd.set(index, pos);
    }
    if (/^[.\d].*[eE]/.test(base) && /^[²³^]$/.test(token(pos))) base = "(" + base + ")";
    let postfix = false;
    while (token(pos) === "²" || token(pos) === "³") {
      if (postfix) base = "(" + base + ")";
      base += token(pos++);
      postfix = true;
    }
    if (token(pos) !== "^") return base;
    if (postfix) base = "(" + base + ")";
    pos++;
    const sign = /^[+−-]$/.test(token(pos)) ? token(pos++) : "";
    if (!primary(token(pos))) throw new RangeError();
    const begin = pos;
    let exponent = sign + power();
    // The graph compiler binds a variable or constant tightly to a
    // signed exponent. For example, x^-2x has exponent -(2x).
    while (sign && symbol(token(pos))) exponent += gap(pos) + power();
    const simple = pos === begin + 1;
    if (simple && /^[+−-]?\d+$/.test(exponent)) {
      return base + exponent.replace(/[+−\d-]/g, c => c === "+" ? "⁺" : raised[c] || "⁻");
    }
    const grouped = !sign && groupEnd.get(begin) === pos;
    const scientific = /^[.\d].*[eE]/.test(exponent);
    return base + "^" + (grouped || (simple && !sign && !scientific) ? exponent : "(" + exponent + ")");
  }

  try {
    const text = row();
    return pos === parts.length ? text + gap(pos) : source;
  } catch {
    // An incomplete or unsupported expression stays available for correction.
    return source;
  }
}
