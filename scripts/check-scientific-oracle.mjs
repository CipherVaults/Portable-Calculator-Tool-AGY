#!/usr/bin/env node
// Independent analytic values; compare the complete serialized response before inspecting it.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ENGINE_WASM, NativeBridge, WasmEngine, buildBridge } from "./check-wasm.mjs";

buildBridge();
const wasm = new WasmEngine((await WebAssembly.instantiate(readFileSync(ENGINE_WASM), {})).instance);
const bridge = new NativeBridge("UTC");
let comparisons = 0;
async function call(op, args, success = true) {
  const req = JSON.stringify(args);
  const [native] = await bridge.callBatch([{ op, req }]);
  assert.equal(wasm.call(op, req), native, op + " parity");
  const parsed = JSON.parse(native);
  assert.equal(parsed.ok, String(success), op + " " + req + " => " + native.slice(0, 250));
  comparisons++;
  return parsed.result;
}
function close(actual, expected, tol = 1e-10) {
  assert.ok(actual !== null && Number.isFinite(Number(actual)) &&
    Math.abs(Number(actual) - expected) <= tol, "Expected " + expected + " ± " + tol + ", got " + actual);
}
// Consume each root once so duplicate roots cannot satisfy several expected roots.
function checkRoots(roots, expected) {
  const pairs = roots.map(z => [Number(z.re), Number(z.im)]);
  assert.equal(pairs.length, expected.length);
  for (const [re, im] of expected) {
    const index = pairs.findIndex(([x, y]) => Math.abs(x - re) < 1e-11 && Math.abs(y - im) < 1e-11);
    assert.notEqual(index, -1, "Missing root " + JSON.stringify([re, im]) + " in " + JSON.stringify(roots));
    pairs.splice(index, 1);
  }
}

// Construct polynomials from known real and conjugate roots and distributions
// from short exact binomial expansions, independently of the engine algorithms.
async function checkGeneratedCases() {
  let seed = 0x43415349;
  function integer(min, max) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return min + Math.floor(seed / 4294967296 * (max - min + 1));
  }
  for (let i = 0; i < 96; i++) {
    const r = integer(-20, 20);
    const s = i % 5 === 0 ? r : integer(-20, 20);
    const t = integer(-20, 20);
    const imag = integer(1, 9);
    const coeffs = i % 2 === 0
      ? [1, -r-s-t, r*s+s*t+t*r, -r*s*t]
      : [1, -r-2*s, s*s+imag*imag+2*r*s, -r*(s*s+imag*imag)];
    const expected = i % 2 === 0 ? [[r, 0], [s, 0], [t, 0]] : [[r, 0], [s, imag], [s, -imag]];
    const poly = await call("calc.equation", {action:"polynomial", coefficients:coeffs.map(String)});
    checkRoots(poly.roots, expected);

    const z = await call("calc.complex", {action:"mul", a:[r,s].map(String), b:[t,imag].map(String)});
    assert.equal(z.re, String(r*t-s*imag));
    assert.equal(z.im, String(r*imag+s*t));

    const m = [[r,s,t],[0,imag,r],[0,0,s]];
    const det = await call("calc.matrix", {action:"det", a:m.map(row => row.map(String))});
    assert.equal(det.value, String(r*imag*s));

    const p = [r,s,t], q = [t,r,imag];
    const dot = await call("calc.vector", {action:"dot", a:p.map(String), b:q.map(String)});
    assert.equal(dot.value,String(r*t+s*r+t*imag));

    const n = integer(1, 28), k = integer(0, n);
    const probability = integer(1, 7) / 8;
    let combination = 1, cdf = 0;
    for (let j = 0; j <= k; j++) {
      cdf += combination * probability**j * (1-probability)**(n-j);
      combination = combination * (n-j) / (j+1);
    }
    const bin = await call("calc.stats", {action:"binomialCdf", n, k, p:probability});
    close(bin.value, cdf, 2e-14);
  }
}

