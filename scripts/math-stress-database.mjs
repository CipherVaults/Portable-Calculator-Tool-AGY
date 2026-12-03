// Exercise the same archived records as the independent Python oracle through
// the actual rendered catalog, including the units displayed to the user.
export async function databaseCases(
  { page, loc, open, tab, key, observe },
  cases,
) {
  const lcd = loc("#sciLcdViewport");
  const references = cases.filter((item) => item.op === "database.lookup");
  if (!references.length) return;
  for (const c of references) {
    await observe(c.id, c.equation, c.display, async () => {
      await open("database");
      await tab(c.req.library);
      const back = lcd.getByRole("button", { name: "Back", exact: true });
      if (await back.count()) await back.click();
      const search = lcd.getByRole("searchbox");
      await search.fill(c.req.key);
      await lcd
        .locator("[data-db-entry]")
        .filter({ hasText: c.name })
        .first()
        .click();
      return lcd.locator("[data-db-value]").innerText();
    });
  }
  const companion = loc("#sciWbSolverPane");
  async function gold() {
    await open("database");
    await tab("elements");
    const back = lcd.getByRole("button", { name: "Back", exact: true });
    if (await back.count()) await back.click();
    await lcd.getByRole("searchbox").fill("");
    await lcd.locator('[data-element="Au"]').click();
  }
  await observe(
    "database-edit-and-drawer",
    "Override gold, favorite it and reload",
    ["2.5", "2.5", "true"],
    async () => {
      await gold();
      await lcd.locator("details summary").click();
      await lcd
        .getByRole("textbox", { name: "Value", exact: true })
        .fill("2.5");
      await lcd.getByRole("button", { name: "Save", exact: true }).click();
      await lcd.locator("[data-db-favorite]").click();
      await page.reload();
      await page.waitForSelector('html[data-engine-ready="true"]');
      await open("database");
      await tab("drawer");
      await lcd.locator('[data-db-entry="Gold"]').click();
      return [
        await lcd.locator("[data-db-value]").innerText(),
        await companion.locator("[data-db-value]").innerText(),
        await lcd.locator("[data-db-favorite]").getAttribute("aria-pressed"),
      ];
    },
  );
  await observe(
    "database-variable-transfer",
    "Store the edited gold value in K, then compute 2K",
    "5",
    async () => {
      await gold();
      await lcd
        .getByRole("combobox", { name: "Variable", exact: true })
        .selectOption("K");
      await lcd.getByRole("button", { name: "Store to variable" }).click();
      await open("calculate");
      await tab("worksheet");
      await loc("#sciExprInput").fill("2*K");
      await key("exe");
      await page.waitForFunction(
        () => document.getElementById("sciDisplay")?.textContent.trim() === "5",
      );
      return loc("#sciDisplay").innerText();
    },
  );
  await observe(
    "database-cell-transfer",
    "Store the edited gold value in F8",
    "2.5",
    async () => {
      await gold();
      await lcd.getByRole("textbox", { name: "Cell", exact: true }).fill("F8");
      await lcd.getByRole("button", { name: "Store to cell" }).click();
      const dest = lcd.locator('[data-address="F8"]');
      await dest.filter({ hasText: "2.5" }).waitFor();
      return dest.innerText();
    },
  );
  await observe(
    "database-reset",
    "Restore the IUPAC 2021 weight after an edit",
    "196.966570(4)",
    async () => {
      await gold();
      await lcd.locator("details summary").click();
      await lcd
        .getByRole("button", { name: "Reset value", exact: true })
        .click();
      return lcd.locator("[data-db-value]").innerText();
    },
  );
}
