import assert from "node:assert/strict";
import { startStaticServer } from "./serve-web.mjs";

// Give the profile and language changes their own origin within browser-boot.
export async function verifyPhoneWorkspaces(browser) {
  const server = await startStaticServer();
  let page;
  try {
    page = await browser.newPage();
    const read = (expression) => page.evaluate(expression);
    const settle = () => read("document.fonts.ready.then(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(true)))))");
    const resize = async (width) => {
      await page.setViewport({ width, height: width === 320 ? 680 : 844, mobile: true });
      await settle();
    };
    const key = async (key, code, windowsVirtualKeyCode, modifiers = 0) => {
      for (const type of ["keyDown", "keyUp"]) {
        await page.send("Input.dispatchKeyEvent", { type, key, code, windowsVirtualKeyCode, modifiers });
      }
      await settle();
    };
    const fit = async () => {
      await settle();
      const issues = await read(`(() => {
        const errors = [];
        if (document.documentElement.scrollWidth > innerWidth + 1) errors.push("page overflow");
        if (mainToolTabs.offsetWidth || pctModeStrip.offsetWidth) errors.push("duplicate tabs");
        for (const el of [phoneWorkspace, phonePctMode, changeOrig, changeNew, swapChangeBtn,
          changeResult, ...document.querySelectorAll("#card-change .sign-toggle-btn"), copyChangeBtn]) {
          const b = el.getBoundingClientRect();
          if (!b.width || !b.height || b.left < -1 || b.right > innerWidth + 1 ||
              b.top < -1 || b.bottom > innerHeight + 1 || el.scrollWidth > el.clientWidth + 2) errors.push(el.id || el.className);
        }
        return errors;
      })()`);
      assert.deepEqual(issues, [], "Percentage Change first screen");
    };

    await page.setViewport({ width: 390, height: 844, mobile: true });
    await page.goto(server.url + "/?view=percent&lang=en");
    await page.send("Page.bringToFront");
    await page.waitFor('document.documentElement.dataset.engineReady === "true" && document.hasFocus()', 45000);
    await read(`[[changeOrig,"150"],[changeNew,"180"]].forEach(([el,value]) => {
      el.value = value;
      el.dispatchEvent(new Event("input", { bubbles: true }));
    })`);
    await page.waitFor('changeResult.textContent.includes("20.00% increase")');
    await fit();
    await read("swapChangeBtn.click()");
    await page.waitFor('changeResult.textContent.includes("16.67% decrease")');
    assert.equal(await read("changeDeltaChip.textContent"), "▼ −30");
    await read("swapChangeBtn.click()");
    await page.waitFor('changeResult.textContent.includes("20.00% increase")');

    await read("changeOrig.focus(); changeOrig.setSelectionRange(1, 2)");
    for (const width of [768, 390]) {
      await resize(width);
      assert.deepEqual(await read("[document.activeElement.id, changeOrig.selectionStart, changeOrig.selectionEnd, changeOrig.value, changeNew.value]"),
        ["changeOrig", 1, 2, "150", "180"], "Resizing retained the edited field");
    }
    await read("phonePctMode.focus()");
    await resize(1024);
    await page.waitFor('document.activeElement === pctModeStrip.querySelector("[aria-selected=true]")');
    await read("tabPercentBtn.focus()");
    await resize(390);
    await page.waitFor("document.activeElement === phoneWorkspace");

    // Native select changes on each arrow. Scientific must not swallow the next step.
    await key("Home", "Home", 36);
    for (const tool of ["scientific", "programmer"]) {
      await key("ArrowDown", "ArrowDown", 40);
      assert.deepEqual(await read("[document.documentElement.dataset.activeTool, phoneWorkspace.value, document.activeElement.id]"),
        [tool, tool, "phoneWorkspace"]);
    }
    // Open Workspaces from the bottom row of the keypad, where the
    // previously hidden header can be an entire viewport above the user.
    await resize(320);
    await key("2", "Digit2", 50, 1);
    await read("window.scrollTo(0,document.documentElement.scrollHeight)");
    await settle();
    await read("sciPhoneWorkspaces.click()");
    await settle();
    assert.deepEqual(await read(`(() => {
      const r = phoneWorkspace.getBoundingClientRect();
      return [document.activeElement.id, sciPhoneWorkspaces.getAttribute("aria-controls"),
        r.top >= 0 && r.bottom <= innerHeight && document.elementFromPoint(r.x + r.width/2, r.y + r.height/2) === phoneWorkspace];
    })()`), ["phoneWorkspace", "appHeader", true], "Workspaces reveals a usable selector");
    await resize(390);
    await key("6", "Digit6", 54, 1);
    await read('settingsBtn.click(); document.querySelector("[data-focus-choice=casual]").click()');
    await page.waitFor("phoneWorkspace.options.length === 3");
    await read("closeSettingsXBtn.click()");
    const options = "[...phoneWorkspace.options].filter(o => !o.disabled).map(o => o.value)";
    const casual = ["standard", "date", "percent"];
    await key("3", "Digit3", 51, 1);
    assert.deepEqual(await read("[document.documentElement.dataset.activeTool, phoneWorkspace.value, phoneWorkspace.selectedOptions[0]?.disabled]"),
      ["programmer", "programmer", true], "Explicit shortcut can open a hidden tool");
    assert.deepEqual(await read(options), casual);
    await key("6", "Digit6", 54, 1);
    assert.deepEqual(await read("[...phoneWorkspace.options].map(o => o.value)"), casual);
    assert.deepEqual(await read("[phoneWorkspace.value, changeOrig.value, changeNew.value]"), ["percent", "150", "180"]);

    await resize(320);
    await fit();
    const change = (a, b, follow = "") => read(`(() => {
      changeOrig.value = ${JSON.stringify(a)};
      changeNew.value = ${JSON.stringify(b)};
      changeNew.dispatchEvent(new Event("input", {bubbles:true}));
      ${follow}
    })()`);
    await change("9007199254740992", "9007199254740993");
    await page.waitFor('changeResult.textContent.includes("<0.01% increase")');
    assert.deepEqual(await read("[changeRatioOrigLabel.textContent, changeRatioLabel.textContent, changeDeltaChip.textContent]"),
      ["9007199254740992", "9007199254740993", "▲ +1"]);
    await change("0.000001", "0", `document.querySelector('[data-pct-delta="10"]').click()`);
    await page.waitFor('changeNew.value === "0.0000011" && changeResult.textContent.includes("10.00% increase")');
    assert.equal(await read("changeDeltaChip.textContent"), "▲ +1e-7");

    // Submit and clear in the same turn. Use a later result from the shared
    // engine as a fence before inspecting the cleared comparison.
    await change("150", "160", "resetChangeBtn.click(); whatX.value='20'; whatY.value='135'; calcWhatBtn.click()");
    await page.waitFor('whatResult.textContent.includes("27")');
    assert.deepEqual(await read('[changeOrig.value,changeNew.value,changeResult.querySelector(".result-value").textContent,changeDeltaChip.textContent]'),
      ["", "", "—", ""], "Clear suppresses late calculations");
    await change("150", "180");
    await page.waitFor('changeResult.textContent.includes("20.00% increase")');
    await read('settingsBtn.click(); settingsLangSelect.value = "ar"; settingsLangSelect.dispatchEvent(new Event("change", {bubbles:true}))');
    await page.waitFor('document.documentElement.lang === "ar" && document.documentElement.dir === "rtl"');
    await read('closeSettingsXBtn.click(); document.querySelector("[data-sign-target=changeNew]").click()');
    await page.waitFor('changeNew.value === "-180" && changeDeltaChip.textContent.includes("−330")');
    assert.deepEqual(await read("[changeOrig, changeNew, changeDeltaChip].map(el => getComputedStyle(el).direction)"),
      ["ltr", "ltr", "ltr"], "Signs precede their digits inside the RTL layout");
    await fit();
    assert.deepEqual(page.getErrors(), []);
    console.log("Phone workspaces OK. Verified fit, exact change, presets, Clear, swap, resize focus, keyboard navigation, Workspaces reveal, Casual preset and RTL signs.");
  } finally {
    await page?.close();
    await server.close();
  }
}
