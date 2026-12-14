import assert from "node:assert/strict";
import { createHash } from "node:crypto";

const numeric = /[-+]?(?:\d*\.\d+|\d+\.?\d*)(?:e[-+]?\d+)?/gi;
const numbers = (text) => (text.replaceAll("−", "-").match(numeric) || []).map(Number);
const pause = (ms) => new Promise(resolve => setTimeout(resolve, ms));

function near(actual, expected) {
  if (Array.isArray(expected)) return Array.isArray(actual) && actual.length === expected.length &&
    expected.every((value, i) => near(actual[i], value));
  if (typeof expected === "string" && !Number.isFinite(Number(expected))) return actual === expected;
  return typeof actual === "number" && Number.isFinite(actual) &&
    Math.abs(actual - Number(expected)) <= 2e-7 * (1 + Math.abs(Number(expected)));
}

function contourProbes(checks) {
  const center = checks["sections.0.center"];
  if (center) return Array.from({length:12}, (_, i) => {
    const rad = Math.PI * i / 6, r = checks["sections.0.radius"];
    return [center[0]+r*Math.cos(rad),center[1]+r*Math.sin(rad)];
  });
  if (checks.$singlePoint) return [checks.$singlePoint];
  if ("$tiltedEllipse" in checks) return [[3.25,0],[-1.75,0],[0.75,2],[0.75,-2]];
  if ("$planeCrossResidual" in checks) return [[0,-3],[1,-1],[2,1],[3,3]];
  if ("$saddleCrossResidual" in checks) return [-2,-1,0,1,2].map(y => [y,1.25**2-y*y]);
  if ("$torusTangentRing" in checks) return Array.from({length:12}, (_, i) =>
    [3*Math.cos(i*Math.PI/6), 3*Math.sin(i*Math.PI/6)]);
  if ("$revolutionGenerator" in checks) return [[-2,0],[-1,0],[0,0],[1,0],[2,0]];
  if ("$poleBranches" in checks) return [-1.9,-0.9,1.1,2.1].map(y => [y,1/(y-0.1)]);
  return [];
}

async function paintedContour(scope, probes, empty, gaps = []) {
  return scope.locator("canvas[data-g3-canvas=section]").evaluate((canvas, {probes,empty,gaps}) => {
    const w = canvas.width, h = canvas.height;
    const pixels = canvas.getContext("2d").getImageData(0,0,w,h).data;
    const hex = getComputedStyle(canvas).getPropertyValue("--spatial-object-1").trim();
    const target = [1,3,5].map(i => parseInt(hex.slice(i,i+2),16));
    const ink = (i) => target.every((v,k) => Math.abs(pixels[i*4+k]-v) < 32);
    if (empty) {
      for (let i = 0; i < w*h; i++) if (ink(i)) return false;
      return true;
    }
    // Plot positions use the default ±5 data window and the 82% plotting square.
    const scale = Math.min(w,h)*0.41/5;
    const map = point => [
      Math.round(w/2+point[0]*scale), Math.round(h/2-point[1]*scale),
    ];
    const visible = ([x,y]) => x>=0 && x<w && y>=0 && y<h;
    const mapped = probes.map(map).filter(visible);
    const inkNear = ([x,y]) => {
      const radius = Math.ceil(devicePixelRatio*2);
      for (let j=Math.max(0,y-radius);j<=Math.min(h-1,y+radius);j++)
        for (let i=Math.max(0,x-radius);i<=Math.min(w-1,x+radius);i++)
          if (ink(j*w+i)) return true;
      return false;
    };
    return mapped.length>0 && mapped.every(inkNear) && gaps.map(map).filter(visible).every(p=>!inkNear(p));
  }, {probes,empty,gaps});
}

