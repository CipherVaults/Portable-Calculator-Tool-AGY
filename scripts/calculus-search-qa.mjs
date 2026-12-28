import assert from "node:assert/strict";

async function checkSearchProfile(browser, server, lang, touch, scenario) {
  const context = await browser.newContext({
    viewport: touch ? {width:414,height:896} : {width:1430,height:1000},
    hasTouch:touch, reducedMotion:"reduce",
  });
  const page = await context.newPage(), faults = [];
  page.on("pageerror", e => faults.push(e.message));
  page.setDefaultTimeout(13000);
  const input = page.locator("#sciExprInput");
  const keys = async text => {
    for (const id of text.split(" ")) {
      const k = page.locator('[data-key-id="'+id+'"]');
      if (touch) await k.tap();
      else await k.click();
    }
  };
  const state = () => page.evaluate(() => JSON.parse(localStorage.getItem("pcalc:instrument:main"))?.document);
  const wait = n => page.waitForFunction(count => {
    const doc = JSON.parse(localStorage.getItem("pcalc:instrument:main"))?.document;
    return document.getElementById("sciExprInput").getAttribute("aria-invalid") === "true" ||
      (document.documentElement.dataset.sessionState === "saved" && doc?.calculator.evaluated &&
        doc.worksheet.length === count);
  }, n);
  const near = (got, expected, context) => {
    assert(Number.isFinite(Number(got)) && Math.abs(Number(got)-expected) <= 2e-11 * (1+Math.abs(expected)),
      context + " expected " + expected + ", received " + got);
  };
  const submit = async (seq, source, expected, method) => {
    const before = await state();
    if (seq) await keys(seq);
    else await input.fill(source);
    assert.equal(await input.inputValue(), source);
    await keys("exe");
    await wait((before?.worksheet.length ?? 0) + 1);
    const reason = await page.locator("#sciError").innerText();
    assert.notEqual(await input.getAttribute("aria-invalid"),"true",source+" "+reason);
    const doc = await state(), row = doc.worksheet.at(-1);
    assert.equal(row.source,source);
    if (method) {
      assert.equal(row.exact,null);
      assert.equal(row.capsule.exactness,"approximate");
      assert.equal(row.capsule.method,method);
      assert(row.capsule.warnings.length);
    }
    if (Array.isArray(expected)) {
      assert.match(row.special,/^\{.+\}$/);
      assert.equal(doc.lists.Ans.length, expected.length);
      expected.forEach((v,i) => near(doc.lists.Ans[i],v,source));
      assert.equal(doc.calculator.ans,before?.calculator.ans ?? "0");
    } else {
      near(row.value,expected,source);
      assert.equal(doc.calculator.ans,row.value);
    }
    return row;
  };
  const reject = async (text, direct = false) => {
    const snapshot = await state();
    if (direct) await input.fill(text);
    else await keys(text);
    const draft = await input.inputValue();
    await keys("exe");
    await page.waitForSelector('#sciExprInput[aria-invalid="true"]');
    assert((await page.locator("#sciError").innerText()).trim());
    const doc = await state();
    assert.deepEqual(doc.worksheet,snapshot.worksheet);
    assert.deepEqual(doc.lists,snapshot.lists);
    assert.equal(doc.calculator.ans,snapshot.calculator.ans);
    assert.equal(await input.inputValue(),draft);
    await keys("back");
  };
  try {
    await page.goto(server.url+"/?view=scientific&lang="+lang+"&digits="+(lang==="ar"?"arabic-indic":"latin"));
    await page.waitForSelector("html[data-engine-ready=true]");
    assert.equal(await page.locator("html").getAttribute("dir"),lang==="ar"?"rtl":"ltr");
    await scenario({page,input,keys,state,submit,reject,wait});
    assert.deepEqual(faults,[]);
    console.log(scenario.name,lang,touch?"414 touch":"desktop",(await state()).worksheet.length,"rows");
  } finally { await context.close(); }
}

const min = "closed_interval_minimum", max = "closed_interval_maximum", root = "newton_single_root";

