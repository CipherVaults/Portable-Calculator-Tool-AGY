import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { languageMenu } from "../Documentation/manual-source/examples.mjs";
import { graph3dDriver } from "./math-stress-3d.mjs";

export async function verify3dControls(ui, g) {
  const paint = () => ui.page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
  const both = () => Promise.all([g.lcd,g.pane].map(g.signature));
  const changes = async (operation) => {
    await paint();
    const before = await both();
    await operation();
    await paint();
    const after = await both();
    return before.every((hash,i) => hash !== after[i]);
  };
  await g.tab("graph");
  if (await g.field("s").isVisible()) await g.action("trace").click();
  await g.action("reset").click();
  for (const id of ["front","top","side","iso","zoomIn","zoomOut","axis","box","grid","transparent"]) {
    await ui.observe("3d-control-"+id, id+" redraws both live canvases", true,
      () => changes(() => g.action(id).click()));
  }
  await ui.observe("3d-control-window", "Enter a new extent and drawing precision", ["7","16"], async () => {
    await g.pane.locator(".g3-window summary").click();
    await g.input("extent", 7);
    // The control re-mounts when the new mesh arrives.
    if (!await g.field("mesh").isVisible()) await g.pane.locator(".g3-window summary").click();
    await g.input("mesh",16);
    return [await g.field("extent").inputValue(), await g.field("mesh").inputValue()];
  });
  await ui.observe("3d-control-auto", "Start rotation, observe moving frames, stop", [true,"false"], async () => {
    await g.action("rotate").click();
    const moved = await changes(() => ui.page.evaluate(() => new Promise(r => requestAnimationFrame(r))));
    await g.action("rotate").click();
    return [moved, await g.action("rotate").getAttribute("aria-pressed")];
  });
  await ui.observe("3d-control-drag", "Drag the desktop plot to rotate both views", true, () => changes(async () => {
    const rect = await g.pane.locator("canvas[data-g3-canvas=scene]").boundingBox();
    const x = rect.x + rect.width/2, y = rect.y + rect.height/2;
    await ui.page.mouse.move(x,y); await ui.page.mouse.down();
    await ui.page.mouse.move(x+24,y-12,{steps:4}); await ui.page.mouse.up();
  }));
  await ui.observe("3d-control-keyboard", "Rotate with a physical keyboard arrow", true, () => changes(async () => {
    await g.pane.locator("canvas[data-g3-canvas=scene]").focus();
    await ui.page.keyboard.press("ArrowLeft");
  }));
  await ui.observe("3d-control-cross-step", "Step the sphere slice and return with the slider", [true, true], async () => {
    await g.object(0, {kind:"sphere",center:[0,0,0],radius:4});
    await g.tab("slice");
    await g.input("axis","z"); await g.input("value",0);
    await g.action("sliceUp").click();
    const stepped = Number(await g.field("value").inputValue());
    const groups = [g.lcd, g.pane].map(p => p.locator('[data-g3-section="0"]'));
    await g.readback(groups, {radius:Math.sqrt(16-stepped*stepped)});
    const slider = g.field("slider");
    await slider.focus();
    await slider.press("ArrowRight");
    const slid = Number(await g.field("value").inputValue());
    await g.readback(groups, {radius:Math.sqrt(16-slid*slid)});
    await g.action("sliceDown").click();
    const returned = Number(await g.field("value").inputValue());
    return [stepped>0 && slid>stepped, Math.abs(stepped-returned)<1e-8];
  });
  await ui.observe("3d-control-back", "BACK returns from slice to graph, objects and HOME", ["graph","objects",true], async () => {
    const mode = () => g.lcd.locator("[data-g3-mode]").getAttribute("data-g3-mode");
    await g.key("back"); const graph = await mode();
    await g.key("back"); const objects = await mode();
    await g.key("back");
    return [graph, objects, await ui.page.locator("#sciHomeGrid [data-app=graph3d]").isVisible()];
  });
}

export async function verify3dLocales(ui) {
  const base = new URL(ui.page.url()).origin;
  const browser = ui.page.context().browser();
  for (const [i, [lang]] of languageMenu.entries()) {
    const theme = ["terminal","daylight","retro"][i%3];
    const catalogue = JSON.parse(readFileSync(new URL("../web/i18n/"+lang+".json",import.meta.url),"utf8"));
    await ui.observe("3d-locale-"+lang, lang+" / "+theme+" HOME, templates, graph, cross section and layout",
      [catalogue["g3.app"],catalogue["g3.sphere"],catalogue["g3.circle"],theme,lang==="ar"?"rtl":"ltr",true], async () => {
        const page = await browser.newPage({viewport:{width:1280,height:800},locale:"en-US"});
        try {
          page.setDefaultTimeout(5500);
          await page.goto(base+"/?view=scientific&lang="+lang+"&theme="+theme);
          await page.waitForSelector('html[data-engine-ready="true"]');
          const g = graph3dDriver(page);
          await g.key("home");
          const tile = page.locator('[data-app="graph3d"]');
          const title = (await tile.textContent()).includes(catalogue["g3.app"]) ? catalogue["g3.app"] : await tile.textContent();
          await tile.click(); await g.tab("objects");
          const template = await g.field("kind").locator('option[value="sphere"]').textContent();
          await g.object(0, {kind:"sphere",center:[0,0,0],radius:3});
          await g.tab("slice");
          const kind = g.lcd.locator('[data-g3-section="0"] [data-g3-result=kind]');
          await kind.waitFor();
          const result = await kind.textContent();
          assert.equal(await g.pane.locator('[data-g3-section="0"] [data-g3-result=kind]').textContent(), result);
          const layout = await page.evaluate(() => [
            document.documentElement.dataset.theme, document.documentElement.dir,
            document.documentElement.scrollWidth <= innerWidth+1 && !/\bg3\.[A-Za-z]+/.test(document.body.innerText) &&
              document.documentElement.dataset.contrast === "more"
          ]);
          return [title, template, result, ...layout];
        } finally { await page.close(); }
      });
  }
}
