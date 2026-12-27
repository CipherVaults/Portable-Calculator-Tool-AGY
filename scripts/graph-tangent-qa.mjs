import assert from "node:assert/strict";
import { I18N_CATALOGS } from "../web/src/i18n-catalogs.js";
import { preferLastApp } from "./instrument-start-qa.mjs";

// Observe real 2D line segments and markers on the LCD. Delaying dispatch of
// one real worker request exercises reordered replies without faking its math.
function observeTangents() {
  const proto = CanvasRenderingContext2D.prototype;
  const use = (name, visit) => {
    const fn = proto[name];
    proto[name] = function (...args) {
      if (this.canvas.matches("#sciLcdViewport .ig-canvas")) visit(this, ...args);
      return fn.apply(this, args);
    };
  };
  const scene = ctx => ctx.canvas.scene ||= { lines:[], markers:[] };
  use("fillRect", (ctx, x, y, w, h) => {
    if (x === 0 && y === 0 && w > 80 && h > 50) ctx.canvas.scene = { lines:[], markers:[] };
  });
  use("beginPath", ctx => ctx.pathPoints = []);
  for (const name of ["moveTo", "lineTo"]) use(name, (ctx, x, y) => ctx.pathPoints?.push([x, y]));
  use("stroke", ctx => {
    if (Math.abs(ctx.lineWidth - 1.6) < .00001 && ctx.pathPoints?.length === 2)
      scene(ctx).lines.push({ dash:ctx.getLineDash(), path:ctx.pathPoints });
  });
  use("arc", (ctx, x, y, r) => { if (r === 3.5) scene(ctx).markers.push([x, y]); });
  window.tangentRequests = [];
  const post = Worker.prototype.postMessage;
  Worker.prototype.postMessage = function (message, ...args) {
    if (message?.op === "graph.explore") {
      window.tangentRequests.push(JSON.parse(message.req));
      if (window.deferTangent) {
        window.deferTangent = false;
        window.releaseTangent = () => {
          const listener = event => {
            if (event.data?.id !== message.id) return;
            this.removeEventListener("message", listener);
            window.oldTangentReturned = true;
          };
          this.addEventListener("message", listener);
          post.call(this, message, ...args);
        };
        return;
      }
    }
    return post.call(this, message, ...args);
  };
}