try {
  for (const [request, expected] of [
    [{ action: "derivative", expression: "x^3", x0: -2 }, 12],
    [{ action: "derivative", expression: "1e12*x^2", x0: 0 }, 0],
    [{ action: "derivative", expression: "sin(x)", angleUnit: "rad", x0: 0 }, 1],
    [{ action: "integral", expression: "sin(x)", angleUnit: "rad", a: 0, b: Math.PI }, 2],
    [{ action: "integral", expression: "x^2", a: 3, b: 0 }, -9],
    [{ action: "sum", expression: "k^2", start: 1, end: 100 }, 338350],
  ]) close((await call("calc.calculus", request)).value, expected, 1e-7);

  for (const [expression, exact] of [
    ["2/6+1/3","2/3"],["sqrt(12)/2","sqrt(3)"],["1/sqrt(2)","sqrt(2)/2"],
    ["sqrt(8)/3+2^3","8+2*sqrt(2)/3"], ["-2^2","-4"], ["2^-3","1/8"],
    ["sin(45)","sqrt(2)/2"], ["ln(2)",null],
  ]) {
    const r = await call("calc.scientific.eval",{expression,angleUnit:"deg"});
    assert.equal(r.exact,exact,"Exact form of " + expression);
  }
  const a = ["2", "3"], b = ["1", "-2"];
  for (const [action, re, im] of [["add", 3, 1], ["sub", 1, 5], ["mul", 8, -1], ["div", -0.8, 1.4]]) {
    const z = await call("calc.complex", { action, a, b });
    close(z.re, re); close(z.im, im);
  }
  for (const [request, re, im] of [
    [{ action: "abs", a: ["3","4"] }, 5, 0],
    [{ action: "arg", a: ["0","1"], angleUnit: "deg" }, 90, 0],
    [{ action: "conj", a }, 2, -3],
    [{ action: "pow", a: ["1","1"], b: ["2","0"] }, 0, 2],
    [{ action: "polar", a: ["2","90"], angleUnit: "deg" }, 0, 2],
  ]) {
    const z = await call("calc.complex", request);
    close(z.re, re); close(z.im, im);
  }
  for (const [coefficients, expected] of [
    [["1","-5","6"], [[2,0],[3,0]]], [["1","0","4"], [[0,2],[0,-2]]],
    [["1","-6","11","-6"], [[1,0],[2,0],[3,0]]],
    [["1","0","0","-1"], [[1,0],[-0.5,Math.sqrt(3)/2],[-0.5,-Math.sqrt(3)/2]]],
  ]) {
    const { roots } = await call("calc.equation", { action: "polynomial", coefficients });
    checkRoots(roots, expected);
  }
  for (const [matrix, rhs, expected] of [
    [[["2","1"],["1","-1"]], ["7","2"], [3,1]],
    [[["0","2","0"],["1","1","0"],["2","0","1"]], ["4","3","5"], [1,2,3]],
  ]) {
    const { values } = await call("calc.equation", { action: "linear", matrix, rhs });
    assert.deepEqual(values.map(Number), expected);
  }
  close((await call("calc.equation", { action: "root", expression: "x^2-2", x0: 1.5 })).value, Math.SQRT2);
  const matrix = [["4","7"],["2","6"]];
  for (const [action, expected] of [["det",10], ["inverse",[[0.6,-0.7],[-0.2,0.4]]],
    ["transpose",[[4,2],[7,6]]], ["mul",[[30,70],[20,50]]], ["sub",[[0,0],[0,0]]], ["add",[[8,14],[4,12]]]]) {
    const args = { action, a: matrix };
    if (["mul","sub","add"].includes(action)) args.b = matrix;
    const { value } = await call("calc.matrix", args);
    if (Array.isArray(expected)) assert.deepEqual(value.map(row => row.map(Number)), expected);
    else close(value, expected);
  }
  const tiny = await call("calc.matrix", { action: "det", a: [["1","1"],["1","1.000000000000000000000000000001"]] });
  assert.equal(Number(tiny.value), 1e-30);
  for (const [action, expected] of [["dot",0], ["norm",1], ["angle",90], ["cross",[0,0,1]]]) {
    const args = { action, a: ["1","0","0"], angleUnit: "deg" };
    if (action !== "norm") args.b = ["0","1","0"];
    const { value } = await call("calc.vector", args);
    if (Array.isArray(expected)) assert.deepEqual(value.map(Number), expected);
    else close(value, expected);
  }
  const stat = await call("calc.stats", { action: "summary", values: [1,2,3,4,5,6,7,8] });
  for (const [key, val] of Object.entries({n:8,mean:4.5,sum:36,sumSquares:204,
    populationStd:Math.sqrt(5.25),sampleStd:Math.sqrt(6), min:1, q1:2.5, median:4.5, q3:6.5, max:8})) close(stat[key],val);
  for (const [request, value] of [
    [{ action:"normalPdf", mean:0, sigma:1, x:0 }, 1/Math.sqrt(2*Math.PI)],
    [{ action:"normalCdf", mean:1, sigma:2, x:3 }, 0.841344746068543],
    [{ action:"binomialPmf", n:10, k:3, p:0.5 }, 120/1024],
    [{ action:"binomialCdf", n:10, k:3, p:0.5 }, 176/1024],
    [{ action:"binomialCdf", n:2000, k:1000, p:0.5 }, 0.5089195055729272],
  ]) close((await call("calc.stats", request)).value, value, 1e-9);
  const viewport = { xMin:-3,xMax:3,yMin:-3,yMax:3,pixelWidth:320,angleUnit:"rad" };
  for (const [plotType,fn,radius] of [
    ["polar",{ expression:"2" },2],
    ["parametric",{ xExpression:"cos(t)",expression:"sin(t)" },1],
  ]) {
    const r = await call("graph.sample",{ ...viewport, plotType, functions:[{id:"f1",...fn}],
      parameterMin:0,parameterMax:2*Math.PI });
    const pts = r.curves[0].segments.flat();
    assert.ok(pts.length >= 50);
    for (const [x,y] of pts) close(x*x+y*y,radius*radius);
    for (const sign of [-1,1]) assert.ok(pts.some(pt=>pt[1]*sign>0.99*radius));
  }
  const { curves } = await call("graph.sample", { ...viewport, functions:[{id:"f1",expression:"x^2-1"}],
    extrema:true, integral:{id:"f1",a:0,b:2} });
  close(curves[0].integral.value, 2/3);
  assert.ok(curves[0].integral.segments.flat().length > 2);
  assert.ok(curves[0].minima.some(([x,y])=>Math.abs(x)<1e-5 && Math.abs(y+1)<1e-8));
  for (const [op,req] of [
    ["calc.calculus",{action:"sum",expression:"k",start:0,end:1e12}],
    ["calc.calculus",{action:"derivative",expression:"abs(x)",x0:0}],
    ["calc.calculus",{action:"integral",expression:"1/x",a:-1,b:1}],
    ["calc.complex",{action:"div",a,b:["0","0"]}],
    ["calc.matrix",{action:"inverse",a:[["1","1"],["1","1"]]}],
    ["calc.stats",{action:"normalPdf",x:0,mean:0,sigma:0}],
  ]) await call(op,req,false);
  // The action itself is valid. Rejection must come from the unrecognized field.
  for (const [op, request] of [
    ["calculus",{action:"derivative",expression:"x",x0:0}],
    ["complex",{action:"abs",a}], ["matrix",{action:"det",a:matrix}],
    ["vector",{action:"norm",a:["1","0","0"]}],
    ["equation",{action:"polynomial",coefficients:["1","0","1"]}],
    ["stats",{action:"summary",values:[0]}],
  ]) await call("calc."+op,{...request,extra:1},false);
  for (const [a,b] of [[17,23],[-13,11],[4,-8]]) {
    const roots = await call("calc.equation",{action:"polynomial",coefficients:["1",String(-a-b),String(a*b)]});
    assert.deepEqual(roots.roots.map(z => Number(z.re)).sort((x,y)=>x-y),[a,b].sort((x,y)=>x-y));
  }
  const table = await call("graph.table",{functions:[{id:"f1",expression:"x^2"}],xStart:-2,xStep:1,count:5,derivatives:true});
  for (const row of table.rows) close(row.derivatives[0],2*row.x,1e-7);
  const polar = await call("graph.trace",{functions:[{id:"f1",expression:"2"}],plotType:"polar",angleUnit:"deg",x:90});
  close(polar.values[0].xCoordinate,0); close(polar.values[0].y,2);
  const loop = await call("graph.sample",{...viewport, functions:[{id:"f1",xExpression:"cos(t)",expression:"sin(t)"}],
    plotType:"parametric",parameterMin:0,parameterMax:2*Math.PI,integral:{id:"f1",a:0,b:2*Math.PI}});
  close(loop.curves[0].integral.value,-Math.PI,1e-7);
  const neighbors = await call("calc.equation", {
    action:"polynomial", coefficients:["1","-2.00000000000000000001","1.00000000000000000001"],
  });
  assert.deepEqual(neighbors.roots, [{re:"1",im:"0"}, {re:"1.00000000000000000001",im:"0"}]);
  const projected = await call("graph.sample", {
    ...viewport, plotType:"parametric", parameterMin:-1, parameterMax:1,
    functions:[{id:"up",xExpression:"t",expression:"t"}, {id:"down",xExpression:"t",expression:"-t"}],
  });
  assert.equal(projected.intersections.length,1);
  close(projected.intersections[0].x,0); close(projected.intersections[0].y,0);
  await checkGeneratedCases();
  console.log("check-scientific-oracle OK: " + comparisons + " analytic and rejection cases; every native/WASM response byte-identical.");
} finally {
  await bridge.close();
}
