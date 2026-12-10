import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chromium } from "playwright-core";
import { languageMenu } from "../Documentation/manual-source/examples.mjs";
import { findLocalBrowser } from "./browser-boot.mjs";
import { statsDriver } from "./stats-workbench-qa.mjs";

const draw = new Set(["point", "attached", "segment", "line", "ray", "vector", "circle", "arc",
  "polygon", "regular", "function"]);
const transform = new Set(["reflect", "central", "translate", "rotate", "dilate"]);
const titleCase = name => name.charAt(0).toUpperCase() + name.slice(1);
const paint = page => page.evaluate(() => new Promise(done =>
  requestAnimationFrame(() => requestAnimationFrame(done))));

// All construction and measurement inputs go through the same controls as a
// user. Read only the numbers, cells and SVG marks rendered on each surface.
export function geometryDriver(page, lcdOnly = false) {
  const lcd = page.locator(".geo-lcd");
  const desktop = page.locator(".geo-companion");
  const pane = lcdOnly ? lcd : desktop;
  const scopes = lcdOnly ? [lcd] : [lcd, desktop];
  const field = name => pane.locator(`[data-geo-field="${name}"]`);
  const action = name => pane.locator(`[data-geo-action="${name}"]`);
  const mark = (scope, id) => scope.locator(`[data-geo-object="${id}"]`).first();

  async function open() {
    await page.locator('[data-key-id="home"]').click();
    await page.locator('[data-app="geometry"]').click();
    await pane.locator("svg.geo-canvas").waitFor();
  }
  async function tool(group, name) {
    await pane.locator(`[data-geo-group="${group}"]`).click();
    const item = pane.locator(`[data-geo-tool="${name}"]`);
    if (lcdOnly && !(await item.count()) && await action("page").count()) await action("page").click();
    await item.click();
    if (["new", "undo", "redo", "pause"].includes(name)) {
      await pane.locator(".geo-panel-heading").waitFor({state:"detached"});
      await paint(page);
    }
  }
  async function fill(name, value) {
    const control = field(name);
    if (await control.evaluate(node => node.tagName === "SELECT"))
      await control.selectOption({value:String(value)});
    else await control.fill(String(value));
  }
  async function form(group, name, fields) {
    await tool(group, name);
    for (const [key, value] of Object.entries(fields)) {
      if (key === "kind") continue;
      if (key === "refs") {
        for (const [i, ref] of value.entries()) {
          if (i >= 3 && !(await field("ref" + i).count())) await action("next").click();
          await fill("ref" + i, ref);
        }
      } else await fill(key, value);
    }
    await action("apply").click();
    await action("apply").waitFor({state:"detached"});
    await paint(page);
  }
  async function object(obj, drawable = true) {
    const group = draw.has(obj.kind) ? "draw" : transform.has(obj.kind) ? "transform" : "construct";
    await form(group, obj.kind, obj);
    if (drawable) for (const scope of scopes) await mark(scope, obj.id).waitFor({state:"attached"});
  }
  async function create(req, undefinedObjects = []) {
    await tool("figure", "new");
    for (const obj of req.objects) await object(obj, !undefinedObjects.includes(obj.id));
    for (const lock of req.constraints || [])
      await form("measure", "lock" + titleCase(lock.kind), lock);
    for (const [i, measurement] of (req.measures || []).entries()) {
      // Attaching an angle label also places that angle in the Measurement Box.
      const attached = req.objects.filter(o => o.kind === "attachedAngle")[i];
      if (!(measurement.kind === "angle" && attached &&
            JSON.stringify(attached.refs) === JSON.stringify(measurement.refs)))
        await form("measure", measurement.kind, measurement);
      await pane.locator(`[data-geo-value="${i}"]`).waitFor({ state:"attached" });
    }
  }
  async function clientPoint(id, target) {
    return mark(pane, id).evaluate((mark, target) => {
      const svg = mark.closest("svg");
      const { scale, cx, cy } = svg.dataset;
      const sx = 320 + (target.x - Number(cx)) * Number(scale);
      const sy = 180 - (target.y - Number(cy)) * Number(scale);
      const screen = new DOMPoint(sx, sy).matrixTransform(svg.getScreenCTM());
      return {x:screen.x, y:screen.y};
    }, target);
  }
  async function drag({id, x, y}) {
    const markNode = mark(pane, id);
    await markNode.scrollIntoViewIfNeeded();
    const before = await markNode.evaluate(point => ({x:Number(point.dataset.x), y:Number(point.dataset.y)}));
    const start = await clientPoint(id, before);
    const end = await clientPoint(id, {x, y});
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(end.x, end.y, { steps:5 });
    await page.mouse.up();
    await paint(page);
    const after = await markNode.evaluate(point => ({x:Number(point.dataset.x), y:Number(point.dataset.y)}));
    const right = await clientPoint(id, {x:x+1, y});
    const worldPixel = 1 / Math.hypot(right.x-end.x, right.y-end.y);
    assert(Math.hypot(x-after.x, y-after.y) <= Math.SQRT2*worldPixel,
      `Drag missed ${id}: read (${after.x},${after.y}), targeting (${x},${y})`);
    return after;
  }
  async function values(scope) {
    const readouts = await scope.locator("[data-geo-value]").evaluateAll(nodes => nodes.map(node =>
      [node.textContent, node.dataset.value]));
    return readouts.map(numericReadout);
  }
  async function animation(scope) {
    const locus = await scope.locator("[data-geo-locus]").evaluate(path => {
      const { scale, cx, cy } = path.closest("svg").dataset;
      return Array.from(path.points, ({x,y}) => [
        (x-320)/Number(scale) + Number(cx), (180-y)/Number(scale) + Number(cy),
      ]);
    });
    const cells = await scope.locator("[data-geo-table] tr").evaluateAll(rows => rows.filter(tr =>
      tr.querySelector("td")).map(tr => Array.from(tr.querySelectorAll("td"), td => [td.textContent,td.dataset.value])));
    const analytic = await scope.locator("[data-geo-exact-locus]").evaluateAll(([shape]) => {
      if (!shape) return {};
      const { scale, cx, cy } = shape.closest("svg").dataset;
      const xy = (x,y) => [(Number(shape.getAttribute(x))-320)/Number(scale)+Number(cx),
        (180-Number(shape.getAttribute(y)))/Number(scale)+Number(cy)];
      if (shape.tagName === "circle") return {"curve.kind":"circle", "curve.points.0":xy("cx","cy"),
        "curve.radius":Number(shape.getAttribute("r"))/Number(scale)};
      if (shape.tagName === "line") return {"curve.kind":"segment", "curve.points":[xy("x1","y1"),xy("x2","y2")]};
      if (shape.tagName === "path") {
        const command = shape.getAttribute("d");
        if (!/^M[^MQ]+Q[^MQ]+$/i.test(command)) throw Error("Expected a quadratic SVG locus");
        const numbers = command.match(/[-+]?(?:\d*\.\d+|\d+)(?:e[-+]?\d+)?/gi).map(Number);
        if (numbers.length !== 6) throw Error("Expected three quadratic Bézier points");
        const world = (x,y) => [(x-320)/Number(scale)+Number(cx),(180-y)/Number(scale)+Number(cy)];
        const control = [0,2,4].map(i => world(numbers[i],numbers[i+1]));
        const total = shape.getTotalLength();
        for (let i=0; i<=8; i++) {
          const p = shape.getPointAtLength(total*i/8), [x,y] = world(p.x,p.y);
          if (Math.abs(y - (1+x*x/4)) > .005) throw Error("Rendered path left the focus/directrix parabola");
        }
        return {"curve.kind":"quadratic","curve.points":control};
      }
      throw Error("Unexpected locus element " + shape.tagName);
    });
    return { locus, rows:cells.map(row => row.map(numericReadout)), ...analytic };
  }
  return { open, pane, lcd, scopes, tool, fill, field, action, form, object, create, drag, mark, values, animation };
}

