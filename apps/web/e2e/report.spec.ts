import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, type Page, test } from "@playwright/test";
import { EXAMPLE_IDS } from "./examples.ts";
import { loadExample, openMenu, scan } from "./helpers.ts";

const resolved = (page: Page) => page.getByRole("list", { name: "Resolved" }).getByRole("listitem");

for (const id of EXAMPLE_IDS) {
  test(`${id}: the fixed version shows the finding as resolved`, async ({ page }) => {
    await page.goto("/");
    await loadExample(page, id);
    await scan(page);
    await page.getByRole("button", { name: "Apply the fixed version" }).click();
    await scan(page);
    await expect(resolved(page).first()).toContainText(/critical|high|medium|low/i);
    await expect(page.getByRole("status")).toContainText("0 finding(s)");
  });
}

const save = async (page: Page, button: string) => {
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: button }).click();
  return readFileSync(await (await download).path(), "utf8");
};

test("an exported report works as the baseline after a reload", async ({ page }) => {
  const fixed = fileURLToPath(new URL("../../../fixtures/sql-injection/express-pg/fixed", import.meta.url));
  await page.goto("/");
  await loadExample(page, "sql-injection/express-pg");
  // never scanned: exporting scans first
  await openMenu(page);
  const json = await save(page, "Export JSON");
  await openMenu(page);
  const html = await save(page, "Export HTML");
  expect(html).toContain("SQL");
  expect(html).not.toContain("<script");

  await page.reload();
  await page.getByLabel("Upload folder").setInputFiles(fixed);
  await openMenu(page);
  await page.getByLabel("Import baseline").setInputFiles({
    name: "report.json",
    mimeType: "application/json",
    buffer: Buffer.from(json),
  });
  await scan(page);
  await expect(resolved(page)).toHaveCount(1);

  await openMenu(page);
  await page.getByLabel("Import baseline").setInputFiles({
    name: "bad.json",
    mimeType: "application/json",
    buffer: Buffer.from("{}"),
  });
  await expect(page.getByText("not a scan report")).toBeVisible();
});
