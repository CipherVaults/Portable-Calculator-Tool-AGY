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

// Chromium lays out in fractional CSS pixels. Allow rounding of the nested
// grid boxes, while keeping a deliberate subpixel offset detectable.
const EPS = .05;

export function assertCapRegistration(key, unit) {
  const {id, cap, glyph, radius, transparent, upright} = key;
  assert(upright, id + " tilted or scaled");
  if (id === "page-up" || id === "page-down") {
    assert(transparent, id + " must share the Page rocker");
  } else {
    assert.equal(radius, "50%", id + " cap corners");
  }
  // Check the outer SVG box. The asymmetric ink inside its viewBox is
  // measured separately. Only exp has an optical nudge, to the right.
  assert(glyph.width > 0 && glyph.height > 0, id + " missing glyph");
  const dx = glyph.x - cap.x + (glyph.width - cap.width) / 2;
  const dy = glyph.y - cap.y + (glyph.height - cap.height) / 2;
  assert(Math.abs(dx) <= EPS || (id === "exp" && Math.abs(dx - .35 * unit) <= EPS),
    id + " glyph x offset " + dx);
  assert(Math.abs(dy) <= EPS, id + " glyph y offset " + dy);
}

export function assertKeyTravel(rest, pressed, moving, mode) {
  const label = rest.id + " " + mode;
  const sameBox = (a, b, part, dy = 0) => {
    for (const axis of ["x", "y", "width", "height"]) {
      const delta = b[axis] - a[axis];
      assert(Math.abs(delta - (axis === "y" ? dy : 0)) <= EPS, label + " " + part + " " + axis + " changed by " + delta);
    }
  };
  assert.equal(pressed.id, rest.id);
  assert(pressed.upright, label + " tilted or scaled");
  sameBox(rest.hit, pressed.hit, "hit target");
  assert.equal(pressed.legends.length, rest.legends.length, label + " printed legends");
  rest.legends.forEach((box, i) => sameBox(box, pressed.legends[i], "legend " + i));
  const travel = moving ? pressed.cap.y - rest.cap.y : 0;
  if (moving) assert(travel > EPS && travel <= 2.001, label + " invalid downward travel " + travel + "px");
  sameBox(rest.cap, pressed.cap, "cap", travel);
  sameBox(rest.glyph, pressed.glyph, "glyph", travel);
}

// A Page stroke has one moving face, one grip and two fixed hit areas.
// Compare the two arrows independently. A whole-cap translation or a
// mirrored pivot would satisfy the ordinary vertical key checks alone.
export function assertPagePivot(rest, stroke, moving) {
  const { pressed, keys, facePitch, gripPitch, compressed } = stroke;
  const label = pressed + " Page rocker";
  const sign = pressed === "page-up" ? 1 : -1;
  assert.equal(facePitch, gripPitch, label + " detached grip");
  assert.equal(compressed, moving, label + " unexpected depth");
  if (moving) {
    assert(sign * facePitch > .02 && sign * facePitch < .1, label + " wrong end tilted");
  } else {
    assert.equal(facePitch, 0, label + " must stay still");
  }
  const travel = new Map();
  for (const k of keys) {
    const before = rest.find(b => b.id === k.id);
    assert(before && !travel.has(k.id), label + " invalid arrow");
    const dy = k.cap.y - before.cap.y;
    assertKeyTravel(before, k, moving && dy > EPS, label);
    travel.set(k.id, dy);
  }
  const near = travel.get(pressed);
  const far = travel.get(pressed === "page-up" ? "page-down" : "page-up");
  if (moving) {
    assert(near > EPS && far > 0 && far < .2 * near, label + " unequal arrow travel required");
  } else {
    assert.equal(near, 0, label + " near arrow moved");
    assert.equal(far, 0, label + " far arrow moved");
  }
}

export function assertOffClearance(keys, unit, mode = "rest") {
  const above = keys.find(key => key.id === "close").cap;
  const ac = keys.find(key => key.id === "ac");
  const badge = ac.offBadge;
  assert(badge?.text === "OFF" && badge.width > 0 && badge.height > 0, "Missing OFF badge");
  assert(Math.abs(badge.fontSize - 12 * unit) <= EPS, "OFF font size " + badge.fontSize);
  const upper = badge.y - (above.y + above.height);
  const lower = ac.cap.y - (badge.y + badge.height);
  assert(upper > 0, "OFF upper clearance " + upper + "px " + mode);
  assert(lower > 0, "OFF lower clearance " + lower + "px " + mode);
}