export async function verifyGraphTangents(browser, server, languages = ["en","de","ar"]) {
  for (const lang of languages) {
    const phone = lang !== "en", t = I18N_CATALOGS[lang], errors = [];
    const page = await browser.newPage({
      viewport: phone ? { width:414, height:896 } : { width:1550, height:1100 },
      hasTouch:phone, isMobile:phone && browser.browserType().name() !== "firefox",
    });
    page.setDefaultTimeout(10000);
    await page.addInitScript(observeTangents);
    page.on("pageerror", e => errors.push(e.message));
    const lcd = page.locator("#sciLcdViewport"), menu = page.locator("#sciLcdMenu");
    const readout = lcd.locator(".ig-readout"), canvas = lcd.locator(".ig-canvas");
    const hit = n => phone ? n.tap() : n.click();
    const key = async keys => {
      for (const id of keys.split(" ")) await hit(page.locator('[data-key-id="' + id + '"]'));
    };
    const plot = async () => {
      await key("next");
      await lcd.locator(".ig-window[data-review]").waitFor();
      await key("exe");
      await lcd.locator(".ig-canvas:not([aria-busy])").waitFor();
    };
    const tangent = async (shortcuts = false) => {
      await key("tools");
      if (shortcuts) return key("square 1");
      for (const label of ["bundle.sketch", "bundle.tangent"])
        await hit(menu.getByRole("button", { name:t[label], exact:true }));
    };
    const observe = async (phase, solid, preview = 0) => {
      const want = { phase, solid, preview };
      await page.waitForFunction(({ phase, solid, preview }) => {
        const c = document.querySelector("#sciLcdViewport .ig-canvas");
        if (!c?.scene || c.dataset.tangent !== phase || c.hasAttribute("aria-busy")) return false;
        const dashed = c.scene.lines.filter(line => line.dash.length).length;
        return dashed === preview && c.scene.lines.length - dashed === solid &&
          c.scene.markers.length === solid;
      }, want);
      return canvas.evaluate(c => c.scene);
    };
    const defer = () => page.evaluate(() => {
      window.deferTangent = true;
      window.oldTangentReturned = false;
      window.releaseTangent = null;
    });
    const release = async () => {
      await page.evaluate(() => window.releaseTangent());
      await page.waitForFunction(() => window.oldTangentReturned);
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    };
    const current = () => page.evaluate(() => window.tangentRequests.at(-1));
    try {
      await page.goto(server.url + "/?view=scientific&lang=" + lang + "&digits=latin");
      await page.waitForSelector("html[data-engine-ready=true]");
      await preferLastApp(page);
      await key("home 5 prev up ac var-x square plus 1");
      await plot();
      await tangent(true);
      const preview = await observe("preview", 0, 1);
      const req = await current();
      assert.equal(req.functions[req.selected].expression, "x^2+1");
      assert.equal(req.trace, 0);
      const [a, b] = preview.lines[0].path;
      assert.equal(a[1], b[1], "horizontal preview");
      assert.ok(b[0] > a[0]);
      assert.equal(await readout.textContent(), t["bundle.tangent"]);
      await key("ok");
      const placed = await observe("placed", 1);
      assert.deepEqual(placed.lines[0].path, [a,b]);
      assert.ok(Math.abs(placed.markers[0][1] - a[1]) < .001);
      assert.equal(await readout.locator("bdi").textContent(), "(0, 1)");
      await key("ok right");
      await observe("preview", 1, 1);
      assert.ok(Math.abs((await current()).trace - .14) < 1e-8);
      await key("ok");
      await observe("placed", 2);
      assert.match(await readout.locator("bdi").textContent(), /0[.,]14.+1[.,]0196/);
      await key("back");
      await observe(undefined, 2);

      // An OK while loading applies to that cursor only. Moving or leaving
      // before the answer arrives must invalidate it, including after reentry.
      await defer();
      await tangent();
      await lcd.locator('[data-tangent="pending"]').waitFor();
      await key("ok left");
      await observe("preview", 2, 1);
      await release();
      await observe("preview", 2, 1);
      await defer();
      await key("left ok back");
      await observe(undefined, 2);
      await tangent();
      await observe("preview", 2, 1);
      await release();
      await observe("preview", 2, 1);
      await defer();
      await key("left ok");
      await release();
      await observe("placed", 3);
      await key("right ok");
      await observe("placed", 3);
      await key("back");
      await observe(undefined, 3);

      await page.reload();
      await lcd.locator(".ig-canvas:not([aria-busy])").waitFor();
      await observe(undefined, 0);
      await tangent();
      await observe("preview", 0, 1);
      await hit(canvas);
      const tapped = await observe("placed", 1);
      const height = await canvas.evaluate(c => c.getBoundingClientRect().height);
      assert.ok(tapped.markers[0][1] < height / 3, "tap projects onto the curve");
      await key("back");
      await page.reload();
      await lcd.locator(".ig-canvas:not([aria-busy])").waitFor();
      await observe(undefined, 0);
      for (const expression of ["1/x", "abs(x)", "x=y^2"]) {
        await key("prev up");
        await lcd.locator('[data-graph-field="y0"]').fill(expression);
        await plot();
        await tangent();
        if (expression === "x=y^2") {
          const v = await observe("preview", 0, 1);
          const [u, w] = v.lines[0].path;
          assert.equal(u[0], w[0], "vertical preview");
          assert.notEqual(u[1], w[1]);
          await key("ok");
          await observe("placed", 1);
          assert.equal(await readout.locator("bdi").textContent(), "(0, 0)");
        } else {
          await observe("invalid", 0);
          assert.equal(await readout.textContent(), t["graph.noTangent"]);
          await key("ok");
          await observe("invalid", 0);
          await key("right");
          await observe("preview", 0, 1);
          await key("left");
          await observe("invalid", 0);
        }
        await key("back");
      }
      assert.deepEqual(errors, []);
    } catch (e) {
      const scene = await canvas.evaluateAll(list => list.map(c => [c.dataset.tangent, c.scene]));
      throw Error(lang + " " + JSON.stringify(scene) + " " + (await lcd.innerText()).slice(-160), { cause:e });
    } finally {
      await page.close();
    }
  }
}
