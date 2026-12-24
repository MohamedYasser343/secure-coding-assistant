import { expect, test } from "@playwright/test";
import { loadExample, scan } from "./helpers.ts";

test("the path steps of a cross-file finding open each file", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/");
  await loadExample(page, "sql-injection/cross-file");
  await scan(page);
  await page.getByRole("list", { name: "Findings" }).getByRole("button").first().click();
  const steps = page.getByRole("list", { name: "Path" }).getByRole("button");
  const current = page.getByRole("list", { name: "Files" }).locator('[aria-current="true"] [data-path]');
  for (const step of [steps.first(), steps.last()]) {
    await step.click();
    const file = (await step.locator("span").innerText()).split(":")[0]!;
    await expect(current).toHaveText(file);
  }
  const ends = [
    await steps.first().locator("span").innerText(),
    await steps.last().locator("span").innerText(),
  ];
  expect(ends[0]!.split(":")[0]).not.toBe(ends[1]!.split(":")[0]);

  await expect(page.getByRole("button", { name: "Copy comment" })).toBeDisabled();
  await page.getByLabel("Reason").fill("test data");
  await page.getByRole("button", { name: "Copy comment" }).click();
  await expect(page.getByRole("button", { name: "Copied" })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    "// sca-ignore sql-injection: test data",
  );
});
