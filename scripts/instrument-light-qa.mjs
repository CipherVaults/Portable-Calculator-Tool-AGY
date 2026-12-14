// Run after build-web. Measure painted surfaces independently of the CSS
// gradient recipe. A temporary ink-free capture isolates the cap material.
import assert from "node:assert/strict";
import { launchCdpBrowser } from "./browser-boot.mjs";
import { startStaticServer } from "./serve-web.mjs";

function luminance(rgb) {
  const [r, g, b] = rgb.map(n => {
    const s = n / 255;
    return s <= .04045 ? s / 12.92 : ((s + .055) / 1.055) ** 2.4;
  });
  return .2126 * r + .7152 * g + .0722 * b;
}

const ratio = (a, b) => (Math.max(a, b) + .05) / (Math.min(a, b) + .05);

function checkFace(name, ink, samples, minimum) {
  assert(samples.length > 0, name + " is clipped or too small");
  const light = samples.map(luminance);
  const lo = Math.min(...light), hi = Math.max(...light);
  const contrast = Math.min(...light.map(value => ratio(luminance(ink), value)));
  // The reading area is the central 75% of the diameter. A large bright
  // hotspot or early dark shoulder makes a shallow key look spherical.
  assert(ratio(lo, hi) < 1.5, name + " excessive falloff " + ratio(lo, hi));
  assert(contrast >= minimum, name + " ink contrast " + contrast);
  return { contrast, falloff: ratio(lo, hi) };
}

// Controls prove that a dome and an unreadable legend fail independently.
const white = [255, 255, 255], black = [0, 0, 0];
assert.throws(() => checkFace("dome", black, [...Array(120).fill(white), [145,145,145]], 4.5), /falloff/);
assert.throws(() => checkFace("ink", white, Array(120).fill(white), 4.5), /contrast/);

async function inspect(page, url, theme, high, mobile) {
  const name = [theme, high ? "high" : "normal", mobile ? "phone" : "desktop"].join("-");
  await page.setViewport(mobile
    ? {width:390, height:844, deviceScaleFactor:2, mobile:true}
    : {width:1320, height:900});
  await page.goto(url + "/index.html?view=scientific&lang=en&theme=" + theme + "&contrast=" + (high ? "high" : "normal"));
  await page.waitFor('document.documentElement.dataset.engineReady === "true"');
  const caps = await page.evaluate(`(async () => {
    await document.fonts.ready;
    const root = document.documentElement;
    const face = document.querySelector("#card-scientific");
    face.scrollIntoView({block:"start"});
    const keys = [...face.querySelectorAll("[data-key-id]")].filter(k => !k.dataset.keyId.startsWith("page-"));
    const items = keys.map(k => {
      const cap = k.querySelector(".instrument-cap");
      const rect = cap.getBoundingClientRect();
      const ink = getComputedStyle(cap).color.match(/[0-9.]+/g).map(Number);
      cap.querySelector("svg").setAttribute("visibility", "hidden");
      return {id:k.dataset.keyId, ink, x:rect.x+rect.width/2, y:rect.y+rect.height/2, r:rect.width*.375};
    });
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return {items, theme:root.dataset.theme, finish:root.dataset.sciFinish, contrast:root.dataset.contrast};
  })()`);
  assert.equal(caps.theme, theme);
  assert.equal(caps.finish, theme === "terminal" ? "obsidian" : theme);
  assert.equal(caps.contrast, high ? "more" : "normal");
  assert.equal(caps.items.length, 48);
  const png = await page.screenshotBase64();
  const samples = await page.evaluate(`(async () => {
    const bytes = Uint8Array.from(atob(${JSON.stringify(png)}), c => c.charCodeAt(0));
    const image = await createImageBitmap(new Blob([bytes], {type:"image/png"}));
    const ctx = new OffscreenCanvas(image.width, image.height).getContext("2d", {willReadFrequently:true});
    ctx.drawImage(image, 0, 0);
    const s = image.width / innerWidth;
    return ${JSON.stringify(caps.items)}.map(({x,y,r}) => {
      const x0 = Math.floor((x-r)*s), y0 = Math.floor((y-r)*s), side = Math.ceil(2*r*s)+1;
      if (x0 < 0 || y0 < 0 || x0+side > image.width || y0+side > image.height) return [];
      const pixels = ctx.getImageData(x0,y0,side,side).data, colors = new Set();
      for (let j=0; j<side; j++) for (let i=0; i<side; i++) {
        if (Math.hypot(x0+i+.5-x*s, y0+j+.5-y*s) > r*s) continue;
        const offset = (j*side+i)*4;
        colors.add((pixels[offset]<<16) | (pixels[offset+1]<<8) | pixels[offset+2]);
      }
      return [...colors].map(c => [c>>16, (c>>8)&255, c&255]);
    });
  })()`);
  const results = caps.items.map(({id, ink}, i) => checkFace(name + "/" + id, ink, samples[i], high ? 7 : 4.5));
  assert.deepEqual(page.getErrors(), []);
  console.log(name, "minimum ink contrast", Math.min(...results.map(r => r.contrast)).toFixed(2),
    "maximum face contrast", Math.max(...results.map(r => r.falloff)).toFixed(2));
}

const server = await startStaticServer();
try {
  const browser = await launchCdpBrowser();
  try {
    for (const theme of ["terminal", "daylight", "retro"]) {
      for (const high of [false,true]) for (const mobile of [false,true]) {
        const page = await browser.newPage();
        try { await inspect(page, server.url, theme, high, mobile); }
        finally { await page.close(); }
      }
    }
  } finally { await browser.close(); }
} finally { await server.close(); }
console.log("instrument-light OK: 576 painted caps across 12 scenes and two negative controls.");
