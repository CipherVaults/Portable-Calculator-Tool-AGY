// Guards for faults that were found by looking at the running app on phones,
// at 150% text, and with the keyboard. The rules are read from the shipped
// sources, so they need no browser. Run: node --test scripts/reading-layout.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { trapTabKey } from "../web/src/dom.js";
import { tileNumberParts } from "../web/src/tools/units.js";

const read = (path) => readFileSync(new URL(`../web/${path}`, import.meta.url), "utf8");
const css = (name) => read(`styles/${name}.css`).replace(/\/\*[\s\S]*?\*\//g, "");
const rule = (sheet, selector) => {
  const start = sheet.indexOf(`${selector} {`);
  assert.notEqual(start, -1, `missing rule: ${selector}`);
  return sheet.slice(sheet.indexOf("{", start) + 1, sheet.indexOf("}", start));
};

test("the Tab key never lands on a control that only screen readers can find", () => {
  const html = read("index.html").replace(/<!--[\s\S]*?-->/g, "");
  const empty = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);
  const open = [];
  const lost = [];
  for (const [, close, tag, attrs] of html.matchAll(/<(\/?)([a-z][a-z0-9-]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>/gi)) {
    if (close) {
      while (open.length && open.pop().tag !== tag);
      continue;
    }
    const classes = /\bclass="([^"]*)"/.exec(attrs)?.[1].split(/\s+/) ?? [];
    const hidden = (classes.includes("sr-only") && !classes.includes("show-on-focus")) || Boolean(open.at(-1)?.hidden);
    const stop = /^(?:a|button|input|select|textarea)$/i.test(tag) || /\btabindex="0"/.test(attrs);
    if (hidden && stop && !/\btabindex="-1"/.test(attrs) && !/\btype="hidden"/.test(attrs)) {
      lost.push(/\bid="([^"]*)"/.exec(attrs)?.[1] ?? tag);
    }
    if (!empty.has(tag) && !attrs.endsWith("/")) open.push({ tag, hidden });
  }
  assert.deepEqual(lost, []);
  // The filters for one tool or one calculator have no button. The keyboard needs them, in sight.
  for (const id of ["historyModeFilter", "historyFilter"]) {
    assert.doesNotMatch(new RegExp(`<select[^>]*id="${id}"[^>]*>`).exec(html)[0], /tabindex/);
  }
  assert.match(html, /class="history-filters sr-only show-on-focus">\s*<select/);
  assert.match(rule(css("base"), ".show-on-focus:focus-within"), /position: static;[^]*clip-path: none/);
});

test("the element table gives every key its own room and scrolls when the panel is narrow", () => {
  assert.match(rule(css("lcd"), ".db-companion .db-grid"), /repeat\(18, minmax\(min-content, 1fr\)\)/);
  assert.match(rule(css("lcd"), ".db-grid-scroll"), /overflow(?:-x)?:\s*auto/);
});

test("a conversion tile may cut decimals but never hides how large its number is", () => {
  for (const [engine, shown, parts] of [
    ["0.62137119", "0.62137119", ["0.62137119", "", ""]],
    ["0.62137119223733396961743418436332", "0.62137119223733396961743418436332", ["0.621371192", "23733396961743418436332", ""]],
    ["1,000,000,000,000", "1.000.000.000.000", ["1.000.000.000.000", "", ""]],
    ["-39,370.07874015748", "-39.370,07874015748", ["-39.370,07874", "015748", ""]],
    ["-1,234,567,890.1234", "-1 234 567 890,1234", ["-1 234 567 890,1", "234", ""]],
    ["-0.0000012345678", "-0,0000012345678", ["-0,000001234", "5678", ""]],
    ["9.5367431640625e-7", "9,5367431640625e-7", ["9,536743", "1640625", "e-7"]],
    ["1e+25", "1e+25", ["1", "", "e+25"]],
    ["0", "0", ["0", "", ""]],
    ["2.5", "٢٫٥", ["٢٫٥", "", ""]],
  ]) assert.deepEqual(tileNumberParts(engine, shown), parts, engine);
  const sheet = css("instruments");
  assert.match(sheet, /\.units-tile-val \{ white-space: normal; overflow-wrap: anywhere; \}/);
  assert.match(sheet, /\.units-tile-start:has\(\+ \.units-tile-rest\)::after \{ content: "…"; \}/);
});

