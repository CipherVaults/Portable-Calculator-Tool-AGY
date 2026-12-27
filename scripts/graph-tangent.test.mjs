import assert from "node:assert/strict";
import test from "node:test";
import { derivativeLine, placeSketch, sketchGeometry } from "../web/src/tools/graph-sketch.js";

const point = [0,1], win = { xMin:-2, xMax:2, yMin:-4, yMax:4 };
const data = { tracePoint:point, derivativeStatus:"finite", slope:0 };
test("a real zero slope, a vertical line and their normals are distinct", () => {
  const vertical = { tracePoint:point, derivativeStatus:"vertical", slope:null };
  const h = [[[-2,1],[2,1]]], v = [[[0,-4],[0,4]]];
  for (const [kind, result, expected] of [
    ["tangent", data, h], ["normal", data, v], ["tangent", vertical, v], ["normal", vertical, h],
  ]) assert.deepEqual(sketchGeometry(derivativeLine(kind, result), win), expected);
  assert.equal(derivativeLine("tangent", { ...data, slope:2 }).slope, 2);
  assert.equal(derivativeLine("normal", { ...data, slope:2 }).slope, -.5);
});
test("a missing slope or invalid point never becomes a horizontal line", () => {
  for (const kind of ["tangent", "normal"]) {
    for (const result of [
      null, { tracePoint:point }, { tracePoint:point, derivativeStatus:"finite" },
      ...[null, NaN, Infinity, -Infinity, "", "0", false].map(slope => ({ ...data, slope })),
      ...["cusp", "domain_error", "unresolved", "bad"].map(derivativeStatus => ({ ...data, derivativeStatus })),
      ...[undefined, null, [0], [0,null], [0,Infinity], [NaN,1], [0,1,2], [0,"1"]]
        .map(tracePoint => ({ ...data, tracePoint })),
    ]) assert.equal(derivativeLine(kind, result), null);
  }
  assert.equal(derivativeLine("normal", { ...data, slope:Number.MIN_VALUE }), null);
});
test("a changed selection, revision or mode invalidates a pending sketch", async () => {
  for (const change of [{ sketchMode:"" }, { revision:2 }, { selected:1 }]) {
    const d = { sketchMode:"tangent", selected:0, functions:[{expression:"x^2+1"}], sketches:[], revision:1 };
    let resolve;
    const result = new Promise(r => resolve = r);
    const pending = placeSketch(d, point, () => result, () => assert.fail("late repaint"));
    Object.assign(d, change);
    resolve(data);
    await pending;
    assert.deepEqual(d.sketches, []);
  }
});