function numericReadout([display, raw]) {
  assert(raw?.trim() && display?.trim(), "No numeric result in the rendered readout");
  const digits = display.trim().replace(/°$/, "").replaceAll("−", "-").replaceAll("٫", ".")
    .replace(/[٠-٩]/g, d => String(d.charCodeAt(0)-0x660)).replace(/[۰-۹]/g, d => String(d.charCodeAt(0)-0x6f0));
  const actual = Number(raw);
  assert(Number.isFinite(actual) && Math.abs(Number(digits) - actual) <= 5.1e-11*Math.abs(actual),
    `Formatted readout ${display} disagrees with its value ${raw}`);
  return actual;
}

async function renderedPoleBranches(scope) {
  return scope.locator('[data-geo-object="F"]').evaluate(group => {
    const {scale, cx, cy} = group.closest("svg").dataset;
    let left = false, right = false, crossings = 0;
    for (const polyline of group.querySelectorAll("polyline")) {
      const branch = Array.from(polyline.points, p => [(p.x-320)/Number(scale)+Number(cx),
        (180-p.y)/Number(scale)+Number(cy)]);
      if (branch.length < 2) continue;
      const xs = branch.map(p => p[0]);
      left ||= Math.max(...xs) < .001 && Math.min(...xs) < -.5 && branch.every(p => p[1] < 0);
      right ||= Math.min(...xs) > .001 && Math.max(...xs) > .5 && branch.every(p => p[1] > 0);
      for (let i=1; i<xs.length; i++)
        if (Math.min(xs[i-1],xs[i]) <= .001 && Math.max(xs[i-1],xs[i]) >= .001) crossings++;
    }
    return [left,right,crossings];
  });
}

