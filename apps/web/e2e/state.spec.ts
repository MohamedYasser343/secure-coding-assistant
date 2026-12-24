import { expect, test } from "@playwright/test";
import { loadExample, openMenu, scan } from "./helpers.ts";

const paste = async (page: import("@playwright/test").Page, name: string, code: string) => {
  await page.getByLabel("File name").fill(name);
  await page.getByLabel("Code", { exact: true }).fill(code);
  await page.getByRole("button", { name: "Open pasted code" }).click();
};
const file = (name: string, text: string) => ({ name, mimeType: "text/plain", buffer: Buffer.from(text) });
const files = (page: import("@playwright/test").Page) => page.getByRole("list", { name: "Files" });
const changed = "The code changed since the last full check";

test("a slow upload does not replace what was opened after it", async ({ page }) => {
  await page.addInitScript(() => {
    const text = File.prototype.text;
    File.prototype.text = async function () {
      await new Promise((done) => setTimeout(done, 1500));
      return text.call(this);
    };
  });
  await page.goto("/");
  await page.getByLabel("Upload files").setInputFiles(file("slow.js", "1;"));
  await loadExample(page, "sql-injection/express-pg");
  await page.waitForTimeout(2000);
  await expect(files(page).locator("[data-path]")).toHaveText("app.ts");
  await expect(page.getByRole("alert").filter({ hasText: "cancelled" })).toHaveCount(0);
});

test("a cancelled scan does not lose what was typed", async ({ page }) => {
  await page.addInitScript(() => {
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (this: Worker, ...args: unknown[]) {
      if (!(window as { hold?: boolean }).hold) post.apply(this, args as Parameters<typeof post>);
    } as typeof post;
  });
  await page.goto("/");
  await paste(page, "a.js", "1;");
  await scan(page);
  await page.evaluate(() => Object.assign(window, { hold: true }));
  await page.locator(".view-line").first().click();
  await page.keyboard.press("End");
  await page.keyboard.type("x");
  await page.getByRole("button", { name: "Scan", exact: true }).click();
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByText(changed)).toBeVisible();
  await page.evaluate(() => Object.assign(window, { hold: false }));
  await scan(page);
  await expect(page.getByText(changed)).toBeHidden();
});

test("updated files mark old results as out of date", async ({ page }) => {
  await page.goto("/");
  await paste(page, "./a.js", "1;");
  await expect(files(page).locator("[data-path]")).toHaveText("a.js");
  await scan(page);
  await openMenu(page);
  await page.getByLabel("Update files").setInputFiles(file("a.js", "eval(location.hash);"));
  await expect(page.getByText(changed)).toBeVisible();
});

test("an upload without code is refused, and a resolved finding shows the old code", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Upload files").setInputFiles(file("package.json", "{}"));
  await expect(page.getByText("no JavaScript or TypeScript file was found")).toBeVisible();
  await loadExample(page, "sql-injection/express-pg");
  await scan(page);
  await page.getByRole("button", { name: "Apply the fixed version" }).click();
  await scan(page);
  await page.getByRole("list", { name: "Resolved" }).getByRole("button").click();
  await expect(page.getByRole("region", { name: "Finding detail" })).toContainText("Your code before");
});
