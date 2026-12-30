import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

// Confirm a single UTF-8 signature (EF BB BF) and the text of each CSV download.
// Statistics and Worksheet can also reopen the file with or without its signature.
const signature = Buffer.from([0xef, 0xbb, 0xbf]);

export async function verifyCsvDownloads(browser, server) {
  const page = await browser.newPage({ viewport: { width: 1366, height: 860 } });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  const open = async query => {
    await page.goto(server.url + "/?lang=en&" + query);
    await page.locator("html[data-engine-ready=true]").waitFor({ state: "attached" });
  };
  const save = async press => {
    const download = page.waitForEvent("download");
    await press();
    return readFile(await (await download).path());
  };
  const text = (bytes, name) => {
    assert.deepEqual(bytes.subarray(0, 3), signature, name + " starts with the UTF-8 signature");
    assert.equal(bytes.indexOf(signature, 3), -1, name + " holds it once");
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(3));
  };
  const app = async id => {
    await page.locator('[data-key-id="home"]').click();
    await page.locator('#sciHomeGrid [data-app="' + id + '"]').click();
  };
  try {
    // History: a real percentage with a note in five scripts.
    const headline = "Δ 计算 試験 مثال расчёт";
    const body = "مثال: 500 ÷ 7000 × 100\n計算, \"引用\"";
    await open("view=percent");
    await page.click('[data-pct-mode="percent"]');
    await page.fill("#isWhatX", "500");
    await page.fill("#isWhatY", "7000");
    await page.waitForFunction(() => document.querySelector("#percentResult").textContent.includes("7.14"));
    await page.click("#calcPercentBtn");
    const note = page.locator("#historyList [data-note-entry]").first();
    await note.waitFor({ state: "attached" });
    await note.evaluate(button => button.click());
    await page.locator("#noteModal").waitFor();
    await page.fill("#noteHeadlineInput", headline);
    await page.fill("#noteBodyInput", body);
    await page.click("#saveNoteBtn");
    await page.locator("#noteModal").waitFor({ state: "hidden" });
    const history = text(await save(() => page.locator("#exportCsvBtn").evaluate(button => button.click())), "History");
    assert.ok(history.startsWith("id,timestampIso,tool,"), history.slice(0, 60));
    assert.ok(history.includes(",500 ÷ 7000 × 100,7.142857142857142857142857142857143%,"), history);
    assert.ok(history.includes("," + headline + ',"' + body.replaceAll('"', '""') + '"'), history);
    // The JSON backup stays plain JSON.
    const backup = await save(() => page.locator("#exportJsonBtn").evaluate(button => button.click()));
    assert.equal(backup[0], "{".charCodeAt(0));
    assert.equal(backup.indexOf(signature), -1);
    assert.ok(JSON.stringify(JSON.parse(backup.toString("utf8"))).includes(headline));

    // Statistics: a list with an Arabic name.
    await open("view=scientific");
    await app("stat");
    const pane = page.locator("#sciWbSolverPane .stat-companion");
    const field = name => pane.locator('[data-stat-field="' + name + '"]');
    const reveal = node => node.evaluate(item => { const box = item.closest("details"); if (box) box.open = true; });
    const upload = async (input, bytes) => {
      await reveal(input);
      await input.setInputFiles({ name: "data.csv", mimeType: "text/csv", buffer: bytes });
    };
    const lists = Buffer.from("طول,重さ\r\n-1.5,2\r\n3,0.1234567890123456789012345678901234\r\n");
    const named = async name => page.waitForFunction(expected =>
      document.querySelector('.stat-companion [data-stat-field="subname"]')?.value === expected, name);
    const exportLists = async () => {
      const button = pane.locator('[data-stat-action="export"]');
      await reveal(button);
      return save(() => button.click());
    };
    await upload(field("csv"), lists);
    await named("طول");
    const first = await exportLists();
    const listText = text(first, "Statistics");
    assert.ok(listText.startsWith("List 1: طول,List 2: 重さ,"), listText.slice(0, 80));
    assert.ok(listText.includes("0.1234567890123456789012345678901234"));
    for (const bytes of [first, first.subarray(3)]) {
      await upload(field("csv"), Buffer.from("X\r\n1\r\n"));
      await named("X");
      await upload(field("csv"), bytes);
      await named("طول");
      assert.deepEqual(await exportLists(), first, "Statistics round trip");
    }

    // Worksheet: one formula, and one draft that the sheet refuses but keeps with its ÷.
    await app("sheet");
    const lcd = page.locator("#sciLcdViewport");
    const formula = async () => {
      for (let i = 0; i < 9 && await page.locator("#card-scientific").getAttribute("data-lcd-tab") !== "formula"; i++) {
        await page.locator('[data-key-id="prev"]').click();
      }
    };
    const file = lcd.locator('.lcd-content input[type="file"]');
    const exportSheet = async () => {
      await formula();
      await lcd.locator("[data-field=csvMode]").selectOption("formula");
      return save(() => lcd.getByRole("button", { name: "Export CSV" }).click());
    };
    const load = async (bytes, answer) => {
      await formula();
      await file.setInputFiles({ name: "sheet.csv", mimeType: "text/csv", buffer: bytes });
      // A new CSV may replace cells. Confirm only the specific import we just initiated.
      const answerInB1 = expected =>
        document.querySelector('#sciLcdViewport [data-address="B1"]')?.textContent.trim() === expected;
      await page.waitForFunction(expected =>
        document.querySelector("#sciLcdViewport .sheet-aim") ||
        document.querySelector('#sciLcdViewport [data-address="B1"]')?.textContent.trim() === expected, answer);
      const prompt = lcd.locator(".sheet-aim");
      if (await prompt.count()) {
        assert.match(await prompt.innerText(), /sheet\.csv/);
        await page.locator('[data-key-id="exe"]').click();
      }
      await page.waitForFunction(answerInB1, answer);
    };
    await load(Buffer.from("PCT-Worksheet,1,rad,formula\r\n-2,'=6/2*(1+2),'=6÷2\r\n"), "9");
    const sheet = await exportSheet();
    assert.equal(text(sheet, "Worksheet"), "PCT-Worksheet,1,rad,formula\r\n-2,'=6/2*(1+2),'=6÷2");
    for (const bytes of [sheet, sheet.subarray(3)]) {
      await load(Buffer.from("1,5"), "5");
      await load(bytes, "9");
      assert.deepEqual(await exportSheet(), sheet, "Worksheet round trip");
    }
    // These answers look identical for the first 512 characters. A preview must
    // never drop one row or turn the tiny probability at its end into a large one.
    await app("distribution");
    const key = name => page.locator('[data-key-id="' + name + '"]').click();
    await page.locator("#sci-distribution-query").selectOption("survival");
    const rows = page.locator("#historyList [data-entry-id]");
    const row = rows.first();
    const baseline = await rows.count();
    for (const [i, x] of [40, 42].entries()) {
      if (i) await key("prev");
      await page.fill("#sci-distribution-x", [...Array(26).fill(38), x].join(";"));
      await key("exe");
      await page.locator(".distribution-answer").waitFor();
      await rows.nth(baseline + i).waitFor({ state: "attached" });
    }
    const savedRows = await save(() => page.locator("#exportJsonBtn").evaluate(button => button.click()));
    const distributions = JSON.parse(savedRows.toString("utf8")).parts.history.entries
      .filter(entry => entry.inputs?.workbench === "distribution").sort((a, b) => b.timestampMs - a.timestampMs);
    assert.equal(distributions.length, 2);
    const preview = distributions[0].result;
    assert.equal(preview.length, 512);
    assert.equal(distributions[1].result, preview);
    const answers = distributions.map(entry => entry.ref.traceLines[1]);
    assert.match(answers[0], /10\^-386\]$/);
    assert.match(answers[1], /10\^-350\]$/);
    const csv = text(await save(() => page.locator("#exportCsvBtn").evaluate(button => button.click())), "Distribution");
    for (const value of answers) assert.ok(csv.includes("," + value + ","), value.slice(-40));
    assert.equal((await row.locator(".history-result").textContent()).replace(/^≈ /, ""), preview + "…");

    await page.evaluate(() => Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
      writeText: async value => { window.copied = value; },
    } }));
    await row.locator(".copy-btn").evaluate(button => button.click());
    await page.waitForFunction(() => window.copied);
    assert.equal((await page.evaluate(() => window.copied)).split("\n")[0], answers[0]);

    await app("calculate");
    await key("next");
    const latest = lcd.locator('[data-history-index="0"]');
    assert.ok((await latest.textContent()).includes(preview + "…"));
    await page.click("#companionPinBtn");
    await page.click("#sciWbTab-history");
    assert.equal(await page.locator(".companion-history strong").first().textContent(), preview + "…");
    await latest.click();
    assert.equal(await lcd.locator(".sci-saved-answer p").first().textContent(), answers[0]);
    assert.deepEqual(errors, []);
    console.log("CSV downloads OK. Long probability lists stay complete. History, Statistics and Worksheet keep multilingual text and one UTF-8 signature. Both importers accept either form.");
  } finally { await page.close(); }
}
