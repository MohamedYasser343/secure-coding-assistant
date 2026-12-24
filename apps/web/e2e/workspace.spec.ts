import { fileURLToPath } from "node:url";
import { expect, type Page, test } from "@playwright/test";
import { loadExample, scan } from "./helpers.ts";
import { watch } from "./watch.ts";

const PG = fileURLToPath(new URL("../../../fixtures/sql-injection/express-pg/vulnerable", import.meta.url));
const findings = (page: Page) => page.getByRole("list", { name: "Findings" }).getByRole("listitem");

test("an uploaded folder is scanned, a finding opens its line, and filters hide it", async ({ page }) => {
  const problems = watch(page);
  await page.goto("/");
  await page.getByLabel("Upload folder").setInputFiles(PG);
  await scan(page);
  await expect(findings(page)).toHaveCount(1);
  await findings(page).getByRole("button").click();
  await expect(page.locator(".active-line-number")).toHaveText("9");
  await expect(page.getByRole("region", { name: "Finding detail" })).toContainText("How to fix it");
  const critical = page.getByRole("button", { name: /^critical \d/ });
  await critical.click();
  await expect(findings(page)).toHaveCount(0);
  await critical.click();
  await expect(findings(page)).toHaveCount(1);
  expect(problems).toEqual([]);
});

test("pasted code is opened under its name and scanned", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("File name").fill("a.js");
  await page.getByLabel("Code", { exact: true }).fill("eval(location.hash);");
  await page.getByRole("button", { name: "Open pasted code" }).click();
  await scan(page);
  await expect(findings(page)).toContainText(["a.js:1"]);
});

test("below 1200 px the panes are tabs", async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 700 });
  await page.goto("/");
  await loadExample(page, "sql-injection/express-pg");
  // the scan that opening starts ends on the findings
  await expect(findings(page)).toHaveCount(1);
  await expect(page.getByTestId("editor")).toBeHidden();
  await page.getByRole("navigation", { name: "Panes" }).getByRole("button", { name: "code" }).click();
  await expect(page.getByTestId("editor")).toBeVisible();
  await expect(page.getByRole("region", { name: "Files and findings" })).toBeHidden();
  await scan(page);
  await expect(page.getByTestId("editor")).toBeHidden();
  await findings(page).getByRole("button").click();
  await expect(page.getByRole("region", { name: "Finding detail" })).toBeVisible();
  await page.getByRole("navigation", { name: "Panes" }).getByRole("button", { name: "code" }).click();
  await expect(page.getByTestId("editor")).toBeVisible();
});
