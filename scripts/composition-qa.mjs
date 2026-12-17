// Exercise Chromium composition in calculator and command fields. This
// covers pre-edit, commit and cancel, independently of the host keyboard.
import assert from "node:assert/strict";
import { parseLocalizedNumber, normalizeExpressionNumbers } from "../web/src/locale-number.js";

function checkNumericWidth() {
  const cases = [
    ["ja", "１２３４．５", 1234.5], ["zh-Hans", "＋１，２３４．５０", 1234.5],
    ["ko", "－１２．５Ｅ＋２", -1250], ["en", "－０．２５", -.25],
    ["de", "１．２３４，５", 1234.5], ["ar", "１２٫٥", 12.5],
    ["ja", "１，２，３", null], ["zh-Hans", "①２", null], ["ko", "１２²", null],
    ["ja", "１２。３", null], ["ja", "３％", null], ["zh-Hans", "１＋２", null],
  ];
  for (const [lang, raw, expected] of cases) {
    const result = parseLocalizedNumber(raw, lang);
    assert.equal(result.ok ? result.number : null, expected, lang + " " + raw);
  }
  for (const [raw, expected] of [
    ["（１２＋９）＊２", "(12+9)*2"], ["log（１０，２）", "log(10,2)"], ["½＋②", "½+②"], ["２＾３／４", "2^3/4"],
    ["ｓｉｎ（ｘ）", "sin(x)"], ["Ｙ＝２＊（ｘ＋１）", "Y=2*(x+1)"], ["Ａｎｓ＋２！", "Ans+2!"],
    ["ＭＯＤ＿Ｅｘｐ（２，３，５）", "MOD_Exp(2,3,5)"], ["２π＋３²", "2π+3²"],
    ["１Ｅ−３×ｘ", "1E-3×x"], ["١e−٣", "1e-3"], ["ｅ − ３", "e - 3"],
    ["２０％＜＝１", "20%<=1"], ["１２［ｃｍ］→［ｍ］", "12[cm]→[m]"], ["面積。⑩＋③", "面積。⑩+③"],
  ]) {
    const source = normalizeExpressionNumbers(raw);
    assert.equal(source, expected);
    assert.equal(raw.length, source.length, "Expression offsets must remain stable");
  }
}

async function historyExpressions() {
  const db = await new Promise((resolve, reject) => {
    const req = indexedDB.open("portable-calculator-tool-v1");
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction("history_entries", "readonly");
      const req = tx.objectStore("history_entries").getAll();
      tx.oncomplete = () => resolve(req.result.map(row => row.expression));
      tx.onabort = () => reject(tx.error);
    });
  } finally { db.close(); }
}

async function candidateKey(page, id, key, legacy = false) {
  const cancelled = await page.locator("#" + id).evaluate((node, [k, old]) => {
    const event = new KeyboardEvent("keydown", {
      key: k, code: k, isComposing: !old, keyCode: old ? 229 : 0, bubbles: true, cancelable: true,
    });
    node.dispatchEvent(event);
    return event.defaultPrevented;
  }, [key, legacy]);
  assert.equal(cancelled, false, id + " consumed the input method's " + key);
}

