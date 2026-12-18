import { preferLastApp } from "./instrument-start-qa.mjs";
import assert from "node:assert/strict";
import { startStaticServer } from "./serve-web.mjs";

// Guide v2.20 p. 87: enter an x value with number keys and confirm
// with OK. OK at a coordinate also plots the point with its values.
// The Back behavior, step size, DOM selectors and pin lifetime below
// are AGY product checks. Pins last for the current Trace session.
const graph = 'JSON.parse(localStorage.getItem("pcalc:instrument:main"))?.document?.graph';
const doc = "(" + graph + ")?.documents?.graph";
const readout = 'sciLcdViewport.querySelector(".ig-readout")?.textContent?.trim()';
const snapshot = '(() => { const g = ' + graph + ';' + [
  'const d = g?.documents?.graph;',
  'const lcd = sciLcdViewport;',
  'const visible = el => el.checkVisibility({opacityProperty:true,visibilityProperty:true}) && el.getClientRects().length;',
  'return {',
  '  app:document.getElementById("card-scientific").dataset.lcdApp,',
  '  tab:document.getElementById("card-scientific").dataset.lcdTab,',
  '  point:' + readout + ' ?? "",',
  '  home:!!lcd.querySelector("#sciHomeGrid"), menu:!!lcd.querySelector("#sciLcdMenu"),',
  '  fields:[...lcd.querySelectorAll("input")].filter(visible).map(el=>el.value),',
  '  text:lcd.innerText.trim().slice(0,180),',
  '  pins:[...lcd.querySelectorAll(".ig-trace-pin")].filter(visible).map(el=>el.innerText.trim()),',
  '  functions:d?.functions, shared:g?.sharedFunctions, drafts:d?.drafts?.functions ?? {},',
  '  trace:d?.trace, active:d?.traceActive',
  '};',
  '})()',
].join("\n");
const defaults = ["x^3-x", "x/5-0.5"];
const math = x => [x, x ** 3 - x].map(n => Number(n.toPrecision(7)));
const coordinate = x => "(" + math(x).join(", ") + ")";
const functions = s => [s.functions, s.shared, s.drafts];

function controls(page) {
  const read = () => page.evaluate(snapshot);
  async function tap(...ids) {
    for (const id of ids) await page.evaluate("document.querySelector('[data-key-id=\"" + id + "\"]').click()");
  }
  async function tool(label) {
    await tap("tools");
    const labels = await page.evaluate('[...sciLcdMenu.querySelectorAll("button")].map(b => b.getAttribute("aria-label"))');
    const index = labels.indexOf(label);
    assert(index >= 0, "Missing Graph tool " + label);
    await page.evaluate("sciLcdMenu.querySelectorAll('button')[" + index + "].click()");
  }
  async function point(x) {
    // Wait for the actual worker-computed curve coordinate and committed
    // cursor. Matching one without the other can accept a stale screen.
    await page.waitFor("(" + readout + ") === " + JSON.stringify(coordinate(x)) +
      " && ((d) => d?.traceActive && Math.abs(d.trace - (" + x + ")) < 1e-8)(" + doc + ")", 12000);
    const s = await read();
    assert.deepEqual([s.app,s.tab,s.home,s.menu,s.fields],["graph","graph",false,false,[]]);
    return s;
  }
  async function activate() {
    await tap("home");
    await page.evaluate("sciHomeGrid.querySelector('[data-app=graph]').click()");
    await tool("Trace Cursor");
    const initial = await point(-0.5);
    assert.deepEqual(initial.functions.map(f=>f.expression),defaults);
    assert.deepEqual(initial.shared.map(f=>f.expression),defaults);
    assert.deepEqual(initial.pins,[]);
    return initial;
  }
  async function step(key, x) {
    await tap(key);
    return point(x);
  }
  async function enter(source, key = "exe") {
    await tap("0");
    await page.evaluate('sciLcdViewport.querySelector(".ig-trace-entry input").select()');
    await page.send("Input.insertText", { text:source });
    await tap(key);
  }
  return { page, read, tap, tool, point, step, activate, enter };
}

