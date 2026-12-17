import assert from "node:assert/strict";
import test from "node:test";
import { bindPlotGesture, createRegionZoom, validZoomView, zoomCoordinates, zoomEqualUnits, zoomRegion } from "../web/src/tools/graph-zoom.js";

const view = Object.freeze({ xMin:-8, xMax:12, yMin:-9, yMax:3 });

test("screen y points down, graph y points up, and the outer edges are exact", () => {
  assert.deepEqual(zoomCoordinates(view,[0,0]), [-8,3]);
  assert.deepEqual(zoomCoordinates(view,[1,1]), [12,-9]);
  assert.deepEqual(zoomCoordinates(view,[-0.3,9]), [-8,-9]);
  assert.deepEqual(zoomCoordinates(view,[0.25,0.5]), [-3,-3]);
  const wide = { ...view, xMin:-1e100, xMax:0.00001, yMin:-1e-12, yMax:1e95 };
  assert.deepEqual(zoomRegion(wide,[1,1],[0,0]), wide);
});

test("all orders of opposite corners give identical ranges", () => {
  const range = { xMin:-3, xMax:7, yMin:-6, yMax:0 };
  for (const x of [0.25,0.75]) for (const y of [0.25,0.75])
    assert.deepEqual(zoomRegion(view,[x,y],[1-x,1-y]), range);
});

test("refuse a line, a sub-pixel slip, collapsed precision and non-finite spans", () => {
  for (const end of [[0,0], [0,1], [1,0], [1,1e-14], [Number.NaN,1]])
    assert.equal(zoomRegion(view,[0,0],end), null);
  const extreme = { ...view, xMin:1e16, xMax:1e16+2 };
  assert.equal(zoomRegion(extreme,[0,0],[0.1,1]), null);
  for (const xMax of [-9, -8, Infinity, NaN])
    assert.equal(validZoomView({ ...view, xMax }), false);
  assert.equal(validZoomView({ ...view, yMin:-1e308, yMax:1e308 }), false);
});

test("equal scales preserve the x center and both y limits at varied sizes", () => {
  for (const [width,height] of [[248.42,111.95],[270,140],[473,200],[800,640],[100,400]]) {
    const next = zoomEqualUnits(view,width,height);
    assert.equal(next.yMin, -9);
    assert.equal(next.yMax, 3);
    assert(Math.abs((next.xMax+next.xMin)/2 - 2) < 1e-12);
    assert(Math.abs(width/(next.xMax-next.xMin) - height/(next.yMax-next.yMin)) < 1e-12);
  }
  for (const width of [0,-1,NaN,Infinity]) assert.equal(zoomEqualUnits(view,width,300), null);
  assert.equal(zoomEqualUnits({ ...view, yMin:-4e307, yMax:4e307 },400,100), null);
});

test("arrows stay within the graph, Enter on a line leaves the anchor editable", () => {
  const answers = [];
  const pick = createRegionZoom(view, () => {}, v => answers.push(v));
  for (let i = 0; i < 26; i++) { pick.key("left"); pick.key("up"); }
  assert.deepEqual(pick.state.cursor,[0,0]);
  pick.key("ok");
  pick.key("down");
  pick.key("exe");
  assert(pick.state.invalid);
  assert.deepEqual(answers, []);
  pick.key("right");
  assert(!pick.state.invalid);
  pick.key("exe");
  assert.deepEqual(answers, [{ xMin:-8, xMax:-7.5, yMin:2.7, yMax:3 }]);
});

test("Back undoes a corner before exiting with no range", () => {
  const answers = [];
  const pick = createRegionZoom(view, () => {}, v => answers.push(v));
  pick.key("ok");
  pick.key("left");
  pick.key("up");
  pick.back();
  assert.equal(pick.state.start,null);
  assert.deepEqual(pick.state.cursor,[0.5,0.5]);
  assert.deepEqual(answers,[]);
  pick.back();
  assert.deepEqual(answers,[null]);
});

function setup() {
  const answers = [];
  const pick = createRegionZoom(view, () => {}, v => answers.push(v));
  let active = true;
  const surface = (width, height) => {
    const events = {};
    const canvas = {
      isConnected:true, setPointerCapture() {},
      getBoundingClientRect:() => ({ left:10, top:30, width, height }),
      addEventListener:(key, f) => { events[key] = f; },
    };
    pick.bind(canvas,() => active);
    return (action, x = 0.5, y = 0.5, id = 1) => events[action]({
      clientX:10+width*x, clientY:30+height*y, pointerId:id, button:0, isPrimary:id === 1,
    });
  };
  return { pick, answers, lcd:surface(240,120), companion:surface(780,400), leave:() => { active = false; } };
}