export async function verifyComposition(browser, server) {
  checkNumericWidth();
  for (const [lang, word] of [["ja", "履歴"], ["zh-Hans", "历史记录"], ["ko", "기록"]]) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 840 } });
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    const cdp = await page.context().newCDPSession(page);
    const compose = text => cdp.send("Input.imeSetComposition", {
      text, selectionStart: text.length, selectionEnd: text.length,
    });
    const commit = text => cdp.send("Input.insertText", { text });
    const ready = () => page.locator('html[data-engine-ready=true][lang="' + lang + '"]').waitFor();
    const historyMode = async mode => {
      const id = "historyMode" + mode + "Btn";
      await page.locator("#" + id).evaluate(b => b.click());
      await page.locator("#" + id + "[aria-pressed=true]").waitFor({ state: "attached" });
    };
    try {
      await page.goto(server.url + "/?view=percent&lang=" + lang);
      await ready();
      await historyMode("Manual");
      await page.fill("#changeOrig", "10");
      await page.fill("#changeNew", "12");
      await candidateKey(page, "changeNew", "Enter");
      await page.fill("#changeNew", "15");
      await candidateKey(page, "changeNew", "Enter", true);
      await page.fill("#changeNew", "１８");
      await page.waitForFunction(() => document.getElementById("changeResult").textContent.includes("80.00%"));
      assert.deepEqual(await page.evaluate(historyExpressions), [], "No manual saves during composition");
      await page.fill("#changeNew", "");
      await historyMode("Auto");
      await page.focus("#changeNew");
      await compose("24");
      assert.equal(await page.inputValue("#changeNew"), "24");
      // Keep the candidate open longer than the 800 ms autosave delay.
      await page.waitForTimeout(1050);
      assert.deepEqual(await page.evaluate(historyExpressions), [], "Pre-edit leaked into Auto history");
      await commit("２５");
      await page.waitForFunction(() => document.getElementById("changeResult").textContent.includes("150.00%"));
      await page.locator("#historyList [data-entry-id]").first().waitFor({ state: "attached", timeout: 5000 });
      assert.deepEqual(await page.evaluate(historyExpressions), ["10 → 25"]);
      await page.fill("#changeNew", "");
      await compose("92");
      await compose("");
      assert.equal(await page.inputValue("#changeNew"), "");

      await page.keyboard.press("Control+k");
      await page.locator("#paletteInput").waitFor();
      await compose(word);
      const selected = await page.getAttribute("#paletteInput", "aria-activedescendant");
      await candidateKey(page, "paletteInput", "ArrowDown");
      assert.equal(await page.getAttribute("#paletteInput", "aria-activedescendant"), selected);
      await candidateKey(page, "paletteInput", "Enter", true);
      await candidateKey(page, "paletteInput", "Escape");
      assert.ok(await page.locator("#paletteInput").isVisible());
      await commit(word);
      assert.equal(await page.inputValue("#paletteInput"), word);
      await page.keyboard.press("Escape");
      await page.locator("#paletteInput").waitFor({ state: "hidden" });
      await page.click("#settingsBtn");
      await candidateKey(page, "closeSettingsXBtn", "Escape");
      assert.ok(await page.locator("#settingsModal").isVisible());
      await page.keyboard.press("Escape");
      await page.locator("#settingsModal").waitFor({ state: "hidden" });

      // A cancelled candidate must not leave the calculator swallowing keys.
      // An input that arrives after compositionend must win over the fallback.
      const counts = await page.evaluate(async () => {
        const field = document.getElementById("historySearch");
        let published = 0;
        field.addEventListener("input", () => { published++; });
        const compose = type => field.dispatchEvent(new CompositionEvent(type, { bubbles: true }));
        const draft = value => {
          field.value = value;
          field.dispatchEvent(new InputEvent("input", { bubbles: true, isComposing: true }));
        };
        const native = () => field.dispatchEvent(new InputEvent("input", { bubbles: true }));
        const flush = () => new Promise(resolve => setTimeout(resolve, 20));
        const stages = [];
        compose("compositionstart");
        draft("9");
        draft("");
        compose("compositionend");
        await flush();
        stages.push(published);
        compose("compositionstart");
        draft("2");
        compose("compositionend");
        field.value = "25";
        native();
        await flush();
        stages.push(published);
        field.value = "";
        native();
        return [...stages, published];
      });
      assert.deepEqual(counts, [0, 1, 2]);

      await page.click("#tabScientificBtn");
      await page.locator("[data-key-id=home]").click();
      await page.locator("#sciHomeGrid [data-app=calculate]").click();
      // A pending timer, a keyup or pagehide can all save the worksheet
      // without a text input event. Only confirmed characters may survive.
      const saved = () => JSON.parse(localStorage.getItem("pcalc:instrument:main"))?.document.calculator.expression;
      await page.fill("#sciExprInput", "14+");
      await compose("３４");
      await page.evaluate(() => document.getElementById("sciExprInput").dispatchEvent(
        new KeyboardEvent("keyup", { key: "Process", isComposing: true, bubbles: true }),
      ));
      await page.waitForTimeout(300);
      assert.equal(await page.inputValue("#sciExprInput"), "14+３４");
      await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
      assert.equal(await page.evaluate(saved), "14+");
      await compose("");
      assert.equal(await page.inputValue("#sciExprInput"), "14+");
      await compose("２０");
      await compose("２７");
      await commit("２８");
      await page.waitForFunction(() =>
        JSON.parse(localStorage.getItem("pcalc:instrument:main"))?.document.calculator.expression === "14+２８");
      await page.press("#sciExprInput", "Control+z");
      assert.equal(await page.inputValue("#sciExprInput"), "14+");
      await compose("３０");
      await compose("");
      await page.press("#sciExprInput", "Control+y");
      assert.equal(await page.inputValue("#sciExprInput"), "14+２８");
      await page.fill("#sciExprInput", "");
      await compose("１８＋６");
      await candidateKey(page, "sciExprInput", "Enter");
      await commit("（１２＋９）＊２");
      await page.press("#sciExprInput", "Enter");
      await page.waitForFunction(() => document.getElementById("sciDisplay").textContent === "42");
      await page.fill("#sciExprInput", "");
      await compose("ｓｑｒｔ（９）");
      await candidateKey(page, "sciExprInput", "Enter");
      await commit("ｓｑｒｔ（８１）＋３！");
      assert.equal(await page.inputValue("#sciExprInput"), "ｓｑｒｔ（８１）＋３！");
      await page.press("#sciExprInput", "Enter");
      await page.waitForFunction(() => document.getElementById("sciDisplay").textContent === "15");
      await page.fill("#sciExprInput", "Ａｎｓ＋１");
      await page.press("#sciExprInput", "Enter");
      await page.waitForFunction(() => document.getElementById("sciDisplay").textContent === "16");
      for (const [formula, answer] of [["ＭＯＤ＿Ｅｘｐ（２，３，５）", "3"], ["MOD_Exp(2,100,97)", "16"]]) {
        await page.fill("#sciExprInput", formula);
        await page.press("#sciExprInput", "Enter");
        await page.waitForFunction(value => document.getElementById("sciDisplay").textContent === value, answer);
        assert.equal(await page.inputValue("#sciExprInput"), formula);
      }
      // Same-turn confirmation must reach the calculator before the next
      // action. Reproduce both physical Enter and an on-screen EXE tap.
      for (const [action, draft, answer] of [
        ["keyboard", "ｓｑｒｔ（８１）＋３！", "15"],
        ["deck", "（３５－７）／４", "7"],
      ]) {
        await page.fill("#sciExprInput", "");
        const order = await page.evaluate(([action, draft]) => {
          const node = document.getElementById("sciExprInput");
          const events = [];
          const input = () => events.push("input");
          node.addEventListener("input", input);
          node.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
          node.value = draft;
          node.dispatchEvent(new InputEvent("input", { bubbles: true, isComposing: true, data: draft }));
          node.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: draft }));
          if (action === "keyboard")
            node.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", bubbles: true, cancelable: true }));
          else document.querySelector('[data-key-id="exe"]').click();
          events.push("action");
          node.dispatchEvent(new InputEvent("input", { bubbles: true, data: draft, inputType: "insertCompositionText" }));
          node.removeEventListener("input", input);
          return events;
        }, [action, draft]);
        assert.deepEqual(order, ["input", "action"], lang + " " + action);
        await page.waitForFunction(value => document.getElementById("sciDisplay").textContent === value, answer);
        assert.equal(await page.inputValue("#sciExprInput"), draft);
      }
      assert.deepEqual((await page.evaluate(historyExpressions)).filter(t => t.includes("→")), ["10 → 25"]);
      assert.deepEqual(errors, []);
    } finally { await page.close(); }
  }
  console.log("Composition OK. Japanese, Chinese and Korean candidates, cancel, session, undo/redo, history, command search and full-width formulas.");
}