const cases = [
  ["existing Tools trace form and arrow keys", async ({page,tool,tap,point,step}) => {
    await step("right",-0.43);
    await step("left",-0.5);
    await tool("Trace Cursor (x, t)");
    await page.evaluate('const traceField = sciLcdViewport.querySelector("[data-graph-field=trace]"); traceField.focus(); traceField.select()');
    await page.send("Input.insertText", {text:"1.2"});
    await tap("ok");
    await point(1.2);
    await step("left",1.13);
    await step("right",1.2);
  }],
  ["active Trace receives keypad digits and OK jumps to x", async ({read,tap,point,step}) => {
    await tap("1","decimal","2");
    const draft = await read();
    await tap("ok");
    assert(draft.fields.includes("1.2") || draft.text.includes("1.2"), "LCD did not show the entered 1.2");
    const submitted = await point(1.2);
    assert.deepEqual(submitted.pins, [], "Confirming a numeric draft must not pin the old coordinate");
    await step("left",1.13);
    await step("right",1.2);
  }],
  ["Back cancels an uncommitted x and resumes the cursor", async ({read,tap,point,step}) => {
    await tap("0","decimal","8");
    const draft = await read();
    await tap("back");
    const after = await read();
    assert(draft.fields.includes("0.8") || draft.text.includes("0.8"), "LCD did not show the entered 0.8");
    assert(!after.home && !after.menu, "Back left Trace instead of cancelling numeric entry");
    await point(-0.5);
    await step("right",-0.43);
    await step("left",-0.5);
  }],
];

const pinCase = ["OK keeps the plotted coordinate during movement, Back clears it", async ({tap,read,step,page}) => {
  await tap("ok");
  const hasOriginal = s => s.pins.some(label=>label.includes("-0.5") && label.includes("0.375"));
  assert(hasOriginal(await read()), "Missing plotted point and coordinate at x = -0.5");
  const moved = await step("right",-0.43);
  assert(hasOriginal(moved), "Moving the cursor lost the pinned coordinate");
  await tap("back");
  await page.waitFor("(" + doc + ')?.traceActive === false && !sciLcdViewport.querySelector(".ig-trace-pin")');
  const exit = await read();
  assert.deepEqual([exit.app,exit.tab,exit.home,exit.menu,exit.pins],["graph","graph",false,false,[]]);
}];

// Editing or restoring a bank materializes its default line and color.
function storedFunctions(s, count) {
  const slots = bank => bank.slice(0,count).map((f,i) => ({color:i,lineStyle:"solid",...f}));
  return [slots(s.functions),slots(s.shared),s.drafts];
}

async function openRoot({tool,page}) {
  await tool("G-Solv");
  await page.evaluate('[...sciLcdMenu.querySelectorAll("button")].find(b => b.getAttribute("aria-label")==="Root").click()');
}

async function expectRoot({page}, x, index, count = 3) {
  const position = count > 1 ? " · " + (index + 1) + "/" + count : "";
  await page.waitFor('(' + readout + ')?.replace(/\\s+/g, " ") === "Root (' + x + ', 0)' + position + '" && ' +
    '((d) => d?.action==="root" && !d.traceActive && d.selected===0 && d.solutionIndex===' + index + ')(' + doc + ')');
}

