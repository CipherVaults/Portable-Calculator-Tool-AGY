import assert from "node:assert/strict";

// A completed 100 / 100 cannot reveal which number is on the left. Read
// glyph positions while the calculator adds its first and second batches.
function observeProgress(host) {
  window.probabilityProgress = [];
  const observer = new MutationObserver(() => {
    const count = host.querySelector("output[data-prob-progress]");
    if (!count?.offsetWidth) return;
    const n = Number(count.dataset.probProgress);
    if (window.probabilityProgress.at(-1)?.n === n) return;
    const chars = [], walker = document.createTreeWalker(count, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const text = walker.currentNode;
      for (let i = 0; i < text.length; i++) {
        if (!/[0-9٠-٩/]/.test(text.data[i])) continue;
        const span = new Range();
        span.setStart(text, i);
        span.setEnd(text, i + 1);
        chars.push({ ch:text.data[i], x:span.getBoundingClientRect().left });
      }
    }
    const shown = chars.sort((a,b) => a.x-b.x).map(c => c.ch).join("");
    window.probabilityProgress.push({ n, shown });
    if (n >= 200) observer.disconnect();
  });
  observer.observe(host, { childList:true, subtree:true, attributes:true, attributeFilter:["data-prob-progress"] });
}

export async function verifyProbabilityProgress(browser, server) {
  for (const [lang, phone] of [["en",false],["ar",false],["en",true],["ar",true]]) {
    const page = await browser.newPage({
      viewport:phone ? { width:414, height:896 } : { width:1550, height:1100 },
      hasTouch:phone, isMobile:phone && browser.browserType().name() !== "firefox",
      reducedMotion:"no-preference",
    });
    page.setDefaultTimeout(12000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const lcd = page.locator("#sciLcdViewport");
    const press = async key => {
      const button = page.locator('[data-key-id="' + key + '"]');
      if (phone) await button.tap(); else await button.click();
    };
    try {
      const query = new URLSearchParams({ view:"scientific",lang,digits:lang === "ar" ? "arabic-indic" : "latin" });
      await page.goto(server.url + "/?" + query);
      await page.waitForSelector("html[data-engine-ready=true]");
      await press("home");
      await press("square");
      await lcd.evaluate(observeProgress);
      for (const total of [100,200]) {
        await press("exe");
        await lcd.locator('[data-prob-progress="' + total + '"]').waitFor();
      }
      const frames = await page.evaluate(() => window.probabilityProgress);
      assert.deepEqual(frames.map(f => f.n),[20,40,60,80,100,120,140,160,180,200]);
      for (const {n, shown} of frames) {
        const canonical = shown.replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 1632));
        assert.equal(canonical, n + "/" + (n > 100 ? 200 : 100), lang + " " + shown);
        assert.equal(/[٠-٩]/.test(shown),lang === "ar");
      }
      assert.deepEqual(errors,[]);
      console.log("Probability progress",lang,phone ? "414 touch" : "desktop",frames.map(f => f.shown).join(" "));
    } finally {
      await page.close();
    }
  }
}
