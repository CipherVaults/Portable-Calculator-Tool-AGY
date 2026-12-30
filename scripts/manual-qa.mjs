#!/usr/bin/env node
import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { checkReference } from "./manual-navigation-qa.mjs";
import { launchCdpBrowser } from "./browser-boot.mjs";
import { startStaticServer } from "./serve-web.mjs";
import { languageMenu, chapterOrder, examples } from "../Documentation/manual-source/examples.mjs";

const proof = process.argv[2];
if (proof) mkdirSync(proof, { recursive: true });
const server = await startStaticServer({ port: 0 });
const browser = await launchCdpBrowser();
const isolated = mkdtempSync(join(tmpdir(), "pcalc-manual-"));
const page = await browser.newPage();
const ready = 'document.querySelector(".reader-live article")';
const indexOpen = 'document.querySelector(".reader-index-dialog").open';
const dom = (fn, ...args) => page.evaluate("(" + fn.toString() + ")(..." + JSON.stringify(args) + ")", true);
const click = sel => dom(s => document.querySelector(s).click(), sel);
const focused = sel => dom(s => document.activeElement.matches(s), sel);
const select = (sel, value) => dom((s, v) => {
  const node = document.querySelector(s);
  node.value = v;
  node.dispatchEvent(new Event("change", {bubbles:true}));
}, sel, value);
const filter = value => dom(v => {
  const input = document.querySelector(".reader-live nav input");
  input.value = v;
  input.dispatchEvent(new Event("input", {bubbles:true}));
}, value);
const tick = () => page.evaluate("new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))");
const clean = () => assert.deepEqual(page.getErrors(), []);
const metrics = [];
async function press(key, code) {
  for (const type of ["keyDown", "keyUp"]) await page.send("Input.dispatchKeyEvent", {type,key,code:key,windowsVirtualKeyCode:code});
}
async function pointer(sel, touch = false) {
  const coords = await dom(s => {
    const node = document.querySelector(s);
    node.scrollIntoView({block:"nearest"});
    const r = node.getBoundingClientRect();
    if (!r.height || !r.width) throw Error("Hidden target " + s);
    return {x:r.x + r.width/2, y:r.y + r.height/2};
  }, sel);
  if (touch) {
    await page.send("Input.dispatchTouchEvent", {type:"touchStart", touchPoints:[coords]});
    await page.send("Input.dispatchTouchEvent", {type:"touchEnd", touchPoints:[]});
  } else await page.send("Input.dispatchMouseEvent", {type:"mouseMoved", ...coords});
  await tick();
}
async function capture(name) {
  if (proof) writeFileSync(join(proof, name + ".png"), Buffer.from(await page.screenshotBase64(), "base64"));
}
async function rails(chapter, lang) {
  const rows = await dom(() => [...document.querySelectorAll(".reader-live [data-id]")].map(e => {
    const s = getComputedStyle(e);
    const token = s.getPropertyValue(e.classList.contains("reading") ? "--reader-rail-active" : "--reader-rail-idle").trim();
    return {id:e.dataset.id, reading:e.classList.contains("reading"), direction:s.direction,
      edge:s.borderInlineStartWidth, opposite:s.borderInlineEndWidth, color:s.borderInlineStartColor,
      expected:"rgb("+token.slice(1).match(/../g).map(h=>parseInt(h,16)).join(", ")+")"};
  }));
  assert.equal(rows.length, chapterOrder.length*2);
  assert.equal(rows.filter(e=>e.reading).length,2);
  for (const r of rows) {
    assert.equal(r.reading, r.id === chapter, "active rail " + r.id + " / " + chapter);
    assert.equal(r.edge,"4px");
    assert.notEqual(r.opposite,"4px");
    assert.equal(r.color,r.expected);
    assert.equal(r.direction,lang==="ar"?"rtl":"ltr");
  }
}
async function layoutSample(width, height, mobile, entry) {
  const m = await dom(() => {
    const q = s => document.querySelector(".reader-live " + s);
    const a = q("article").getBoundingClientRect();
    const main = q(".reader-articles");
    const rail = q(".reader-rail").getBoundingClientRect();
    return {articleTop:a.top,articleWidth:a.width,articleBottom:a.bottom,railHeight:rail.height,railWidth:rail.width,
      pageWidth:document.scrollingElement.scrollWidth, viewport:innerWidth, headerBottom:q("header").getBoundingClientRect().bottom,
      overflowY:getComputedStyle(main).overflowY,nestedHeight:main.scrollHeight - main.clientHeight,
      selects:[q(".reader-lang-select"),q("[data-theme-select]")].every(e=>e.offsetHeight>=44 && e.size<=1),
      pageHeight:document.querySelector(".reader-dialog[open]")?.scrollHeight ?? document.scrollingElement.scrollHeight};
  });
  assert(m.articleTop >= 0 && m.articleTop < Math.min(height*.42, 135), JSON.stringify(m));
  assert(m.articleBottom>m.articleTop+40);
  assert(m.pageWidth<=m.viewport, JSON.stringify(m));
  assert(m.selects && m.pageHeight > height*2);
  assert.equal(m.overflowY, "visible");
  assert(m.nestedHeight<3,"Nested article scroll range");
  if (mobile) {
    assert.equal(m.railHeight,0);
    assert.equal(m.railWidth,0);
    assert(m.articleWidth >= width*.92, JSON.stringify(m));
  } else assert(m.railWidth >= 160 && m.articleWidth >= width*.58, JSON.stringify(m));
  metrics.push({entry,width,height,...m});
}
async function printCheck(expected) {
  const screen = () => dom(() => [document.documentElement.dataset.theme,
    getComputedStyle(document.querySelector(".reader-live article")).backgroundColor]);
  const before = await screen();
  await page.send("Emulation.setEmulatedMedia", {media:"print"});
  const paper = await dom(() => {
    const css = selector => getComputedStyle(document.querySelector(selector));
    const chapter = css(".reader-live article");
    return [css("html").colorScheme, css("body").backgroundColor, chapter.backgroundColor, chapter.color];
  });
  assert(paper[0].includes("light") && !paper[0].includes("dark"), "Dark print theme: " + paper);
  assert.deepEqual(paper.slice(1), ["rgb(255, 255, 255)", "rgb(255, 255, 255)", "rgb(0, 0, 0)"]);
  const printable = await dom(() => {
    const articles=[...document.querySelectorAll(".reader-live article")];
    return articles.filter(a => a.offsetHeight>0 && getComputedStyle(a).display!=="none").map(a=>a.dataset.id);
  });
  assert.deepEqual(printable,chapterOrder);
  const pdf = Buffer.from((await page.send("Page.printToPDF", {printBackground:true})).data,"base64");
  assert((pdf.toString("latin1").match(/\/Type\s*\/Page\b/g)||[]).length>=chapterOrder.length,"Truncated print output");
  if (proof) writeFileSync(join(proof,expected+".pdf"),pdf);
  await page.send("Emulation.setEmulatedMedia", {media:"screen"});
  assert.deepEqual(await screen(), before, "Printing must restore the reader appearance");
}
async function verifyDrawer(touch) {
  if (touch) await pointer("[data-contents]",true);
  else await click("[data-contents]");
  await page.waitFor(indexOpen);
  assert(await focused("nav input"));
  assert(await dom(() => document.querySelector(".reader-index-dialog").matches(":modal")));
  const locked = await dom(() => getComputedStyle(document.querySelector(".reader-dialog[open]") || document.documentElement).overflowY);
  assert.equal(locked,"hidden");
  await filter("___invalid___");
  assert(await dom(()=>!document.querySelector("[data-empty]").hidden));
  assert.equal(await dom(()=>document.querySelectorAll(".reader-live nav a:not([hidden])").length),0);
  await click("[data-clear]");
  assert.equal(await dom(()=>document.querySelectorAll(".reader-live nav a:not([hidden])").length),chapterOrder.length);
}
async function closed() {
  await page.waitFor("!(" + indexOpen + ")");
  assert(await focused("[data-contents]"));
}
const fixtures = [["expressions","root(32,5)"],["functions","binomialCdf(10,5,0.5)"],
  ["standards","STD-11"],["verification","SA3-08"],["worksheet-lists","Factor(360)"],["database","196.966570"],["financial","−95.886162"],
  ["graph-sketch","[A=1,2,3]"],["spreadsheet","CellProd(A1:A2)"],["geometry","3x + 4y = 25"],
  ["statistics-lab","107.9199"],["graph-3d","x² + y² = 16"]];
