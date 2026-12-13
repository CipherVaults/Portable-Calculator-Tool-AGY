import assert from "node:assert/strict";
import test from "node:test";
import { assertCapRegistration, assertKeyTravel, assertMiniOffClearance } from "./instrument-geometry-qa.mjs";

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

function miniKeys(unit) {
  const close = key("close", unit), ac = key("ac", unit);
  close.cap = {y:-31.5 * unit, height:31.5 * unit};
  ac.cap.y = 12.25 * unit;
  ac.offBadge = {text:"OFF", fontSize:12 * unit, y:1.35 * unit, height:9.9 * unit, width:25 * unit};
  return [close, ac];
}

test("Mini OFF keeps full-size lettering and rejects contact or overlap on either side", () => {
  const [close, ac] = miniKeys(1);
  const check = change => assertMiniOffClearance([close, {...ac, offBadge:{...ac.offBadge, ...change}}], 1);
  check({});
  for (const y of [0, -1]) assert.throws(() => check({y}), /upper clearance/);
  for (const y of [2.35, 3.35]) assert.throws(() => check({y}), /lower clearance/);
  assert.throws(() => check({fontSize:11}), /font size/);
  assert.throws(() => check({text:""}), /Missing Mini OFF/);
  assert.throws(() => check({height:0}), /Missing Mini OFF/);
});

test("Mini right parenthesis must clear OFF even while held alone", () => {
  for (const unit of [.6, 1, 1.5]) {
    const [close, ac] = miniKeys(unit);
    const check = dy => assertMiniOffClearance([press(close, dy * unit), ac], unit, "pressed");
    check(0);
    check(.036 * 31.5);
    assert.throws(() => check(1.5), /upper clearance .*pressed/);
    ac.offBadge.y = .75 * unit;
    check(0);
    assert.throws(() => check(.036 * 31.5), /upper clearance .*pressed/);
  }
});