// These helpers operate on the visible product controls in either the Chromium PWA
// or the release WebView2. No engine calls, injected app state, or hidden wire values.
export function graph3dDriver(page, mini = false) {
  const lcd = page.locator("#sciLcdViewport");
  const pane = mini ? lcd : page.locator("#sciWbSolverPane");
  const key = (id) => page.locator('[data-key-id="' + id + '"]').click();
  const field = (id) => pane.locator('[data-g3-field="' + id + '"]');
  const action = (id) => pane.locator('[data-g3-action="' + id + '"]');
  const open = async () => {
    await key("home");
    await page.locator('[data-app="graph3d"]').click();
    await pane.locator("[data-g3-field], [data-g3-canvas]").first().waitFor();
  };
  const tab = async (name) => {
    if (!mini) {
      if (await pane.locator('[data-g3-mode="' + name + '"]').isVisible()) return;
      await pane.locator('[data-g3-tab="' + name + '"]').click();
      await pane.locator('[data-g3-mode="' + name + '"]').waitFor();
      return;
    }
    const current = page.locator("#card-scientific");
    const names = ["objects", "graph", "slice", "relations"];
    for (let i = 0; i < names.length; i++) {
      const active = await current.getAttribute("data-lcd-tab");
      if (active === name) return;
      assert(names.includes(active), "Unexpected LCD tab " + active);
      await key(names.indexOf(active) < names.indexOf(name) ? "next" : "prev");
    }
    throw Error("Could not reach 3D LCD tab " + name);
  };
  const input = async (id, value) => {
    const control = field(id);
    const content = String(value);
    if (await control.inputValue() === content) return;
    if (await control.evaluate(el => el.tagName === "SELECT")) await control.selectOption(content);
    else {
      await control.fill(content);
      await control.press("Tab");
    }
  };
  const object = async (slot, obj) => {
    await tab("objects");
    await input("slot", slot);
    const kind = obj.kind === "parametric" && !obj.tRange ? "curve" : obj.kind;
    await input("kind", kind);
    for (const [id, value] of Object.entries(obj)) {
      if (id !== "kind") await input(id, value);
    }
    await action("draw").click();
    await pane.locator('[data-g3-mode="graph"] canvas[data-g3-canvas=scene]').waitFor();
  };
  const outputs = async (scope, id) => {
    const node = scope.locator('[data-g3-result="' + id + '"]:visible').first();
    if (!await node.count()) return null;
    const text = (await node.textContent()).trim();
    if (["kind", "classification"].includes(id)) return text.toUpperCase();
    if (["exactPoint","exactLinePoint","exactDirection"].includes(id)) {
      return text.replaceAll("−","-").replaceAll("⁄","/").match(/[-+]?\d+(?:\/\d+)?/g) || [];
    }
    const vals = numbers(text);
    if (!vals.length) return null;
    return ["angle", "distance", "radius", "sampleExtent", "resolution"].includes(id) ? vals[0] : vals;
  };
  const readback = async (scopes, expected) => {
    let actual;
    for (let i = 0; i < 40; i++) {
      actual = [];
      for (const scope of scopes) {
        const record = {};
        for (const id of Object.keys(expected)) record[id] = await outputs(scope, id);
        actual.push(record);
      }
      if (actual.every(row => Object.keys(expected).every(id => near(row[id], expected[id])))) return actual;
      await pause(40);
    }
    throw Error("Visible readouts: " + JSON.stringify(actual));
  };
  const signature = async (scope) => {
    const canvas = scope.locator("canvas[data-g3-canvas=scene]:visible");
    const url = await canvas.evaluate(c => c.toDataURL("image/png"));
    assert(url.length > 900, "empty scene canvas");
    return createHash("sha256").update(url).digest("hex");
  };
  return { page, pane, lcd, key, open, tab, field, input, action, object, outputs, readback, signature };
}