async function observeFigure(ui, driver, test) {
  const expected = {};
  const projection = (path, value, pinned) => {
    if (path === "values" || !test.req.drag) return [path, value];
    const i = Number(path.split(".")[1]);
    const measurement = test.req.measures[i];
    if (!["x","y"].includes(measurement.kind) || measurement.refs[0] !== test.req.drag.id)
      return [path, value];
    // Client pixels quantize each mouse position. drag() checks the actual
    // pinned vertex against the target within one physical pixel. The readout
    // must then equal that vertex to the normal mathematical tolerance.
    return ["pinned " + measurement.kind + " readout error", pinned ? value-pinned[measurement.kind] : 0];
  };
  for (const pane of ["lcd","desktop"])
    expected[pane] = Object.fromEntries(Object.entries(test.checks).map(([path, wanted]) =>
      projection(path, wanted)));
  await ui.observe(test.id, test.equation, expected, async () => {
    const absent = Object.entries(test.checks)
      .filter(([path,value]) => path.startsWith("objects.") && value === "undefined")
      .map(([path]) => test.req.objects[Number(path.split(".")[1])].id);
    await driver.create(test.req, absent);
    const pinned = test.req.drag && await driver.drag(test.req.drag);
    if (test.req.animation) await driver.form("animate", "record", test.req.animation);
    const observed = {};
    for (const [index, scope] of driver.scopes.entries()) {
      const pane = index ? "desktop" : "lcd";
      if (test.req.animation) {
        const animation = await driver.animation(scope);
        for (const key of ["locus", "rows"]) {
          assert.equal(animation[key].length, test.checks[key].length);
          animation[key].forEach((row, i) => compare(row, test.checks[key][i],
            // The SVG point list is exposed as float32 by the browser.
            key === "locus" ? 2e-6 : Number(test.atol), key + " row " + i));
        }
        observed[pane] = animation;
      } else {
        const actual = await driver.values(scope);
        assert.equal(actual.length, test.req.measures.length);
        observed[pane] = {};
        for (const path of Object.keys(test.checks)) {
          const [,index] = path.split(".");
          if (path === "$poleBranches") observed[pane][path] = await renderedPoleBranches(scope);
          else if (path.startsWith("objects.")) {
            const mark = driver.mark(scope, test.req.objects[Number(index)].id);
            observed[pane][path] = await mark.count() ? await mark.getAttribute("data-kind") : "undefined";
          } else {
            const [label,value] = projection(path, path === "values" ? actual : actual[Number(index)], pinned);
            observed[pane][label] = value;
          }
        }
      }
    }
    return observed;
  }, {absolute:test.req.animation ? 2e-6 : Number(test.atol), relative:Number(test.rtol)});
}

function compare(actual, expected, tolerance, label) {
  assert.equal(actual.length, expected.length, label + " dimension");
  expected.forEach((value, index) => assert(Number.isFinite(actual[index]) &&
    Math.abs(actual[index] - Number(value)) <= tolerance,
    `${label}[${index}] = ${actual[index]}, expected ${value} ± ${tolerance}`));
}

async function checkRoundTrip(ui, g) {
  const name = "Constraint practice";
  await ui.observe("geo-named-figure", "Undo, redo, save by name, reload and restore the construction", true, async () => {
    const req = {objects:[{id:"A",kind:"point",x:-1,y:2},{id:"B",kind:"point",x:3,y:2},
      {id:"S",kind:"segment",refs:["A","B"]}], measures:[{kind:"length",refs:["S"]}]};
    await g.create(req);
    await g.tool("figure", "undo");
    for (const scope of g.scopes) assert.deepEqual(await g.values(scope), []);
    await g.tool("figure", "redo");
    for (const scope of g.scopes) assert.deepEqual(await g.values(scope), [4]);
    await g.form("figure", "save", {name});
    await g.tool("figure", "new");
    await ui.page.reload();
    await ui.page.waitForSelector('html[data-engine-ready="true"]');
    await g.open();
    await g.form("figure", "load", {name});
    for (const scope of g.scopes) {
      await g.mark(scope, "S").waitFor({state:"attached"});
      assert.deepEqual(await g.values(scope), [4]);
    }
    return true;
  });
}