async function physicalSearchKeys({page,keys,state,submit,reject}) {
  await submit("9","9",9);
  await keys("ac catalog 1");
  assert.deepEqual(await page.locator("#sciLcdMenu button[aria-keyshortcuts]").evaluateAll(buttons =>
    buttons.slice(5,8).map(b => [b.getAttribute("aria-keyshortcuts"),b.textContent,b.querySelector("bdi")?.dir])),
    [["6","Solve(","ltr"],["7","FMin(","ltr"],["8","FMax(","ltr"]]);
  await submit("7 var-x square comma shift minus 2 comma 1 close","FMin(x^2,-2,1)",[0,0],min);
  await submit("plus 1","List Ans+1",[1,1]);
  await submit("ac catalog 1 8 var-x comma 0 comma 1 close","FMax(x,0,1)",[1,1],max);
  await submit("ac catalog 1 6 var-x square minus 4 comma 1 close","Solve(x^2-4,1)",2,root);
  await submit("ac catalog 1 6 var-x square minus 2 comma 1 comma shift minus 5 comma 5 close",
    "Solve(x^2-2,1,-5,5)",Math.SQRT2,root);
  await submit("ac catalog 1 7 var-x comma 0 comma 1 comma 9 close","FMin(x,0,1,9)",[0,0],min);
  await submit("ac catalog 1 6 alpha square square minus 4 comma 1 close","Solve(E^2-4,1)",2,root);
  await reject("ac catalog 1 6 var-x square plus 1 comma 1 close");
  await reject("ac catalog 1 7 1 divide var-x comma shift minus 1 comma 1 close");
  await reject("ac catalog 1 8 var-x comma 0 comma 1 comma 0 close");
  await submit("ac catalog 1 down down down down down down down ok var-x comma 0 comma 2 close",
    "FMax(x,0,2)",[2,2],max);
  const previous = await state();
  await page.reload();
  await page.waitForSelector("html[data-engine-ready=true]");
  assert.deepEqual((await state()).worksheet,previous.worksheet);
  assert.deepEqual((await state()).lists.Ans,previous.lists.Ans);
  await submit("ac catalog 0 1 var-x comma 0 comma 3 close","FMax(x,0,3)",[3,3],max);
}

async function searchChecks({page,input,state,keys,submit,reject,wait}) {
  await submit("9","9",9);
  await submit("","Solve(x^3-x,0.6,-2,2)",1,root);
  await submit("","Solve((x-1.3)^2,0)",1.3,root);
  await submit("","SOLVE(sinh(x)-1,1)",0.881373587019543,root);
  await submit("","2*Solve(x=3,1)+1",7,root);
  await submit("","3→A",3);
  await submit("","FMax(Ax-x^2,0,4)",[1.5,2.25],max);
  await submit("","FMin(abs(x-0.3),-1,1)",[0.3,0],min);
  await submit("","FMin(x^3-3x,-3,3)",[-3,-18],min);
  await submit("","FMin(x^3-2x^2-x,0,3,9)",[1.5485837703548635,-2.6311303094408988],min);
  await submit("","FMax(x,1/2,π)",[Math.PI,Math.PI],max);
  await submit("","FMin(x^2,-1,1)+1",[1,1],min);
  await submit("","7→X",7);
  await submit("","Solve(x^2-4,1)",2,root);
  for (const source of ["Solve(x,1,2)","Solve(x^2+1e-32,1)","Solve(1/x,0)","Solve(x-4,1,0,3)",
    "FMin(x,0,1,1.00000000000000001)","FMax(x,1,0)","FMin(1/(x-0.3),0,1)",
    "FMin(Solve(x,1),-1,1)","Solve(FMin(x,-1,1),1)","FMax(x,1,2,10)"])
    await reject(source,true);
  // All dependent keys arrive before the asynchronous search settles.
  const before = await state();
  await input.fill("Solve(x^2-4,1)");
  await page.evaluate(() => {
    for (const id of ["exe","plus","1","exe"]) document.querySelector('[data-key-id="'+id+'"]').click();
  });
  await wait(before.worksheet.length+2);
  const next = await state();
  assert.deepEqual(next.worksheet.slice(-2).map(r => [r.source,r.value]), [["Solve(x^2-4,1)","2"],["Ans+1","3"]]);
  await keys("ac");
}

export async function verifyCalculusSearch(browser, server) {
  for (const lang of ["en","ar"])
    for (const touch of [false,true]) await checkSearchProfile(browser,server,lang,touch,physicalSearchKeys);
  await checkSearchProfile(browser,server,"en",false,searchChecks);
}
