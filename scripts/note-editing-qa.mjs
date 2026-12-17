import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SHIPPING_LOCALES } from "./scientific-startup-qa.mjs";

// Only the disposable test page gets these probes. Keep the real worker,
// document migrations, history patches and IndexedDB transactions.
function noteWrites() {
  const probe = window.noteWrites = { put: 0, delete: 0, fail: null };
  for (const op of ["put", "delete"]) {
    const original = IDBObjectStore.prototype[op];
    IDBObjectStore.prototype[op] = function (...args) {
      if (this.name === "notes") {
        probe[op]++;
        if (probe.fail === op) throw new DOMException("Note write unavailable", "QuotaExceededError");
      }
      return original.apply(this, args);
    };
  }
}

export async function verifyNoteEditing(browser, server, languages = SHIPPING_LOCALES) {
  for (const [i, lang] of languages.entries()) {
    const phone = lang !== "en";
    const theme = ["terminal", "retro", "daylight"][i % 3];
    const page = await browser.newPage({
      viewport: phone ? { width: 390, height: 844 } : { width: 1366, height: 768 },
      hasTouch: phone, isMobile: phone, reducedMotion: "reduce",
    });
    const t = JSON.parse(readFileSync(new URL("../web/i18n/" + lang + ".json", import.meta.url), "utf8"));
    const failures = [];
    page.on("pageerror", error => failures.push(error.message));
    const id = name => page.locator("#" + name);
    const input = id("noteBodyInput");
    const title = id("noteHeadlineInput");
    const decision = id("noteDecision");
    const modal = id("noteModal");
    const trigger = page.locator("#historyList [data-note-entry]").first();
    const hit = async name => phone ? id(name).tap() : id(name).click();
    const open = async () => {
      await trigger.waitFor({ state: "attached" });
      if (phone) await trigger.evaluate(button => button.click());
      else await trigger.click();
      await modal.waitFor();
    };
    const hidden = () => modal.waitFor({ state: "hidden" });
    const focus = async name => assert.equal(await page.evaluate(() => document.activeElement.id), name);
    const fits = async () => {
      const overflow = await modal.evaluate(el =>
        Array.from(el.querySelectorAll(".modal-card, .modal-close-x, .mode-btn, .note-counter, button, label, #notePrompt"))
          .filter(n => n.clientWidth && n.scrollWidth > n.clientWidth + 2)
          .map(n => [n.id || n.className, n.scrollWidth, n.clientWidth]));
      assert.deepEqual(overflow, [], lang + " note fit");
    };
    const draft = "測定値 1 − 2 = −1\nرقم 3 · 입력";
    try {
      await page.addInitScript(noteWrites);
      await page.goto(server.url + "/?view=standard&theme=" + theme + "&lang=" + lang + "&scale=" + (phone ? 150 : 100));
      await page.waitForSelector("html[data-engine-ready=true]");
      await page.evaluate(() => {
        for (const k of ["1", "sub", "2", "equals"]) document.querySelector("[data-std-key=" + CSS.escape(k) + "]").click();
      });
      await open();
      await focus("noteHeadlineInput");
      await fits();
      assert.equal(await id("noteModalTitle").textContent(), t["note.modalTitle"]);
      assert.equal(await id("noteModalTargetTitle").locator("bdi").last().getAttribute("dir"), "ltr");
      await title.fill("🔬".repeat(120));
      assert.equal(Array.from(await title.inputValue()).length, 120);
      assert.equal(await id("saveNoteBtn").isEnabled(), true);
      await title.fill("a".repeat(121));
      assert.equal(await id("saveNoteBtn").isEnabled(), false);
      await title.fill("測定");
      await input.fill(draft);
      assert.ok((await id("noteBodyStats").textContent()).includes(t["note.characters"]));
      await hit("noteGuideBtn");
      await page.locator('#notePresetGroup [data-preset="long"]').click();
      assert.equal(await page.evaluate(() => document.activeElement.dataset.preset), "long");
      await fits();
      await hit("noteGuideBtn");
      await input.press("Control+k");
      await focus("noteKeepBtn");
      await fits();
      assert.equal(await id("paletteModal").isVisible(), false);
      assert.equal(await id("notePrompt").textContent(), t["note.discardPrompt"]);
      await page.keyboard.press("Escape");
      await focus("noteBodyInput");
      await input.press("Alt+s");
      assert.equal(await id("settingsModal").isVisible(), false);
      await input.press("Escape");
      await hit("noteKeepBtn");
      await focus("noteBodyInput");
      assert.equal(await input.inputValue(), draft);
      if (lang === "en") {
        await hit("cancelNoteBtn");
        await page.keyboard.press("Shift+Tab");
        await focus("noteProceedBtn");
        await page.keyboard.press("Tab");
        await focus("noteKeepBtn");
        await hit("noteKeepBtn");
        await page.evaluate(() => { window.noteWrites.fail = "put"; });
        await input.press("Control+s");
        await id("noteModalError").waitFor();
        assert.equal(await input.inputValue(), draft);
        assert.equal(await id("saveNoteBtn").isEnabled(), true);
        await page.evaluate(() => { window.noteWrites.fail = null; });
        // Race two clicks, an attempted close and a second save against
        // the asynchronous validator. Only the first write should start.
        const guarded = await page.evaluate(() => {
          const save = document.getElementById("saveNoteBtn");
          save.click();
          save.click();
          document.getElementById("cancelNoteBtn").click();
          return !document.getElementById("noteProgress").hidden &&
            document.getElementById("noteEditorFields").inert && document.getElementById("closeNoteXBtn").disabled;
        });
        assert.equal(guarded, true);
      } else await hit("saveNoteBtn");
      await hidden();
      assert.equal(await page.evaluate(() => window.noteWrites.put), lang === "en" ? 2 : 1);
      if (!phone) assert.equal(await trigger.evaluate(el => document.activeElement === el), true);
      await open();
      assert.equal(await title.inputValue(), "測定");
      assert.equal(await input.inputValue(), draft);
      await hit("deleteNoteBtn");
      assert.equal(await id("notePrompt").textContent(), t["note.deletePrompt"]);
      await hit("noteKeepBtn");
      await title.fill("");
      await input.fill("");
      await hit("saveNoteBtn");
      assert.equal(await id("notePrompt").textContent(), t["note.deletePrompt"]);
      assert.equal(await page.evaluate(() => window.noteWrites.delete), 0);
      if (lang === "en") {
        await page.evaluate(() => { window.noteWrites.fail = "delete"; });
        await hit("noteProceedBtn");
        await id("noteModalError").waitFor();
        assert.equal(await modal.isVisible(), true);
        await page.evaluate(() => { window.noteWrites.fail = null; });
        await hit("deleteNoteBtn");
      }
      await hit("noteProceedBtn");
      await hidden();
      assert.equal(await page.evaluate(() => window.noteWrites.delete), lang === "en" ? 2 : 1);
      if (lang === "en") {
        await open();
        assert.equal(await input.inputValue(), "");
        await input.fill("x".repeat(59) + "🔬 text without a title");
        await input.press("Control+s");
        await hidden();
        await open();
        assert.equal(await title.inputValue(), "x".repeat(59) + "🔬");
        await input.fill(draft);
        await input.press("Control+k");
        await hit("noteProceedBtn");
        await hidden();
        await id("paletteModal").waitFor();
        await page.keyboard.press("Escape");
        await open();
        assert.equal(await input.inputValue(), "x".repeat(59) + "🔬 text without a title");
        await hit("closeNoteXBtn");
        await hidden();
      }
      assert.deepEqual(failures, []);
    } finally {
      await page.close();
    }
  }
  console.log("Note editing OK. " + languages.length + " languages, large text, Unicode, keyboard, dirty close, unavailable storage, save races and deletion.");
}