export async function graph3dCases(ui, cases) {
  const selected = cases.filter(c => c.op.startsWith("graph3d."));
  if (!selected.length) return;
  await ui.workspace("scientific");
  const g = graph3dDriver(ui.page);
  await g.open();
  let isolatedSlices = false;
  let unit;
  for (const c of selected) {
    const req = c.req, checks = c.checks;
    // The spatial API defaults to radians. A fresh calculator opens in
    // degrees, including when running the 3D suite in isolation.
    const requested = req.angleUnit || "rad";
    if (requested !== unit) {
      await g.key("settings");
      await ui.menu(/angle unit/i);
      await ui.menu(requested.toUpperCase());
      unit = requested;
    }
    const tolerance = { absolute: "2e-7", relative: "2e-7" }; // displayed coordinate precision
    if (c.op === "graph3d.relate") {
      const expected = { classification: checks.classification, angle: checks.angleDegrees, distance: checks.distance };
      if (checks.point) expected.point = checks.point;
      if (checks.exactPoint) expected.exactPoint = checks.exactPoint;
      if ("$lineResidual" in checks) expected.lineResidual = 0;
      await ui.observe(c.id, c.equation, expected, async () => {
        await g.object(0, req.first);
        await g.object(1, req.second);
        await g.tab("relations");
        await g.input("pair", "0,1");
        const { lineResidual, ...display } = expected;
        const [record] = await g.readback([g.pane, g.lcd], display);
        if (lineResidual === undefined) return record;
        for (const panel of [g.pane, g.lcd]) {
          const point = await g.outputs(panel, "linePoint"), dir = await g.outputs(panel, "direction");
          assert.equal(point?.length, 3);
          assert.equal(dir?.length, 3);
          assert(Math.hypot(...dir) > 0, "Missing direction");
          const dot = (a,b) => a.reduce((s,x,i) => s+x*b[i], 0);
          const residual = [req.first, req.second].flatMap(plane => [
            Math.abs(dot(plane.normal, point)-plane.offset), Math.abs(dot(plane.normal, dir))/Math.hypot(...dir)]);
          record.lineResidual = Math.max(record.lineResidual ?? 0, ...residual);
          if (checks.$exactLine) {
            const p = await g.outputs(panel, "exactLinePoint"), d = await g.outputs(panel, "exactDirection");
            assert.deepEqual(p?.slice(0,2), ["1/2","2/3"]);
            assert.equal(d?.length, 3);
            assert.deepEqual(d.slice(0,2), ["0","0"]);
            assert(!/^0(?:\/|$)/.test(d[2]), "exact direction was zero");
          }
        }
        return record;
      }, tolerance);
    } else if (c.op === "graph3d.slice") {
      const expected = { kind: checks["sections.0.kind"].toUpperCase() };
      for (const id of ["radius", "center"]) {
        if ("sections.0." + id in checks) expected[id] = checks["sections.0." + id];
      }
      if (checks.$singlePoint) expected.point = checks.$singlePoint;
      if (expected.kind === "EMPTY") expected.kind = "NO INTERSECTION";
      if (expected.kind === "UNRESOLVED") {
        expected.kind = "NO CONTOUR LOCATED AT THIS RESOLUTION";
        expected.sampleExtent = req.extent ?? 5;
        expected.resolution = req.resolution ?? 24;
      }
      await ui.observe(c.id, c.equation, {...expected, painted:true}, async () => {
        if (!isolatedSlices) {
          await g.object(1, {kind:"none"});
          isolatedSlices = true;
        }
        await g.object(0, req.objects[0]);
        const resolution = req.resolution ?? 24;
        if (Number(await g.field("mesh").inputValue()) !== resolution) {
          if (!await g.field("mesh").isVisible()) await g.pane.locator(".g3-window summary").click();
          await g.input("mesh", resolution);
        }
        await g.tab("slice");
        await g.input("axis", req.axis);
        await g.input("value", req.value);
        const panels = [g.pane, g.lcd].map(p => p.locator('[data-g3-section="0"]'));
        const [record] = await g.readback(panels, expected);
        const probes = contourProbes(checks);
        if ("$cappedOutline" in checks) probes.push(...(req.objects[0].kind === "cone"
          ? [[0,0],[1,2],[-1,2],[0,4]] : [[-2,0],[2,0],[0,-3],[0,3]]));
        await ui.page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
        const gaps = "$poleBranches" in checks ? [[0.1,-1],[0.1,0],[0.1,1]] : [];
        const empty = ["empty","unresolved"].includes(checks["sections.0.kind"]);
        record.painted = await paintedContour(g.pane, probes, empty, gaps);
        if ("$tiltedEllipse" in checks) {
          for (const panel of panels) {
            const abc = await g.outputs(panel, "coefficients");
            assert.equal(abc?.length, 6, "six conic coefficients");
            assert(near(abc.map(v => v / abc[0]), [1, 0, 25/16, -1.5, 0, -91/16]));
          }
        }
        return record;
      }, tolerance);
    } else if (c.op === "graph3d.trace") {
      const point = checks.point || checks.$axialRadius;
      await ui.observe(c.id, c.equation, point, async () => {
        await g.object(0, req.object);
        await g.tab("graph");
        if (!await g.field("s").isVisible()) await g.action("trace").click();
        await g.input("traceObject", 0);
        await g.input("s", req.s);
        if (req.t != null) await g.input("t", req.t);
        if (checks.point) return (await g.readback([g.pane, g.lcd], { point }))[0].point;
        let actual;
        for (let n = 0; n < 40; n++) {
          actual = [];
          for (const panel of [g.pane, g.lcd]) {
            const p = await g.outputs(panel, "point");
            if (p?.length === 3) actual.push(req.object.kind === "revolveX"
              ? [p[0], Math.hypot(p[1], p[2])] : [p[1], Math.hypot(p[0], p[2])]);
          }
          if (actual.length === 2 && actual.every(v => near(v, point))) return actual[0];
          await pause(40);
        }
        throw Error("Visible radial coordinates " + JSON.stringify(actual));
      }, tolerance);
    } else if (c.op === "graph3d.scene") {
      await ui.observe(c.id, c.equation + " — rotate all three objects on both screens", [true, true], async () => {
        for (const [slot, obj] of req.objects.entries()) await g.object(slot, obj);
        await g.tab("graph");
        if (await g.field("s").isVisible()) await g.action("trace").click();
        await ui.page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
        const scopes = [g.lcd, g.pane];
        const before = await Promise.all(scopes.map(g.signature));
        await g.key("right");
        await ui.page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
        return Promise.all(scopes.map(async (p, i) => before[i] !== await g.signature(p)));
      });
    }
  }
  const {verify3dControls, verify3dLocales} = await import("./graph3d-controls-qa.mjs");
  await verify3dControls(ui,g);
  await verify3dLocales(ui);
}
