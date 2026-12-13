import assert from "node:assert/strict";
import test from "node:test";
import { assertCapRegistration, assertKeyTravel } from "./instrument-geometry-qa.mjs";

// Small independent measurements in CSS pixels. Mutate one property at a
// time so an unrelated failure cannot make the negative test pass.
function key(id = "7", unit = 1) {
  const box = (x, y, size) => ({x:x * unit, y:y * unit, width:size * unit, height:size * unit});
  return {id, hit:box(0, 0, 45), cap:box(2.5, 2.5, 40), glyph:box(7, 7, 31),
    legends:[box(2, -10, 8), box(35, -10, 8)], radius:"50%", upright:true, transparent:false};
}

function press(rest, dy) {
  const down = structuredClone(rest);
  down.cap.y += dy;
  down.glyph.y += dy;
  return down;
}

test("round caps reject square, rounded-square and single-corner mutants", () => {
  const rest = key();
  assertCapRegistration(rest, 1);
  for (const radius of ["0px", "32%", "50% 50% 0px"]) {
    assert.throws(() => assertCapRegistration({...rest, radius}, 1), /cap corners/);
  }
  for (const id of ["page-up", "page-down"]) {
    const page = key(id);
    assertCapRegistration({...page, radius:"0px", transparent:true}, 1);
    assert.throws(() => assertCapRegistration(page, 1), /share the Page rocker/);
  }
});

test("glyph registration scales the exp exception and rejects shifted SVG boxes", () => {
  for (const unit of [.6, 1, 1.5]) {
    const exp = key("exp", unit);
    assertCapRegistration(exp, unit);
    exp.glyph.x += .35 * unit;
    assertCapRegistration(exp, unit);
    assert.throws(() => assertCapRegistration({...exp, id:"exp10"}, unit), /glyph x offset/);
    exp.glyph.y -= .35 * unit;
    assert.throws(() => assertCapRegistration(exp, unit), /glyph y offset/);
    exp.glyph.y += .35 * unit;
    exp.glyph.x -= .7 * unit;
    assert.throws(() => assertCapRegistration(exp, unit), /glyph x offset/);
  }
});

test("only the cap and glyph travel, downward by at most two CSS pixels", () => {
  const rest = key();
  const check = down => assertKeyTravel(rest, down, true, "pressed");
  check(press(rest, 1.6));
  check(press(rest, 2));
  for (const dy of [-1, 0, 2.1]) assert.throws(() => check(press(rest, dy)), /invalid downward travel/);
  for (const [change, reason] of [
    [k => k.hit.y++, /hit target y/],
    [k => k.legends[1].x++, /legend 1 x/],
    [k => k.cap.x++, /cap x/],
    [k => k.glyph.y--, /glyph y/],
    [k => k.upright = false, /tilted/],
  ]) {
    const down = press(rest, 1.6);
    change(down);
    assert.throws(() => check(down), reason);
  }
  const still = down => assertKeyTravel(rest, down, false, "motion disabled");
  still(press(rest, 0));
  assert.throws(() => still(press(rest, .5)), /cap y/);
});
