import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { statsDriver } from "./stats-workbench-qa.mjs";

const csvHash = (text) => createHash("sha256").update(text).digest("hex");

export async function runListUi(ui, cases) {
  const rows = cases.filter((c) => c.op === "stats.lists");
  if (!rows.length) return;
  const { field, action, edit, tab } = statsDriver(ui.page);
  await ui.open("stat");
  await tab("lists");
  async function reveal(control) {
    const details = control.locator("xpath=ancestor::details[1]");
    if ((await details.count()) && !(await details.evaluate((d) => d.open)))
      await details.locator("summary").click();
  }
  async function readCsv() {
    await reveal(action("export"));
    const download = ui.page.waitForEvent("download", { timeout: 5000 });
    await action("export").click();
    const file = await download;
    const text = await readFile(await file.path(), "utf8");
    // The saved file starts with one UTF-8 signature. The oracle hashes the text after it.
    if (!text.startsWith("\uFEFF")) throw Error("The CSV file has no UTF-8 signature");
    return text.slice(1);
  }
  for (const c of rows) {
    await ui.observe(c.id, c.equation + " · exported CSV SHA-256", csvHash(c.uiCsv), async () => {
      await edit("file", c.file);
      if (c.req.action === "import") {
        await edit("list", 1);
        await reveal(field("csv"));
        await field("csv").setInputFiles({
          name: "measurements.csv",
          mimeType: "text/csv",
          buffer: Buffer.from(c.req.csv),
        });
        await ui.page.waitForFunction(
          (wanted) => document.querySelector('.stat-companion [data-stat-field="subname"]')?.value === wanted,
          c.checks.lists[0].name,
          { timeout: 3000 },
        );
      } else if (c.req.action === "sort") {
        await edit("list", c.req.ids[0]);
        await edit("linked", c.req.ids.slice(1).join(", "));
        const button = action(c.req.descending ? "sortDown" : "sortUp");
        const clicked = await button.elementHandle();
        await button.click();
        await clicked.waitForElementState("hidden", { timeout: 3000 });
      }
      return csvHash(await readCsv());
    });
  }
  await ui.page.reload();
  await ui.page.waitForSelector('html[data-engine-ready="true"]');
  await ui.open("stat");
  await tab("lists");
  for (const c of rows.filter((c) => c.req.action === "export")) {
    await ui.observe(c.id + "-reopen", "Reopen list file " + c.file, csvHash(c.uiCsv), async () => {
      await edit("file", c.file);
      return csvHash(await readCsv());
    });
  }
}
