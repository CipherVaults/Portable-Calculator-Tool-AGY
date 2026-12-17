/* Graph errors use UTF-8 byte ranges. The editor selects UTF-16 offsets.
 * Resolve the source only after a request has won the graph revision check. */
import { localizeDigits, t } from "../i18n.js";
import { normalizeExpressionNumbers } from "../locale-number.js";
import { el } from "../dom.js";
import { calculationNotice, scientificErrorMessage } from "./scientific-errors.js";

export function graphErrorText(error) {
  const message = error?.message || "";
  if (message === "Circular graph reference.") return t("graph.cyclic");
  if (message === "Integral bounds exceed the selected curve domain.") return t("graph.areaRange");
  if (message === "The selected curves have no common search interval in the window.") return t("graph.searchOverlap");
  if (message === "The function is undefined at this coordinate.") return t("graph.pointDomain");
  if (message === "Inequalities and horizontal relations require a Cartesian slot.") return t("graph.relationType");
  if (error?.code === "coefficient_conflict") return t("graph.dynamicConflict");
  if (["Invalid graph suffix.", "Invalid graph number.", "Use two domain endpoints.", "Domain endpoints must increase."].includes(message))
    return t("graph.dynamicRange");
  if (message === "Select up to five distinct alpha coefficients.") return t("graph.modifyGuide");
  if (message === "Unexpected end of expression.") return t("sci.needNumber");
  if (/^Unclosed '\(' in call to '\w+'\.$/.test(message)) return t("sci.closeGroup");
  if (/^Number literal '[^']+' overflows IEEE-754 f64\.$/.test(message)) return t("graph.numberLarge");
  let m = /^Unknown identifier '(\w+)'\. Use 'x', 'pi', 'e', or a supported function\.$/.exec(message);
  if (m) return t("graph.checkName", { name: m[1] });
  m = /^Expected '\(' after function '(\w+)'\.$/.exec(message);
  if (m) return t("graph.callGroup", { fn: m[1] });
  m = /^Function '(\w+)' (?:requires(?: exactly)?|accepts at most) (\d+) argument\(s\)\.$/.exec(message);
  if (m) return t("graph.countInputs", { fn: m[1], n: Number(m[2]) });
  return scientificErrorMessage(error);
}

// A failed sample names a curve. Explore reports a field path for the
// whole request. Only link to a field if the engine identified it.
export function graphIssue(functions, error, curveId) {
  if (!error) return null;
  const path = /^(?:functions\[(\d+)\]\.)?(expression|xExpression)$/.exec(error.field);
  if (!path) return null;
  const index = path[1] === undefined ? functions.findIndex(f => f.id === curveId) : Number(path[1]);
  const field = path[2];
  const value = functions[index]?.[field];
  if (!value || functions[index].enabled === false) return null;
  return { index, field: (field === "xExpression" ? "x" : "y") + index, error, value };
}

function utf16Offsets(source, span) {
  if (!span) return null;
  const encoder = new TextEncoder();
  let bytes = 0, units = 0, start;
  for (const ch of source) {
    if (bytes === span.start) start = units;
    bytes += encoder.encode(ch).length;
    units += ch.length;
    if (bytes === span.end && start !== undefined) return [start, units];
  }
  return null;
}

export function correctionRange(source, error) {
  const end = [source.length, source.length];
  const message = error.message || "";
  if (message.startsWith("Unclosed ") || message.startsWith("Expected ')'")) return end;
  const range = utf16Offsets(source, error.span);
  if (!range) return end;
  const [start] = range;
  if (message === "Use an operator between numbers.") return [source.slice(0, start).trimEnd().length, start];
  if (message === "Remove the extra decimal point or insert an operator.") return [start, start + 1];
  if (/^Expected '\(' after function/.test(message)) return [range[1], range[1]];
  if (message.startsWith("Function '") && message.includes("requires") && source[range[1]] === "(")
    return [range[1] + 1, range[1] + 1];
  return range;
}

function annotatedFormula(name, issue) {
  const [start, end] = correctionRange(issue.value, issue.error);
  const text = issue.typed || localizeDigits(issue.value);
  const line = el("div", { className: "ig-problem-formula", attrs: { dir: "ltr" } });
  const mark = el("mark", { text: text.slice(start, end) });
  if (start === end) mark.className = "ig-caret";
  line.append(name + " = ", text.slice(0, start), mark, text.slice(end));
  return line;
}

export function graphCorrection(message, name, open, preview) {
  const help = el("div", { className: "ig-correction" });
  help.dir = document.documentElement.dir || "ltr";
  const info = calculationNotice(el("output", { className: "ig-error" }), message);
  if (preview) help.append(annotatedFormula(name, preview));
  help.append(info);
  if (name) {
    const edit = el("button", { type: "button", className: "ig-edit-error" });
    const label = t("graph.editFormula", { name });
    const at = label.indexOf(name);
    edit.append(label.slice(0, at), el("bdi", { text: name, attrs: { dir: "ltr" } }), label.slice(at + name.length));
    edit.addEventListener("click", open);
    help.append(edit);
  }
  return help;
}

export function markGraphField(field, issue) {
  field.closest("details")?.setAttribute("open", "");
  // A newer unsent draft owns its own text and selection. Relation prefixes
  // and expanded parameter families can also differ from the submitted text.
  if (normalizeExpressionNumbers(field.value) !== issue.value) return;
  const [start, end] = correctionRange(issue.value, issue.error);
  field.setSelectionRange(start, end);
  if (field.hasAttribute("aria-errormessage")) return;
  const help = calculationNotice(el("span", { id: "ig-field-error", className: "sr-only" }), graphErrorText(issue.error));
  field.closest("form").append(help);
  field.setAttribute("aria-invalid", "true");
  field.setAttribute("aria-errormessage", help.id);
  field.addEventListener("input", () => {
    field.removeAttribute("aria-invalid");
    field.removeAttribute("aria-errormessage");
    help.remove();
  }, { once: true });
}
