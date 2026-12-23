/** The path taken on large projects, where a check while typing looks at the edited file only. */
import { expect, type Page, test } from "@playwright/test";
import { openMenu, scan } from "./helpers.ts";

const DB = 'const { Pool } = require("pg");\nexports.run = (q) => new Pool().query(q);\n';
const ROUTE = 'require("./db").run("x");\n';
const file = (name: string, text: string) => ({ name, mimeType: "text/plain", buffer: Buffer.from(text) });
const notice = "Press Scan";
const replies = (page: Page) => page.evaluate(() => (window as unknown as { replies: number }).replies);

test.beforeEach(async ({ page }) => {
  // every scan claims to have taken a minute
  await page.addInitScript(() => {
    const w = window as unknown as { replies: number; Worker: typeof Worker };
    w.replies = 0;
    w.Worker = class extends Worker {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        // added before the app's handler, so it sees the reply first
        this.addEventListener("message", (event) => {
          if (event.data.result) event.data.result.durationMs = 60_000;
          w.replies++;
        });
      }
    };
  });
  await page.goto("/");
  await page.getByLabel("Upload files").setInputFiles([file("db.js", DB), file("route.js", ROUTE)]);
  await scan(page);
  await expect(page.getByRole("status")).toContainText("0 finding(s)");
});

const typeInRoute = async (page: Page, text: string) => {
  await page.getByRole("list", { name: "Files" }).getByRole("button", { name: "route.js" }).click();
  await page.locator(".view-line").first().click();
  await page.keyboard.press("End");
  const before = await replies(page);
  await page.keyboard.type(text);
  await expect.poll(() => replies(page)).toBeGreaterThan(before);
};

test("a check of one file leaves the rest marked as unchecked", async ({ page }) => {
  // the sink is in db.js, which a check of route.js does not report on
  await typeInRoute(page, " require('./db').run(location.hash);");
  await expect(page.getByText(notice)).toBeVisible();
  await scan(page);
  await expect(page.getByText(notice)).toBeHidden();
  await expect(page.getByRole("status")).toContainText("1 finding(s)");
});

test("a keystroke after an update does not hide that other files were not checked", async ({ page }) => {
  await openMenu(page);
  await page
    .getByLabel("Update files")
    .setInputFiles([file("db.js", `${DB}eval(location.hash);\n`), file("route.js", ROUTE)]);
  await expect(page.getByText(notice)).toBeVisible();
  await openMenu(page);
  await typeInRoute(page, " ");
  await expect(page.getByText(notice)).toBeVisible();
});
