import assert from "node:assert/strict";
import { languageMenu } from "../Documentation/manual-source/examples.mjs";

// Hold DEL to repeat. The page records the time of every edit itself, so the
// intervals do not include the time that the test driver needs.
export async function verifyHoldDelete(browser, server) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  const source = "123456789012345678901234567890";
  let mini = "main view (no Mini in a browser)";
  const pause = ms => page.waitForTimeout(ms);
  const value = () => page.inputValue("#sciExprInput");
  const open = async (query = "lang=en") => {
    await page.goto(server.url + "/?view=scientific&" + query);
    await page.locator("html[data-engine-ready=true]").waitFor({ state: "attached" });
    await page.evaluate(() => {
      window.edits = [];
      document.addEventListener("input", event => {
        if (event.target.closest?.("#sciLcdViewport")) window.edits.push(performance.now());
      }, true);
    });
  };
  const type = (text, start = text.length, end = start) => page.evaluate(([text, start, end]) => {
    const field = document.getElementById("sciExprInput");
    field.focus();
    field.value = text;
    field.dispatchEvent(new Event("input", { bubbles: true }));
    field.setSelectionRange(start, end);
    window.edits.length = 0;
  }, [text, start, end]);
  const centre = id => page.locator('[data-key-id="' + id + '"]').evaluate(node => {
    node.scrollIntoView({ block: "nearest" });
    const box = node.getBoundingClientRect();
    return [box.x + box.width / 2, box.y + box.height / 2];
  });
  const down = async (id = "delete") => {
    await page.mouse.move(...await centre(id));
    await page.evaluate(() => {
      window.addEventListener("pointerdown", () => { window.pressed = performance.now(); },
        { capture: true, once: true });
    });
    await page.mouse.down();
  };
  const up = () => page.mouse.up();
  const hold = async (ms, id) => {
    await down(id);
    await pause(ms);
    await up();
    await pause(250);
  };
  const press = id => page.evaluate(id => document.querySelector('[data-key-id="' + id + '"]').click(), id);
  // Emulated fingers. A real phone still needs a check by hand.
  const finger = (type, id, pointerId = 7, primary = true, away = false) => page.evaluate(([type, id, pointerId, primary, away]) => {
    const node = document.querySelector('[data-key-id="' + id + '"]');
    const box = node.getBoundingClientRect();
    node.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, composed: true,
      pointerId, isPrimary: primary, pointerType: "touch", button: type === "pointermove" ? -1 : 0,
      clientX: box.x + box.width / 2 + (away ? 200 : 0), clientY: box.y + box.height / 2 }));
  }, [type, id, pointerId, primary, away]);
  // Change the target in one event loop turn so the repeat timer cannot protect a tap.
  const changedTap = async () => {
    const failures = await page.evaluate(() => {
      const field = document.getElementById("sciExprInput");
      const button = document.querySelector('[data-key-id="delete"]');
      const enter = text => {
        field.value = text;
        field.dispatchEvent(new Event("input", { bubbles: true }));
        field.setSelectionRange(text.length, text.length);
      };
      const send = type => {
        const box = button.getBoundingClientRect();
        button.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, isPrimary: true,
          pointerId: 7, pointerType: "touch", button: 0, clientX: box.x + box.width / 2, clientY: box.y + box.height / 2 }));
      };
      return ["selection", "caret", "focus", "text", "empty", "start"].filter(change => {
        field.focus();
        enter(change === "empty" ? "" : "12345");
        if (change === "start") field.setSelectionRange(0, 0);
        send("pointerdown");
        if (change === "selection") field.select();
        if (change === "caret" || change === "start") field.setSelectionRange(2, 2);
        if (change === "focus") document.querySelector('[data-key-id="7"]').focus();
        if (change === "text" || change === "empty") enter("98765");
        const expected = field.value;
        send("pointerup");
        return field.value !== expected;
      });
    });
    assert.deepEqual(failures, [], "A pending tap must leave the new target intact");
  };
  const settled = async () => {
    const now = await value();
    await pause(350);
    assert.equal(await value(), now, "nothing after the hold has ended");
    return now;
  };
  try {
    await open();

    await changedTap();
    // A tap and a short hold edit once, on release.
    await type(source);
    await hold(40);
    assert.equal(await value(), source.slice(0, -1));
    await type(source);
    await down();
    await pause(250);
    assert.equal(await value(), source, "no edit before the hold delay");
    await up();
    await pause(400);
    assert.equal(await value(), source.slice(0, -1));

    // A long hold: first edit after 450 ms, then one every 100 ms, none on release.
    await type(source);
    // A busy runner may send mouse-up late. Bound the original 1650 ms
    // window separately, then check every edit until the real release.
    const holdMs = 1650;
    await page.evaluate(() => {
      window.addEventListener("pointerup", () => {
        window.released = { time: performance.now(), count: window.edits.length };
      }, { capture: true, once: true });
    });
    await down();
    await pause(holdMs);
    await up();
    const left = await settled();
    const { edits, pressed, released } = await page.evaluate(() => ({
      edits: window.edits, pressed: window.pressed, released: window.released,
    }));
    const first = edits[0] - pressed;
    const gaps = edits.slice(1).map((time, i) => time - edits[i]);
    const count = edits.filter(time => time - pressed <= holdMs).length;
    const report = JSON.stringify({ pressed, released, edits, count });
    assert.equal(left, source.slice(0, -edits.length), "one character for each edit");
    assert.ok(first >= 445 && first < 700, report);
    assert.ok(count >= 6 && count <= 13, report);
    assert.ok(Math.min(...gaps) >= 95, report);
    assert.equal(edits.length, released.count, "no edits on or after pointer-up " + report);
    assert.ok(edits.at(-1) <= released.time, report);
    console.log("Hold DEL window", report);

    // It ends where the text ends, without touching anything else.
    await type("12");
    await hold(1200);
    assert.equal(await value(), "");
    await type("123456", 3);
    await hold(1300);
    assert.equal(await value(), "456");
    await type("123456", 1, 4);
    await hold(1300);
    assert.equal(await value(), "56", "the selection goes first");
    // A fraction comes apart box by box, as with single taps.
    await type("7+((12)/(34))");
    const taps = [];
    for (let i = 0; i < 12 && await value(); i++) {
      await press("delete");
      taps.push(await value());
    }
    await type("7+((12)/(34))");
    await page.evaluate(() => {
      window.steps = [];
      document.getElementById("sciExprInput").addEventListener("input", event => window.steps.push(event.target.value));
    });
    await hold(450 + 100 * 16);
    const steps = await page.evaluate(() => window.steps);
    assert.deepEqual(steps, taps.filter((text, i) => text !== (i ? taps[i - 1] : "7+((12)/(34))")));
    // Each step can be undone on its own.
    await type("12345");
    await hold(800);
    const shorter = await value();
    assert.ok(shorter.length < 5);
    await page.locator("#sciExprInput").press("Control+z");
    assert.equal(await value(), "12345".slice(0, shorter.length + 1));

    // SHIFT then DEL is INS, however long it is held. ALPHA types nothing twice either.
    await type("12345");
    await press("shift");
    await hold(1100);
    assert.equal(await value(), "12345");
    await type("12345");
    await press("alpha");
    await hold(1100);
    assert.ok((await value()).length >= 4);

    // Sliding off, a second finger, a cancelled touch and a lost window all stop it at once.
    for (const stop of [
      () => page.mouse.move(5, 5),
      () => page.evaluate(() => window.dispatchEvent(new Event("blur"))),
      () => press("settings"),
      async () => { await press("shift"); await press("ac"); },
      () => page.evaluate(() => document.getElementById("shortcutsBtn").click()),
      () => page.evaluate(() => document.getElementById("tabUnitsBtn").click()),
      () => press("shift"),
      () => press("7"),
    ]) {
      await open();
      await type(source);
      await down();
      await pause(700);
      await stop();
      const kept = await value();
      assert.ok(kept.length < source.length, stop + " started");
      await pause(500);
      assert.equal(await value(), kept, stop + " stops the hold");
      await up();
      await pause(250);
      assert.equal(await value(), kept, stop + " adds nothing on release");
    }
    await open();
    for (const [type_, id, pointer, primary, away] of [
      ["pointerdown", "7", 8, false, false], ["pointercancel", "delete", 7, true, false],
      ["lostpointercapture", "delete", 7, true, false], ["pointermove", "delete", 7, true, true],
    ]) {
      await type(source);
      await finger("pointerdown", "delete");
      await pause(700);
      await finger(type_, id, pointer, primary, away);
      const kept = await value();
      assert.ok(kept.length < source.length, type_);
      await pause(400);
      await finger("pointerup", "delete");
      assert.equal(await settled(), kept, type_);
    }
    await type(source);
    await finger("pointerdown", "delete");
    await finger("pointerup", "delete");
    assert.equal(await settled(), source.slice(0, -1), "a tap with a finger edits once");

    // The text belongs to the hold. Something else that changes it ends the hold.
    await type(source);
    await down();
    await pause(700);
    await page.evaluate(() => {
      const field = document.getElementById("sciExprInput");
      field.value = "987654321";
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await pause(500);
    await up();
    assert.equal(await settled(), "987654321");

    // So does moving the caret, the selection or the focus from outside. Ctrl+A during a hold
    // must not turn the next repeat into "delete everything". A selection made before the press
    // still goes first, as with a single tap. The Mini window exists only in the desktop app.
    for (const view of ["", "mini=1&slot=50&"]) {
      await open(view + "lang=en");
      if (view && await page.evaluate(() => document.documentElement.dataset.surface) !== "mini") break;
      if (view) mini = "main view and Mini";
      const stops = {
        "select all": () => page.keyboard.press("Control+a"),
        "arrow left": () => page.keyboard.press("ArrowLeft"),
        "home key": () => page.keyboard.press("Home"),
        "other focus": () => page.evaluate(() => document.querySelector('[data-key-id="7"]').focus()),
        "second mouse button": () => page.evaluate(() => {
          const node = document.querySelector('[data-key-id="delete"]');
          const box = node.getBoundingClientRect();
          node.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 1, isPrimary: true,
            pointerType: "mouse", button: 0, buttons: 2, clientX: box.x + box.width / 2, clientY: box.y + box.height / 2 }));
        }),
      };
      for (const [name, stop] of Object.entries(stops)) {
        await type(source);
        await down();
        await page.waitForFunction(text => document.getElementById("sciExprInput").value.length < text.length, source);
        await stop();
        const kept = await value();
        assert.ok(kept.length > 0 && kept.length < source.length, view + name + " kept " + kept);
        await pause(500);
        assert.equal(await value(), kept, view + name + " stops the hold");
        await up();
        assert.equal(await settled(), kept, view + name + " adds nothing on release");
      }
      // Moved before the first repeat: the hold never starts, and a long press is no tap.
      await type(source);
      await down();
      await page.keyboard.press("Control+a");
      await pause(700);
      await up();
      assert.equal(await settled(), source, view + "select all before the first repeat");
      await type("123456789", 2, 5);
      await hold(620);
      assert.match(await value(), /^(?:|1|12)6789$/, view + "a selection made before the press goes first");
      await type(source, 0, source.length);
      await hold(700);
      assert.equal(await value(), "", view + "select all before the press");
    }

    // A search box is rebuilt around its text after every edit. The hold follows it.
    await open();
    await press("home");
    await page.locator("#sciHomeGrid [data-app=database]").click();
    const search = page.locator('#sciLcdViewport input[type="search"]');
    if (!await search.count()) await page.locator("#sciLcdViewport button").first().click();
    await search.first().fill("hydrogen atom");
    await hold(1300);
    const found = await search.first().inputValue();
    assert.ok(found.length < 11 && "hydrogen atom".startsWith(found), "search keeps repeating: " + found);

    // Two boxes on one form. A hold never crosses from one into the other.
    await press("home");
    await page.locator("#sciHomeGrid [data-app=equation]").click();
    const boxes = page.locator("#sciLcdViewport .lcd-content input[type=text]");
    assert.ok(await boxes.count() > 1);
    await boxes.nth(0).fill("111111111111");
    await boxes.nth(1).fill("222222222222");
    await down();
    await pause(700);
    await boxes.nth(0).focus();
    const kept = [await boxes.nth(0).inputValue(), await boxes.nth(1).inputValue()];
    assert.ok(kept[1].length < 12 && kept[0].length === 12);
    await pause(500);
    await up();
    await pause(250);
    assert.deepEqual([await boxes.nth(0).inputValue(), await boxes.nth(1).inputValue()], kept);

    // The arrows keep their own rhythm.
    await open();
    await type(source);
    await page.evaluate(() => {
      window.moves = [];
      const field = document.getElementById("sciExprInput");
      const set = field.setSelectionRange.bind(field);
      field.setSelectionRange = (...range) => { window.moves.push(performance.now()); return set(...range); };
    });
    await hold(1300, "left");
    const moves = await page.evaluate(() => window.moves);
    const rhythm = moves.slice(1).map((time, i) => time - moves[i]).filter(gap => gap > 20);
    assert.ok(moves[0] - await page.evaluate(() => window.pressed) >= 445 && Math.min(...rhythm) >= 125, String(rhythm));
    assert.equal(await value(), source);

    // Off is a lasting choice. It gives back the single tap.
    const choose = async () => {
      await press("settings");
      const row = page.locator("#sciLcdViewport button", { hasText: "Hold DEL to repeat" });
      await row.waitFor();
      await row.evaluate(node => node.click());
      const on = await row.getAttribute("aria-pressed");
      await press("settings");
      return on;
    };
    assert.equal(await choose(), "false");
    await changedTap();
    await type(source);
    await hold(1200);
    assert.equal(await value(), source.slice(0, -1), "off: one edit");
    await pause(900);
    await open();
    await type(source);
    await hold(1200);
    assert.equal(await value(), source.slice(0, -1), "off after reopening");
    assert.equal(await choose(), "true");

    // The same choice on the LCD and in the linked panel, in every language.
    for (const [lang] of languageMenu) {
      await open("lang=" + lang + "&scale=150");
      await press("settings");
      const rows = await page.evaluate(() => ["#sciLcdViewport", "#sciWbSettings"].map(host => {
        const row = [...document.querySelectorAll(host + " button")].find(node => node.textContent.includes("DEL"));
        row?.scrollIntoView({ block: "nearest" });
        return row && { pressed: row.getAttribute("aria-pressed"), cut: row.scrollWidth > row.clientWidth + 1 };
      }));
      for (const row of rows) {
        assert.ok(row, lang + " has the setting on both screens");
        assert.equal(row.pressed, "true", lang);
        assert.equal(row.cut, false, lang + " label fits");
      }
      await press("settings");
    }
    assert.deepEqual(errors, []);
    console.log("Hold DEL OK. First edit " + Math.round(first) + " ms, then every " +
      Math.round(gaps.reduce((a, b) => a + b, 0) / gaps.length) + " ms. Taps, ends of text, fractions, undo, INS, 17 ways to stop in the " + mini + ", search box, two fields, arrows, off, 12 languages.");
  } finally { await page.close(); }
}