let rowCount=0;
try {
  await page.setViewport({width:1280,height:800});
  await page.goto(server.url + "/manual/index.html?lang=en&theme=daylight");
  await page.waitFor(ready);
  for (const [lang] of languageMenu) {
    // Exercise a fresh navigation history per locale. A long, synchronous
    // run can otherwise exceed Chromium's same-document navigation budget.
    await page.goto(server.url + "/manual/index.html?theme=daylight&start=" + lang);
    await page.waitFor(ready);
    await select(".reader-lang-select",lang);
    assert.equal(await page.evaluate("document.documentElement.lang"),lang);
    assert.equal(await page.evaluate("document.documentElement.dir"),lang==="ar"?"rtl":"ltr");
    assert.equal(await dom(()=>document.querySelectorAll(".reader-live article").length),chapterOrder.length);
    const clip = await dom(() => {
      const chapter = document.querySelector('.reader-live article[data-id="expressions"]');
      return ["SHIFT 0", "SHIFT .", "SHIFT ×10ˣ", "AC SHIFT .", "1/6+1/3"].every(t => chapter.textContent.includes(t));
    });
    assert(clip, lang + " / selecting text and copying a screen");
    assert(await dom(() => {
      const reference = document.querySelector('.reader-live article[data-id="expressions"]');
      return ["6/(2/3)", "6/2/3", "3 × 2¼", "−9/4"].every(t => reference.textContent.includes(t));
    }), lang + " / grouping and mixed fractions");
    const shifted = await dom(() => {
      const chapter = document.querySelector('.reader-live article[data-id="spreadsheet"]');
      const paragraph = [...chapter.querySelectorAll("p")].find(p => p.textContent.includes("=2D2"));
      return [...paragraph.querySelectorAll("bdi[dir=ltr]")].map(token => token.textContent);
    });
    assert.deepEqual(shifted, ["$", "=2D2", "=2(E2)", "E2", "=2E2", "200"], lang + " / shifted references and exponents");
    assert.equal(await dom(()=>document.querySelector(".reader-lang-select").options.length),languageMenu.length);
    assert.equal(await dom(()=>{const ids=[...document.querySelectorAll("[id]")].map(e=>e.id);return ids.length-new Set(ids).size}),0);
    const details = await dom(() => {
      const notes = document.querySelector(".reader-live .reader-changes");
      const credits = document.querySelector('.reader-live article[data-id="about-credits"]');
      return [notes.open, notes.querySelectorAll("li").length,
        credits.textContent.includes("GPT-6.3 Astra Persistent"),
        [...credits.querySelectorAll(".reader-tools li")].map(li => [
          li.querySelector("strong").textContent, li.querySelector("bdi[dir=ltr]").textContent,
        ])];
    });
    assert.deepEqual(details.slice(0, 3), [false, 7, true], lang + " version notes and credits");
    const toolCredits = details[3];
    assert.equal(toolCredits.length, 10);
    assert.equal(new Set(toolCredits.map(([role]) => role)).size, 10);
    assert(toolCredits.some(([role, tool]) => role && tool === "Unreal Engine 5.9"));
    assert(toolCredits.some(([role, tool]) => role && tool === "SoundCraft"));
    const rows=await dom(()=>document.querySelectorAll(".reader-live tbody tr").length);
    assert(rows >= Object.values(examples).reduce((sum,a)=>sum+a.length,0));
    rowCount+=rows;
    for (const [id,example] of fixtures) {
      await click('nav a[data-id="'+id+'"]');
      assert.equal(await page.evaluate("location.hash"),"#"+id,lang+" / "+id);
      const selected = await dom(slug => {
        const current = document.querySelector(".reader-live nav [aria-current]").dataset.id;
        const chapter = document.querySelector('article[data-id="' + slug + '"]');
        return { current, top: chapter.getBoundingClientRect().top };
      }, id);
      assert.equal(selected.current, id, lang + " / " + id + " index");
      assert(Math.abs(selected.top) <= 2, lang + " / " + id + " offset " + selected.top);
      assert(await dom((slug,t)=>document.querySelector('article[data-id="'+slug+'"]').innerText.includes(t),id,example),lang+" / "+id);
    }
    await filter("STD-11");
    assert.equal(await dom(()=>document.querySelectorAll(".reader-live nav a:not([hidden])").length),1);
    await click("[data-clear]");
    assert.equal(await dom(()=>document.querySelector(".reader-live nav [aria-current]").dataset.id),"graph-3d");
    await page.send("Emulation.setEmulatedMedia",{media:"print"});
    assert.equal(await dom(()=>[...document.querySelectorAll(".reader-live article")].filter(a=>a.offsetHeight>0).length),chapterOrder.length);
    await page.send("Emulation.setEmulatedMedia",{media:"screen"});
    clean();
  }
  for (const [lang,theme] of [["en","terminal"],["en","daylight"],["en","retro"],["ar","terminal"],["ja","daylight"]]) {
    await page.goto(server.url+"/manual/index.html?lang="+lang+"&theme="+theme+"#scientific-graph-table");
    await page.waitFor(ready);
    assert(Math.abs(await dom(()=>document.querySelector("article[data-id=scientific-graph-table]").getBoundingClientRect().top))<=2);
    await pointer("nav a[data-id=units]");
    await rails("units",lang);
    assert.equal(await dom(()=>document.querySelector(".reader-live nav [aria-current]").dataset.id),"scientific-graph-table");
    await dom(()=>document.querySelector(".reader-live nav input").focus());
    await press("Tab",9);
    await pointer("nav a[data-id=units]");
    await rails("quick-start",lang);
    await dom(()=>document.activeElement.blur());
    await rails("units",lang);
    clean();
    await capture("desktop-"+lang+"-"+theme);
  }
  const sizes=[[320,568],[360,780],[390,844],[430,932],[667,375],[768,1024],[1024,768],[1280,800]];
  for(const [width,height] of sizes) {
    const compact=width<=880 || height<=480;
    await page.setViewport({width,height,mobile:compact});
    await page.evaluate("sessionStorage.clear()");
    await page.goto(server.url+"/manual/index.html?theme=daylight&lang="+(width===430?"ar":"en"));
    await page.waitFor(ready);
    await layoutSample(width,height,compact,"standalone");
    await capture("reader-"+width+"x"+height);
    await dom(()=>window.scrollBy(0,innerHeight));
    await tick();
    assert(await dom(()=>document.querySelector(".reader-header").getBoundingClientRect().bottom<0));
    await dom(()=>window.scrollTo(0,0));
    await tick();
    if (compact) {
      await verifyDrawer(true);
      if (width===390) await capture("reader-390-contents");
      await press("Escape",27);
      await closed();
      await verifyDrawer(false);
      await page.evaluate("history.back()");
      await closed();
      await verifyDrawer(false);
      await click("[data-dismiss]");
      await closed();
      await verifyDrawer(false);
      await pointer("nav a[data-id=financial]",true);
      await closed();
      assert.equal(await page.evaluate("location.hash"),"#financial");
      assert(Math.abs(await dom(()=>document.querySelector(".reader-live article[data-id=financial]").getBoundingClientRect().top))<2);
      await select(".reader-lang-select","ar");
      assert.equal(await page.evaluate("document.documentElement.dir"),"rtl");
      await select("[data-theme-select]","terminal");
      await tick();
      assert.equal(await dom(()=>document.querySelector(".reader-live nav [aria-current]").dataset.id),"financial");
      await rails("financial","ar");
      await page.evaluate("history.back()");
      await page.waitFor('location.hash === ""');
    } else {
      await click("[data-wide]");
      assert.equal(await dom(()=>document.querySelector(".reader-rail").getBoundingClientRect().height),0);
      await verifyDrawer(false);
      await click("[data-dismiss]");
      await closed();
      await click("[data-wide]");
      assert(await dom(()=>document.querySelector(".reader-rail").offsetWidth>160));
    }
    clean();
  }
  await select("[data-theme-select]", "terminal");
  await printCheck("standalone-manual");
  await page.setViewport({width:320,height:568});
  await page.goto(server.url+"/manual/index.html?lang=de#/manual/units");
  await page.waitFor(ready);
  assert.equal(await dom(()=>document.querySelector(".reader-live nav [aria-current]").dataset.id),"units");
  await dom(()=>window.scrollBy(0,100));
  await tick();
  const fraction=()=>dom(()=>{const a=document.querySelector(".reader-live article[data-id=units]");return -a.getBoundingClientRect().top/a.offsetHeight});
  const before=await fraction();
  await select(".reader-lang-select","ar");
  assert(Math.abs(before-await fraction())<.01);
  await click('article[data-id=units] a[rel=next]');
  await page.evaluate("history.back()");
  await page.waitFor('location.hash === "#/manual/units"');
  await tick();
  assert(Math.abs(before-await fraction())<.01, "Back must recover the in-chapter reading position");
  // User font zoom at a 320 CSS-pixel reflow width. Remove the emulation before packaging checks.
  const textSize = () => dom(()=>parseFloat(getComputedStyle(document.querySelector(".reader-live article p")).fontSize));
  const baseFont = await textSize();
  await page.send("Page.setFontSizes",{fontSizes:{standard:32}});
  await tick();
  assert(await textSize() >= baseFont*1.99, "200% document text rendering");
  assert(await dom(()=>document.scrollingElement.scrollWidth<=innerWidth));
  await page.send("Page.setFontSizes",{fontSizes:{standard:16}});
  await page.goto(server.url+"/index.html");
  await page.waitFor("!!navigator.serviceWorker.controller",20000);
  await page.send("Network.enable");
  await page.send("Network.emulateNetworkConditions",{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0});
  await page.goto(server.url+"/manual/index.html?lang=ar&theme=retro#units");
  await page.waitFor(ready);
  await select(".reader-lang-select","ja");
  await verifyDrawer(false);
  await press("Escape",27);
  await closed();
  clean();
  const calculator=join(isolated,"calculator.html");
  copyFileSync(resolve("target/web-single/portable-calculator-tool.html"),calculator);
  // An initial link must work before the application has measured its shell.
  await page.goto(pathToFileURL(calculator).href+"?lang=zh-Hans&theme=retro#/manual/matrices");
  await page.waitFor('document.documentElement.dataset.engineReady==="true"');
  await page.waitFor('document.querySelector(".reader-dialog")?.open');
  await tick();
  assert.equal(await dom(()=>document.querySelector(".reader-live nav [aria-current]").dataset.id),"matrices");
  assert(Math.abs(await dom(()=>document.querySelector("article[data-id=matrices]").getBoundingClientRect().top))<=2);
  assert.equal(await dom(()=>document.querySelector(".pct-opening")),null);
  await page.goto(pathToFileURL(calculator).href+"?lang=ja&theme=daylight");
  await page.waitFor('document.documentElement.dataset.engineReady==="true"');
  await click("#aboutBtn");
  const whatsNew = await dom(() => {
    const notes = document.getElementById("aboutChanges");
    const names = [...document.querySelectorAll("#aboutAiCredits li")].map(node => node.textContent);
    const collapsed = !notes.open;
    notes.querySelector("summary").click();
    const tools = document.getElementById("aboutTools");
    const initiallyClosed = !tools.open;
    tools.querySelector("summary").click();
    const toolCredits = [...tools.querySelectorAll("dl > div")].map(row => [
      row.querySelector("dt").textContent, row.querySelector("dd bdi[dir=ltr]").textContent,
    ]);
    return { initiallyClosed, expanded:tools.open, toolCredits, collapsed, open:notes.open, names, topics:[...notes.querySelectorAll("li")].map(n => n.textContent) };
  });
  assert(whatsNew.collapsed && whatsNew.open && whatsNew.names.includes("GPT-6.3 Astra Persistent"));
  assert(whatsNew.initiallyClosed && whatsNew.expanded);
  assert.equal(whatsNew.toolCredits.length, 10);
  await click("#closeAboutXBtn");
  await click("#manualTopBtn");
  await page.waitFor('document.querySelector(".reader-dialog[open] .reader-live .reader-changes") && !document.querySelector(".reader-dialog [aria-busy=true]")');
  const printed = await dom(() => {
    const notes = document.querySelector(".reader-live .reader-changes");
    const topics = [...notes.querySelectorAll("li")].map(n => n.textContent);
    window.dispatchEvent(new Event("beforeprint"));
    const during = notes.open;
    window.dispatchEvent(new Event("afterprint"));
    const toolCredits = [...document.querySelectorAll(".reader-live .reader-tools li")].map(li => [
      li.querySelector("strong").textContent, li.querySelector("bdi[dir=ltr]").textContent,
    ]);
    return { during, after:notes.open, topics, toolCredits };
  });
  assert.deepEqual(printed, {
    during:true, after:false, topics:whatsNew.topics, toolCredits:whatsNew.toolCredits,
  });
  await layoutSample(320,568,true,"embedded");
  await verifyDrawer(false);
  await press("Escape",27);
  await closed();
  await verifyDrawer(false);
  await click("nav a[data-id=financial]");
  await closed();
  assert.equal(await page.evaluate("location.hash"),"#/manual/financial");
  assert(Math.abs(await dom(()=>document.querySelector(".reader-live article[data-id=financial]").getBoundingClientRect().top))<2);
  await select(".reader-lang-select","ar");
  assert.equal(await page.evaluate("document.documentElement.dir"),"rtl");
  await verifyDrawer(false);
  await printCheck("embedded-manual");
  await press("Escape",27);
  await closed();
  await click("[data-return]");
  await page.waitFor('!document.querySelector(".reader-dialog").open');
  assert.equal(await page.evaluate("document.documentElement.lang"),"ja");
  clean();
  const manual=join(isolated,"manual.html");
  copyFileSync(resolve("target/web/manual/index.html"),manual);
  await page.goto(pathToFileURL(manual).href+"?lang=de&theme=retro#scientific");
  await page.waitFor(ready);
  assert.equal(await page.evaluate("document.documentElement.lang"),"de");
  clean();
  if(proof)writeFileSync(join(proof,"measurements.json"),JSON.stringify(metrics,null,2)+"\n");
  console.log("Manual QA OK: "+chapterOrder.length*languageMenu.length+" localized chapters, "+rowCount+" table rows, "+
    fixtures.length*languageMenu.length+" worked chapter links, "+metrics.length+" measured reading layouts. "+
    "Contents, touch, Escape/Back/Close, RTL, focus, width, position, deep links, reflow, offline, standalone and embedded print passed in Chromium.");
} finally {
  await page.close();
  await browser.close();
  await server.close();
  rmSync(isolated,{recursive:true,force:true});
}

await checkReference();
