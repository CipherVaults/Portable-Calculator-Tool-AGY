import assert from "node:assert/strict";
import { startStaticServer } from "./serve-web.mjs";

export async function verifyArabicExpressions(browser, { dir } = {}) {
  const server = await startStaticServer({ dir });
  const page = await browser.newPage();
  const key = id => page.evaluate('document.querySelector("[data-key-id=' + id + ']").click()');
  try {
    await page.setViewport({width:390, height:844, deviceScaleFactor:2, mobile:true});
    await page.goto(server.url + "/index.html?view=scientific&lang=ar&theme=daylight&digits=arabic-indic");
    await page.send("Page.bringToFront");
    await page.waitFor('document.documentElement.dataset.engineReady==="true" && document.hasFocus()',45000);
    await key("home");
    await page.evaluate('sciHomeGrid.querySelector("[data-app=calculate]").click()');
    await verifyArabicExpressionOrder(page);
    assert.match(await page.evaluate("sciNatural.textContent"), /١٠/);

    // The stored source stays canonical. Render the answer and recalled
    // formula with the chosen numerals and keep the mathematical sign first.
    await page.evaluate("sciExprInput.focus(); sciExprInput.select()");
    await page.send("Input.insertText", {text:"-١°٣٠°"});
    await key("exe");
    await page.waitFor('sciExactDisplay.getAttribute("aria-label")==="-3/2" || sciDisplay.textContent==="-١.٥"');
    await key("shift");
    await key("format");
    await page.evaluate('[...sciLcdMenu.querySelectorAll("button")].find(b=>b.textContent.includes("درجات")).click()');
    await page.waitFor('sciDisplay.textContent.includes("°")');
    const glyphs = selector => page.evaluate("(" + capture.toString() + ")(''," + JSON.stringify(selector) + ")");
    const angle = await glyphs("#sciDisplay");
    assert.match(angle.map(g=>g.char).join(""), /^[-−]١°٣٠/);
    assert.ok(inOrder(angle), "angle display reversed");
    await key("next");
    const row = await glyphs('[data-history-index="0"] .sci-history-math');
    assert.equal(row.map(g=>g.char).join(""), "-١°٣٠°=-١.٥");
    assert.ok(inOrder(row), "history formula reversed");
    await page.evaluate('sciLcdViewport.querySelector("[data-history-index]").click()');
    assert.equal(await page.evaluate("sciExprInput.value"), "-1°30°");
    assert.deepEqual(page.getErrors(), []);
    console.log("Arabic Scientific OK. Input hit maps, expression order, stacked slots, angle result and recalled history.");
  } finally {
    await page.close();
    await server.close();
  }
}

function inOrder(group) {
  return group.length > 0 && group.every((g, j) => g.width > 0 && (!j || g.x > group[j-1].x));
}

// Exercise a blank Calculate view in Arabic, with Arabic-Indic display digits enabled.
// Range bounds expose the rendered order. textContent alone misses a reordered expression.
async function verifyArabicExpressionOrder(page) {
  const tests = [
    ["subtraction", "١-٣*٤", ["١-٣*٤"]],
    ["dms", "١°٣٠°→A", ["١°٣٠°→A"]],
    ["negative", "-١°٣٠°", ["-١°٣٠°"]],
    ["localized", "1-3*4", ["١-٣*٤"]],
    ["ascii-angle", "1°30°→A", ["١°٣٠°→A"]],
    ["fraction", "(1-3)/(2+4)", ["١-٣", "٢+٤"], "fraction"],
    ["exponent", "1^(2-3)", ["١", "٢-٣"], "exponent"],
    ["typed-fraction", "(١-٣)/(٢+٤)", ["١-٣", "٢+٤"], "fraction"],
    ["typed-exponent", "١^(٢-٣)", ["١", "٢-٣"], "exponent"],
    ["stacked", "١ᴇ(٢)°", ["١", "٢"], "exponent"],
  ];
  const issues = [];
  const check = (name, value, message) => { if (!value) issues.push(name + " " + message); };
  const normalized = chars => chars.map(g => g.char).join("").replaceAll("−", "-").replaceAll("×", "*");
  assert.deepEqual(await page.evaluate("[document.documentElement.lang,document.documentElement.dir]"), ["ar", "rtl"]);
  for (const [name, source, expected, structure] of tests) {
    await page.evaluate("sciExprInput.focus(); sciExprInput.select()");
    await page.send("Input.insertText", {text:source});
    await page.evaluate("new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))");
    const state = await page.evaluate("(" + capture.toString() + ")(" + JSON.stringify(structure || "") + ")");
    assert.equal(state.input, source);
    assert.equal(state.accessible, source);
    check(name, state.label.length > 1 && state.label[0].x > state.label.at(-1).x, "Arabic label must still read right to left");
    for (const [i, group] of state.groups.entries()) {
      check(name, normalized(group) === expected[i], "unexpected characters in group " + i);
      check(name, inOrder(group),
        "natural preview reordered group " + i);
    }
    // Read the actual text-field hit map. ArrowRight alone can advance through
    // logical indices even when clicking the leftmost glyph lands in the middle.
    const hits = state.hits;
    check(name, hits.length === source.length + 1 && hits.every((v,i) => v===i),
      "input glyph hit map " + JSON.stringify(hits));
    if (structure) {
      const [a,b] = state.groups;
      check(name, a.length && b.length && (structure === "fraction"
        ? a[0].y < b[0].y
        : a[0].y > b[0].y && a[0].x < b[0].x), "wrong slot geometry");
    }
    assert.deepEqual(page.getErrors(), []);
  }
  assert.equal(issues.length, 0, issues.join("\n"));
}

function capture(structure, selector) {
  const glyphs = root => {
    if (!root) return [];
    const result = [];
    const nodes = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = nodes.nextNode(); n; n = nodes.nextNode()) {
      for (let i = 0; i<n.length; i++) {
        if (/\s/.test(n.data[i])) continue;
        const range = document.createRange();
        range.setStart(n, i);
        range.setEnd(n, i+1);
        const {left,top,width} = range.getBoundingClientRect();
        result.push({char:n.data[i],x:left,y:top,width});
      }
    }
    return result;
  };
  if (selector) return glyphs(document.querySelector(selector));
  const visual = sciNatural.querySelector('[aria-hidden="true"]');
  const slots = structure === "fraction" ? ["numerator", "denominator"] : structure === "exponent" ? ["base", "exponent"] : [];
  const rect=sciExprInput.getBoundingClientRect(), style=getComputedStyle(sciExprInput);
  const x0=rect.left+parseFloat(style.borderLeftWidth)+parseFloat(style.paddingLeft);
  const y=rect.top+rect.height/2;
  const hits=[];
  for(let x=x0; x<rect.right-parseFloat(style.paddingRight); x+=0.5) {
    const pos=document.caretPositionFromPoint(x,y);
    if (pos?.offsetNode===sciExprInput && pos.offset!==hits.at(-1)) hits.push(pos.offset);
  }
  return {
    hits,
    input:sciExprInput.value, accessible:sciNatural.getAttribute("aria-label"),
    label:glyphs(sciLcdStatus.querySelector("strong")),
    groups:slots.length ? slots.map(s => glyphs(visual.querySelector("[data-math-slot=" + s + "]"))) : [glyphs(visual)],
  };
}
