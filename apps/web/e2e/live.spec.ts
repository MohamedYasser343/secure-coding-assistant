import { expect, test } from "@playwright/test";
import { scan } from "./helpers.ts";

test("findings follow what is typed, and a half-typed line keeps them", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("File name").fill("a.js");
  await page.getByLabel("Code", { exact: true }).fill("eval(location.hash);");
  await page.getByRole("button", { name: "Open pasted code" }).click();
  await scan(page);
  const findings = page.getByRole("list", { name: "Findings" }).getByRole("listitem");
  const underline = page.locator(".squiggly-error");
  await expect(underline).toHaveCount(1);
  await page.getByRole("list", { name: "Files" }).getByRole("button").click();

  await page.locator(".view-line").first().click();
  await page.keyboard.press("End");
  await page.keyboard.type(" const = ;");
  await expect(findings).toContainText(["may be out of date"]);

  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("1;");
  await expect(findings).toHaveCount(0);
  await expect(underline).toHaveCount(0);
  await expect(page.getByRole("list", { name: "Resolved" }).getByRole("listitem")).toHaveCount(1);
});

test("fast typing is not undone by the screen catching up", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("File name").fill("a.js");
  await page.getByLabel("Code", { exact: true }).fill("1;");
  await page.getByRole("button", { name: "Open pasted code" }).click();
  await page.locator(".view-line").first().click();
  await page.keyboard.press("End");
  const typed = " /* abcdefghijklmnopqrstuvwxyz abcdefghijklmnopqrstuvwxyz */";
  await page.keyboard.type(typed);
  await expect(page.locator(".view-line").first()).toHaveText(`1;${typed}`);
});