const extended = [
  ["Down previews the second curve and OK solves it without opening another menu", async ctx => {
    const {tap,page} = ctx;
    await page.evaluate('document.querySelector("[data-wb-choice=graph]").click()');
    await openRoot(ctx);
    await tap("down");
    await page.waitFor('!!document.querySelector(".ig-companion .ig-canvas")');
    assert.equal(await page.evaluate('document.querySelectorAll(".ig-companion .ig-coordinate, .ig-companion .ig-readout").length'),0);
    assert.equal(await page.evaluate('sciLcdViewport.querySelector(".ig-root-picker select").value'), "f2");
    assert.equal(await page.evaluate('(' + doc + ')?.selected'), 0);
    await tap("up","down","ok");
    await page.waitFor('(' + readout + ')?.includes("Root") && (' + readout + ')?.includes("(2.5, 0)")');
    await page.waitFor('(' + doc + ')?.selected===1');
    await page.waitFor('document.querySelector(".ig-companion .ig-coordinate")?.textContent === "(2.5, 0)"');
  }],
  ["Right during the first solve advances to the next root", async ctx => {
    await openRoot(ctx);
    await ctx.page.evaluate('["exe","right"].forEach(id => document.querySelector("[data-key-id="+JSON.stringify(id)+"]").click())');
    await expectRoot(ctx, 0, 1);
  }],
  ["a reopened table form copies the new rows to a list", async ({page,tool}) => {
    await tool("Table of Values");
    await page.evaluate('((i) => { i.focus(); i.select(); })(sciLcdViewport.querySelector("[data-graph-field=start]"))');
    await page.send("Input.insertText", {text:"0"});
    await page.evaluate('(() => {' +
      'for (const id of ["exe","tools"]) document.querySelector("[data-key-id="+JSON.stringify(id)+"]").click();' +
      '[...sciLcdMenu.querySelectorAll("button")].find(b=>b.getAttribute("aria-label")==="Table of Values").click();' +
    '})()');
    await page.waitFor('sciLcdViewport.querySelector("[data-graph-field=column]")?.length > 1');
    const copied = await page.evaluate('(' + (() => {
      const field = key => sciLcdViewport.querySelector("[data-graph-field=" + key + "]");
      const buttons = [...sciLcdViewport.querySelectorAll("button")];
      field("list").value = "26";
      field("column").value = "1";
      buttons.find(b => b.innerText.trim()==="Replace list contents").click();
      buttons.find(b => b.innerText.includes("→ x")).click();
      return field("xs").value.split(";").map(Number);
    }).toString() + ')()');
    assert.deepEqual(copied, [0,-0.375,0,1.875,6]);
  }],
  ["a second step cannot drop a mark requested on the first step", async ({page,point,read}) => {
    // One renderer turn forces the worker response to arrive after the next key.
    await page.evaluate('["right","ok","right"].forEach(id => document.querySelector("[data-key-id="+JSON.stringify(id)+"]").click())');
    await point(-0.36);
    await page.waitFor('sciLcdViewport.querySelector(".ig-trace-pin")?.textContent.includes("(-0.43, 0.350493)")', 5000);
    const current = await read();
    assert.equal(current.point, coordinate(-0.36));
    assert.equal(current.pins.length, 1);
    assert(current.pins[0].includes(coordinate(-0.43)));
  }],
  ["two toggles cancel while the requested coordinate is still loading", async ({page,point}) => {
    await page.evaluate('["right","ok","ok"].forEach(id => document.querySelector("[data-key-id="+JSON.stringify(id)+"]").click())');
    assert.deepEqual((await point(-0.43)).pins, []);
  }],
  ["Tools clears marks immediately even with a pending numeric draft", async ({page,tap,read,tool,point}) => {
    await tap("ok","1");
    const draft = await read();
    assert.equal(draft.pins.length, 1);
    assert.deepEqual(draft.fields, ["1"]);
    await tool("Clear marked points");
    const cleared = await read();
    assert.deepEqual(cleared.pins, []);
    assert.equal(cleared.trace, -0.5);
    if (cleared.fields.length) {
      assert.deepEqual(cleared.fields, ["1"]);
      assert.equal(await page.evaluate('document.activeElement === sciLcdViewport.querySelector(".ig-trace-entry input")'), true);
      await tap("back");
    }
    assert.deepEqual((await point(-0.5)).pins, []);
  }],
  ["leaving during a table redraw cannot supply the previous FResult as a new answer", async ({page,tap,tool}) => {
    const saved = 'JSON.parse(localStorage.getItem("pcalc:instrument:main"))?.document';
    const cell = "(" + saved + ")?.variableData?.FResult?.[1]?.[1]";
    const ans = "(" + saved + ")?.calculator?.ans";
    const invalid = 'sciExprInput.getAttribute("aria-invalid") === "true" && !sciError.classList.contains("hidden") && !!sciError.textContent';
    async function calculate(source) {
      await tap("ac");
      await page.evaluate("sciExprInput.focus(); sciExprInput.select()");
      await page.send("Input.insertText", {text:source});
      assert.equal(await page.evaluate("sciExprInput.value"), source);
      await tap("exe");
    }
    async function open(id) {
      await tap("home");
      await page.evaluate("sciHomeGrid.querySelector('[data-app=" + id + "]').click()");
    }
    // x^3-x at row 2 changes from x=-0.5 (0.375) to x=0.5 (-0.375).
    await page.waitFor(cell + ' === "0.375"');
    await tool("Table of Values");
    await page.evaluate('((i) => { i.focus(); i.select(); })(sciLcdViewport.querySelector("[data-graph-field=start]"))');
    await page.send("Input.insertText", {text:"0"});
    await page.evaluate('["exe","home"].forEach(id => document.querySelector("[data-key-id="+JSON.stringify(id)+"]").click()); sciHomeGrid.querySelector("[data-app=calculate]").click()');
    await page.waitFor("(" + doc + ")?.tableStart === 0");
    // Establish a known, unrelated Ans and drain earlier calculator work.
    await calculate("5+4");
    await page.waitFor(ans + ' === "9"');
    await calculate("FResult[2,2]");
    await page.waitFor(ans + ' !== "9" || (' + invalid + ')');
    const rejected = await page.evaluate(invalid);
    assert.equal(await page.evaluate(ans), rejected ? "9" : "-0.375", "A stale table supplied a numeric answer");
    await open("graph");
    await page.waitFor(cell + ' === "-0.375"');
    await open("calculate");
    await calculate("FResult[2,2]+1");
    await page.waitFor(ans + ' === "0.625"');
  }],
  ["Root cycles within the list and recomputes after narrowing the window", async ctx => {
    const {tap,tool,page} = ctx;
    await openRoot(ctx);
    await tap("exe");
    await expectRoot(ctx,-1,0);
    for (const [key,x] of [["right",0],["right",1],["right",1],["left",0],["right",1]]) {
      await tap(key);
      await expectRoot(ctx,x,x+1);
    }
    // The previous index 2 no longer exists. Trace (-0.5, 0.375) is not a root.
    await tool("View window");
    for (const [field,text] of [["xMin","-1.5"],["xMax","-0.2"]]) {
      await page.evaluate('sciLcdViewport.querySelector("[data-graph-field=' + field + ']").select()');
      await page.send("Input.insertText",{text});
    }
    await tap("exe");
    await expectRoot(ctx,-1,0,1);
    await tap("right");
    await expectRoot(ctx,-1,0,1);
  }],
  ["Back dismisses a restored Root result without opening Home", async ctx => {
    const {page,tap,read} = ctx;
    await openRoot(ctx);
    await tap("exe");
    await expectRoot(ctx,-1,0);
    // A hardware key can move the pointer with no click or form change.
    // Wait for the saved index before pagehide can flush the document.
    await page.evaluate("document.activeElement.blur()");
    for (const type of ["keyDown","keyUp"])
      await page.send("Input.dispatchKeyEvent",{type,key:"ArrowRight",code:"ArrowRight",windowsVirtualKeyCode:39});
    await expectRoot(ctx,0,1);
    await page.goto(await page.evaluate("location.href"));
    await page.waitFor('document.documentElement.dataset.engineReady==="true"',45000);
    await expectRoot(ctx,0,1);
    await tap("back");
    const s = await read();
    assert.deepEqual([s.app,s.tab,s.home,s.menu,s.point],["graph","graph",false,false,""]);
    await page.waitFor('(' + doc + ')?.action === "" && !(' + doc + ')?.traceActive');
  }, 2],
  ["Root ignores a canceled selection after its curve is deleted", async ctx => {
    const {page,tap} = ctx;
    await openRoot(ctx);
    const choice = 'sciLcdViewport.querySelector("[data-graph-field=selected]")';
    await page.evaluate(choice + ".focus()");
    for (const type of ["rawKeyDown","keyUp"])
      await page.send("Input.dispatchKeyEvent",{type,key:"ArrowDown",code:"ArrowDown",windowsVirtualKeyCode:40});
    assert.equal(await page.evaluate(choice + ".value"),"f2");
    await tap("back","back","back","prev");
    await page.evaluate('sciLcdViewport.querySelector("[data-graph-field=y1]").select()');
    await tap("delete","exe");
    await page.waitFor('!!sciLcdViewport.querySelector(".ig-window[data-review]")');
    await tap("exe");
    await page.waitFor('(' + doc + ')?.functions.length===1');
    await openRoot(ctx);
    assert.equal(await page.evaluate(choice + ".value"),"f1");
    await tap("exe");
    await expectRoot(ctx,-1,0);
  }, 1],
  ["EXE evaluates signed values and formulas using the actual calculator", async ({enter,point}) => {
    await enter("-1/4");
    await point(-0.25);
    await enter("π÷3");
    await point(Math.PI / 3);
  }],
  ["invalid and out-of-range entries keep the cursor and can be corrected", async ({page,enter,tap,point,read}) => {
    await enter("1/0");
    const invalid = 'sciLcdViewport.querySelector(".ig-trace-entry input")?.getAttribute("aria-invalid") === "true"';
    await page.waitFor(invalid);
    assert.equal((await read()).trace, -0.5);
    await tap("back");
    await point(-0.5);
    await enter("300");
    await page.waitFor(invalid);
    assert.match((await read()).text, /-2\.8 ≤ x ≤ 2\.8/);
    await page.evaluate("document.activeElement.select()");
    await page.send("Input.insertText", { text:"1.2" });
    await tap("exe");
    await point(1.2);
  }],
  ["confirm then Back in one turn discards a late coordinate result", async ({page,point,step}) => {
    await page.evaluate('["1","exe","back"].forEach(id => document.querySelector("[data-key-id="+JSON.stringify(id)+"]").click())');
    await point(-0.5);
    await step("right",-0.43);
  }],
  ["multiple marks toggle and clear without resetting the cursor", async ({tap,step,read,tool}) => {
    await tap("exe");
    await step("right",-0.43);
    await tap("ok");
    assert.equal((await read()).pins.length, 2);
    await step("left",-0.5);
    await tap("ok");
    const toggled = await read();
    assert.equal(toggled.pins.length, 1);
    assert(toggled.pins[0].includes("-0.43"));
    await tool("Clear marked points");
    assert.equal((await read()).pins.length, 0);
    await step("right",-0.43);
  }],
  ["Up and Down change the curve without moving x", async ({page,tap,point,read}) => {
    await tap("down");
    await page.waitFor("(" + readout + ') === "(-0.5, -0.6)"');
    await tap("exe");
    assert((await read()).pins[0].includes("ƒ₂"));
    await tap("up");
    const current = await point(-0.5);
    assert(current.pins[0].includes("-0.6"));
  }],
  ["Solve and Trace keep their own arrow and Back behavior", async ({page,tap,point,tool,read,step}) => {
    await tap("ok");
    await tool("G-Solv");
    await page.evaluate('[...sciLcdMenu.querySelectorAll("button")].find(b => b.getAttribute("aria-label")==="Root").click()');
    await tap("exe");
    await page.waitFor('(' + readout + ')?.includes("Root")');
    assert.deepEqual((await read()).pins, []);
    await tap("right");
    await page.waitFor('(' + readout + ')?.includes("(0, 0)")');
    await tap("back");
    const cleared = await read();
    assert.deepEqual([cleared.app,cleared.tab,cleared.home,cleared.point],["graph","graph",false,""]);
    await tool("Trace Cursor");
    await point(-0.5);
    await step("right",-0.43);
  }],
  ["the graph cursor survives a redraw and keyboard entry", async ({page,point,read}) => {
    await page.evaluate('sciLcdViewport.querySelector(".ig-canvas").focus()');
    async function key(key, code, text) {
      await page.send("Input.dispatchKeyEvent",{type:"keyDown",key,code,text});
      await page.send("Input.dispatchKeyEvent",{type:"keyUp",key,code});
    }
    await key("ArrowRight","ArrowRight");
    await point(-0.43);
    assert.equal(await page.evaluate('document.activeElement.classList.contains("ig-canvas")'),true);
    await key("0","Digit0","0");
    await key(".","Period",".");
    await key("8","Digit8","8");
    assert.deepEqual((await read()).fields, ["0.8"]);
    await key("Enter","Enter");
    await point(0.8);
    assert.equal(await page.evaluate('document.activeElement.classList.contains("ig-canvas")'),true);
    await key("Escape","Escape");
    await page.waitFor('(' + doc + ')?.traceActive === false');
    assert.equal((await read()).home,false);
  }],
  ["fast step and OK mark the requested coordinate, never the previous one", async ({page,point}) => {
    await page.evaluate('["right","ok"].forEach(id => document.querySelector("[data-key-id="+JSON.stringify(id)+"]").click())');
    const marked = await point(-0.43);
    assert.equal(marked.pins.length, 1);
    assert(marked.pins[0].includes("-0.43"));
  }],
];