// Measure the actual outlines rather than the square SVG viewport. A
// substitute system font can have quite different side bearings.
export function assertFaceLettering(keys, mode = "rest") {
  for (const id of ["alpha", "format"]) {
    const { cap, word } = keys.find(key => key.id === id);
    assert(word?.width > 0 && word.height > 0, id + " missing lettering");
    const left = word.x - cap.x;
    const right = cap.x + cap.width - word.x - word.width;
    assert(Math.abs(left - right) <= EPS * 2, id + " lettering off centre " + mode);
    assert(Math.min(left, right) >= cap.width * .09, id + " lettering too near rim " + mode);
    assert(word.height >= cap.width * .2 && word.width >= cap.width * .75, id + " lettering too small " + mode);
  }
  const above = keys.find(key => key.id === "on").cap;
  const { cap, caption } = keys.find(key => key.id === "settings");
  assert(caption?.height > 0 && caption.width > 0, "Missing SETTINGS");
  assert(caption.y > above.y + above.height, "ON reaches SETTINGS caption " + mode);
  assert(caption.y + caption.height < cap.y, "SETTINGS reaches cap " + mode);
}

// Runs in the document under both CDP and Playwright. Exercise the two
// physical feedback classes without issuing calculator commands or saving
// settings. Finish only key transitions, even in a background WebView.
function measureDeck() {
  const root = document.documentElement;
  const body = document.querySelector("#card-scientific");
  const deck = body.querySelector(".instrument-deck");
  const rocker = body.querySelector(".instrument-rocker");
  const buttons = [...deck.querySelectorAll("button[data-key-id]")];
  const isMini = document.body.classList.contains("is-mini-mode");
  const rect = node => node.getBoundingClientRect().toJSON();
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const upright = node => {
    const style = getComputedStyle(node);
    const m = new DOMMatrixReadOnly(style.transform === "none" ? undefined : style.transform);
    return m.is2D && m.a === 1 && m.b === 0 && m.c === 0 && m.d === 1 &&
      (style.rotate === "none" || style.rotate === "0deg") && (style.scale === "none" || style.scale === "1");
  };
  const sample = (list = buttons) => list.map(button => {
    const cap = button.querySelector(".instrument-cap");
    const glyph = cap.querySelector("svg");
    const legends = [...button.querySelectorAll(".instrument-legend, .instrument-legend > span, .instrument-legend svg")];
    const off = button.dataset.keyId === "ac" && button.querySelector(".instrument-secondary");
    const paint = getComputedStyle(cap);
    return {id:button.dataset.keyId, hit:rect(button), cap:rect(cap), glyph:rect(glyph), legends:legends.map(rect),
      word:["alpha", "format"].includes(button.dataset.keyId) ? rect(glyph.lastElementChild) : null,
      caption:button.dataset.keyId === "settings" ? rect(button.querySelector(".instrument-secondary")) : null,
      offBadge:off ? {...rect(off), text:off.textContent, fontSize:parseFloat(getComputedStyle(off).fontSize)} : null,
      upright:[button, cap, glyph, ...legends].every(upright), radius:paint.borderRadius,
      transparent:paint.backgroundImage === "none" && paint.backgroundColor === "rgba(0, 0, 0, 0)" && paint.boxShadow === "none"};
  });
  const pageKeys = buttons.filter(b => b.dataset.keyId.startsWith("page-"));
  const feedback = (name, active, list = buttons) => {
    for (const button of list) button.classList.toggle(name, active);
    for (const effect of [...deck.getAnimations({subtree:true}), ...rocker.getAnimations({subtree:true})]) {
      if (effect instanceof CSSTransition) effect.finish();
    }
  };
  const keys = sample();
  const presses = [];
  const original = root.dataset.tactileKeys;
  try {
    for (const tactile of reduced ? ["on"] : ["on", "off"]) {
      root.dataset.tactileKeys = tactile;
      for (const name of ["is-pointer-down", "is-key-pressed"]) {
        const pivots = [];
        const surface = part => {
          const m = getComputedStyle(rocker, part).transform;
          return new DOMMatrixReadOnly(m === "none" ? undefined : m);
        };
        for (const button of pageKeys) {
          try {
            feedback(name, true, [button]);
            const face = surface("::before");
            pivots.push({pressed:button.dataset.keyId, keys:sample(pageKeys),
              facePitch:face.m23, gripPitch:surface("::after").m23, compressed:face.m43 < 0});
          } finally {
            feedback(name, false, [button]);
          }
        }
        try {
          feedback(name, true);
          presses.push({name, tactile, pivots, keys:sample(), rocker:rect(rocker)});
        } finally {
          feedback(name, false);
        }
      }
    }
  } finally {
    if (original === undefined) delete root.dataset.tactileKeys;
    else root.dataset.tactileKeys = original;
  }
  return {face:rect(body), lcd:rect(body.querySelector("#sciLcd")), rocker:rect(rocker),
    keys, presses, reduced, isMini, scrollWidth:root.scrollWidth, viewport:innerWidth, direction:getComputedStyle(body).direction};
}