test("two taps can use different plots, ordinary hand jitter is a tap", () => {
  const { lcd, companion, answers } = setup();
  lcd("pointerdown",0.75,0.25);
  lcd("pointerup",0.76,0.26);
  assert.deepEqual(answers,[]);
  companion("pointerdown",0.25,0.75);
  companion("pointerup",0.25,0.75);
  assert.deepEqual(answers,[{ xMin:-3, xMax:7, yMin:-6, yMax:0 }]);
});

test("drag clamps to the plot and finishes once even without a move event", () => {
  const { lcd, answers } = setup();
  lcd("pointerdown",0.75,0.25);
  lcd("pointerup",-1,2);
  lcd("lostpointercapture");
  lcd("pointerup");
  assert.deepEqual(answers,[{ xMin:-8, xMax:7, yMin:-9, yMax:0 }]);
});

test("cancel, capture loss, Back, extra fingers and stale canvases cannot commit", () => {
  for (const way of ["pointercancel","lostpointercapture","back","second","leave","remount"]) {
    const { lcd, pick, answers, leave } = setup();
    pick.key("ok");
    lcd("pointerdown",0.75,0.25);
    lcd("pointermove",0.2,0.6);
    if (way === "back") pick.back();
    else if (way === "second") lcd("pointerdown",0,0,2);
    else if (way === "leave") leave();
    else if (way === "remount") pick.cancelDrag();
    else lcd(way);
    lcd("pointerup",0.3,0.2);
    lcd("pointerup",0.1,0.1,2);
    assert.deepEqual(pick.state, { start:[0.5,0.5], cursor:[0.5,0.5], invalid:false },way);
    assert.deepEqual(answers,[],way);
  }
});

function simulatePan() {
  let visible = true, stored = view;
  const events = {}, captures = new Set(), changes = [], commits = [], clicks = [];
  const canvas = {
    addEventListener(name, handler) { events[name] = handler; },
    getBoundingClientRect() { return { left:10, top:20, width:200, height:120 }; },
    setPointerCapture(id) { captures.add(id); },
    hasPointerCapture(id) { return captures.has(id); },
    releasePointerCapture(id) { captures.delete(id); },
  };
  bindPlotGesture(canvas, {
    active: () => visible, currentView:() => stored,
    preview: w => changes.push(w), commit: w => commits.push(w), tap: e => clicks.push(e.pointerId),
  });
  return {
    captures, changes, commits, clicks, hide: () => { visible = false; },
    replace: () => { stored = { ...view }; },
    at(name, x, y, id = 1) { events[name]({ pointerId:id, button:0, clientX:x, clientY:y }); },
  };
}

test("one drag commits one window and a tap stays a tap", () => {
  const s = simulatePan();
  s.at("pointerdown",10,20);
  s.at("pointermove",20,32);
  assert.deepEqual(s.commits, []);
  s.at("pointerup",30,40);
  assert.deepEqual(s.commits, [{ xMin:-10, xMax:10, yMax:5, yMin:-7 }]);
  assert.equal(s.captures.size, 0);
  assert.equal(s.changes.at(-1), null);
  s.at("pointerdown",10,20);
  s.at("pointerup",11,21);
  assert.deepEqual(s.clicks, [1]);
  assert.equal(s.commits.length, 1);
});

test("a two-finger pinch keeps the stationary center and creates one undo step", () => {
  const s = simulatePan();
  s.at("pointerdown",60,80,1);
  s.at("pointerdown",160,80,2);
  s.at("pointermove",10,80,1);
  s.at("pointermove",210,80,2);
  s.at("pointerup",210,80,2);
  assert.deepEqual(s.commits, []);
  s.at("pointerup",10,80,1);
  assert.deepEqual(s.commits, [{ xMin:-3, xMax:7, yMin:-6, yMax:0 }]);
  assert.equal(s.captures.size, 0);
  assert.deepEqual(s.clicks, []);
});

test("a cancelled pan never changes a stored range or places a trace", () => {
  for (const stop of ["pointercancel", "lostpointercapture", "hide", "replace"]) {
    const s = simulatePan();
    s.at("pointerdown",90,60);
    s.at("pointermove",110,80);
    assert.ok(s.changes.at(-1));
    if (stop === "hide" || stop === "replace") s[stop]();
    else s.at(stop,110,80);
    s.at("pointerup",110,80);
    assert.equal(s.captures.size, 0, stop);
    assert.equal(s.changes.at(-1), null, stop);
    assert.deepEqual(s.commits, [], stop);
    assert.deepEqual(s.clicks, [], stop);
  }
});
