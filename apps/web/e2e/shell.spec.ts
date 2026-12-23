import { expect, test } from "@playwright/test";
import { watch } from "./watch.ts";

test("the editor and the engine worker run under the policy, offline after load", async ({ page }) => {
  const problems = watch(page);
  await page.goto("/");
  await expect(page.locator(".monaco-editor")).toBeVisible();
  await expect(page.locator(".monaco-editor")).toContainText("pool.query");
  await page.getByRole("button", { name: "Scan" }).click();
  await expect(page.getByRole("listitem")).toHaveText(["sql-injection app.ts:6"]);
  expect(problems).toEqual([]);
});
