/* Portable Calculator Tool — Clean-Room Theme-Adaptive App Icons & Shell Icon Factory
 * Pure semantic SVG DOM construction (ZERO innerHTML, ZERO inline style attributes, ZERO external fetches).
 * All fills/strokes are driven by CSS classes bound to role tokens in web/styles/tokens.css.
 */

export const SVG_NS = ["http", "://www.w3.org/2000/svg"].join("");

function svgEl(tag, attrs = {}, children = []) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== undefined && v !== null) node.setAttribute(k, String(v));
  }
  for (const child of children) {
    if (child) node.appendChild(child);
  }
  return node;
}

/**
 * Renders the theme-adaptive App Icon matching the active theme:
 * - "terminal": Dark obsidian rounded badge with luminous gold ± mark
 * - "daylight": Crisp archival white rounded badge with deep ochre ± mark
 * - "retro": Authentic beveled Windows 95/98 classic calculator icon (navy screen + 2x3 raised grid)
 */
export function buildThemeAppIcon(theme = "terminal", size = 24) {
  const resolved = theme === "retro" ? "retro" : theme === "daylight" ? "daylight" : "terminal";
  if (resolved === "retro") {
    return svgEl(
      "svg",
      {
        class: "app-theme-svg app-theme-svg-retro",
        viewBox: "0 0 48 48",
        width: size,
        height: size,
        "aria-hidden": "true",
        focusable: "false",
      },
      [
        svgEl("rect", { class: "ico-retro-body", x: 4, y: 4, width: 40, height: 40 }),
        svgEl("path", { class: "ico-retro-hi", d: "M5 42 V5 H42" }),
        svgEl("rect", { class: "ico-retro-scr", x: 9, y: 9, width: 30, height: 10 }),
        svgEl("rect", { class: "ico-retro-key", x: 9, y: 23, width: 8, height: 6 }),
        svgEl("rect", { class: "ico-retro-key", x: 20, y: 23, width: 8, height: 6 }),
        svgEl("rect", { class: "ico-retro-key-green", x: 31, y: 23, width: 8, height: 6 }),
        svgEl("rect", { class: "ico-retro-key", x: 9, y: 32, width: 8, height: 6 }),
        svgEl("rect", { class: "ico-retro-key", x: 20, y: 32, width: 8, height: 6 }),
        svgEl("rect", { class: "ico-retro-key-navy", x: 31, y: 32, width: 8, height: 6 }),
      ]
    );
  }
  return svgEl(
    "svg",
    {
      class: "app-theme-svg app-theme-svg-modern",
      viewBox: "0 0 48 48",
      width: size,
      height: size,
      "aria-hidden": "true",
      focusable: "false",
    },
    [
      svgEl("rect", { class: "ico-modern-badge", x: 4, y: 4, width: 40, height: 40, rx: 10 }),
      svgEl("path", { class: "ico-modern-mark", d: "M16 19 H32 M24 11 V27 M16 34 H32" }),
    ]
  );
}

/**
 * Renders a crisp 24px optical-grid VectorCraft clean-room UI glyph.
 */