function checkPresses({keys, presses, reduced, rocker, face}) {
  assertOffClearance(keys, face.width / 368);
  assertFaceLettering(keys);
  for (const press of presses) {
    const mode = press.name + " tactile=" + press.tactile + " reduced=" + reduced;
    assert.deepEqual(press.rocker, rocker, mode + " moved Page rocker");
    assertOffClearance(press.keys, face.width / 368, mode);
    assertFaceLettering(press.keys, mode);
    const moving = !reduced && press.tactile === "on";
    assert.equal(press.pivots.length, 2, mode + " missing Page key");
    for (const stroke of press.pivots) assertPagePivot(keys, stroke, moving);
    keys.forEach((key, i) => assertKeyTravel(key, press.keys[i], moving, mode));
  }
}

export async function verifyInstrumentRegistration(page, {touch = false, fittedMini = false} = {}) {
  const read = () => page.evaluate(`(${measureDeck})()`);
  const initial = await read();
  const {face, lcd, keys, rocker, scrollWidth, viewport, direction} = initial;
  const unit = face.width / 368;
  assert(unit > 0, "Scientific face is hidden");
  const near = (actual, expected, message) =>
    assert(Math.abs(actual - expected) <= 2, message + ": " + actual + " vs " + expected);
  assert(Math.abs(face.height - face.width * 187.5 / 88) < .15, "Front enclosure must follow the published dimensions");
  if (fittedMini) {
    assert(initial.isMini, "Expected Scientific Mini mode");
    const bottom = await page.evaluate("innerHeight");
    assert(Math.abs(face.bottom - bottom) <= 1, "Scientific Mini leaves space below the enclosure");
    assert(Math.abs(face.top - 36) <= 1, "Scientific Mini leaves space under its title bar");
  }
  near((lcd.x - face.x) / unit, 32, "LCD horizontal inset");
  near((lcd.y - face.y) / unit, 92, "LCD vertical inset");
  near(lcd.width / unit, 304, "LCD width");
  near(lcd.height / unit, 173, "LCD height");
  near((rocker.x - face.x) / unit, 296.7, "Page rocker x");
  near((rocker.y - face.y) / unit, 317.4, "Page rocker y");
  near(rocker.width / unit, 36.6, "Page rocker width");
  near(rocker.height / unit, 83.6, "Page rocker height");
  assert.equal(direction, "ltr", "Fixed hardware order");
  assert.equal(keys.length, 50);
  assert(scrollWidth <= viewport + 1, "Page overflows horizontally");
  const byId = new Map(keys.map(key => [key.id, key]));
  for (const [row, [cy, ids]] of ROWS.entries()) {
    const columns = row < 5 ? CONTROL_COLUMNS : NUMBER_COLUMNS;
    for (const [column, id] of ids.entries()) {
      const key = byId.get(id);
      assert(key, "Missing key " + id);
      const {cap, hit} = key;
      assertCapRegistration(key, unit);
      near((cap.x + cap.width / 2 - face.x) / unit, columns[column], id + " x");
      near((cap.y + cap.height / 2 - face.y) / unit, id === "down" ? 425 : cy, id + " y");
      if (!id.startsWith("page-")) {
        const diameter = id === "ok" ? 34 : (row < 2 || id === "down") ? 31 : row < 5 ? 31.5 : 40;
        near(cap.width / unit, diameter, id + " diameter");
        assert(Math.abs(cap.width / cap.height - 1) < .02, id + " cap proportions");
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
  checkPresses(initial);
  const setMotion = value => page.emulateMedia
    ? page.emulateMedia({reducedMotion:value})
    : page.send("Emulation.setEmulatedMedia", {features:value ? [{name:"prefers-reduced-motion", value}] : []});
  try {
    await setMotion(initial.reduced ? "no-preference" : "reduce");
    const opposite = await read();
    assert.equal(opposite.reduced, !initial.reduced, "Reduced motion emulation was not applied");
    checkPresses(opposite);
  } finally {
    await setMotion(null);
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
