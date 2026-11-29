/* Portable Calculator Tool — Zero-Sink DOM Helpers
 * Strictly uses createElement, textContent, replaceChildren, classList, setAttribute.
 * Zero innerHTML, outerHTML, insertAdjacentHTML, document.write, or .style writes.
 */

export function byId(id) {
  return document.getElementById(id);
}

export function el(tag, opts = {}, children = []) {
  const node = document.createElement(tag);
  if (opts.className) node.className = opts.className;
  if (opts.id) node.id = opts.id;
  if (opts.text !== undefined) node.textContent = String(opts.text);
  if (opts.type) node.type = opts.type;
  if (opts.value !== undefined) node.value = String(opts.value);
  if (opts.htmlFor) node.htmlFor = opts.htmlFor;
  if (opts.href) node.setAttribute("href", opts.href);
  if (opts.attrs) {
    for (const [k, v] of Object.entries(opts.attrs)) {
      if (k.toLowerCase() === "style") continue;
      if (v !== null && v !== undefined) {
        node.setAttribute(k, String(v));
      }
    }
  }
  if (opts.dataset) {
    for (const [k, v] of Object.entries(opts.dataset)) {
      if (v !== null && v !== undefined) {
        node.dataset[k] = String(v);
      }
    }
  }
  const list = Array.isArray(children) ? children : [children];
  for (const child of list) {
    if (child === null || child === undefined || child === false) continue;
    if (typeof child === "string" || typeof child === "number") {
      node.appendChild(document.createTextNode(String(child)));
    } else {
      node.appendChild(child);
    }
  }
  return node;
}

export function clear(node) {
  if (node) node.replaceChildren();
}

export function setText(node, text) {
  if (node) node.textContent = String(text);
}

export function renderInlineResult(container, primaryText, subLines = [], warningText = null) {
  if (!container) return;
  if (!primaryText) {
    container.replaceChildren(
      el("div", { className: "result-primary" }, [
        el("span", { className: "result-prefix", text: "=", attrs: { "aria-hidden": "true" } }),
        el("span", { className: "result-value", text: "—" }),
      ])
    );
    return;
  }
  const nodes = [
    el("div", { className: "result-primary" }, [
      el("span", { className: "result-prefix", text: "=", attrs: { "aria-hidden": "true" } }),
      el("span", { className: "result-value num-ltr", text: primaryText }),
    ]),
  ];
  for (const line of subLines) {
    if (line) {
      nodes.push(el("span", { className: "result-sub num-ltr", text: line }));
    }
  }
  if (warningText) {
    nodes.push(el("span", { className: "result-warning", text: warningText }));
  }
  container.replaceChildren(...nodes);
}

export function renderErrorResult(container, message) {
  if (!container) return;
  container.replaceChildren(el("span", { className: "error-text", text: message }));
}

export function renderTraceList(listEl, lines, isHint = false) {
  if (!listEl) return;
  const items = lines.map((line) =>
    el("li", {
      className: isHint ? "trace-hint" : "num-ltr",
      text: line,
    })
  );
  listEl.replaceChildren(...items);
}

export function renderSingleLiveResult(node, text) {
  if (!node) return;
  node.replaceChildren(
    el("span", { className: "live-result-arrow", text: "→", attrs: { "aria-hidden": "true" } }),
    el("span", { className: "num-ltr", text: text || "—" })
  );
}

export async function copyToClipboard(text, btn, defaultLabel, copiedLabel) {
  if (!text) return false;
  let ok = false;
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      await navigator.clipboard.writeText(text);
      ok = true;
    }
  } catch {
    ok = false;
  }
  if (!ok) {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "true");
    ta.className = "sr-only";
    document.body.appendChild(ta);
    ta.select();
    try {
      ok = document.execCommand("copy");
    } catch {
      ok = false;
    }
    ta.remove();
  }
  if (ok && btn) {
    btn.classList.add("copied");
    btn.textContent = copiedLabel;
    window.setTimeout(() => {
      btn.classList.remove("copied");
      btn.textContent = defaultLabel;
    }, 1200);
  }
  return ok;
}