async function checkCanvas(ui, g) {
  await ui.observe("geo-draw-on-canvas", "Place a segment with two pointer clicks and select it", true, async () => {
    await g.tool("figure", "new");
    await g.tool("draw", "segment");
    const canvas = g.pane.locator("svg.geo-canvas");
    await canvas.scrollIntoViewIfNeeded();
    const endpoints = await canvas.evaluate(svg => [[208,142],[411,211]].map(([x,y]) => {
      const p = new DOMPoint(x,y).matrixTransform(svg.getScreenCTM());
      return {x:p.x,y:p.y};
    }));
    for (const p of endpoints) await ui.page.mouse.click(p.x,p.y);
    const segment = g.pane.locator('svg [data-kind="segment"]');
    await segment.waitFor({state:"attached"});
    const id = await segment.getAttribute("data-geo-object");
    await segment.click();
    assert(!(await segment.evaluate(node => node.classList.contains("geo-selected"))));
    await segment.click();
    for (const scope of g.scopes) {
      assert.equal(await scope.locator('svg [data-kind="point"]').count(), 2);
      const selected = g.mark(scope, id);
      assert(await selected.evaluate(node => node.classList.contains("geo-selected")));
    }
    return true;
  });
}

async function checkPlayback(ui, g, test) {
  await ui.observe("geo-live-animation", "The dependent midpoint follows the circle on both displays during playback",
    true, async () => {
      await g.create(test.req);
      await g.form("animate", "play", test.req.animation);
      const selector = '[data-geo-object="M"]';
      const x0 = Number(await g.pane.locator(selector).getAttribute("data-x"));
      await ui.page.waitForFunction(({selector, x0}) => {
        const point = document.querySelector(".geo-companion " + selector);
        return point && Math.abs(Number(point.dataset.x)-x0) > .2;
      }, {selector,x0}, {timeout:2500});
      const centers = await ui.page.locator(".geo-lcd " + selector + ", .geo-companion " + selector)
        .evaluateAll(points => points.map(p => [Number(p.dataset.x),Number(p.dataset.y)]));
      assert.equal(centers.length, 2);
      assert.deepEqual(centers[0], centers[1]);
      const [x,y] = centers[0];
      assert(Math.abs(Math.hypot(x-1,y+1)-1.5) < 2e-8);
      await g.tool("animate", "pause");
      return true;
    });
}

async function checkExports(ui, g, motion) {
  const expected = motion.checks.rows;
  await ui.observe("geo-export-lists", "Read every exported animation column in Statistics Lists", true, async () => {
    await g.create(motion.req);
    await g.form("animate", "record", motion.req.animation);
    await g.form("animate", "exportLists", {startList:11});
    await ui.open("stat");
    const stat = statsDriver(ui.page);
    await stat.tab("lists");
    for (let col=0; col<expected[0].length; col++) {
      await stat.edit("list", 11+col);
      const displayed = await stat.field("batch").inputValue();
      compare(displayed.split(/[,\s]+/).filter(Boolean).map(Number), expected.map(row => row[col]),
        2e-8, "Statistics List " + (11+col));
    }
    return true;
  });
  await ui.observe("geo-export-sheet", "Read the exported animation table in Spreadsheet cells B2:D10", true, async () => {
    await g.open();
    await g.create(motion.req);
    await g.form("animate", "record", motion.req.animation);
    await g.form("animate", "exportSheet", {startCell:"B2"});
    for (const [i,row] of expected.entries()) {
      const actual = [];
      for (const col of "BCD") {
        const display = (await ui.page.locator(`[data-address="${col}${i+2}"]`).first().innerText()).trim();
        assert(display.length, "Blank spreadsheet cell " + col + (i+2));
        actual.push(Number(display.replaceAll("−", "-")));
      }
      compare(actual, row, 2e-8, "Spreadsheet row " + (i+2));
    }
    return true;
  });
}

