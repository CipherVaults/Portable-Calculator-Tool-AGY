// Guards for faults that were found by looking at the running app on phones,
// at 150% text, and with the keyboard. The rules are read from the shipped
// sources, so they need no browser. Run: node --test scripts/reading-layout.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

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
    const hidden = classes.includes("sr-only") || Boolean(open.at(-1)?.hidden);
    const stop = /^(?:a|button|input|select|textarea)$/i.test(tag) || /\btabindex="0"/.test(attrs);
    if (hidden && stop && !/\btabindex="-1"/.test(attrs) && !/\btype="hidden"/.test(attrs)) {
      lost.push(/\bid="([^"]*)"/.exec(attrs)?.[1] ?? tag);
    }
    if (!empty.has(tag) && !attrs.endsWith("/")) open.push({ tag, hidden });
  }
  assert.deepEqual(lost, []);
});

test("the element table gives every key its own room and scrolls when the panel is narrow", () => {
  assert.match(rule(css("lcd"), ".db-companion .db-grid"), /repeat\(18, minmax\(min-content, 1fr\)\)/);
  assert.match(rule(css("lcd"), ".db-grid-scroll"), /overflow(?:-x)?:\s*auto/);
});
