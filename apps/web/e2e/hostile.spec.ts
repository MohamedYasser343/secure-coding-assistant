import { expect, type Page, test } from "@playwright/test";
import { strToU8, zipSync } from "fflate";
import { scan } from "./helpers.ts";
import { watch } from "./watch.ts";

const MARKUP = "<img src=x onerror=alert(1)>";
const zip = (files: Record<string, string>) => ({
  name: "p.zip",
  mimeType: "application/zip",
  buffer: Buffer.from(zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)])))),
});
const findings = (page: Page) => page.getByRole("list", { name: "Findings" }).getByRole("listitem");

let problems: string[];
test.beforeEach(async ({ page }) => {
  problems = watch(page);
  page.on("dialog", (dialog) => {
    problems.push(`dialog: ${dialog.message()}`);
    dialog.dismiss();
  });
  await page.goto("/");
});
test.afterEach(async ({ page }) => {
  await expect(page.locator("img")).toHaveCount(0);
  expect(problems).toEqual([]);
});

test("markup in file names and code stays text", async ({ page }) => {
  await page
    .getByLabel("Upload zip")
    .setInputFiles(zip({ [`p/${MARKUP}.js`]: `eval(location.hash + "</script>${MARKUP}");\n` }));
  await expect(page.getByRole("list", { name: "Files" })).toContainText(MARKUP);
  await scan(page);
  await findings(page).getByRole("button").click();
  await expect(page.getByRole("list", { name: "Path" })).toContainText("</script>");
  await expect(findings(page)).toContainText(MARKUP);
});

test("a zip bomb and a damaged zip give a message, and the app carries on", async ({ page }) => {
  const upload = page.getByLabel("Upload zip");
  await upload.setInputFiles(zip({ "a.js": "0".repeat(40 * 1024 * 1024) }));
  await expect(page.getByText("the zip expands more than 100:1")).toBeVisible();
  await upload.setInputFiles({ name: "x.zip", mimeType: "application/zip", buffer: Buffer.from("nonsense") });
  await expect(page.getByText("not a readable zip file")).toBeVisible();
  await upload.setInputFiles(zip({ "a.js": "eval(location.hash);" }));
  await scan(page);
  await expect(findings(page)).toHaveCount(1);
});

test("a file nested too deeply to analyse is skipped, and the rest is scanned", async ({ page }) => {
  await page
    .getByLabel("Upload zip")
    .setInputFiles(
      zip({ "deep.js": `x = ${"(".repeat(5000)}1${")".repeat(5000)};`, "a.js": "eval(location.hash);" }),
    );
  await scan(page);
  await expect(findings(page)).toHaveCount(1);
  await page.getByText("Skipped files (1)").click();
  await expect(page.getByRole("list", { name: "Skipped" })).toContainText("deep.js");
});
