import assert from "node:assert/strict";
import { startStaticServer } from "./serve-web.mjs";

// Give the profile and language changes their own origin within browser-boot.
export async function verifyPhoneWorkspaces(browser) {
  await verifyCalculatorDrawer(browser);
  await verifyUnitPicker(browser);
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
        const modes = [...pctModeStrip.querySelectorAll('[role="tab"]')];
        if (mainToolTabs.offsetWidth || modes.length !== 8 || modes.some(b => b.offsetHeight < 44)) errors.push("mode buttons");
        for (const el of [phoneWorkspace, ...modes, changeOrig, changeNew, swapChangeBtn,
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
    await read('pctModeStrip.querySelector("[aria-selected=true]").focus()');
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

async function verifyUnitPicker(browser) {
  const server = await startStaticServer();
  const page = await browser.newPage();
  const read = code => page.evaluate(code);
  const resize = async width => {
    await page.setViewport({ width, height:780, mobile:true });
    await read("document.fonts.ready.then(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true)))))");
  };
  try {
    await resize(360);
    await page.goto(server.url + "/?view=units&lang=de&theme=retro");
    await page.send("Page.bringToFront");
    await page.waitFor('document.documentElement.dataset.engineReady==="true" && document.hasFocus() && !!unitsResult.querySelector(".units-result-num")',45000);
    const number = 'unitsResult.querySelector(".units-result-num")';
    const selected = 'unitsCatPills.querySelector("[aria-pressed=true]")';
    const fit = async () => {
      const problems = await read('[' + number + ',unitsResult.querySelector(".units-result-unit"),phoneUnitCategory,unitsFromSelect,unitsValueInput,unitsToSelect].filter(el=>{const r=el.getBoundingClientRect();return !r.width || r.left < -1 || r.top < -1 || r.right > innerWidth+1 || r.bottom > innerHeight+1 || !el.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2))}).map(el=>el.id||el.className)');
      assert.deepEqual(problems, [], "Units first screen");
    };
    await fit();
    assert.deepEqual(await read("[phoneUnitCategory.options.length,phoneUnitCategory.value,unitsCatPills.offsetWidth]"),[12,"length",0]);
    await read("phoneUnitCategory.focus()");
    for (const [key,n,wanted] of [["ArrowDown",40,"mass"],["ArrowDown",40,"temperature"],["Home",36,"length"]]) {
      for (const type of ["keyDown","keyUp"])
        await page.send("Input.dispatchKeyEvent",{type,key,code:key,windowsVirtualKeyCode:n});
      assert.deepEqual(await read("[phoneUnitCategory.value,"+selected+".dataset.unitCat,document.activeElement.id]"),[wanted,wanted,"phoneUnitCategory"]);
    }
    await read('unitsFromSelect.value="km"; unitsToSelect.value="m"; unitsValueInput.value="1,2345"; unitsValueInput.dispatchEvent(new Event("input",{bubbles:true}))');
    await page.waitFor(number+'?.title === "1234.5 m"');
    assert.equal(await read(number+'.textContent'),"1.234,5");
    assert.equal(await read('unitsAllGrid.querySelector("[data-unit-id=m] .units-tile-val").textContent'),"1.234,5");
    await fit();
    await resize(1024);
    await page.waitFor("document.activeElement === "+selected);
    await resize(390);
    await page.waitFor("document.activeElement === phoneUnitCategory");
    await read("unitsValueInput.focus(); unitsValueInput.setSelectionRange(1,4)");
    await resize(1024);
    await resize(360);
    assert.deepEqual(await read("[document.activeElement.id,unitsValueInput.value,unitsValueInput.selectionStart,unitsValueInput.selectionEnd,unitsToSelect.value]"),["unitsValueInput","1,2345",1,4,"m"]);

    // A decimal and a grouping separator trade places between these locales.
    const language = async locale => {
      await read('settingsBtn.click(); settingsLangSelect.value=' + JSON.stringify(locale) +
        '; settingsLangSelect.dispatchEvent(new Event("change",{bubbles:true}))');
      await page.waitFor('document.documentElement.lang===' + JSON.stringify(locale));
      await read("closeSettingsXBtn.click()");
    };
    const input = value => read('unitsValueInput.value=' + JSON.stringify(value) +
      '; unitsValueInput.dispatchEvent(new Event("input",{bubbles:true}))');
    await language("en");
    assert.equal(await read("unitsValueInput.value"), "1.2345");
    await input("1.234");
    await page.waitFor(number + '?.title==="1234 m"');
    await language("de");
    assert.equal(await read("unitsValueInput.value"), "1,234");
    await read('unitsToSelect.value="cm"; unitsToSelect.dispatchEvent(new Event("change",{bubbles:true}))');
    await page.waitFor(number + '?.title.endsWith(" cm")');
    assert.equal(await read(number + ".title"), "123400 cm");
    assert.equal(await read(number + ".textContent"), "123.400");
    assert.ok(await read('unitsExactDefText.textContent.includes("123.400 cm")'));
    await input("1,");
    await language("en");
    assert.equal(await read("unitsValueInput.value"), "1.");
    await input("1,2");
    await page.waitFor('unitsValueInput.getAttribute("aria-invalid")==="true"');
    await language("de");
    await read('unitsToSelect.value="m"; unitsToSelect.dispatchEvent(new Event("change",{bubbles:true}))');
    await read('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))))');
    assert.deepEqual(await read('[unitsValueInput.value,unitsValueInput.getAttribute("aria-invalid"),copyUnitsBtn.disabled]'),
      ["1,2", "true", true], "Invalid draft must remain invalid until edited");
    await read("unitsSignBtn.click()");
    await page.waitFor(number + '?.title==="-1200 m"');
    assert.equal(await read("unitsValueInput.value"), "-1,2");
    await input("1,25");
    await page.waitFor(number + '?.title==="1250 m"');
    assert.deepEqual(page.getErrors(), []);
    console.log("Phone Units OK. Category navigation, first-screen fit, locale formatting, selection and resize focus.");
  } finally {
    await page.close();
    await server.close();
  }
}

// Use actual keydown, character and keyup events. Calling .click() alone
// misses Enter being intercepted by the calculator behind the drawer.
async function verifyCalculatorDrawer(browser) {
  const server = await startStaticServer();
  let page;
  try {
    page = await browser.newPage();
    const read = expression => page.evaluate(expression);
    const settle = () => read("document.fonts.ready.then(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(true)))))");
    const key = async (key, windowsVirtualKeyCode, modifiers = 0, code = key) => {
      for (const type of ["keyDown", "keyUp"]) {
        await page.send("Input.dispatchKeyEvent", {
          type, key, code, windowsVirtualKeyCode, modifiers,
          text: type === "keyDown" && key === "Enter" ? "\r" : "",
        });
      }
      await settle();
    };
    const open = async () => {
      await read("stdMemDrawerBtn.focus()");
      await key("Enter", 13);
      await page.waitFor('stdMemDrawerBtn.getAttribute("aria-expanded") === "true"');
      assert.equal(await read(`(() => {
        const r = dockCloseBtn.getBoundingClientRect();
        return document.activeElement === dockTabMemoryBtn &&
          rightHistoryDock.getAttribute("aria-modal") === "true" &&
          dockCloseBtn.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
      })()`), true, "Open Memory receives focus above its backdrop");
    };
    await page.setViewport({ width: 390, height: 844, mobile: true });
    await page.goto(server.url + "/?view=standard&lang=ar&scale=150");
    await page.send("Page.bringToFront");
    await page.waitFor('document.documentElement.dataset.engineReady === "true" && document.hasFocus()');
    await read(`document.querySelector('[data-std-key="8"]').click(); stdMemMs.focus()`);
    await page.waitFor('stdDisplay.textContent === "8"');
    await key("Enter", 13);
    const value = 'dockMemoryList.querySelector(".mem-slot-val")?.textContent';
    await page.waitFor(value + ' === "8"');
    await open();
    assert.equal(await read(`(() => {
      const range = document.createRange();
      const x = (e, i) => {
        range.setStart(e.firstChild, i);
        range.setEnd(e.firstChild, i + 1);
        return range.getBoundingClientRect().x;
      };
      const cells = dockMemoryList.querySelectorAll(".mem-slot-btn");
      return document.documentElement.dir === "rtl" && [stdMemMPlus, stdMemMMinus, cells[1], cells[2]]
        .every(e => x(e, 1) > x(e, 0) && (e.getAttribute("aria-label") || e.title));
    })()`), true, "M+ and M− read left to right on an Arabic page");
    await key("Tab", 9, 8);
    assert.equal(await read('document.activeElement === dockMemoryList.querySelectorAll(".mem-slot-btn")[3]'), true);
    await key("Tab", 9);
    assert.equal(await read("document.activeElement.id"), "dockTabMemoryBtn");
    await key("7", 55, 0, "Digit7");
    await key("Escape", 27);
    assert.deepEqual(await read('[document.activeElement.id, stdMemDrawerBtn.getAttribute("aria-expanded"), stdDisplay.textContent]'),
      ["stdMemDrawerBtn", "false", "8"], "No keystrokes reach the calculator behind the drawer");
    await open();
    const actions = 'dockMemoryList.querySelectorAll(".mem-slot-btn")';
    await read(actions + "[1].focus()");
    await key("Enter", 13);
    await page.waitFor(value + ' === "16"');
    assert.equal(await read("document.activeElement === " + actions + "[1]"), true, "Same action stays focused");
    await read(`{ const add = ${actions}[1]; add.click(); add.click(); add.click(); }`);
    await page.waitFor(value + ' === "40"');
    await read(actions + "[0].focus()");
    await key("Enter", 13);
    await page.waitFor('stdDisplay.textContent === "40"');
    await read(actions + "[3].focus()");
    await key("Enter", 13);
    await page.waitFor("stdMemMr.disabled && stdMemMc.disabled && document.activeElement === dockTabMemoryBtn");
    await key("Escape", 27);
    await key("+", 187, 8, "Equal");
    await key("2", 50, 0, "Digit2");
    await key("Enter", 13);
    await page.waitFor('stdDisplay.textContent === "42"');
    await read('tabProgrammerBtn.click();progRowHex.click()');
    await page.waitFor(`!document.querySelector('[data-prog-key="f"]').disabled`);
    await read(`for (let i = 0; i < 16; i++) document.querySelector('[data-prog-key="f"]').click()`);
    await page.waitFor('progValDec.textContent === "-1"');
    await settle();
    assert.equal(await read(`document.documentElement.scrollWidth <= 391 &&
      [progWidthByte, progValDecUnsigned, progValBin, ...document.querySelectorAll(".prog-ops-grid button")]
        .every(el => el.clientWidth && el.scrollWidth <= el.clientWidth + 1)`), true, "Full-width QWORD fits large text");
    assert.equal(await read('progValDecUnsigned.textContent.replace(/[^0-9]/g, "")'), "18446744073709551615");
    await read("historyDockToggleBtn.focus(); historyDockToggleBtn.click(); dockTabContextBtn.click()");
    await page.waitFor('rightHistoryDock.classList.contains("is-drawer")');
    await read("progPresetInvertBtn.focus()");
    await key("Enter", 13);
    await page.waitFor('progValDec.textContent === "0"');
    await key("Escape", 27);
    assert.equal(await read("document.activeElement.id"), "historyDockToggleBtn");
    assert.deepEqual(page.getErrors(), []);
    console.log("Phone Memory and Programmer OK. RTL, keyboard focus, rapid memory actions and 64-bit reflow.");
  } finally {
    await page?.close();
    await server.close();
  }
}