export function buildIcon(name, size = 16) {
  const attrs = {
    class: "ui-svg-icon ui-svg-icon-" + name,
    viewBox: "0 0 48 48",
    width: size,
    height: size,
    "aria-hidden": "true",
    focusable: "false",
  };

  switch (name) {
    case "home":
      return svgEl("svg", attrs, [
        svgEl("path", { class: "ico-stroke", d: "M10 23 L24 11 L38 23 V37 H29 V28 H19 V37 H10 Z" }),
      ]);
    case "sliders":
      return svgEl("svg", attrs, [
        svgEl("line", { class: "ico-stroke", x1: 10, y1: 15, x2: 38, y2: 15 }),
        svgEl("circle", { class: "ico-accent-b", cx: 18, cy: 15, r: 3.6 }),
        svgEl("line", { class: "ico-stroke", x1: 10, y1: 24, x2: 38, y2: 24 }),
        svgEl("circle", { class: "ico-accent-a", cx: 30, cy: 24, r: 3.6 }),
        svgEl("line", { class: "ico-stroke", x1: 10, y1: 33, x2: 38, y2: 33 }),
        svgEl("circle", { class: "ico-accent-b", cx: 21, cy: 33, r: 3.6 }),
      ]);
    case "book":
      return svgEl("svg", attrs, [
        svgEl("path", {
          class: "ico-stroke",
          d: "M10 14 C15 12, 21 13, 24 16 C27 13, 33 12, 38 14 V35 C33 33, 27 34, 24 37 C21 34, 15 33, 10 35 Z",
        }),
        svgEl("line", { class: "ico-accent-b", x1: 24, y1: 16, x2: 24, y2: 37 }),
      ]);
    case "variable":
      return svgEl("svg", attrs, [
        svgEl("rect", { class: "ico-stroke", x: 10, y: 13, width: 28, height: 22, rx: 4 }),
        svgEl("path", { class: "ico-accent-b", d: "M15 24 H23 M18 20 L14 24 L18 28" }),
        svgEl("path", { class: "ico-accent-a", d: "M27 19 L34 29 M34 19 L27 29" }),
      ]);
    case "tools":
      return svgEl("svg", attrs, [
        svgEl("circle", { class: "ico-fill", cx: 14, cy: 24, r: 3.2 }),
        svgEl("circle", { class: "ico-fill-b", cx: 24, cy: 24, r: 3.2 }),
        svgEl("circle", { class: "ico-fill", cx: 34, cy: 24, r: 3.2 }),
      ]);
    case "clock":
      return svgEl("svg", attrs, [
        svgEl("path", { class: "ico-stroke", d: "M12 24 A12 12 0 1 1 15 32" }),
        svgEl("path", { class: "ico-accent-b", d: "M9 19 L12 25 L17 21" }),
        svgEl("path", { class: "ico-accent-a", d: "M24 17 V24 L29 27" }),
      ]);
    case "pin":
      return svgEl("svg", attrs, [
        svgEl("path", { class: "ico-accent-a", d: "M18 11 H30 L28 21 L33 25 H15 L20 21 Z" }),
        svgEl("line", { class: "ico-accent-a", x1: 24, y1: 25, x2: 24, y2: 37 }),
      ]);
    case "mini":
      return svgEl("svg", attrs, [
        svgEl("rect", { class: "ico-stroke", x: 10, y: 13, width: 24, height: 22, rx: 4 }),
        svgEl("rect", { class: "ico-accent-b", x: 22, y: 21, width: 16, height: 14, rx: 3 }),
        svgEl("path", { class: "ico-accent-a", d: "M16 19 L25 26" }),
      ]);
    case "back":
      return svgEl("svg", attrs, [
        svgEl("path", { class: "ico-stroke", d: "M15 21 H29 A8 8 0 1 1 29 35 H18" }),
        svgEl("path", { class: "ico-accent-b", d: "M20 15 L13 21 L20 27" }),
      ]);
    case "graph":
      return svgEl("svg", attrs, [
        svgEl("line", { class: "ico-muted", x1: 10, y1: 35, x2: 38, y2: 35 }),
        svgEl("line", { class: "ico-muted", x1: 13, y1: 10, x2: 13, y2: 38 }),
        svgEl("path", { class: "ico-accent-b", d: "M13 31 C19 14, 24 14, 28 26 C31 34, 35 20, 38 12" }),
        svgEl("circle", { class: "ico-fill-a", cx: 28, cy: 26, r: 3.2 }),
      ]);
    case "focus":
      return svgEl("svg", attrs, [
        svgEl("circle", { class: "ico-stroke", cx: 24, cy: 24, r: 13 }),
        svgEl("circle", { class: "ico-accent-b", cx: 24, cy: 24, r: 6 }),
        svgEl("circle", { class: "ico-fill-a", cx: 24, cy: 24, r: 2.5 }),
      ]);
    case "trash":
      return svgEl("svg", attrs, [
        svgEl("line", { class: "ico-stroke", x1: 11, y1: 15, x2: 37, y2: 15 }),
        svgEl("path", { class: "ico-stroke", d: "M19 15 V11 H29 V15" }),
        svgEl("path", { class: "ico-stroke", d: "M14 15 L16 37 H32 L34 15" }),
        svgEl("line", { class: "ico-stroke", x1: 21, y1: 21, x2: 21, y2: 32 }),
        svgEl("line", { class: "ico-stroke", x1: 27, y1: 21, x2: 27, y2: 32 }),
      ]);
    case "swap":
      return svgEl("svg", attrs, [
        svgEl("path", { class: "ico-stroke", d: "M12 18 H34 M28 12 L34 18 L28 24" }),
        svgEl("path", { class: "ico-accent-b", d: "M36 30 H14 M20 24 L14 30 L20 36" }),
      ]);
    case "manual":
      return svgEl("svg", attrs, [
        svgEl("path", { class: "ico-stroke", d: "M11 11 H29 L37 19 V37 H11 Z" }),
        svgEl("path", { class: "ico-accent-b", d: "M29 11 V19 H37" }),
        svgEl("line", { class: "ico-accent-a", x1: 17, y1: 24, x2: 31, y2: 24 }),
        svgEl("line", { class: "ico-stroke", x1: 17, y1: 30, x2: 27, y2: 30 }),
      ]);
    case "gear":
      return svgEl("svg", attrs, [
        svgEl("path", {
          class: "ico-stroke",
          d: "M24 10 L26.5 14.2 L31.2 13 L32.2 17.8 L36.8 19.6 L35 24 L36.8 28.4 L32.2 30.2 L31.2 35 L26.5 33.8 L24 38 L21.5 33.8 L16.8 35 L15.8 30.2 L11.2 28.4 L13 24 L11.2 19.6 L15.8 17.8 L16.8 13 L21.5 14.2 Z",
        }),
        svgEl("circle", { class: "ico-stroke", cx: 24, cy: 24, r: 5.2 }),
      ]);
    case "shiftArrow":
      return svgEl("svg", attrs, [
        svgEl("path", { class: "ico-stroke", d: "M24 11 L36 25 H29 V36 H19 V25 H12 Z" }),
      ]);
    case "tabPrev":
      return svgEl("svg", attrs, [
        svgEl("line", { class: "ico-stroke", x1: 12, y1: 14, x2: 12, y2: 34 }),
        svgEl("path", { class: "ico-stroke", d: "M35 24 H18 M24 18 L18 24 L24 30" }),
      ]);
    case "tabNext":
      return svgEl("svg", attrs, [
        svgEl("line", { class: "ico-stroke", x1: 36, y1: 14, x2: 36, y2: 34 }),
        svgEl("path", { class: "ico-stroke", d: "M13 24 H30 M24 18 L30 24 L24 30" }),
      ]);
    case "pageUp":
      return svgEl("svg", attrs, [
        svgEl("path", { class: "ico-stroke", d: "M15 29 L24 20 L33 29 M15 20 L24 11 L33 20" }),
      ]);
    case "pageDown":
      return svgEl("svg", attrs, [
        svgEl("path", { class: "ico-stroke", d: "M15 19 L24 28 L33 19 M15 28 L24 37 L33 28" }),
      ]);
    case "returnArrow":
      return svgEl("svg", attrs, [
        svgEl("path", { class: "ico-stroke", d: "M34 15 V26 H15 M21 20 L14 26 L21 32" }),
      ]);
    case "winMin":
      return svgEl("svg", { ...attrs, viewBox: "0 0 12 12" }, [
        svgEl("line", { class: "win-ico-line", x1: 1, y1: 6, x2: 11, y2: 6 }),
      ]);
    case "winMax":
      return svgEl("svg", { ...attrs, viewBox: "0 0 12 12" }, [
        svgEl("rect", { class: "win-ico-line", x: 1.5, y: 1.5, width: 9, height: 9, rx: 0.8 }),
      ]);
    case "winRestore":
      return svgEl("svg", { ...attrs, viewBox: "0 0 12 12" }, [
        svgEl("rect", { class: "win-ico-line", x: 1.5, y: 3.5, width: 7, height: 7, rx: 0.6 }),
        svgEl("path", { class: "win-ico-line", d: "M3.5 3.5 V1.5 H10.5 V8.5 H8.5" }),
      ]);
    case "winClose":
      return svgEl("svg", { ...attrs, viewBox: "0 0 12 12" }, [
        svgEl("path", { class: "win-ico-line", d: "M1.5 1.5 L10.5 10.5 M10.5 1.5 L1.5 10.5" }),
      ]);
    default:
      return svgEl("svg", attrs, [svgEl("circle", { class: "ico-stroke", cx: 24, cy: 24, r: 10 })]);
  }
}

export function mountIcon(container, name, size = 16) {
  if (!container) return;
  container.replaceChildren(buildIcon(name, size));
}

export function mountThemeAppIcon(container, theme = "terminal", size = 24) {
  if (!container) return;
  container.replaceChildren(buildThemeAppIcon(theme, size));
}