export async function verifyGraphTrace(browser, {dir} = {}) {
  const tests = [...cases,pinCase,...extended];
  const failures = [];
  for (const [name,run,storedCount] of tests) {
    const server = await startStaticServer({dir});
    try {
      const page = await browser.newPage();
      try {
        await page.setViewport({width:1280,height:800});
        await page.goto(server.url + "/index.html?view=scientific&lang=en");
        await page.waitFor('document.documentElement.dataset.engineReady === "true"',45000);
        await preferLastApp(page);
        const ctx = controls(page);
        const initial = await ctx.activate();
        try {
          await run(ctx);
        } finally {
          if (storedCount) assert.deepEqual(storedFunctions(await ctx.read()), storedFunctions(initial,storedCount));
          else assert.deepEqual(functions(await ctx.read()), functions(initial), "Trace changed the graph expressions");
          assert.deepEqual(page.getErrors(),[]);
        }
        console.log("PASS", name);
      } catch(e) {
        const s = await page.evaluate(snapshot).catch(()=>null);
        console.log("Observed", JSON.stringify(s && {...s,functions:s.functions?.map(f=>f.expression),shared:undefined}));
        failures.push(name + " — " + e.message);
      } finally {
        await page.close();
      }
    } finally {
      await server.close();
    }
  }
  console.log("Graph Trace " + (tests.length-failures.length) + "/" + tests.length + " passing.");
  if (failures.length) throw Error(failures.join("\n"));
}
