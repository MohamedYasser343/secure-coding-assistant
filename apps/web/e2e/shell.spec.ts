import { expect, test } from "@playwright/test";
import { loadExample, scan } from "./helpers.ts";
import { watch } from "./watch.ts";

test("the editor and the engine worker run under the policy, offline after load", async ({ page }) => {
  const problems = watch(page);
  await page.goto("/");
  await loadExample(page, "sql-injection/express-pg");
  await expect(page.locator(".monaco-editor").first()).toContainText("pool.query");
  await scan(page);
  await expect(page.getByRole("list", { name: "Findings" }).getByRole("listitem")).toHaveCount(1);
  await expect(page.locator(".squiggly-error")).toHaveCount(1);
  expect(problems).toEqual([]);
});