test("the panel title moves under its buttons instead of breaking into a narrow column", () => {
  const sheet = css("scientific");
  const narrow = sheet.slice(sheet.indexOf("@container (max-width: 29rem)"));
  assert.match(rule(narrow, ".companion-nav"), /flex-wrap: wrap/);
  assert.match(rule(narrow, ".companion-header #companionDocument"), /flex: 1 1 8rem/);
});

test("list headings stay whole and the list table can scroll sideways", () => {
  assert.match(rule(css("lcd"), ".stat-companion .stat-data"), /table-layout: auto/);
  assert.match(rule(css("lcd"), "#sciRightWorkbench .stat-companion .stat-data th button"), /overflow: visible/);
  // The phone rule for 44-pixel buttons is stronger than a plain class rule.
  assert.match(rule(css("lcd"), "#sciRightWorkbench .stat-companion .stat-data td button"), /min-inline-size: 100%/);
  assert.match(read("src/tools/stat-lab.js"), /companion \? el\("div", \{ className: "stat-table-scroll" \}, \[table\]\) : table/);
  // Only the list frame may reach past the panel; result tables must not.
  assert.doesNotMatch(css("lcd"), /\.stat-companion \.stat-table-scroll \{/);
});

test("a list cell tells a screen reader its number, not only its place", () => {
  const source = read("src/tools/stat-lab.js");
  assert.match(source, /statCaption\("row"\) \+ " " \+ statNo\(i\) \+ \(shown && ": " \+ shown\)/);
});

test("phone settings keep long tool names whole", () => {
  assert.match(css("components"),
    /\.visible-tools-grid:is\(:lang\(de\), :lang\(fr\), :lang\(it\), :lang\(pt\), :lang\(ru\)\) \{ grid-template-columns: repeat\(auto-fit, minmax\(min\(100%, 13rem\), 1fr\)\)/);
});

test("dropdowns on the light calculator screen are painted light in every theme", () => {
  assert.match(rule(css("lcd"), "#sciLcdViewport"), /color-scheme: light/);
  const light = [...css("tokens").matchAll(/--face-screen: (#[0-9a-f]{6});/gi)].map((m) => m[1]);
  assert.ok(light.length > 0);
  for (const color of light) assert.ok(parseInt(color.slice(1, 3), 16) > 0xc0, `${color} is not a light screen`);
});

test("asking to clear History keeps the keyboard focus in place at every step", () => {
  const source = read("src/main.js");
  const start = source.indexOf('clearHistoryBtn.addEventListener("click"');
  const flow = source.slice(start, source.indexOf("const pinnedScope", start));
  assert.match(flow, /clearHistoryConfirm\.classList\.remove\("hidden"\);[\s\S]*?byId\("cancelClearHistoryBtn"\)\.focus\(\);/);
  assert.match(flow, /closeClearHistoryConfirm = \(\) => \{[\s\S]*?clearHistoryBtn\.focus\(\);\s*\};/);
  assert.match(flow, /"confirmClearHistoryBtn"\)\.addEventListener\("click", async \(\) => \{\s*closeClearHistoryConfirm\(\);/);
});

test("redrawing History hands the keyboard focus to the matching button", () => {
  const source = read("src/main.js");
  assert.match(source, /syncHistoryFilterOptions\(\);\s*(?:\/\/[^\n]*\s*)?drawHistory\(false\);/);
  assert.match(source, /function renderHistory\(reuseRows = false\) \{\s*const restoreFocus = holdHistoryFocus\(\);\s*drawHistory\(reuseRows\);\s*restoreFocus\(\);\s*\}/);
});

test("Shift+Tab stays inside a dialog when Linux reports its key as Unidentified", () => {
  const box = { clientRects: 1 };
  const node = (id) => ({ id, tabIndex: 0, matches: () => false, closest: () => null, getClientRects: () => [box], focus() { document.activeElement = this; } });
  const items = [node("first"), node("middle"), node("last")];
  const container = { querySelectorAll: () => items, contains: (item) => items.includes(item) };
  const saved = globalThis.document;
  globalThis.document = { activeElement: items[0] };
  try {
    const press = (fields) => {
      let stopped = false;
      trapTabKey(container, { code: "Tab", preventDefault: () => { stopped = true; }, ...fields });
      return [stopped, document.activeElement.id];
    };
    assert.deepEqual(press({ key: "Unidentified", shiftKey: true }), [true, "last"]);
    assert.deepEqual(press({ key: "Tab", shiftKey: false }), [true, "first"]);
    assert.deepEqual(press({ key: "Tab", shiftKey: true }), [true, "last"]);
    assert.deepEqual(press({ key: "a", code: "KeyA", shiftKey: true }), [false, "last"]);
    assert.deepEqual(press({ key: "Escape", code: "Tab", shiftKey: true }), [false, "last"]);
  } finally {
    globalThis.document = saved;
  }
});

test("a register message keeps its distance from the word before it", () => {
  // The gap belongs to the message itself. Linux did not redraw a gap that depended on :has(:empty).
  assert.match(rule(css("lcd"), "#sciLcdViewport .matrix-register .matrix-status:not(:empty)"), /margin-inline: \.65em/);
});

test("a deleted History entry never leaves the focus on another delete button", () => {
  const source = read("src/main.js");
  const start = source.indexOf("  function holdHistoryFocus() {");
  const text = source.slice(start, source.indexOf("\n  }\n", start) + 5);
  const button = (row, id, badge) => ({ id, badge, closest: () => row, matches: (query) => query === ":focus-visible" && document.keyboard, focus() { document.activeElement = this; } });
  const makeRow = (id, badge) => {
    const row = { id: `row ${id}`, dataset: { entryId: id }, closest: () => row, matches: () => false, focus() { document.activeElement = this; } };
    const all = [...(badge ? [button(row, `${id} badge`, true)] : []), ...["pin", "steps", "delete"].map((name) => button(row, `${id} ${name}`))];
    row.querySelectorAll = (query) => { assert.match(query, /:not\(\.history-lineage-badge\)/); return all.filter((item) => !item.badge); };
    row.press = (name) => all.find((item) => item.id === `${id} ${name}`);
    return row;
  };
  const saved = globalThis.document;
  const list = { rows: [], contains: (item) => list.rows.some((row) => item?.closest?.() === row), querySelectorAll: () => list.rows };
  const hold = new Function("historyList", "byId", `${text}; return holdHistoryFocus;`)(list, () => button(null, "clear"));
  const run = (before, focused, after, keyboard = true) => {
    list.rows = before;
    const body = { id: "body" };
    globalThis.document = { activeElement: focused, keyboard };
    const restore = hold();
    list.rows = after;
    if (!after.some((row) => focused.closest() === row)) document.activeElement = body;
    restore();
    return document.activeElement.id;
  };
  try {
    const [a, b, c] = [makeRow("a"), makeRow("b", true), makeRow("c")];
    assert.equal(run([a, b, c], b.press("steps"), [a, makeRow("b", true), c]), "b steps");
    assert.equal(run([a, b, c], b.press("delete"), [a, c]), "row c");
    assert.equal(run([a, b, c], c.press("delete"), [a, b]), "row b");
    // The list is drawn again when the deletion is saved: stay on the row, not on its first button.
    assert.equal(run([a, c], c, [a, makeRow("c")]), "row c");
    assert.equal(run([a], a.press("delete"), []), "clear");
    assert.equal(run([a, b], a.press("delete"), [b], false), "body");
  } finally {
    globalThis.document = saved;
  }
});

test("the panel's two mode words and the Geometry heading stay whole at 150% text", () => {
  assert.match(css("scientific"), /@container \(max-width: 29rem\) \{[^@]*\.companion-header \.companion-modes button \{ padding-inline: \.1rem; \}/);
  assert.match(rule(css("lcd"), ".geo-header :is(h2,strong)"), /overflow-wrap: break-word/);
  assert.match(css("lcd"), /\.geo-header \{ flex-wrap: wrap; \}/);
});