async function checkGeometryLocales(ui) {
  const themes = ["terminal","daylight","retro"];
  const groups = ["draw","construct","transform","measure","animate","figure"];
  for (const [i,[lang]] of languageMenu.entries()) {
    const theme = themes[i % themes.length], phone = i % 2 === 0;
    const catalog = JSON.parse(readFileSync(new URL("../web/i18n/" + lang + ".json", import.meta.url)));
    const expected = {lang, dir:lang === "ar" ? "rtl" : "ltr", theme, contrast:"more",
      groups:groups.map(group => catalog["geo." + group]), x:2};
    await ui.observe("geo-locale-" + lang, lang + " Geometry menus, high contrast and coordinate measurement",
      expected, async () => {
        const page = await ui.page.context().browser().newPage({
          viewport:phone ? {width:310,height:694} : {width:1440,height:900},
          hasTouch:phone, isMobile:phone,
        });
        try {
          page.setDefaultTimeout(3500);
          const url = new URL(ui.page.url());
          url.search = new URLSearchParams({lang,theme,view:"scientific"}).toString();
          await page.goto(url.href);
          await page.waitForSelector('html[data-engine-ready="true"]');
          assert.equal(await page.locator("body.is-mini-mode").count(), 0);
          // The ordinary phone layout presents the LCD without a companion pane.
          assert.equal(await page.locator(".instrument-phone-nav").isVisible(), phone);
          const driver = geometryDriver(page, phone);
          await driver.open();
          await driver.create({objects:[{kind:"point",id:"A",x:2,y:3}],measures:[{kind:"x",refs:["A"]}]});
          const state = await page.locator("html").evaluate(n => ({lang:n.lang,dir:n.dir,
            theme:n.dataset.theme,contrast:n.dataset.contrast}));
          const buttons = await driver.pane.locator("[data-geo-group]").allTextContents();
          for (const scope of driver.scopes) assert.deepEqual(await driver.values(scope), [2]);
          return {...state,groups:buttons,x:(await driver.values(driver.pane))[0]};
        } finally { await page.close(); }
      });
  }
}

async function checkScrollbarDrag(ui, test) {
  await ui.observe("geo-drag-scrollbar", "125% display scale, locked right angle with wrapping measurements",
    {canvasOriginShift:0, viewportWidthChange:0, readoutsWrapped:true, rightAngle:90}, async () => {
      // Windows' ordinary scrollbar occupies space. Playwright's default
      // --hide-scrollbars conceals this transition on normal headless launches.
      const browser = await chromium.launch({executablePath:process.env.PCT_CHROMIUM || findLocalBrowser(),
        ignoreDefaultArgs:["--hide-scrollbars"], args:["--disable-features=OverlayScrollbar"]});
      try {
        const page = await browser.newPage({viewport:{width:1320,height:820}, deviceScaleFactor:1.25});
        page.setDefaultTimeout(3500);
        await page.goto(new URL("/?view=scientific&lang=en",ui.page.url()).href);
        await page.waitForSelector('html[data-engine-ready="true"]');
        const g = geometryDriver(page);
        await g.open();
        await g.create(test.req);
        await g.mark(g.pane, test.req.drag.id).scrollIntoViewIfNeeded();
        const layout = () => g.pane.evaluate(scope => {
          const svg = scope.querySelector("svg.geo-canvas"), m = svg.getScreenCTM();
          return {origin:[m.e,m.f], width:svg.getBoundingClientRect().width,
            readings:scope.querySelector(".geo-readings").getBoundingClientRect().height};
        });
        const before = await layout();
        await g.drag(test.req.drag);
        const after = await layout(), values = await g.values(g.pane);
        return {canvasOriginShift:Math.hypot(after.origin[0]-before.origin[0],after.origin[1]-before.origin[1]),
          viewportWidthChange:after.width-before.width,readoutsWrapped:after.readings>before.readings,
          rightAngle:values[4]};
      } finally { await browser.close(); }
    }, {absolute:2e-7});
}

export async function geometryCases(ui, cases) {
  const geometries = cases.filter(c => c.op.startsWith("geometry."));
  if (!geometries.length) return;
  const g = geometryDriver(ui.page);
  await g.open();
  for (const test of geometries) await observeFigure(ui, g, test);
  await checkCanvas(ui, g);
  await checkRoundTrip(ui, g);
  const circle = geometries.find(test => test.id === "geo-locus-circle");
  if (circle) await checkPlayback(ui, g, circle);
  const motion = geometries.find(test => test.id === "geo-locus-segment");
  if (motion) await checkExports(ui, g, motion);
  if (geometries.some(c => c.id === "geo-primitives")) await checkGeometryLocales(ui);
  const drag = geometries.find(c => c.id === "geo-locked-angle-B");
  if (drag) await checkScrollbarDrag(ui, drag);
}
