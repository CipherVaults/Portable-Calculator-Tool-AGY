import assert from "node:assert/strict";

// Independent registration landmarks from the approved frontal drawing.
const CONTROL_COLUMNS = [52, 104, 157, 210, 263, 315];
const NUMBER_COLUMNS = [56, 120, 183, 247, 310];
const ROWS = [
  [337, ["on", "home", "prev", "up", "next", "page-up"]],
  [380, ["settings", "back", "left", "ok", "right", "page-down"]],
  [435, ["shift", "alpha", "variable", "down", "catalog", "tools"]],
  [478, ["var-x", "fraction", "radical", "power", "square", "exp"]],
  [523, ["comma", "sin", "cos", "tan", "open", "close"]],
  [571, ["7", "8", "9", "delete", "ac"]],
  [625, ["4", "5", "6", "times", "divide"]],
  [678, ["1", "2", "3", "plus", "minus"]],
  [731, ["0", "decimal", "exp10", "format", "exe"]],
];

export async function verifyInstrumentRegistration(page, {touch = false, fittedMini = false} = {}) {
  const {face, lcd, keys, scrollWidth, viewport, direction} = await page.evaluate(`(() => {
    const rect = node => node.getBoundingClientRect().toJSON();
    const body = document.querySelector("#card-scientific");
    return {face:rect(body), lcd:rect(document.querySelector("#sciLcd")),
      keys:[...body.querySelectorAll("button[data-key-id]")].map(k => {
        const cap = k.querySelector(".instrument-cap");
        const paint = getComputedStyle(cap);
        return {id:k.dataset.keyId, cap:rect(cap), hit:rect(k),
          radius:paint.borderTopLeftRadius, backgroundImage:paint.backgroundImage};
      }), scrollWidth:document.documentElement.scrollWidth, viewport:innerWidth,
      direction:getComputedStyle(body).direction};
  })()`);
  const unit = face.width / 368;
  assert(unit > 0, "Scientific face is hidden");
  const near = (actual, expected, message) =>
    assert(Math.abs(actual - expected) <= 2, message + ": " + actual + " vs " + expected);
  assert(Math.abs(face.height - face.width * 187.5 / 88) < .15, "Front enclosure must follow the published dimensions");
  if (fittedMini) {
    const bottom = await page.evaluate("innerHeight");
    assert(Math.abs(face.bottom - bottom) <= 1, "Scientific Mini leaves space below the enclosure");
    assert(Math.abs(face.top - 36) <= 1, "Scientific Mini leaves space under its title bar");
  }
  near((lcd.x - face.x) / unit, 32, "LCD horizontal inset");
  near((lcd.y - face.y) / unit, 92, "LCD vertical inset");
  near(lcd.width / unit, 304, "LCD width");
  near(lcd.height / unit, 173, "LCD height");
  assert.equal(direction, "ltr", "Fixed hardware order");
  assert.equal(keys.length, 50);
  assert(scrollWidth <= viewport + 1, "Page overflows horizontally");
  const byId = new Map(keys.map(key => [key.id, key]));
  for (const [row, [cy, ids]] of ROWS.entries()) {
    const columns = row < 5 ? CONTROL_COLUMNS : NUMBER_COLUMNS;
    for (const [column, id] of ids.entries()) {
      const {cap, hit, radius, backgroundImage} = byId.get(id);
      near((cap.x + cap.width / 2 - face.x) / unit, columns[column], id + " x");
      near((cap.y + cap.height / 2 - face.y) / unit, id === "down" ? 425 : cy, id + " y");
      if (!id.startsWith("page-")) {
        const diameter = id === "ok" ? 34 : (row < 2 || id === "down") ? 31 : row < 5 ? 31.5 : 40;
        near(cap.width / unit, diameter, id + " diameter");
        assert(Math.abs(cap.width / cap.height - 1) < .02, id + " cap proportions");
        const roundControl = ["up", "down", "left", "right", "ok"].includes(id);
        assert.equal(radius, roundControl ? "50%" : "32%", id + " cap corners");
        assert.equal(backgroundImage, "none", id + " flat cap finish");
      }
      if (touch) assert(Math.min(hit.width, hit.height) >= 44, id + " touch target below 44 CSS px");
    }
  }
  for (const [i, key] of keys.entries()) {
    for (const other of keys.slice(i + 1)) {
      const a = key.hit, b = other.hit;
      const overlapX = Math.min(a.right, b.right) - Math.max(a.left, b.left);
      const overlapY = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      assert(overlapX < .05 || overlapY < .05, key.id + " overlaps " + other.id);
    }
  }
  return {face, lcd, targetCount: keys.length, minimumHit: Math.min(...keys.map(k=>k.hit.width))};
}

// Narrow and zoomed user agents can switch to a scrolling deck while keeping
// the same active LCD. Check geometry, keyboard focus and the way back.
export async function verifyEnlargedInstrument(page) {
  const normal = await verifyInstrumentRegistration(page);
  const readScreen = () => page.evaluate('document.querySelector("#sciLcdViewport").textContent');
  const screen = await readScreen();
  await page.evaluate('document.querySelector("#sciPhoneZoom").click()');
  await page.waitFor('document.querySelector("#tool-scientific").classList.contains("instrument-enlarged")');
  const metrics = await page.evaluate(`(() => {
    const slot = document.querySelector(".instrument-slot");
    const keys = [...slot.querySelectorAll("button[data-key-id]")];
    const edges = keys.map(key => key.getBoundingClientRect());
    return {
      count: keys.length,
      smallest: Math.min(...edges.map(box => Math.min(box.width, box.height))),
      scrollable: slot.scrollHeight > slot.clientHeight,
      overflow: document.documentElement.scrollWidth - innerWidth,
      direction: getComputedStyle(keys[0]).direction,
      focused: document.activeElement.id
    };
  })()`);
  assert.equal(metrics.count, normal.targetCount);
  assert(metrics.smallest >= 44, "Enlarged phone targets below 44 CSS px");
  assert(metrics.scrollable, "The enlarged deck must scroll inside its viewport");
  assert(metrics.overflow <= 1, "Enlarged deck overflows the page horizontally");
  assert.equal(metrics.direction, "ltr");
  assert.equal(metrics.focused, "sciRestoreFace");
  assert.equal(await readScreen(), screen);
  await page.evaluate('document.querySelector("#sciRestoreFace").click()');
  await page.waitFor('!document.querySelector("#tool-scientific").classList.contains("instrument-enlarged")');
  assert.equal(await page.evaluate("document.activeElement.id"), "sciSetupKey");
  assert.equal(await readScreen(), screen);
  const restored = await verifyInstrumentRegistration(page);
  assert.equal(restored.face.width, normal.face.width);
}
